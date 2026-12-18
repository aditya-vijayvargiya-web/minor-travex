const mongoose = require('mongoose');

const itineraryItemSchema = new mongoose.Schema(
  { day: Number, title: String, description: String, meals: String, stay: String },
  { _id: false }
);

const sharedTripSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    trip: { type: mongoose.Schema.Types.ObjectId, ref: 'TripPackage', required: true },
    departure: { type: mongoose.Schema.Types.ObjectId, ref: 'TripDeparture', default: null },
    contact: { type: mongoose.Schema.Types.ObjectId, ref: 'TrustedContact', default: null },
    contactSnapshot: {
      name: { type: String, required: true },
      email: { type: String, required: true },
      phone: { type: String, default: '' },
      relationship: { type: String, default: 'family' },
    },
    tripSnapshot: {
      slug: { type: String, required: true },
      title: { type: String, required: true },
      destination: { type: String, default: '' },
      pickupLocation: { type: String, default: '' },
      departureDate: { type: Date, default: null },
      returnDate: { type: Date, default: null },
      durationDays: { type: Number, default: null },
      organizerName: { type: String, default: '' },
      organizerContact: {
        email: { type: String, default: '' },
        phone: { type: String, default: '' },
      },
      accommodation: { type: String, default: '' },
      itinerary: { type: [itineraryItemSchema], default: [] },
      instructions: { type: String, default: '' },
      travellerName: { type: String, default: '' },
      travellerPhone: { type: String, default: '' },
    },
    message: { type: String, trim: true, maxlength: 500, default: '' },
    channels: { type: [String], enum: ['email', 'sms'], default: ['email'] },
    status: { type: String, enum: ['SENT', 'DELIVERED', 'FAILED'], default: 'SENT', index: true },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    failureReason: { type: String, default: '' },
  },
  { timestamps: true }
);

sharedTripSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('SharedTrip', sharedTripSchema);
