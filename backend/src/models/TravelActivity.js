const mongoose = require('mongoose');

const travelActivitySchema = new mongoose.Schema(
  {
    activityId: { type: String, required: true, unique: true, index: true },
    activityType: { type: String, required: true, lowercase: true, trim: true, index: true },
    activityName: { type: String, required: true, trim: true },
    interestTags: [{ type: String, lowercase: true, trim: true, index: true }],
    indicativeCostBand: { type: String, enum: ['low', 'medium', 'high'], default: 'low' },
    typicalDuration: { type: String, trim: true, default: '' },
    seasonality: { type: String, trim: true, default: 'all' },
    safetyNote: { type: String, trim: true, default: '' },
    dataSource: { type: String, default: 'starter_curated' },
    verificationStatus: { type: String, default: 'indicative_category' },
  },
  { timestamps: true },
);

module.exports = mongoose.model('TravelActivity', travelActivitySchema);
