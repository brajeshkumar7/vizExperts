# Large File Upload System (Chunked + Resumable ZIP Uploads)

I built this project to reliably upload **very large ZIP files (1GB+)** without blowing up memory, and without forcing the user to restart from 0% when something goes wrong (network drops, refreshes, backend restarts, etc.).

At a high level, the frontend slices a file into chunks, uploads them with limited concurrency + retries, and the backend writes each chunk directly to disk at the right offset while tracking state in MongoDB. Once all chunks are in, the backend finalizes the upload by computing a streaming hash and inspecting ZIP entries (also streaming).

## What this project does

- **Chunked uploads** (default **5MB** chunks)
- **Pause/Resume** at any time (resume continues from missing chunks)
- **Retry with backoff** per chunk (1s → 2s → 4s)
- **Out-of-order chunks** supported (backend writes by offset)
- **Streaming-only backend processing** (no full-file buffering)
- **Crash-safe progress** (state is persisted in MongoDB + filesystem)
- **Finalization step** with **SHA-256 integrity hash** + **ZIP listing**
- **Cleanup job** for stale uploads / orphaned files

## Architecture (quick)

- **Frontend**: React (Vite) uploader UI + chunk queue + progress
- **Backend**: Node.js + Express (chunk receiver + finalization)
- **MongoDB**: upload/session state (received chunks, status, metadata)

## 📁 Project Structure

```
.
├── backend/
│   ├── models/
│   │   ├── Upload.js          # Upload metadata model
│   │   └── Chunk.js            # Chunk tracking model
│   ├── routes/
│   │   └── uploads.js          # API endpoints
│   ├── utils/
│   │   └── streaming.js        # Streaming utilities (hash, ZIP, write)
│   ├── middleware/
│   │   └── upload.js           # Multer config & failure simulation
│   ├── jobs/
│   │   └── cleanup.js          # Cleanup job for stale uploads
│   ├── config.js               # Configuration
│   ├── server.js               # Express server
│   ├── Dockerfile
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── services/
│   │   │   └── uploadService.js # API client
│   │   ├── hooks/
│   │   │   └── useUpload.js     # Upload logic hook
│   │   ├── App.jsx              # Main component
│   │   ├── main.jsx
│   │   └── index.css
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
├── docker-compose.yml
└── README.md
```

## 🚀 Quick Start

### Prerequisites

- Docker + Docker Compose

### Running with Docker (this is how I ran everything)

1. **Clone and start services:**

```bash
docker-compose up -d
```

2. **Access the application:**

- Frontend: http://localhost:3000
- Backend API: http://localhost:3001
- MongoDB: localhost:27017

3. **View logs:**

```bash
docker-compose logs -f backend
```

> Note: I didn’t run services locally for this project submission — everything (frontend, backend, mongo) runs via Docker Compose.

## 🔄 Upload Flow

### 1. Handshake (Init)

```
Frontend → POST /uploads/init
{
  filename: "large-file.zip",
  total_size: 2147483648,
  total_chunks: 410
}

Backend → {
  upload_id: "507f1f77bcf86cd799439011",
  uploaded_chunks: [0, 1, 5, 10]  // Already received
}
```

### 2. Chunk Upload

```
Frontend → POST /uploads/chunk (multipart/form-data)
- upload_id
- chunk_index
- chunk (Blob)

Backend → {
  success: true,
  chunk_index: 2,
  all_chunks_received: false
}
```

### 3. Finalization

When all chunks are received:

```
Frontend → POST /uploads/finalize
{
  upload_id: "507f1f77bcf86cd799439011"
}

Backend → {
  success: true,
  status: "PROCESSING"
}
```

Backend then:
1. Computes SHA-256 hash (streaming)
2. Inspects ZIP entries (streaming, no extraction)
3. Updates upload status to `COMPLETED`

### 4. Status Check

```
Frontend → GET /uploads/:id/status

Backend → {
  upload_id: "...",
  filename: "large-file.zip",
  status: "COMPLETED",
  progress: 100,
  final_hash: "abc123...",
  zip_entries: ["file1.txt", "file2.txt"]
}
```

## 🧠 Memory Safety & Streaming

### Backend Streaming

All file operations use Node.js streams to avoid loading entire files into memory:

1. **Chunk Writing**: Uses `fs.write()` with file descriptor and offset
2. **Hash Computation**: `fs.createReadStream()` → `crypto.createHash()`
3. **ZIP Inspection**: `fs.createReadStream()` → `unzipper.Parse()` → `entry.autodrain()`

### Frontend Chunking

- Uses `Blob.slice()` to create chunks without copying data
- Chunks are sent directly via `FormData`
- No full file buffering in memory

## 🔁 Resume Logic

### How I handled Pause/Resume

I treated “resume” as **reconciling client intent with server truth**:

- **Source of truth** lives on the backend:
  - MongoDB stores `received_chunks` and upload `status`
  - The filesystem already contains written bytes at chunk offsets
- The frontend can safely stop sending chunks at any time, and later ask the backend what it already has.

In practice:

- **Pause**: the frontend stops scheduling new chunk requests (anything already in-flight can finish, but no new ones start).
- **Resume**:
  - The frontend calls `POST /uploads/init` (or `GET /uploads/:id/status` depending on flow)
  - The backend returns `uploaded_chunks` / `received_chunks`
  - The frontend computes the set difference and uploads only **missing** chunks

Because chunk writes are **idempotent** and tracked in MongoDB, resuming doesn’t corrupt the file: duplicates are ignored and missing chunks are filled in.


## 🌐 Network Disconnect Resilience Demo

This project was tested with a 1GB+ ZIP file while manually disconnecting the browser network
using Chrome DevTools (Network → Offline).

During the disconnect:
- Some chunk uploads failed
- The UI remained responsive
- Failed chunks retried automatically

After reconnecting:
- Already uploaded chunks were skipped
- Failed chunks resumed automatically
- Upload completed successfully without restarting

This confirms the system survives temporary network failures as required.

## 🔄 Retry & Backoff

### Frontend Retry Logic

```javascript
MAX_RETRIES = 3
Backoff: 1s → 2s → 4s (exponential)

For each failed chunk:
1. Retry immediately
2. Wait 1s, retry
3. Wait 2s, retry
4. Wait 4s, retry (final)
5. Mark as error if all fail
```

### Idempotency

- Backend checks if chunk already exists before writing
- Duplicate chunk requests are safely ignored
- No corruption from retries

## 💥 Crash Recovery

### Backend Crash Scenarios

1. **During Chunk Upload:**
   - Chunk may be partially written
   - On resume, chunk is re-uploaded (idempotent)
   - Partial writes are overwritten

2. **During Finalization:**
   - Upload status is `PROCESSING`
   - On restart, status remains `PROCESSING`
   - Manual retry or cleanup job handles it

3. **After Finalization:**
   - Status is `COMPLETED`
   - File and metadata are safe

### Recovery Mechanisms

- **MongoDB State**: Source of truth for chunk tracking
- **File System**: Chunks written atomically per offset
- **Cleanup Job**: Removes stale uploads (>24h in UPLOADING)

## 🔒 Atomic Finalization

### Problem

Two final chunk requests arrive simultaneously → both trigger finalization.

### Solution

```javascript
Upload.findOneAndUpdate(
  { 
    _id: upload_id, 
    status: 'UPLOADING',
    $expr: { $eq: [{ $size: '$received_chunks' }, '$total_chunks'] }
  },
  { $set: { status: 'PROCESSING' } }
)
```

- Atomic MongoDB operation
- Only one request succeeds in changing status
- Others see `PROCESSING` and skip

## 🧹 Cleanup Job

Runs every hour:

1. **Stale Uploads**: Removes uploads in `UPLOADING` state >24h
2. **Orphaned Files**: Deletes files without MongoDB records
3. **Chunk Cleanup**: Removes associated chunk records

## 📊 Database Schema

### Uploads Collection

```javascript
{
  _id: ObjectId,
  filename: String,
  total_size: Number,
  total_chunks: Number,
  received_chunks: [Number],  // Sorted array
  status: 'UPLOADING' | 'PROCESSING' | 'COMPLETED' | 'FAILED',
  final_hash: String,         // SHA-256
  zip_entries: [String],       // Top-level entries
  created_at: Date,
  updated_at: Date
}
```

**Indexes:**
- `filename` (for lookup)
- `status` + `updated_at` (for cleanup)

### Chunks Collection

```javascript
{
  upload_id: ObjectId,
  chunk_index: Number,
  status: 'RECEIVED',
  received_at: Date
}
```

**Indexes:**
- Unique: `(upload_id, chunk_index)` (prevents duplicates)

## 🔌 API Endpoints

### POST /uploads/init

Initialize or resume upload.

**Request:**
```json
{
  "filename": "file.zip",
  "total_size": 52428800,
  "total_chunks": 10
}
```

**Response:**
```json
{
  "upload_id": "507f1f77bcf86cd799439011",
  "uploaded_chunks": [0, 1, 2]
}
```

### POST /uploads/chunk

Upload a chunk.

**Request:** `multipart/form-data`
- `upload_id`: String
- `chunk_index`: Number
- `chunk`: File (Blob)

**Response:**
```json
{
  "success": true,
  "chunk_index": 3,
  "all_chunks_received": false
}
```

### POST /uploads/finalize

Trigger finalization.

**Request:**
```json
{
  "upload_id": "507f1f77bcf86cd799439011"
}
```

**Response:**
```json
{
  "success": true,
  "message": "Finalization started",
  "status": "PROCESSING"
}
```

### GET /uploads/:id/status

Get upload status.

**Response:**
```json
{
  "upload_id": "507f1f77bcf86cd799439011",
  "filename": "file.zip",
  "status": "COMPLETED",
  "progress": 100,
  "received_chunks": 10,
  "total_chunks": 10,
  "total_size": 52428800,
  "final_hash": "abc123...",
  "zip_entries": ["file1.txt"],
  "created_at": "2024-01-01T00:00:00Z",
  "updated_at": "2024-01-01T00:05:00Z"
}
```

## ⚙️ Configuration

### Environment Variables

**Backend (.env):**

```bash
NODE_ENV=production
PORT=3001
MONGODB_URI=mongodb://admin:password123@mongodb:27017/uploads?authSource=admin
UPLOAD_DIR=./uploads
CHUNK_SIZE=5242880  # 5MB
SIMULATE_FAILURES=false  # Set to 'true' for testing retry logic
```

**Frontend:**

```bash
VITE_API_URL=http://localhost:3001
```

## 🧪 Testing Retry Logic

Set `SIMULATE_FAILURES=true` in backend environment to simulate 30% random failures.

## ✅ File integrity (hashing)

To verify that the final file on disk is exactly what was uploaded, I compute a **SHA-256 hash** during finalization using a **read stream** (so it stays memory-safe even for huge files).

- Hashing happens **after** all chunks are received and the file is assembled on disk.
- The computed hash is stored on the `Upload` document as `final_hash`.

This doesn’t replace transport-level integrity, but it gives a reliable “single value” checksum for validation and auditing.

## 🎯 Known trade-offs I made

- **Chunk size fixed at 5MB**: solid default for retries vs overhead, but not adaptive.
- **Max concurrency fixed (3)**: safer for server/network, but slower on very fast connections.
- **MongoDB dependency**: simplifies resumability + atomic finalization, but adds an external service.
- **Filesystem storage (single-node)**: straightforward and fast locally, but not horizontally scalable without shared storage.
- **Chunk uploads use Multer buffering**: okay for 5MB chunks, but memory usage scales with concurrency (a streaming multipart parser would reduce memory further).
- **Status updates via polling**: simpler than websockets, but less real-time and adds repeated requests.

## 🚀 Further enhancements (next steps)

- **Multi-server support**: shared storage (S3/NFS) + distributed lock for finalization.
- **Adaptive chunking & concurrency**: tune based on network speed and server load.
- **Chunk-level integrity**: optional per-chunk hashes from the client, verified server-side.
- **True streaming chunk receiver**: avoid buffering multipart chunks in memory.
- **Better resume UX**: persist `upload_id` and local state (localStorage) + auto-resume on reload.
- **WebSocket progress**: push progress/finalization events instead of polling.
- **Security hardening**: auth, per-upload permissions, rate limiting, and upload quotas.
- **Observability**: structured logs + metrics (chunk latency, retry rates, failure reasons).

## 📝 License

MIT

## 🤝 Contributing

This is a reference implementation of the approach I took. Feel free to adapt it if you want to build on it.

---
