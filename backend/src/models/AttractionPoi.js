const mongoose = require('mongoose');

const attractionPoiSchema = new mongoose.Schema(
  {
    poiKey: { type: String, required: true, unique: true, index: true },
    externalId: { type: String, trim: true, default: '' },
    source: {
      type: String,
      enum: ['wikidata', 'opentripmap', 'osm_overpass', 'geonames', 'asi_monument', 'wanderlust', 'curated', 'starter_curated'],
      required: true,
      index: true,
    },
    license: { type: String, required: true, trim: true },
    attribution: { type: String, trim: true, default: '' },
    name: { type: String, required: true, trim: true },
    normalizedName: { type: String, required: true, lowercase: true, trim: true, index: true },
    destinationName: { type: String, trim: true, default: '' },
    normalizedDestination: { type: String, lowercase: true, trim: true, index: true },
    state: { type: String, trim: true, default: '' },
    country: { type: String, default: 'India', trim: true },
    category: {
      type: String,
      enum: ['heritage', 'nature', 'spiritual', 'religious', 'wildlife', 'viewpoint', 'garden', 'adventure', 'food', 'stay', 'culture', 'shopping', 'park', 'museum', 'beach', 'attraction'],
      default: 'attraction',
      index: true,
    },
    subtype: { type: String, trim: true, default: '' },
    vibeTags: [{ type: String, lowercase: true, trim: true }],
    bestSeasons: [{ type: String, lowercase: true, trim: true }],
    lat: { type: Number, min: -90, max: 90, default: null },
    lng: { type: Number, min: -180, max: 180, default: null },
    coordsVerified: { type: Boolean, default: false, index: true },
    description: { type: String, trim: true, maxlength: 1200, default: '' },
    wikipediaUrl: { type: String, trim: true, default: '' },
    imageUrl: { type: String, trim: true, default: '' },
    imageCredit: { type: String, trim: true, default: '' },
    imageSourceUrl: { type: String, trim: true, default: '' },
    imageLicense: { type: String, trim: true, default: '' },
    wikidataQid: { type: String, trim: true, default: '' },
    otmXid: { type: String, trim: true, default: '' },
    annualDomesticVisitors: { type: Number, default: null },
    annualForeignVisitors: { type: Number, default: null },
    statsYear: { type: String, default: '' },
    // Explicit provenance boundary: never treat unverified synthetic records as verified travel facts.
    verificationStatus: {
      type: String,
      enum: ['verified_factual', 'official_monument', 'verify_before_display', 'unverified_synthetic'],
      required: true,
      index: true,
    },
  },
  { timestamps: true },
);

attractionPoiSchema.index({ normalizedDestination: 1, verificationStatus: 1, category: 1 });
attractionPoiSchema.index({ lat: 1, lng: 1 });

module.exports = mongoose.model('AttractionPoi', attractionPoiSchema);
