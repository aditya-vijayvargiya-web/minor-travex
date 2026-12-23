const mongoose = require('mongoose');

const pendingRegistrationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    username: { type: String, default: null, trim: true, lowercase: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['traveler', 'operator'], default: 'traveler' },
    approvalTokenHash: { type: String, default: null },
    organizerVerificationRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganizerVerificationRequest', default: null },
    phone: { type: String, default: null, trim: true },
    phoneDigits: { type: String, default: null },
    preferredLanguage: { type: String, enum: ['en', 'hi', 'mr', 'te', 'ml', 'gu'], default: 'en' },
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: Date, default: null },
    phoneVerificationRequired: { type: Boolean, default: false },
    phoneVerified: { type: Boolean, default: false },
    phoneVerifiedAt: { type: Date, default: null },
    consumedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PendingRegistration', pendingRegistrationSchema);
