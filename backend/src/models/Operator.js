const mongoose = require('mongoose');

// A travel business / organizer. Real operators are owned 1:1 by a User (role operator).
// Additional clearly-labelled demo provider profiles (isDemo: true) may omit `owner` so multi-provider
// search & comparison works with strictly two seeded demo login accounts.
const operatorSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    businessName: { type: String, required: [true, 'Business name is required'], trim: true, maxlength: 120 },
    // What kind of organiser this is (V0.1 onboarding). Optional for profiles created earlier.
    organiserType: { type: String, enum: ['independent', 'company', 'community', 'creator', null], default: null },
    slug: { type: String, required: true, unique: true, index: true },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    contactEmail: { type: String, trim: true, lowercase: true, default: '' },
    contactPhone: { type: String, trim: true, default: '' },
    location: { type: String, trim: true, default: '' },
    instagram: { type: String, trim: true, default: '' },
    website: { type: String, trim: true, default: '' },
    logoUrl: { type: String, trim: true, default: '' },
    foundedYear: {
      type: Number,
      default: null,
      validate: [
        (v) => v == null || (Number.isInteger(v) && v >= 1950 && v <= new Date().getFullYear()),
        'Founded year must be a whole year between 1950 and the current year',
      ],
    },
    // Listing approval by an admin. Only approved operators appear publicly.
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    statusNote: { type: String, default: '' },
    // Set only when an admin has reviewed verification documents. The public "Verified" badge
    // also requires listing approval (see services/trips.js#isVerified).
    verifiedAt: { type: Date, default: null },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

operatorSchema.index({ owner: 1 }, { name: 'operator_owner_idx' });
operatorSchema.index({ status: 1, createdAt: -1, _id: -1 });
attachCacheInvalidation(operatorSchema, ['public', 'operators']);

module.exports = mongoose.model('Operator', operatorSchema);
