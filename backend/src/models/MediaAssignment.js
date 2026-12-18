const mongoose = require('mongoose');

const ENTITY_TYPES = [
  'landscape',
  'place',
  'landmark',
  'destination',
  'trip_cover',
  'trip_gallery',
  'attraction',
  'itinerary_stop',
  'user_package',
  'operator_logo',
];

const mediaAssignmentSchema = new mongoose.Schema(
  {
    entityKey: { type: String, required: true, unique: true, trim: true, index: true },
    entityType: { type: String, enum: ENTITY_TYPES, required: true, index: true },
    slotRole: { type: String, trim: true, default: 'primary' },
    url: { type: String, required: true, trim: true, index: true },
    canonicalKey: { type: String, required: true, trim: true, index: true },
    fingerprints: [{ type: String, trim: true, index: true }],
    sha1: { type: String, trim: true, default: '' },
    locationName: { type: String, trim: true, default: '' },
    attractionName: { type: String, trim: true, default: '' },
    caption: { type: String, trim: true, default: '' },
    sourceUrl: { type: String, trim: true, default: '' },
    credit: { type: String, trim: true, default: '' },
    license: { type: String, trim: true, default: '' },
    provider: { type: String, trim: true, default: 'wikimedia_commons' },
  },
  { timestamps: true },
);

module.exports = mongoose.model('MediaAssignment', mediaAssignmentSchema);
