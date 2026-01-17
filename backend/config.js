import dotenv from 'dotenv';

dotenv.config();

export const PORT = process.env.PORT || 3001;
export const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/uploads';
export const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
export const CHUNK_SIZE = parseInt(process.env.CHUNK_SIZE || '5242880');
export const SIMULATE_FAILURES = process.env.SIMULATE_FAILURES || 'false';
