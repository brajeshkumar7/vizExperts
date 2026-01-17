import crypto from 'crypto';
import fs from 'fs';
import yauzl from 'yauzl';

const CHUNK_SIZE = parseInt(process.env.CHUNK_SIZE || '5242880');

/**
 * Compute SHA-256 hash of a file using streaming (memory-efficient)
 */
export async function computeFileHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    
    stream.on('data', (chunk) => {
      hash.update(chunk);
    });
    
    stream.on('end', () => {
      resolve(hash.digest('hex'));
    });
    
    stream.on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Inspect ZIP file entries without extracting (memory-efficient)
 */
export async function inspectZipEntries(filePath) {
  return new Promise((resolve, reject) => {
    const entries = [];
    
    yauzl.open(filePath, { lazyEntries: true }, (err, zipfile) => {
      if (err) {
        reject(err);
        return;
      }

      zipfile.readEntry();
      
      zipfile.on('entry', (entry) => {
        // Only track top-level entries
        const path = entry.fileName;
        if (!path.includes('/') || path.split('/').length === 1) {
          entries.push(path);
        }
        
        // Read next entry (don't open the file, just read metadata)
        zipfile.readEntry();
      });
      
      zipfile.on('end', () => {
        resolve(entries);
      });
      
      zipfile.on('error', (err) => {
        reject(err);
      });
    });
  });
}

/**
 * Write chunk to file at specific offset (streaming, no memory buffering)
 */
export async function writeChunk(filePath, chunkData, offset) {
  return new Promise((resolve, reject) => {
    // Use fs.open with 'r+' flag to write at specific offset
    fs.open(filePath, 'r+', (err, fd) => {
      if (err) {
        reject(err);
        return;
      }

      fs.write(fd, chunkData, 0, chunkData.length, offset, (writeErr, written) => {
        fs.close(fd, (closeErr) => {
          if (writeErr) {
            reject(writeErr);
          } else if (closeErr) {
            reject(closeErr);
          } else {
            resolve();
          }
        });
      });
    });
  });
}

/**
 * Ensure file exists with total_size, creating sparse file if needed
 */
export async function ensureFileExists(filePath, totalSize) {
  return new Promise((resolve, reject) => {
    fs.open(filePath, 'w', (err, fd) => {
      if (err) {
        reject(err);
        return;
      }
      
      // Create sparse file by writing at the last position
      fs.ftruncate(fd, totalSize, (err) => {
        fs.close(fd, (closeErr) => {
          if (err) {
            reject(err);
          } else if (closeErr) {
            reject(closeErr);
          } else {
            resolve();
          }
        });
      });
    });
  });
}

/**
 * Check if file exists and get its size
 */
export async function getFileSize(filePath) {
  return new Promise((resolve, reject) => {
    fs.stat(filePath, (err, stats) => {
      if (err) {
        if (err.code === 'ENOENT') {
          resolve(0);
        } else {
          reject(err);
        }
      } else {
        resolve(stats.size);
      }
    });
  });
}
