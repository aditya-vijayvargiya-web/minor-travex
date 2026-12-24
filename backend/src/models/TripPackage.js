const mongoose = require('mongoose');

const CATEGORIES = ['weekend', 'mountains', 'adventure', 'international', 'cultural', 'beach', 'wildlife', 'spiritual', 'trek', 'family'];

const coordinatesSchema = new mongoose.Schema(
  {
    lat: { type: Number, min: -90, max: 90, default: null },
    lng: { type: Number, min: -180, max: 180, default: null },
  },
  { _id: false }
);

const routeStopSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, required: true, maxlength: 140 },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false }
);

const mediaItemSchema = new mongoose.Schema(
  {
    url: { type: String, trim: true, required: true },
    locationName: { type: String, trim: true, default: '' },
    attractionName: { type: String, trim: true, default: '' },
    caption: { type: String, trim: true, maxlength: 240, default: '' },
    sourceUrl: { type: String, trim: true, default: '' },
    credit: { type: String, trim: true, maxlength: 140, default: '' },
    license: { type: String, trim: true, maxlength: 80, default: '' },
    provider: { type: String, trim: true, maxlength: 40, default: '' },
  },
  { _id: false }
);

const itineraryDaySchema = new mongoose.Schema(
  {
    day: { type: Number, required: true, min: 1 },
    title: { type: String, trim: true, required: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 3000, default: '' },
    meals: { type: String, trim: true, default: '' },
    stay: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const tripPackageSchema = new mongoose.Schema(
  {
    operator: { type: mongoose.Schema.Types.ObjectId, ref: 'Operator', required: true, index: true },
    title: { type: String, required: [true, 'Title is required'], trim: true, maxlength: 140 },
    slug: { type: String, required: true, unique: true, index: true },
    destination: { type: String, trim: true, default: '' },
    region: { type: String, trim: true, default: '' },
    country: { type: String, trim: true, default: 'India' },
    startLocation: { type: String, trim: true, default: '' },
    // Structured links to the India content directory (V0.1). Optional and additive: the
    // free-text fields above stay the organiser's own wording. Empty means "not linked yet",
    // never "nowhere". Places outside the directory (e.g. Bali) simply stay unlinked.
    destinationRefs: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Place', index: true }],
    departureCityRefs: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Place', index: true }],
    categories: [{ type: String, enum: CATEGORIES }],
    durationDays: { type: Number, min: 1, max: 60, default: null, validate: [(v) => v == null || Number.isInteger(v), 'Duration days must be a whole number'] },
    durationNights: { type: Number, min: 0, max: 60, default: null, validate: [(v) => v == null || Number.isInteger(v), 'Duration nights must be a whole number'] },
    basePrice: { type: Number, min: [0, 'Base price cannot be negative'], default: null, validate: [(v) => v == null || Number.isFinite(v), 'Base price must be a valid number'] },
    currency: { type: String, default: 'INR', uppercase: true, trim: true, match: [/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code'] },
    coverImage: { type: String, default: '' },
    images: [{ type: String }],
    media: [mediaItemSchema],
    summary: { type: String, trim: true, maxlength: 300, default: '' },
    overview: { type: String, trim: true, maxlength: 5000, default: '' },
    highlights: [{ type: String, trim: true }],
    activities: [{ type: String, trim: true }],
    itinerary: [itineraryDaySchema],
    accommodation: { type: String, trim: true, default: '' },
    transport: { type: String, trim: true, default: '' },
    meals: { type: String, trim: true, default: '' },
    inclusions: [{ type: String, trim: true }],
    exclusions: [{ type: String, trim: true }],
    pickupInfo: { type: String, trim: true, default: '' },
    cancellationPolicy: { type: String, trim: true, default: '' },
    termsAndConditions: { type: String, trim: true, maxlength: 5000, default: '' },
    externalBookingUrl: { type: String, trim: true, maxlength: 500, default: '' },
    coordinates: { type: coordinatesSchema, default: null },
    pickupCoordinates: { type: coordinatesSchema, default: null },
    routeStops: [routeStopSchema],
    groupSize: { type: String, trim: true, default: '' },
    // archived: the organiser put it away (hidden, editable after restoring to draft).
    status: { type: String, enum: ['draft', 'published', 'unpublished', 'archived', 'removed'], default: 'draft', index: true },
    approvalStatus: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'approved', index: true },
    approvalNote: { type: String, trim: true, default: '' },
    removedReason: { type: String, default: '' },
    source: { type: String, enum: ['manual', 'ai'], default: 'manual' },
    aiWarnings: [{ type: String }],
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);

tripPackageSchema.pre('validate', function validatePackageDurations() {
  if (this.durationDays != null && this.durationNights != null && this.durationNights > this.durationDays) {
    this.invalidate('durationNights', 'Duration nights cannot exceed duration days');
  }
});

const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

tripPackageSchema.index({ status: 1, approvalStatus: 1, createdAt: -1, _id: -1 });
tripPackageSchema.index({ status: 1, approvalStatus: 1, startLocation: 1, destination: 1 });
tripPackageSchema.index({ status: 1, approvalStatus: 1, destinationRefs: 1 });
tripPackageSchema.index({ status: 1, approvalStatus: 1, departureCityRefs: 1 });
tripPackageSchema.index({ operator: 1, status: 1, approvalStatus: 1, createdAt: -1 });
tripPackageSchema.index({ status: 1, durationDays: 1, basePrice: 1 });
tripPackageSchema.index({ categories: 1, status: 1 });

tripPackageSchema.statics.CATEGORIES = CATEGORIES;

// Fields that must exist before a package may be published.
tripPackageSchema.methods.publishBlockers = function publishBlockers(departureCount) {
  const missing = [];
  if (!this.title) missing.push('Title');
  if (!this.destination) missing.push('Destination');
  if (!this.durationDays) missing.push('Duration');
  if (this.basePrice == null) missing.push('Price');
  if (!this.coverImage) missing.push('Cover photo');
  if (!this.overview && !this.summary) missing.push('Overview');
  if (!this.itinerary || this.itinerary.length === 0) missing.push('Itinerary');
  if (!this.inclusions || this.inclusions.length === 0) missing.push('Inclusions');
  if (!this.cancellationPolicy) missing.push('Cancellation policy');
  if (!departureCount) missing.push('At least one departure');
  return missing;
};

attachCacheInvalidation(tripPackageSchema, 'public');

module.exports = mongoose.model('TripPackage', tripPackageSchema);
