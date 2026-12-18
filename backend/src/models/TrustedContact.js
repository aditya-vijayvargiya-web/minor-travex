const mongoose = require('mongoose');
const { PHONE_MAX_LENGTH } = require('../utils/text');

const RELATIONSHIPS = ['family', 'friend', 'partner', 'colleague', 'emergency', 'other'];

const trustedContactSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: [true, 'Contact name is required'], trim: true, minlength: 2, maxlength: 100 },
    email: {
      type: String, required: [true, 'Contact email is required'], lowercase: true, trim: true,
      maxlength: [254, 'Email is too long'],
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please enter a valid email address'],
    },
    phone: { type: String, trim: true, default: '', maxlength: [PHONE_MAX_LENGTH, 'Phone number is too long'] },
    relationship: { type: String, enum: RELATIONSHIPS, default: 'family' },
    notes: { type: String, trim: true, maxlength: 300, default: '' },
    isPrimary: { type: Boolean, default: false },
  },
  { timestamps: true }
);

trustedContactSchema.index({ user: 1, email: 1 }, { unique: true, name: 'unique_contact_email_per_user' });

trustedContactSchema.statics.RELATIONSHIPS = RELATIONSHIPS;

module.exports = mongoose.model('TrustedContact', trustedContactSchema);
