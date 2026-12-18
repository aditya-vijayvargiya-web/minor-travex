const mongoose = require('mongoose');

const datasetSourceSchema = new mongoose.Schema(
  {
    sourceId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },
    license: { type: String, required: true, trim: true },
    licenseUrl: { type: String, trim: true, default: '' },
    attributionText: { type: String, required: true, trim: true },
    verificationPolicy: {
      type: String,
      enum: ['verified_factual', 'statistical_aggregate', 'empirical_preference', 'curated_starter', 'synthetic_taxonomy', 'unverified_synthetic'],
      required: true,
    },
    usageNotes: { type: String, default: '' },
    recordCount: { type: Number, default: 0 },
    rejectedCount: { type: Number, default: 0 },
    lastIngestedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('DatasetSource', datasetSourceSchema);
