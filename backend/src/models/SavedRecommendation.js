const mongoose = require('mongoose');

const savedRecommendationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    destinationSlug: { type: String, required: true, trim: true },
    destinationName: { type: String, required: true, trim: true },
    state: { type: String, trim: true, default: '' },
    matchScore: { type: Number, min: 0, max: 100, required: true },
    preferencesSnapshot: {
      budget: { type: String, default: '' },
      season: { type: String, default: '' },
      ageGroup: { type: String, default: '' },
      activityLevel: { type: String, default: '' },
      safetyPreference: { type: String, default: '' },
      popularity: { type: String, default: '' },
      interests: [{ type: String }],
      scenery: [{ type: String }],
    },
    reasons: [{ type: String }],
    sourceModels: [{ type: String }],
  },
  { timestamps: true },
);

savedRecommendationSchema.index({ user: 1, destinationSlug: 1 }, { unique: true });

module.exports = mongoose.model('SavedRecommendation', savedRecommendationSchema);
