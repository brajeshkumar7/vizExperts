import Upload from '../models/Upload.js';
import Chunk from '../models/Chunk.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { UPLOAD_DIR } from '../config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadDir = path.resolve(__dirname, '..', UPLOAD_DIR);

/**
 * Cleanup job: Remove stale uploads and orphaned files
 * Runs every hour
 */
export async function runCleanup() {
  try {
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Find uploads stuck in UPLOADING state for more than 24 hours
    const staleUploads = await Upload.find({
      status: 'UPLOADING',
      updated_at: { $lt: oneDayAgo }
    });

    console.log(`Cleanup: Found ${staleUploads.length} stale uploads`);

    for (const upload of staleUploads) {
      try {
        // Delete chunks
        await Chunk.deleteMany({ upload_id: upload._id });

        // Delete file if exists
        const filePath = path.join(uploadDir, upload._id.toString());
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }

        // Delete upload record
        await Upload.findByIdAndDelete(upload._id);

        console.log(`Cleanup: Removed stale upload ${upload._id}`);
      } catch (error) {
        console.error(`Cleanup: Error removing upload ${upload._id}:`, error);
      }
    }

    // Find orphaned files (files without upload records)
    if (fs.existsSync(uploadDir)) {
      const files = fs.readdirSync(uploadDir);
      for (const file of files) {
        try {
          const uploadId = file;
          const upload = await Upload.findById(uploadId);
          
          if (!upload) {
            // Orphaned file
            const filePath = path.join(uploadDir, file);
            fs.unlinkSync(filePath);
            console.log(`Cleanup: Removed orphaned file ${file}`);
          }
        } catch (error) {
          console.error(`Cleanup: Error checking file ${file}:`, error);
        }
      }
    }
  } catch (error) {
    console.error('Cleanup job error:', error);
  }
}

/**
 * Start cleanup job (runs every hour)
 */
export function startCleanupJob() {
  // Run immediately on start
  runCleanup();

  // Then run every hour
  setInterval(runCleanup, 60 * 60 * 1000);
  console.log('Cleanup job started (runs every hour)');
}
