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
    status: 'idle', // idle | initializing | uploading | processing | completed | failed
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
  const metricsIntervalRef = useRef(null);

  /**
   * Calculate exponential backoff delay
   */
  const getBackoffDelay = useCallback((retryCount) => {
    return Math.min(1000 * Math.pow(2, retryCount), 4000);
  }, []);

  /**
   * Update upload speed and ETA
   */
  /*const updateMetrics = useCallback(() => {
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
*/
  const updateMetrics = useCallback(() => {
    const now = Date.now();

    const uploadedChunks = state.uploadedChunks.size;
    const lastUploadedChunks = lastProgressRef.current;

    const deltaChunks = uploadedChunks - lastUploadedChunks;
    const deltaTime = (now - lastTimeRef.current) / 1000; // seconds

    if (deltaChunks > 0 && deltaTime > 0) {
      const uploadedBytes = deltaChunks * CHUNK_SIZE;
      const speed = uploadedBytes / deltaTime / (1024 * 1024); // MB/s

      const remainingChunks = state.totalChunks - uploadedChunks;
      const remainingBytes = remainingChunks * CHUNK_SIZE;
      const eta = speed > 0 ? remainingBytes / (speed * 1024 * 1024) : null;

      setState(prev => ({
        ...prev,
        speed: Math.round(speed * 100) / 100,
        eta: eta ? Math.round(eta) : null
      }));

      lastProgressRef.current = uploadedChunks;
      lastTimeRef.current = now;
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
          /*setState(prev => {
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

          updateMetrics();*/
          setState(prev => {
            const newUploadedChunks = new Set(prev.uploadedChunks);
            newUploadedChunks.add(chunkIndex);

            const progress = (newUploadedChunks.size / prev.totalChunks) * 100;

            // Update metrics using fresh count
            const now = Date.now();
            const deltaChunks = newUploadedChunks.size - lastProgressRef.current;
            const deltaTime = (now - lastTimeRef.current) / 1000;

            let speed = prev.speed;
            let eta = prev.eta;

            // Calculate metrics based on total elapsed time from start (more reliable)
            const totalElapsed = startTimeRef.current ? (now - startTimeRef.current) / 1000 : 0;

            // Always try to calculate metrics if we have progress
            if (newUploadedChunks.size > 0 && totalElapsed > 0.2) {
              // Use total elapsed time for more stable speed calculation
              const totalUploadedBytes = newUploadedChunks.size * CHUNK_SIZE;
              speed = totalUploadedBytes / totalElapsed / (1024 * 1024);

              // Calculate ETA based on current speed
              if (speed > 0) {
                const remainingChunks = prev.totalChunks - newUploadedChunks.size;
                const remainingBytes = remainingChunks * CHUNK_SIZE;
                eta = remainingBytes / (speed * 1024 * 1024);
              } else {
                eta = null;
              }

              // Update last progress for delta tracking (but use total elapsed for speed)
              lastProgressRef.current = newUploadedChunks.size;
              lastTimeRef.current = now;
            } else if (deltaChunks > 0 && deltaTime > 0.1) {
              // Fallback: use delta if we have recent progress but not enough total time yet
              const uploadedBytes = deltaChunks * CHUNK_SIZE;
              speed = uploadedBytes / deltaTime / (1024 * 1024);

              if (speed > 0) {
                const remainingChunks = prev.totalChunks - newUploadedChunks.size;
                const remainingBytes = remainingChunks * CHUNK_SIZE;
                eta = remainingBytes / (speed * 1024 * 1024);
              } else {
                eta = null;
              }

              lastProgressRef.current = newUploadedChunks.size;
              lastTimeRef.current = now;
            }
            // If neither condition is met, keep previous speed/eta (don't reset to 0)

            return {
              ...prev,
              chunkStates: {
                ...prev.chunkStates,
                [chunkIndex]: 'success'
              },
              uploadedChunks: newUploadedChunks,
              progress: Math.round(progress * 100) / 100,
              speed: Math.round(speed * 100) / 100,
              eta: eta !== null && eta > 0 ? Math.round(eta) : null
            };
          });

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
        } /*else {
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
        }*/
        else {
          // Mark chunk as error
          setState(prev => ({
            ...prev,
            chunkStates: {
              ...prev.chunkStates,
              [chunkIndex]: 'error'
            }
          }));

          // 🔥 IMPORTANT: Re-enqueue chunk for later retry
          uploadQueueRef.current.push({ chunkIndex, chunkData });

          // Reset retry count so it can retry again after reconnect
          delete retryCountsRef.current[chunkKey];

          return { success: false };
        }
      }
    }

    return { success: false };
  }, [state.uploadedChunks, getBackoffDelay, updateMetrics]);

  /**
   * Poll upload status until completion
   */
  const pollUploadStatus = useCallback(async (uploadId) => {
    const pollInterval = setInterval(async () => {
      try {
        const status = await getUploadStatus(uploadId);

        /*setState(prev => ({
          ...prev,
          status: status.status.toLowerCase(),
          progress: status.progress,
          finalHash: status.final_hash,
          zipEntries: status.zip_entries || []
        }));*/
        setState(prev => {
          const isCompleted = status.status === 'COMPLETED';
          const isProcessing = status.status === 'PROCESSING';

          return {
            ...prev,
            status: status.status.toLowerCase(),
            progress: isCompleted
              ? 100
              : (prev.uploadedChunks.size / prev.totalChunks) * 100,
            finalHash: status.final_hash,
            zipEntries: status.zip_entries || [],
            // Reset speed and ETA when completed or processing
            speed: (isCompleted || isProcessing) ? 0 : prev.speed,
            eta: (isCompleted || isProcessing) ? null : prev.eta
          };
        });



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
   * Process upload queue
   */
  const processQueue = useCallback(async (uploadId, totalChunks) => {
    let finalizationTriggered = false;

    const checkAndFinalize = (currentUploadedCount) => {
      if (finalizationTriggered) return;

      if (currentUploadedCount === totalChunks) {
        finalizationTriggered = true;
        // Trigger finalization
        /*finalizeUpload(uploadId)
          .then(() => {
            setState(prev => ({ ...prev, status: 'processing' }));
            pollUploadStatus(uploadId);
          })*/
        finalizeUpload(uploadId)
          .then(() => {
            setState(prev => ({
              ...prev,
              status: 'processing',
              progress: 100,
              speed: 0, // Reset speed when processing starts
              eta: null // Reset ETA when processing starts
            }));
            pollUploadStatus(uploadId);
          })

          .catch(err => {
            console.error('Finalization error:', err);
            setState(prev => ({ ...prev, status: 'failed', error: err.message }));
          });
      }
    };

    // Clear any existing metrics interval
    if (metricsIntervalRef.current) {
      clearInterval(metricsIntervalRef.current);
    }

    // Periodic metrics update interval
    metricsIntervalRef.current = setInterval(() => {
      setState(prev => {
        if (prev.status !== 'uploading' || !startTimeRef.current) return prev;

        const now = Date.now();
        const totalElapsed = (now - startTimeRef.current) / 1000;
        const uploadedChunks = prev.uploadedChunks.size;

        if (uploadedChunks > 0 && totalElapsed > 0.2) {
          const totalUploadedBytes = uploadedChunks * CHUNK_SIZE;
          const speed = totalUploadedBytes / totalElapsed / (1024 * 1024);

          let eta = null;
          if (speed > 0) {
            const remainingChunks = prev.totalChunks - uploadedChunks;
            const remainingBytes = remainingChunks * CHUNK_SIZE;
            eta = remainingBytes / (speed * 1024 * 1024);
          }

          return {
            ...prev,
            speed: Math.round(speed * 100) / 100,
            eta: eta !== null && eta > 0 ? Math.round(eta) : null
          };
        }
        return prev;
      });
    }, 500); // Update metrics every 500ms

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

    // Clear metrics interval when queue is done
    if (metricsIntervalRef.current) {
      clearInterval(metricsIntervalRef.current);
      metricsIntervalRef.current = null;
    }

    // Final check after queue is empty
    setState(prev => {
      checkAndFinalize(prev.uploadedChunks.size);
      return prev;
    });
  }, [uploadSingleChunk, pollUploadStatus]);

  /**
   * Start upload
   */
  const startUpload = useCallback(async (file) => {
    try {
      setState(prev => ({
        ...prev,
        file,
        filename: file.name,
        status: 'initializing', // Show initializing state
        error: null,
        speed: 0, // Reset speed at start
        eta: null // Reset ETA at start
      }));

      // Calculate chunks
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

      // Initialize upload (handshake) with retry logic
      let initResult;
      let retries = 0;
      const maxInitRetries = 3;

      while (retries < maxInitRetries) {
        try {
          initResult = await initUpload(file.name, file.size, totalChunks);
          break; // Success, exit retry loop
        } catch (error) {
          retries++;
          if (retries >= maxInitRetries) {
            throw error; // Re-throw if max retries reached
          }
          // Wait before retry (exponential backoff)
          await new Promise(resolve => setTimeout(resolve, 1000 * retries));
        }
      }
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
        status: 'uploading', // Change to uploading after init succeeds
        progress: totalChunks > 0
          ? (alreadyUploaded.size / totalChunks) * 100
          : 0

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

      // Provide more helpful error messages
      let errorMessage = 'Failed to start upload';
      if (error.code === 'ECONNABORTED' || error.message?.includes('timeout')) {
        errorMessage = 'Request timed out. The server may be processing a large file. Please try again.';
      } else if (error.response?.data?.error) {
        errorMessage = error.response.data.error;
      } else if (error.message) {
        errorMessage = error.message;
      }

      setState(prev => ({
        ...prev,
        status: 'failed',
        error: errorMessage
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
          zipEntries: status.zip_entries || [],
          speed: 0, // Reset speed when completed
          eta: null // Reset ETA when completed
        }));
        return;
      }

      if (status.status === 'PROCESSING') {
        setState(prev => ({
          ...prev,
          uploadId,
          filename: status.filename,
          status: 'processing',
          //progress: status.progress
          progress: status.status === 'COMPLETED' ? 100 : status.progress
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

  /**
   * Reset upload state - go back to initial upload screen
   */
  const resetUpload = useCallback(() => {
    // Clear any running intervals
    if (metricsIntervalRef.current) {
      clearInterval(metricsIntervalRef.current);
      metricsIntervalRef.current = null;
    }

    // Reset all refs
    uploadQueueRef.current = [];
    activeUploadsRef.current.clear();
    retryCountsRef.current = {};
    startTimeRef.current = null;
    lastProgressRef.current = 0;
    lastTimeRef.current = Date.now();

    // Reset state to initial values
    setState({
      uploadId: null,
      filename: null,
      file: null,
      totalChunks: 0,
      chunkStates: {},
      uploadedChunks: new Set(),
      progress: 0,
      status: 'idle',
      speed: 0,
      eta: null,
      error: null,
      finalHash: null,
      zipEntries: []
    });
  }, []);

  return {
    ...state,
    startUpload,
    resumeUpload,
    resetUpload
  };
}
