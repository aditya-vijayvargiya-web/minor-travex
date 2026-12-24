const mongoose = require('mongoose');

const tourismStatisticSchema = new mongoose.Schema(
  {
    statKey: { type: String, required: true, unique: true, index: true },
    scope: {
      type: String,
      enum: ['state_ut', 'asi_monument', 'monthly_seasonality'],
      required: true,
      index: true,
    },
    year: { type: String, required: true, index: true },
    state: { type: String, trim: true, default: '' },
    normalizedState: { type: String, lowercase: true, trim: true, index: true },
    circle: { type: String, trim: true, default: '' },
    monumentName: { type: String, trim: true, default: '' },
    month: { type: String, trim: true, default: '' },
    domesticVisits: { type: Number, default: 0 },
    foreignVisits: { type: Number, default: 0 },
    totalVisits: { type: Number, default: 0 },
    rankDomestic: { type: Number, default: null },
    rankForeign: { type: Number, default: null },
    sourceTable: { type: String, required: true },
    sourceTitle: { type: String, required: true },
    sourceUrl: { type: String, default: 'https://data.tourism.gov.in/tourismdata' },
    license: { type: String, default: 'Government Open Data License - India (NDSAP)' },
    disclaimer: {
      type: String,
      default: 'Official annual Ministry of Tourism aggregate statistics (not real-time crowd levels or ratings).',
    },
  },
  { timestamps: true },
);

const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

tourismStatisticSchema.index({ scope: 1, year: -1, totalVisits: -1 });
attachCacheInvalidation(tourismStatisticSchema, 'public');

module.exports = mongoose.model('TourismStatistic', tourismStatisticSchema);
