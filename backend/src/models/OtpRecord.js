const mongoose = require('mongoose');

const pendingRegistrationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    username: { type: String, default: null, trim: true, lowercase: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['traveler', 'operator'], default: 'traveler' },
    phone: { type: String, default: null },
    preferredLanguage: { type: String, enum: ['en', 'hi', 'mr', 'te', 'ml', 'gu'], default: 'en' },
  },
  { _id: false }
);

const otpRecordSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    email: { type: String, default: '', lowercase: true, trim: true, index: true },
    phone: { type: String, default: '', trim: true, index: true },
    purpose: {
      type: String,
      enum: ['register', 'register_phone', 'forgot_password', 'verify_email', 'email_login', 'phone_verify', 'phone_login'],
      required: true,
      index: true,
    },
    otpHash: { type: String, required: true, select: false },
    pendingRegistration: { type: pendingRegistrationSchema, default: null, select: false },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    expiresAt: { type: Date, required: true, index: true },
    lastSentAt: { type: Date, required: true, default: Date.now },
    verifiedAt: { type: Date, default: null },
    consumedAt: { type: Date, default: null },
    consumedForRegAt: { type: Date, default: null },
  },
  { timestamps: true }
);

otpRecordSchema.index({ email: 1, purpose: 1, createdAt: -1 });
otpRecordSchema.index({ phone: 1, purpose: 1, createdAt: -1 });

module.exports = mongoose.model('OtpRecord', otpRecordSchema);
