const mongoose = require('mongoose');

const departureSchema = new mongoose.Schema(
  {
    package: { type: mongoose.Schema.Types.ObjectId, ref: 'TripPackage', required: true, index: true },
    operator: { type: mongoose.Schema.Types.ObjectId, ref: 'Operator', required: true, index: true },
    startDate: { type: Date, required: [true, 'Departure date is required'], index: true },
    endDate: { type: Date, required: [true, 'Return date is required'] },
    price: { type: Number, required: [true, 'Price is required'], min: [0, 'Price cannot be negative'], validate: [Number.isFinite, 'Price must be a valid number'] },
    totalCapacity: { type: Number, required: [true, 'Capacity is required'], min: 1, max: 500, validate: [Number.isInteger, 'Capacity must be a whole number'] },
    // Seats not held by a requested or confirmed booking. Changed only through services/seats.js.
    seatsAvailable: { type: Number, required: true, min: 0, validate: [Number.isInteger, 'Available seats must be a whole number'] },
    // Seats on confirmed bookings. Kept in step by the booking status transitions
    // (confirm +, cancel/reject of a confirmed booking −) and recomputable from bookings
    // (migrations/v0_1.js). Invariant: confirmedSeats <= totalCapacity - seatsAvailable.
    confirmedSeats: { type: Number, default: 0, min: 0 },
    bookingDeadline: { type: Date, default: null },
    pickupPoint: { type: String, trim: true, default: '' },
    reportingTime: { type: String, trim: true, default: '' },
    driverName: { type: String, trim: true, maxlength: 100, default: '' },
    driverPhone: { type: String, trim: true, maxlength: 30, default: '' },
    vehicleModel: { type: String, trim: true, maxlength: 120, default: '' },
    vehicleNumber: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
    completedAt: { type: Date, default: null },
    status: { type: String, enum: ['open', 'closed', 'cancelled', 'completed'], default: 'open' },
  },
  { timestamps: true }
);

departureSchema.pre('validate', function validateDepartureInvariants() {
  if (this.startDate && this.endDate && this.endDate < this.startDate) {
    this.invalidate('endDate', 'Return date cannot be earlier than departure date');
  }
  if (this.bookingDeadline && this.startDate && this.bookingDeadline > this.startDate) {
    this.invalidate('bookingDeadline', 'Booking deadline must be on or before departure date');
  }
  if (this.seatsAvailable != null && this.totalCapacity != null && this.seatsAvailable > this.totalCapacity) {
    this.invalidate('seatsAvailable', 'Available seats cannot exceed total capacity');
  }
});

departureSchema.index({ package: 1, status: 1, startDate: 1 });
departureSchema.index({ package: 1, startDate: 1, endDate: 1, status: 1 });
departureSchema.index({ package: 1, status: 1, startDate: 1, seatsAvailable: 1, price: 1 });
departureSchema.index({ operator: 1, status: 1, startDate: 1 });
departureSchema.index({ status: 1, endDate: 1 });
departureSchema.index({ status: 1, startDate: 1, seatsAvailable: 1 });
departureSchema.index({ status: 1, seatsAvailable: 1, startDate: 1, package: 1, price: 1 });

departureSchema.virtual('isBookable').get(function isBookable() {
  const now = new Date();
  const deadline = this.bookingDeadline || this.startDate;
  return this.status === 'open' && this.seatsAvailable > 0 && deadline >= now && this.startDate >= now;
});

const { attachCacheInvalidation } = require('../services/cache/invalidationHub');

departureSchema.set('toJSON', { virtuals: true });
departureSchema.set('toObject', { virtuals: true });
attachCacheInvalidation(departureSchema, 'departures');

module.exports = mongoose.model('TripDeparture', departureSchema);
