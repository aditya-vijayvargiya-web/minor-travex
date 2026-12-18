const mongoose = require('mongoose');

// MongoDB-backed fixed-window rate limit counter so limits survive restarts and work across
// multiple server instances or serverless workers without adding Redis.
const rateLimitBucketSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    count: { type: Number, default: 0 },
    resetAt: { type: Date, required: true },
  },
  { timestamps: false }
);

rateLimitBucketSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('RateLimitBucket', rateLimitBucketSchema);
