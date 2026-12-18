const mongoose = require('mongoose');

// Refund/reversal accountability trail when a confirmed paid booking is declined or cancelled.
// Supports both offline organizer acknowledgment ('acknowledged_offline') and Razorpay online
// refunds ('requested' -> 'processed' | 'failed') without claiming marketplace escrow.
const refundSchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    operator: { type: mongoose.Schema.Types.ObjectId, ref: 'Operator', required: true, index: true },
    amount: { type: Number, required: [true, 'Refund amount is required'], min: 1 },
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['requested', 'acknowledged_offline', 'processed', 'failed', 'cancelled'],
      default: 'requested',
      index: true,
    },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    method: { type: String, enum: ['upi', 'bank_transfer', 'cash', 'card', 'netbanking', 'wallet', 'razorpay', 'other', ''], default: '' },
    externalReference: { type: String, trim: true, maxlength: 120, default: '' },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    requestedAt: { type: Date, default: Date.now },
    acknowledgedAt: { type: Date, default: null },
    processedAt: { type: Date, default: null },
    gateway: { type: String, enum: ['offline', 'razorpay'], default: 'offline' },
    razorpayPaymentId: { type: String, trim: true, maxlength: 80, default: null },
    razorpayRefundId: { type: String, trim: true, maxlength: 80, default: null },
    failureReason: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { timestamps: true }
);

// Prevent duplicate active refund records for the same terminated booking.
refundSchema.index(
  { booking: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['requested', 'acknowledged_offline', 'processed'] } },
    name: 'unique_active_refund_per_booking',
  }
);

refundSchema.index(
  { razorpayRefundId: 1 },
  {
    unique: true,
    partialFilterExpression: { razorpayRefundId: { $type: 'string', $gt: '' } },
    name: 'unique_razorpay_refund_id',
  }
);

module.exports = mongoose.model('RefundRecord', refundSchema);
