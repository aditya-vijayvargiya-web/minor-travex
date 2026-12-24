const mongoose = require('mongoose');
const { isEmail, PHONE_MAX_LENGTH, EMERGENCY_CONTACT_MAX_LENGTH } = require('../utils/text');

// Traveler is stored as a subdocument: a traveller only exists in the context of one booking.
const travelerSchema = new mongoose.Schema({
  fullName: { type: String, required: [true, 'Traveller name is required'], trim: true, minlength: 2, maxlength: 100 },
  age: { type: Number, min: 0, max: 100, required: [true, 'Traveller age is required'], validate: [Number.isInteger, 'Traveller age must be a whole number'] },
  gender: { type: String, enum: ['female', 'male', 'other', 'prefer_not'], default: 'prefer_not' },
  phone: { type: String, trim: true, default: '', maxlength: [PHONE_MAX_LENGTH, 'Traveller phone is too long'] },
  email: {
    type: String,
    trim: true,
    lowercase: true,
    default: '',
    maxlength: [254, 'Traveller email is too long'],
    validate: [(v) => !v || isEmail(v), 'Traveller email looks invalid'],
  },
  idType: { type: String, trim: true, default: '' },
  emergencyContact: { type: String, trim: true, default: '', maxlength: [EMERGENCY_CONTACT_MAX_LENGTH, 'Emergency contact is too long'] },
});

const historySchema = new mongoose.Schema(
  { status: String, note: String, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now } },
  { _id: false }
);

const bookingSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    operator: { type: mongoose.Schema.Types.ObjectId, ref: 'Operator', required: true, index: true },
    package: { type: mongoose.Schema.Types.ObjectId, ref: 'TripPackage', required: true },
    departure: { type: mongoose.Schema.Types.ObjectId, ref: 'TripDeparture', required: true, index: true },
    seats: { type: Number, required: true, min: 1, max: 20, validate: [Number.isInteger, 'Seats must be a whole number'] },
    pricePerSeat: { type: Number, required: true, min: [0, 'Price per seat cannot be negative'], validate: [Number.isFinite, 'Price per seat must be finite'] },
    totalAmount: { type: Number, required: true, min: [0, 'Total amount cannot be negative'], validate: [Number.isFinite, 'Total amount must be finite'] },
    currency: { type: String, default: 'INR', uppercase: true, trim: true, maxlength: 8 },
    travelers: { type: [travelerSchema], validate: [(v) => v.length > 0, 'At least one traveller is required'] },
    contact: {
      name: { type: String, trim: true, required: true, minlength: 2, maxlength: 100 },
      email: { type: String, trim: true, lowercase: true, required: true, maxlength: 254, validate: [isEmail, 'Contact email looks invalid'] },
      phone: { type: String, trim: true, required: true, maxlength: 30 },
    },
    specialRequests: { type: String, trim: true, maxlength: 1000, default: '' },
    // requested → confirmed | rejected | expired ; requested|confirmed → cancelled
    status: { type: String, enum: ['requested', 'confirmed', 'rejected', 'cancelled', 'expired'], default: 'requested', index: true },
    expiresAt: { type: Date, default: null, index: true },
    amountPaid: { type: Number, default: 0, min: 0 },
    idempotencyKey: { type: String, trim: true, maxlength: 120, default: null },
    operatorNote: { type: String, default: '' },
    history: [historySchema],
  },
  { timestamps: true }
);

bookingSchema.pre('validate', function validateBookingInvariants() {
  if (this.isNew && Array.isArray(this.travelers) && this.seats && this.travelers.length !== this.seats) {
    this.invalidate('travelers', `Provide details for all ${this.seats} traveller${this.seats > 1 ? 's' : ''}`);
  }
  if (Number.isFinite(this.amountPaid) && Number.isFinite(this.totalAmount) && this.amountPaid > this.totalAmount + 0.01) {
    this.invalidate('amountPaid', 'Paid amount cannot exceed total booking amount');
  }
});

bookingSchema.index({ status: 1, expiresAt: 1 });
bookingSchema.index({ package: 1, status: 1 });
bookingSchema.index({ operator: 1, status: 1, createdAt: -1, _id: -1 });
bookingSchema.index({ operator: 1, createdAt: -1, _id: -1 });
bookingSchema.index({ user: 1, createdAt: -1, _id: -1 });
bookingSchema.index({ departure: 1, status: 1 });
bookingSchema.index({ status: 1, createdAt: -1, _id: -1 });
bookingSchema.index(
  { user: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } }, name: 'unique_booking_idempotency' }
);

// One open request per traveller per departure. This unique partial index is what makes the cap
// race-free: of two concurrent requests, the database lets only one insert through.
const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

bookingSchema.index(
  { user: 1, departure: 1 },
  { unique: true, partialFilterExpression: { status: 'requested' }, name: 'one_open_request_per_user_departure' }
);
attachCacheInvalidation(bookingSchema, 'bookings');

module.exports = mongoose.model('Booking', bookingSchema);
