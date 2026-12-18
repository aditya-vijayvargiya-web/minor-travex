const mongoose = require('mongoose');

const preferenceSignalSchema = new mongoose.Schema(
  {
    signalKey: { type: String, required: true, unique: true, index: true },
    sourceId: { type: String, default: 'stravl' },
    dimension: { type: String, required: true, index: true }, // e.g. 'experience', 'scenery', 'budget', 'season', 'age', 'activity', 'safety', 'popularity', 'global_summary'
    optionCode: { type: String, required: true },
    optionLabel: { type: String, required: true },
    sampleCount: { type: Number, default: 0 },
    categoryWeights: { type: mongoose.Schema.Types.Mixed, default: {} },
    topMatchedIndiaDestinations: [{ name: String, yesSwipes: Number, likeRatePct: Number }],
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true },
);

module.exports = mongoose.model('PreferenceSignal', preferenceSignalSchema);
