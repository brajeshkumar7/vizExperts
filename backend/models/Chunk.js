import mongoose from 'mongoose';

const chunkSchema = new mongoose.Schema({
  upload_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Upload',
    required: true,
    index: true
  },
  chunk_index: {
    type: Number,
    required: true
  },
  status: {
    type: String,
    enum: ['RECEIVED'],
    default: 'RECEIVED'
  },
  received_at: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: false
});

// Unique index to prevent duplicate chunks
chunkSchema.index({ upload_id: 1, chunk_index: 1 }, { unique: true });

export default mongoose.model('Chunk', chunkSchema);
