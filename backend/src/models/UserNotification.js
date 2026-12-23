const mongoose = require('mongoose');

const channelDeliverySchema = new mongoose.Schema(
  {
    status: { type: String, default: 'SKIPPED' },
    recipient: { type: String, default: '' },
    verified: { type: Boolean, default: false },
    logId: { type: mongoose.Schema.Types.ObjectId, ref: 'NotificationLog', default: null },
    error: { type: String, default: '' },
  },
  { _id: false }
);

const userNotificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    eventKey: { type: String, required: true, trim: true, maxlength: 180 },
    eventType: {
      type: String,
      enum: [
        'login_alert',
        'booking_requested',
        'booking_confirmed',
        'booking_cancelled',
        'booking_rejected',
        'booking_expired',
        'trip_updated',
        'trip_completed',
      ],
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    message: { type: String, required: true, trim: true, maxlength: 2000 },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null, index: true },
    departure: { type: mongoose.Schema.Types.ObjectId, ref: 'TripDeparture', default: null, index: true },
    package: { type: mongoose.Schema.Types.ObjectId, ref: 'TripPackage', default: null },
    channels: {
      inApp: {
        status: { type: String, enum: ['DELIVERED'], default: 'DELIVERED' },
        at: { type: Date, default: Date.now },
      },
      email: { type: channelDeliverySchema, default: () => ({}) },
      sms: { type: channelDeliverySchema, default: () => ({}) },
    },
    readAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);

userNotificationSchema.index({ user: 1, eventKey: 1 }, { unique: true });
userNotificationSchema.index({ user: 1, createdAt: -1 });
userNotificationSchema.index({ user: 1, readAt: 1 });
userNotificationSchema.index({ user: 1, eventType: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model('UserNotification', userNotificationSchema);
