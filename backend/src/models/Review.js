const mongoose = require('mongoose');

// Only travellers with a confirmed booking whose trip has ended may review. One per booking.
const reviewSchema = new mongoose.Schema(
  {
    package: { type: mongoose.Schema.Types.ObjectId, ref: 'TripPackage', required: true, index: true },
    operator: { type: mongoose.Schema.Types.ObjectId, ref: 'Operator', required: true, index: true },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true, maxlength: 2000, default: '' },
    hidden: { type: Boolean, default: false, index: true },
    moderationReason: { type: String, trim: true, maxlength: 500, default: '' },
    moderatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    moderatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

reviewSchema.index({ operator: 1, hidden: 1 });
reviewSchema.index({ package: 1, hidden: 1, rating: 1 });
reviewSchema.index({ hidden: 1, createdAt: -1, _id: -1 });
attachCacheInvalidation(reviewSchema, 'public');

module.exports = mongoose.model('Review', reviewSchema);
