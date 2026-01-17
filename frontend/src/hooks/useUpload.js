import { useState, useCallback, useRef } from 'react';
import { initUpload, uploadChunk, finalizeUpload, getUploadStatus } from '../services/uploadService';

const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_CONCURRENT = 3;
const MAX_RETRIES = 3;

export function useUpload() {
  const [state, setState] = useState({
    uploadId: null,
    filename: null,
    file: null,
    totalChunks: 0,
    chunkStates: {}, // { chunkIndex: 'pending' | 'uploading' | 'success' | 'error' }
    uploadedChunks: new Set(),
    progress: 0,
    status: 'idle', // idle | uploading | processing | completed | failed
    speed: 0, // MB/s
    eta: null,
    error: null,
    finalHash: null,
    zipEntries: []
  });

  const uploadQueueRef = useRef([]);
  const activeUploadsRef = useRef(new Set());
  const retryCountsRef = useRef({});
  const startTimeRef = useRef(null);
  const lastProgressRef = useRef(0);
  const lastTimeRef = useRef(Date.now());

  /**
   * Calculate exponential backoff delay
   */
  const getBackoffDelay = useCallback((retryCount) => {
    return Math.min(1000 * Math.pow(2, retryCount), 4000);
  }, []);

  /**
   * Update upload speed and ETA
   */
  const updateMetrics = useCallback(() => {
    const now = Date.now();
    const elapsed = (now - startTimeRef.current) / 1000; // seconds
    const uploaded = state.uploadedChunks.size * CHUNK_SIZE;
    const total = state.totalChunks * CHUNK_SIZE;
    
    if (elapsed > 0) {
      const speed = uploaded / elapsed / (1024 * 1024); // MB/s
      const remaining = total - uploaded;
      const eta = speed > 0 ? remaining / (speed * 1024 * 1024) : null;
      
      setState(prev => ({
        ...prev,
        speed: Math.round(speed * 100) / 100,
        eta: eta ? Math.round(eta) : null
      }));
    }
  }, [state.uploadedChunks.size, state.totalChunks]);

  /**
   * Upload a single chunk with retry logic
   */
  const uploadSingleChunk = useCallback(async (chunkIndex, chunkData, uploadId) => {
    const chunkKey = `${uploadId}-${chunkIndex}`;
    
    // Skip if already uploaded
    if (state.uploadedChunks.has(chunkIndex)) {
      return { success: true };
    }

    // Mark as uploading
    setState(prev => ({
      ...prev,
      chunkStates: {
        ...prev.chunkStates,
        [chunkIndex]: 'uploading'
      }
    }));

    let retryCount = retryCountsRef.current[chunkKey] || 0;

    while (retryCount < MAX_RETRIES) {
      try {
        const result = await uploadChunk(uploadId, chunkIndex, chunkData);
        
        if (result.success) {
          // Success
          setState(prev => {
            const newUploadedChunks = new Set(prev.uploadedChunks);
            newUploadedChunks.add(chunkIndex);
            
            const progress = (newUploadedChunks.size / prev.totalChunks) * 100;
            
            return {
              ...prev,
              chunkStates: {
                ...prev.chunkStates,
                [chunkIndex]: 'success'
              },
              uploadedChunks: newUploadedChunks,
              progress: Math.round(progress * 100) / 100
            };
          });

          updateMetrics();
          delete retryCountsRef.current[chunkKey];
          return { success: true, allChunksReceived: result.all_chunks_received };
        }
      } catch (error) {
        console.error(`Chunk ${chunkIndex} upload error:`, error);
        
        if (retryCount < MAX_RETRIES - 1) {
          // Retry with exponential backoff
          const delay = getBackoffDelay(retryCount);
          retryCount++;
          retryCountsRef.current[chunkKey] = retryCount;
          
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        } else {
          // Max retries reached
          setState(prev => ({
            ...prev,
            chunkStates: {
              ...prev.chunkStates,
              [chunkIndex]: 'error'
            },
            error: `Failed to upload chunk ${chunkIndex} after ${MAX_RETRIES} attempts`
          }));
          return { success: false };
        }
      }
    }

    return { success: false };
  }, [state.uploadedChunks, getBackoffDelay, updateMetrics]);

  /**
   * Process upload queue
   */
  const processQueue = useCallback(async (uploadId, totalChunks) => {
    let finalizationTriggered = false;

    const checkAndFinalize = (currentUploadedCount) => {
      if (finalizationTriggered) return;
      
      if (currentUploadedCount === totalChunks) {
        finalizationTriggered = true;
        // Trigger finalization
        finalizeUpload(uploadId)
          .then(() => {
            setState(prev => ({ ...prev, status: 'processing' }));
            pollUploadStatus(uploadId);
          })
          .catch(err => {
            console.error('Finalization error:', err);
            setState(prev => ({ ...prev, status: 'failed', error: err.message }));
          });
      }
    };

    while (uploadQueueRef.current.length > 0 || activeUploadsRef.current.size > 0) {
      // Start new uploads if we have capacity
      while (
        activeUploadsRef.current.size < MAX_CONCURRENT &&
        uploadQueueRef.current.length > 0
      ) {
        const { chunkIndex, chunkData } = uploadQueueRef.current.shift();
        activeUploadsRef.current.add(chunkIndex);

        // Upload chunk (don't await, let it run concurrently)
        uploadSingleChunk(chunkIndex, chunkData, uploadId)
          .then((result) => {
            activeUploadsRef.current.delete(chunkIndex);
            
            // Check if all chunks are received
            setState(prev => {
              const newCount = prev.uploadedChunks.size;
              checkAndFinalize(newCount);
              return prev;
            });
          })
          .catch(err => {
            activeUploadsRef.current.delete(chunkIndex);
            console.error('Chunk upload failed:', err);
          });
      }

      // Wait a bit before checking again
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    // Final check after queue is empty
    setState(prev => {
      checkAndFinalize(prev.uploadedChunks.size);
      return prev;
    });
  }, [uploadSingleChunk, pollUploadStatus]);

  /**
   * Poll upload status until completion
   */
  const pollUploadStatus = useCallback(async (uploadId) => {
    const pollInterval = setInterval(async () => {
      try {
        const status = await getUploadStatus(uploadId);
        
        setState(prev => ({
          ...prev,
          status: status.status.toLowerCase(),
          progress: status.progress,
          finalHash: status.final_hash,
          zipEntries: status.zip_entries || []
        }));

        if (status.status === 'COMPLETED' || status.status === 'FAILED') {
          clearInterval(pollInterval);
        }
      } catch (error) {
        console.error('Status poll error:', error);
        clearInterval(pollInterval);
      }
    }, 2000); // Poll every 2 seconds
  }, []);

  /**
   * Start upload
   */
  const startUpload = useCallback(async (file) => {
    try {
      setState(prev => ({
        ...prev,
        file,
        filename: file.name,
        status: 'uploading',
        error: null
      }));

      // Calculate chunks
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
      
      // Initialize upload (handshake)
      const initResult = await initUpload(file.name, file.size, totalChunks);
      const uploadId = initResult.upload_id;
      const alreadyUploaded = new Set(initResult.uploaded_chunks || []);

      // Initialize chunk states
      const chunkStates = {};
      for (let i = 0; i < totalChunks; i++) {
        if (alreadyUploaded.has(i)) {
          chunkStates[i] = 'success';
        } else {
          chunkStates[i] = 'pending';
        }
      }

      setState(prev => ({
        ...prev,
        uploadId,
        totalChunks,
        chunkStates,
        uploadedChunks: alreadyUploaded,
        progress: (alreadyUploaded.size / totalChunks) * 100
      }));

      // Build upload queue (only missing chunks)
      uploadQueueRef.current = [];
      for (let i = 0; i < totalChunks; i++) {
        if (!alreadyUploaded.has(i)) {
          const start = i * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, file.size);
          const chunkData = file.slice(start, end);
          uploadQueueRef.current.push({ chunkIndex: i, chunkData });
        }
      }

      // Reset metrics
      startTimeRef.current = Date.now();
      lastProgressRef.current = alreadyUploaded.size;
      lastTimeRef.current = Date.now();

      // Start processing queue
      await processQueue(uploadId, totalChunks);
    } catch (error) {
      console.error('Upload start error:', error);
      setState(prev => ({
        ...prev,
        status: 'failed',
        error: error.message || 'Failed to start upload'
      }));
    }
  }, [processQueue]);

  /**
   * Resume upload (for page refresh)
   */
  const resumeUpload = useCallback(async (uploadId) => {
    try {
      const status = await getUploadStatus(uploadId);
      
      if (status.status === 'COMPLETED') {
        setState(prev => ({
          ...prev,
          uploadId,
          filename: status.filename,
          status: 'completed',
          progress: 100,
          finalHash: status.final_hash,
          zipEntries: status.zip_entries || []
        }));
        return;
      }

      if (status.status === 'PROCESSING') {
        setState(prev => ({
          ...prev,
          uploadId,
          filename: status.filename,
          status: 'processing',
          progress: status.progress
        }));
        pollUploadStatus(uploadId);
        return;
      }

      // If still uploading, we'd need the file to resume
      // For now, just show status
      setState(prev => ({
        ...prev,
        uploadId,
        filename: status.filename,
        status: status.status.toLowerCase(),
        progress: status.progress
      }));
    } catch (error) {
      console.error('Resume error:', error);
      setState(prev => ({
        ...prev,
        error: error.message || 'Failed to resume upload'
      }));
    }
  }, [pollUploadStatus]);

  return {
    ...state,
    startUpload,
    resumeUpload
  };
}
