const mongoose = require('mongoose');

const webhookEventSchema = new mongoose.Schema(
  {
    event: { type: String, required: true },
    at: { type: Date, default: Date.now },
    rawStatus: { type: String, default: '' },
  },
  { _id: false }
);

const notificationLogSchema = new mongoose.Schema(
  {
    sharedTrip: { type: mongoose.Schema.Types.ObjectId, ref: 'SharedTrip', default: null, index: true },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null, index: true },
    departure: { type: mongoose.Schema.Types.ObjectId, ref: 'TripDeparture', default: null, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    eventType: { type: String, trim: true, default: '', index: true },
    eventKey: { type: String, trim: true, default: '' },
    channel: { type: String, enum: ['email', 'sms'], required: true },
    provider: { type: String, default: 'unconfigured' },
    recipient: { type: String, required: true },
    subject: { type: String, default: '' },
    status: { type: String, enum: ['SENT', 'DELIVERED', 'FAILED', 'DEV_FALLBACK'], required: true, index: true },
    providerMessageId: { type: String, default: '', index: true },
    previewUrl: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    webhookEvents: { type: [webhookEventSchema], default: [] },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

notificationLogSchema.index({ createdAt: -1 });
notificationLogSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('NotificationLog', notificationLogSchema);
