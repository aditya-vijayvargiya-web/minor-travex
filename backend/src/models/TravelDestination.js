const mongoose = require('mongoose');

const travelDestinationSchema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    externalDestinationId: { type: String, trim: true, default: '', index: true },
    placeSlug: { type: String, trim: true, default: '' },
    geonameId: { type: Number, default: null },
    destinationType: { type: String, trim: true, default: '' },
    recommendedSeasonText: { type: String, trim: true, default: '' },
    dataSource: { type: String, default: 'geonames_and_curated' },
    verificationStatus: { type: String, default: 'curated_reference' },
    name: { type: String, required: true, trim: true },
    normalizedName: { type: String, required: true, lowercase: true, trim: true, index: true },
    aliases: [{ type: String, lowercase: true, trim: true }],
    state: { type: String, required: true, trim: true, index: true },
    country: { type: String, default: 'India', trim: true },
    countryCode: { type: String, default: 'IN', uppercase: true },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    destinationTypes: [{ type: String, lowercase: true, trim: true }],
    experiences: [{ type: String, lowercase: true, trim: true }],
    sceneries: [{ type: String, lowercase: true, trim: true }],
    bestSeasons: [{ type: String, lowercase: true, trim: true }],
    budgetTier: { type: String, enum: ['budget', 'mid-range', 'luxury'], default: 'mid-range', index: true },
    estimatedDailyInr: {
      budget: { type: Number, default: 1800 },
      standard: { type: Number, default: 4200 },
      premium: { type: Number, default: 9500 },
    },
    activityLevel: { type: String, enum: ['relaxed', 'balanced', 'active'], default: 'balanced' },
    safetyScore: { type: Number, min: 1, max: 10, default: 8 },
    safetyProfile: { type: String, enum: ['very_safe', 'balanced', 'adventurous'], default: 'balanced' },
    popularityTier: { type: String, enum: ['offbeat', 'classic', 'mainstream'], default: 'classic', index: true },
    crowdScore: { type: Number, min: 1, max: 10, default: 6 },
    stravlProfile: {
      matchedStravlName: { type: String, default: '' },
      yesSwipes: { type: Number, default: 0 },
      noSwipes: { type: Number, default: 0 },
      likeRatePct: { type: Number, default: null },
      archetypeAffinity: { type: mongoose.Schema.Types.Mixed, default: {} },
    },
    // Experimental synthetic Wanderlust signals stored separately from verified descriptions.
    syntheticHints: {
      personas: [{ type: String }],
      vibeTags: [{ type: String }],
      budgetLevels: [{ type: String }],
      bestSeasons: [{ type: String }],
      sampleDescription: { type: String, default: '' },
      source: { type: String, default: 'wanderlust' },
      verificationStatus: { type: String, default: 'unverified_synthetic' },
    },
    verifiedOverview: {
      summary: { type: String, default: '' },
      highlights: [{ type: String }],
      source: { type: String, default: 'geonames_and_curated' },
    },
    imageUrl: { type: String, default: '' },
    imageMeta: {
      locationName: { type: String, default: '' },
      attractionName: { type: String, default: '' },
      caption: { type: String, default: '' },
      sourceUrl: { type: String, default: '' },
      credit: { type: String, default: '' },
      license: { type: String, default: '' },
      provider: { type: String, default: '' },
    },
    gallery: [{
      url: { type: String, default: '' },
      locationName: { type: String, default: '' },
      attractionName: { type: String, default: '' },
      caption: { type: String, default: '' },
      sourceUrl: { type: String, default: '' },
      credit: { type: String, default: '' },
      license: { type: String, default: '' },
      provider: { type: String, default: '' },
    }],
    featured: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

travelDestinationSchema.index({ destinationTypes: 1, budgetTier: 1 });
travelDestinationSchema.index({ bestSeasons: 1 });
attachCacheInvalidation(travelDestinationSchema, 'public');

module.exports = mongoose.model('TravelDestination', travelDestinationSchema);
