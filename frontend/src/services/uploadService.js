import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000
});

/**
 * Initialize upload handshake
 */
export async function initUpload(filename, totalSize, totalChunks) {
  const response = await api.post('/uploads/init', {
    filename,
    total_size: totalSize,
    total_chunks: totalChunks
  }, {
    timeout: 120000 // 120 seconds timeout for init (file creation can take time for large files)
  });
  return response.data;
}

/**
 * Upload a single chunk
 */
export async function uploadChunk(uploadId, chunkIndex, chunkData) {
  const formData = new FormData();
  formData.append('upload_id', uploadId);
  formData.append('chunk_index', chunkIndex);
  formData.append('chunk', new Blob([chunkData]), `chunk-${chunkIndex}`);

  const response = await api.post('/uploads/chunk', formData, {
    headers: {
      'Content-Type': 'multipart/form-data'
    },
    timeout: 60000 // 60s timeout for large chunks
  });
  
  return response.data;
}

/**
 * Finalize upload
 */
export async function finalizeUpload(uploadId) {
  const response = await api.post('/uploads/finalize', {
    upload_id: uploadId
  });
  return response.data;
}

/**
 * Get upload status
 */
export async function getUploadStatus(uploadId) {
  const response = await api.get(`/uploads/${uploadId}/status`);
  return response.data;
}
