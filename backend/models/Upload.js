import mongoose from 'mongoose';

const uploadSchema = new mongoose.Schema({
  filename: {
    type: String,
    required: true,
    index: true
  },
  total_size: {
    type: Number,
    required: true
  },
  total_chunks: {
    type: Number,
    required: true
  },
  received_chunks: {
    type: [Number],
    default: []
  },
  status: {
    type: String,
    enum: ['UPLOADING', 'PROCESSING', 'COMPLETED', 'FAILED'],
    default: 'UPLOADING',
    index: true
  },
  final_hash: {
    type: String,
    default: null
  },
  zip_entries: {
    type: [String],
    default: []
  },
  created_at: {
    type: Date,
    default: Date.now,
    index: true
  },
  updated_at: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

// Index for cleanup queries
uploadSchema.index({ status: 1, updated_at: 1 });

export default mongoose.model('Upload', uploadSchema);
