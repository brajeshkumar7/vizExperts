# Large File Upload System

A production-ready, fault-tolerant system for uploading large ZIP files (>1GB) with chunked uploads, resumability, retry logic, crash recovery, and memory-efficient streaming.

## 🏗️ Architecture Overview

The system consists of three main components:

1. **Frontend (React.js)**: Smart uploader with chunking, queue management, retry logic, and real-time progress tracking
2. **Backend (Node.js + Express)**: Resilient receiver with streaming uploads, atomic finalization, and crash recovery
3. **Database (MongoDB)**: Tracks upload state and chunk metadata for resumability

### Key Features

- ✅ **Chunked Uploads**: Files split into 5MB chunks
- ✅ **Resumable**: Resume from any point after page refresh or crash
- ✅ **Concurrent Uploads**: Max 3 concurrent chunk uploads
- ✅ **Retry Logic**: Exponential backoff (1s → 2s → 4s) with 3 retries
- ✅ **Out-of-Order Handling**: Chunks can arrive in any order
- ✅ **Memory Efficient**: Streaming operations, no full file buffering
- ✅ **Crash Recovery**: Backend restarts don't lose progress
- ✅ **ZIP Inspection**: Lists ZIP contents without extraction
- ✅ **SHA-256 Hashing**: Computed via streaming
- ✅ **Atomic Finalization**: Prevents double-processing
- ✅ **Cleanup Jobs**: Removes stale uploads and orphaned files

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

- Docker and Docker Compose
- Node.js 20+ (for local development)

### Using Docker (Recommended)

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

### Local Development

1. **Backend:**

```bash
cd backend
npm install
cp .env.example .env  # Edit with your MongoDB URI
npm start
```

2. **Frontend:**

```bash
cd frontend
npm install
npm run dev
```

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

### How It Works

1. **Frontend Refresh:**
   - User uploads file → gets `upload_id`
   - Page refreshes → `upload_id` lost
   - User enters `upload_id` → calls `GET /uploads/:id/status`
   - Backend returns current state
   - Frontend can resume if file is still available

2. **Backend Crash:**
   - Chunks are written to disk immediately
   - MongoDB tracks received chunks
   - On restart, `POST /uploads/init` returns existing upload
   - Missing chunks are re-uploaded

### State Persistence

- **MongoDB**: Tracks which chunks are received
- **File System**: Chunks written at correct offsets
- **No Frontend State**: Upload state lives in backend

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

## 🎯 Trade-offs & Design Decisions

### 1. Chunk Size (5MB)

- **Pros**: Good balance between network efficiency and retry granularity
- **Cons**: More chunks = more database records
- **Alternative**: Configurable chunk size

### 2. Max Concurrent (3)

- **Pros**: Prevents overwhelming server/network
- **Cons**: Slower for very large files
- **Alternative**: Adaptive concurrency based on network speed

### 3. MongoDB for State

- **Pros**: Persistent, queryable, atomic operations
- **Cons**: Additional dependency
- **Alternative**: Redis (faster, but less persistent)

### 4. File System Storage

- **Pros**: Simple, direct access
- **Cons**: Not scalable across multiple servers
- **Alternative**: Object storage (S3, GCS) with presigned URLs

### 5. In-Memory Chunk Buffering (Multer)

- **Pros**: Simple, works for 5MB chunks
- **Cons**: Memory usage scales with concurrency
- **Alternative**: Stream directly to disk (more complex)

## 🚀 Future Enhancements

1. **Multi-Server Support:**
   - Shared file storage (S3, NFS)
   - Distributed lock for finalization

2. **Adaptive Chunking:**
   - Dynamic chunk size based on network speed
   - Larger chunks for fast connections

3. **Compression:**
   - Compress chunks before upload
   - Decompress on backend

4. **Encryption:**
   - Client-side encryption before upload
   - End-to-end encryption

5. **Progress Persistence:**
   - Store progress in localStorage
   - Auto-resume on page load

6. **WebSocket Updates:**
   - Real-time progress via WebSocket
   - No polling needed

7. **Chunk Verification:**
   - Compute chunk hash on frontend
   - Verify on backend

8. **Rate Limiting:**
   - Per-IP rate limits
   - Per-upload rate limits

## 📝 License

MIT

## 🤝 Contributing

This is a production-ready reference implementation. Feel free to adapt it for your needs.

---

**Built with ❤️ for handling large file uploads at scale.**
