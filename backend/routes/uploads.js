import express from 'express';
import Upload from '../models/Upload.js';
import Chunk from '../models/Chunk.js';
import {
  writeChunk,
  ensureFileExists,
  computeFileHash,
  inspectZipEntries
} from '../utils/streaming.js';
import { uploadChunk, simulateFailure } from '../middleware/upload.js';
import { UPLOAD_DIR, CHUNK_SIZE } from '../config.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const router = express.Router();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure upload directory exists
const uploadDir = path.resolve(__dirname, '..', UPLOAD_DIR);
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

/**
 * POST /uploads/init
 * Handshake endpoint - returns upload_id and list of already uploaded chunks
 */
router.post('/init', async (req, res) => {
  try {
    const { filename, total_size, total_chunks } = req.body;

    if (!filename || !total_size || !total_chunks) {
      return res.status(400).json({
        error: 'Missing required fields: filename, total_size, total_chunks'
      });
    }

    // Check if upload already exists
    let upload = await Upload.findOne({ filename, total_size, total_chunks });

    if (!upload) {
      // Create new upload record
      upload = new Upload({
        filename,
        total_size,
        total_chunks,
        received_chunks: [],
        status: 'UPLOADING'
      });
      await upload.save();

      // Send response immediately, create file in background (non-blocking)
      const filePath = path.join(uploadDir, upload._id.toString());
      
      res.json({
        upload_id: upload._id.toString(),
        uploaded_chunks: upload.received_chunks
      });

      // Create file asynchronously (non-blocking)
      ensureFileExists(filePath, total_size).catch(err => {
        console.error(`Failed to create file for upload ${upload._id}:`, err);
      });
      
      return; // Exit early since we already sent response
    } else {
      // Resume existing upload - get already received chunks
      const chunks = await Chunk.find({
        upload_id: upload._id
      }).select('chunk_index -_id');

      upload.received_chunks = chunks.map(c => c.chunk_index).sort((a, b) => a - b);
      //await upload.save();
    }

    res.json({
      upload_id: upload._id.toString(),
      uploaded_chunks: upload.received_chunks
    });
  } catch (error) {
    console.error('Init error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /uploads/chunk
 * Upload a single chunk
 */
router.post('/chunk', simulateFailure, uploadChunk, async (req, res) => {
  try {
    const { upload_id, chunk_index } = req.body;
    const chunkData = req.file?.buffer;

    if (!upload_id || chunk_index === undefined || !chunkData) {
      return res.status(400).json({
        error: 'Missing required fields: upload_id, chunk_index, chunk data'
      });
    }

    const upload = await Upload.findById(upload_id);
    if (!upload) {
      return res.status(404).json({ error: 'Upload not found' });
    }

    if (upload.status !== 'UPLOADING') {
      return res.status(400).json({
        error: `Upload is in ${upload.status} state, cannot accept chunks`
      });
    }

    // Check if chunk already exists (idempotency)
    const existingChunk = await Chunk.findOne({
      upload_id: upload._id,
      chunk_index: parseInt(chunk_index)
    });

    if (existingChunk) {
      // Chunk already received, return success
      return res.json({
        success: true,
        message: 'Chunk already received',
        chunk_index: parseInt(chunk_index)
      });
    }

    // Calculate offset for this chunk
    const offset = parseInt(chunk_index) * CHUNK_SIZE;
    const filePath = path.join(uploadDir, upload_id);

    // Ensure file exists (should already exist from init, but safety check)
    if (!fs.existsSync(filePath)) {
      await ensureFileExists(filePath, upload.total_size);
    }

    // Write chunk to file at correct offset (streaming write)
    await writeChunk(filePath, chunkData, offset);

    // Record chunk in database (idempotent - unique index prevents duplicates)
    try {
      const chunk = new Chunk({
        upload_id: upload._id,
        chunk_index: parseInt(chunk_index),
        status: 'RECEIVED'
      });
      await chunk.save();
    } catch (error) {
      // Chunk already exists (idempotent), that's fine
      if (error.code !== 11000) {
        throw error;
      }
    }

    // Update upload's received_chunks array atomically
    /*const updatedUpload = await Upload.findByIdAndUpdate(
      upload._id,
      {
        $addToSet: { received_chunks: parseInt(chunk_index) }
      },
      { new: true }
    );

    // Sort received_chunks array
    if (updatedUpload.received_chunks) {
      updatedUpload.received_chunks.sort((a, b) => a - b);
      await updatedUpload.save();
    }*/
    await Upload.updateOne(
      { _id: upload._id },
      {
        $addToSet: { received_chunks: parseInt(chunk_index) },
        $inc: { received_chunks_count: 1 }
      }
    );


    // Check if all chunks are received (reload to get accurate count)
    /*const finalUpload = await Upload.findById(upload._id);
    const allChunksReceived = finalUpload.received_chunks.length === finalUpload.total_chunks;*/
    const finalUpload = await Upload.findById(upload._id);

    const allChunksReceived =
      finalUpload.received_chunks_count === finalUpload.total_chunks;


    res.json({
      success: true,
      chunk_index: parseInt(chunk_index),
      all_chunks_received: allChunksReceived
    });
  } catch (error) {
    console.error('Chunk upload error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /uploads/finalize
 * Trigger finalization if all chunks are received
 */
router.post('/finalize', async (req, res) => {
  try {
    const { upload_id } = req.body;

    if (!upload_id) {
      return res.status(400).json({ error: 'Missing upload_id' });
    }

    const upload = await Upload.findById(upload_id);
    if (!upload) {
      return res.status(404).json({ error: 'Upload not found' });
    }

    // Atomic check and update to prevent double finalization
    const result = await Upload.findOneAndUpdate(
      {
        _id: upload_id,
        status: 'UPLOADING',
        $expr: {
          _id: upload_id,
          status: 'UPLOADING',
          received_chunks_count: upload.total_chunks
        }
        //{ $eq: [{ $size: '$received_chunks' }, '$total_chunks'] }
      },
      {
        $set: { status: 'PROCESSING' }
      },
      { new: true }
    );

    if (!result) {
      // Either not all chunks received, or already processing/completed
      const currentUpload = await Upload.findById(upload_id);
      return res.json({
        success: false,
        message: currentUpload.status === 'PROCESSING'
          ? 'Finalization already in progress'
          : 'Not all chunks received yet',
        status: currentUpload.status,
        received: currentUpload.received_chunks.length,
        total: currentUpload.total_chunks
      });
    }

    // Start finalization asynchronously
    finalizeUpload(upload_id).catch(err => {
      console.error('Finalization error:', err);
      Upload.findByIdAndUpdate(upload_id, {
        status: 'FAILED'
      }).catch(console.error);
    });

    res.json({
      success: true,
      message: 'Finalization started',
      status: 'PROCESSING'
    });
  } catch (error) {
    console.error('Finalize error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /uploads/:id/status
 * Get upload status and progress
 */
router.get('/:id/status', async (req, res) => {
  try {
    const upload = await Upload.findById(req.params.id);
    if (!upload) {
      return res.status(404).json({ error: 'Upload not found' });
    }

    const progress = upload.total_chunks > 0
      ? (upload.received_chunks.length / upload.total_chunks) * 100
      : 0;

    res.json({
      upload_id: upload._id.toString(),
      filename: upload.filename,
      status: upload.status,
      progress: Math.round(progress * 100) / 100,
      received_chunks: upload.received_chunks.length,
      total_chunks: upload.total_chunks,
      total_size: upload.total_size,
      final_hash: upload.final_hash,
      zip_entries: upload.zip_entries,
      created_at: upload.created_at,
      updated_at: upload.updated_at
    });
  } catch (error) {
    console.error('Status error:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * Async finalization function
 * Computes hash, inspects ZIP, updates upload status
 */
async function finalizeUpload(uploadId) {
  const upload = await Upload.findById(uploadId);
  if (!upload) {
    throw new Error('Upload not found');
  }

  const filePath = path.join(uploadDir, uploadId.toString());

  try {
    // Compute SHA-256 hash (streaming)
    console.log(`Computing hash for upload ${uploadId}...`);
    const hash = await computeFileHash(filePath);

    // Inspect ZIP entries (streaming, no extraction)
    console.log(`Inspecting ZIP entries for upload ${uploadId}...`);
    let zipEntries = [];
    try {
      zipEntries = await inspectZipEntries(filePath);
    } catch (zipError) {
      console.warn(`ZIP inspection failed (file may not be a valid ZIP): ${zipError.message}`);
      // Continue even if ZIP inspection fails
    }

    // Update upload with final data
    upload.final_hash = hash;
    upload.zip_entries = zipEntries;
    upload.status = 'COMPLETED';
    await upload.save();

    console.log(`Upload ${uploadId} finalized successfully`);
  } catch (error) {
    console.error(`Finalization failed for upload ${uploadId}:`, error);
    upload.status = 'FAILED';
    await upload.save();
    throw error;
  }
}

export default router;
