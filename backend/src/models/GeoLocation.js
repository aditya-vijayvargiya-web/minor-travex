const mongoose = require('mongoose');

const geoLocationSchema = new mongoose.Schema(
  {
    geonameId: { type: Number, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    asciiName: { type: String, trim: true, default: '' },
    normalizedName: { type: String, required: true, lowercase: true, trim: true, index: true },
    aliases: [{ type: String, lowercase: true, trim: true }],
    state: { type: String, trim: true, default: '' },
    stateCode: { type: String, trim: true, default: '' },
    country: { type: String, default: 'India', trim: true },
    countryCode: { type: String, default: 'IN', uppercase: true, trim: true, index: true },
    featureClass: { type: String, trim: true, default: 'P' },
    featureCode: { type: String, trim: true, default: 'PPL' },
    category: {
      type: String,
      enum: ['city', 'town', 'landmark', 'nature', 'heritage', 'spiritual', 'place'],
      default: 'city',
      index: true,
    },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    population: { type: Number, default: 0, index: true },
    elevation: { type: Number, default: null },
    timezone: { type: String, default: 'Asia/Kolkata' },
    isTouristHub: { type: Boolean, default: false, index: true },
    sourceId: { type: String, default: 'geonames_india' },
    verificationStatus: { type: String, default: 'verified_geonames' },
  },
  { timestamps: true },
);

const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

geoLocationSchema.index({ aliases: 1 });
geoLocationSchema.index({ state: 1, population: -1 });
geoLocationSchema.index({ normalizedName: 1, population: -1 });
attachCacheInvalidation(geoLocationSchema, 'public');

module.exports = mongoose.model('GeoLocation', geoLocationSchema);
