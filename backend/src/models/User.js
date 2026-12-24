const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { PHONE_MAX_LENGTH } = require('../utils/text');

const recentlyViewedSchema = new mongoose.Schema(
  {
    package: { type: mongoose.Schema.Types.ObjectId, ref: 'TripPackage', required: true },
    viewedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const comparisonHistorySchema = new mongoose.Schema(
  {
    slugs: [{ type: String, trim: true }],
    titles: [{ type: String, trim: true }],
    comparedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true, minlength: 2, maxlength: 100 },
    username: {
      type: String,
      trim: true,
      lowercase: true,
      match: [/^[a-z0-9._-]{3,30}$/, 'Username must be 3–30 characters (letters, numbers, ., _, -)'],
    },
    email: {
      type: String, required: [true, 'Email is required'], unique: true, lowercase: true, trim: true,
      maxlength: [254, 'Email is too long'],
      match: [/^[^\s@]+@(?:[^\s@]+\.[^\s@]+|travex)$/, 'Please use a valid email address'],
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['traveler', 'operator', 'admin'], default: 'traveler' },
    phone: { type: String, default: null, trim: true, maxlength: [PHONE_MAX_LENGTH, 'Phone number is too long'] },
    phoneDigits: { type: String, default: null, index: true },
    googleId: { type: String, default: null, index: true },
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: Date, default: null },
    welcomeEmailSentAt: { type: Date, default: null },
    phoneVerified: { type: Boolean, default: false },
    phoneVerifiedAt: { type: Date, default: null },
    tokenVersion: { type: Number, default: 0 },
    status: { type: String, enum: ['active', 'suspended'], default: 'active', index: true },
    suspendedReason: { type: String, trim: true, default: '' },
    suspendedAt: { type: Date, default: null },
    organizerApprovalStatus: {
      type: String,
      enum: ['not_applicable', 'pending', 'approved', 'rejected'],
      default: 'not_applicable',
      index: true,
    },
    organizerVerificationRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OrganizerVerificationRequest',
      default: null,
    },
    organizerRejectionReason: { type: String, trim: true, default: '' },
    mustChangePassword: { type: Boolean, default: false },
    lastLoginAt: { type: Date, default: null },
    lastLoginMethod: { type: String, trim: true, default: '' },
    resetPasswordTokenHash: { type: String, default: null, select: false },
    resetPasswordExpiresAt: { type: Date, default: null, select: false },
    isDemo: { type: Boolean, default: false },
    // Trips a traveller saved for later. Only published listings are ever shown back.
    savedTrips: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'TripPackage' }], default: [], select: false },
    favouriteDestinations: {
      type: [{
        name: { type: String, trim: true, maxlength: 120 },
        state: { type: String, trim: true, maxlength: 100, default: '' },
        country: { type: String, trim: true, maxlength: 100, default: '' },
        slug: { type: String, trim: true, default: '' },
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
        savedAt: { type: Date, default: Date.now },
      }],
      default: [],
      select: false,
    },
    recentSearches: {
      type: [{
        fromName: { type: String, trim: true, maxlength: 120, default: '' },
        toName: { type: String, trim: true, maxlength: 120, default: '' },
        searchedAt: { type: Date, default: Date.now },
      }],
      default: [],
      select: false,
    },
    recentlyViewed: { type: [recentlyViewedSchema], default: [], select: false },
    comparisonHistory: { type: [comparisonHistorySchema], default: [], select: false },
    preferences: {
      departureCity: { type: String, trim: true, default: '' },
      maxBudget: { type: Number, min: 0, default: null },
      categories: { type: [String], default: [] },
      moods: { type: [String], default: [] },
      preferredLanguage: { type: String, enum: ['en', 'hi', 'mr', 'te', 'ml', 'gu'], default: 'en' },
    },
  },
  { timestamps: true }
);

userSchema.index(
  { username: 1 },
  { unique: true, partialFilterExpression: { username: { $type: 'string' } } }
);
const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

userSchema.index({ role: 1, createdAt: -1, _id: -1 });
userSchema.index({ status: 1, createdAt: -1, _id: -1 });
userSchema.index({ phone: 1 });
attachCacheInvalidation(userSchema, 'users');

userSchema.pre('save', async function hash() {
  if (this.username === null || this.username === '') {
    this.username = undefined;
  }
  if (this.isModified('phone')) {
    const digits = String(this.phone || '').replace(/\D/g, '');
    this.phoneDigits = digits || null;
  }
  if (!this.isModified('passwordHash')) return;
  if (this.$locals?.passwordAlreadyHashed) return;
  this.passwordHash = await bcrypt.hash(this.passwordHash, 10);
});

userSchema.methods.comparePassword = function compare(candidate) {
  return bcrypt.compare(candidate, this.passwordHash);
};

userSchema.methods.toJSON = function toJSON() {
  const obj = this.toObject();
  delete obj.passwordHash;
  delete obj.resetPasswordTokenHash;
  delete obj.resetPasswordExpiresAt;
  delete obj.__v;
  return obj;
};

module.exports = mongoose.model('User', userSchema);
