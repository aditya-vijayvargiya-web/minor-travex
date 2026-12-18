const mongoose = require('mongoose');

const externalCacheSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    provider: { type: String, required: true, trim: true },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
    fetchedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: false }
);

module.exports = mongoose.model('ExternalCache', externalCacheSchema);
