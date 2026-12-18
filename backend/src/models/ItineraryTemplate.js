const mongoose = require('mongoose');

const itineraryTemplateSchema = new mongoose.Schema(
  {
    templateId: { type: String, required: true, unique: true, index: true },
    destinationCity: { type: String, required: true, trim: true },
    normalizedCity: { type: String, required: true, lowercase: true, trim: true, index: true },
    suggestedDays: { type: Number, required: true, min: 1, max: 30 },
    interestTags: [{ type: String, lowercase: true, trim: true }],
    dayPlanTemplate: { type: String, required: true, trim: true },
    validationNote: { type: String, trim: true, default: '' },
    isConfirmedSchedule: { type: Boolean, default: false },
    dataSource: { type: String, default: 'starter_curated' },
    verificationStatus: { type: String, default: 'illustrative_template' },
  },
  { timestamps: true },
);

module.exports = mongoose.model('ItineraryTemplate', itineraryTemplateSchema);
