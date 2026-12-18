const mongoose = require('mongoose');

const searchLogSchema = new mongoose.Schema(
  {
    query: { type: String, trim: true, maxlength: 200, default: '' },
    destination: { type: String, trim: true, maxlength: 120, default: '' },
    pickupCity: { type: String, trim: true, maxlength: 120, default: '' },
    category: { type: String, trim: true, maxlength: 60, default: '' },
    resultCount: { type: Number, default: 0 },
    source: { type: String, enum: ['search', 'ai_discover'], default: 'search' },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

searchLogSchema.index({ destination: 1, createdAt: -1 });

module.exports = mongoose.model('SearchLog', searchLogSchema);
