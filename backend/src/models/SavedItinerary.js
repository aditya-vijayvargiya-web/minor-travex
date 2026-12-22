const mongoose = require('mongoose');
const { isValidIsoDate } = require('../utils/dateValidation');
const { BUDGET_ABS_MAX_INR } = require('../services/planner/budgetBounds');

const locationPointSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 140 },
    label: { type: String, trim: true, maxlength: 220, default: '' },
    state: { type: String, trim: true, maxlength: 100, default: '' },
    country: { type: String, trim: true, maxlength: 100, default: '' },
    countryCode: { type: String, trim: true, uppercase: true, maxlength: 4, default: '' },
    lat: { type: Number, min: -90, max: 90, default: null },
    lng: { type: Number, min: -180, max: 180, default: null },
    slug: { type: String, trim: true, default: '' },
    source: { type: String, trim: true, default: 'manual' },
  },
  { _id: false }
);

const itineraryStopSchema = new mongoose.Schema(
  {
    id: { type: String, trim: true, default: '' },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    category: { type: String, trim: true, default: 'attraction' },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    durationMins: { type: Number, min: 15, max: 720, default: 90 },
    travelMinutesFromPrev: { type: Number, min: 0, max: 1440, default: 0 },
    distanceKmFromPrev: { type: Number, min: 0, max: 5000, default: 0 },
    estimatedCostInr: { type: Number, min: 0, default: 0 },
    openingHours: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    eligibility: { type: mongoose.Schema.Types.Mixed, default: null },
    source: { type: String, trim: true, default: 'planner' },
  },
  { _id: false }
);

const itineraryDaySchema = new mongoose.Schema(
  {
    day: { type: Number, required: true, min: 1, max: 30 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    summary: { type: String, trim: true, maxlength: 600, default: '' },
    areaStaySuggestion: { type: String, trim: true, maxlength: 200, default: '' },
    mealSuggestions: [{ type: String, trim: true, maxlength: 160 }],
    estimatedDailyCostInr: { type: Number, min: 0, default: 0 },
    weatherNote: { type: String, trim: true, maxlength: 200, default: '' },
    stops: { type: [itineraryStopSchema], default: [] },
  },
  { _id: false }
);

const selectedAddOnSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    category: { type: String, trim: true, default: 'activities' },
    priceInr: { type: Number, min: 0, default: 0 },
    pricingType: { type: String, enum: ['estimate', 'verified'], default: 'estimate' },
    provider: { type: String, trim: true, default: '' },
    bookingUrl: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const savedItinerarySchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    origin: { type: locationPointSchema, required: true },
    destination: { type: locationPointSchema, required: true },
    waypoints: { type: [locationPointSchema], default: [] },
    startDate: { type: String, trim: true, default: '', validate: [(v) => !v || isValidIsoDate(v), 'Start date must be a valid YYYY-MM-DD date'] },
    endDate: { type: String, trim: true, default: '', validate: [(v) => !v || isValidIsoDate(v), 'End date must be a valid YYYY-MM-DD date'] },
    days: { type: Number, required: true, min: 1, max: 30, validate: [Number.isInteger, 'Days must be a whole number'] },
    travellers: { type: Number, required: true, min: 1, max: 20, validate: [Number.isInteger, 'Travellers must be a whole number'] },
    travellerAges: { type: [Number], default: [] },
    travellerProfile: { type: mongoose.Schema.Types.Mixed, default: null },
    totalBudgetInr: { type: Number, min: 0, max: BUDGET_ABS_MAX_INR, default: null },
    travelStyle: { type: String, enum: ['budget', 'balanced', 'comfort', 'luxury'], default: 'balanced' },
    preferredTransport: { type: String, trim: true, default: 'balanced' },
    accommodationType: { type: String, trim: true, default: 'hotel' },
    interests: { type: [String], default: [] },
    routeSummary: {
      distanceKm: { type: Number, min: 0, default: 0 },
      roadDurationText: { type: String, trim: true, default: '' },
      source: { type: String, trim: true, default: '' },
    },
    itineraryDays: { type: [itineraryDaySchema], default: [] },
    selectedAddOns: { type: [selectedAddOnSchema], default: [] },
    budgetSummary: { type: mongoose.Schema.Types.Mixed, default: null },
    checklistState: { type: mongoose.Schema.Types.Mixed, default: {} },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    shareToken: { type: String, unique: true, sparse: true, index: true },
  },
  { timestamps: true }
);

savedItinerarySchema.pre('validate', function validateSavedItineraryDates() {
  if (this.startDate && this.endDate && isValidIsoDate(this.startDate) && isValidIsoDate(this.endDate) && this.endDate < this.startDate) {
    this.invalidate('endDate', 'End date cannot be earlier than start date');
  }
});

savedItinerarySchema.index({ user: 1, updatedAt: -1 });

module.exports = mongoose.model('SavedItinerary', savedItinerarySchema);
