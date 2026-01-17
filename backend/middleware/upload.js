import multer from 'multer';
import { SIMULATE_FAILURES } from '../config.js';

// Configure multer for memory storage (chunks are small, 5MB max)
const storage = multer.memoryStorage();

const upload = multer({
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB max per chunk
  }
});

// Middleware to simulate random failures (30% chance)
export function simulateFailure(req, res, next) {
  if (SIMULATE_FAILURES === 'true' && Math.random() < 0.3) {
    return res.status(500).json({ 
      error: 'Simulated network failure',
      retry: true 
    });
  }
  next();
}

export const uploadChunk = upload.single('chunk');
