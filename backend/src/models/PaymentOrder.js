const mongoose = require('mongoose');

// Server-authoritative Razorpay Standard Checkout orders.
// Never accepts client-trusted amounts; idempotency + webhook event log enforce single capture.
const paymentOrderSchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    operator: { type: mongoose.Schema.Types.ObjectId, ref: 'Operator', required: true, index: true },
    gateway: { type: String, enum: ['razorpay'], default: 'razorpay' },
    razorpayOrderId: { type: String, required: true, unique: true, index: true },
    receipt: { type: String, required: true, trim: true, maxlength: 60 },
    amountPaise: { type: Number, required: true, min: 100 },
    amountInr: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['created', 'attempted', 'paid', 'failed', 'cancelled', 'expired'],
      default: 'created',
      index: true,
    },
    idempotencyKey: { type: String, trim: true, maxlength: 120, default: null },
    razorpayPaymentId: { type: String, trim: true, maxlength: 80, default: null },
    method: { type: String, trim: true, maxlength: 40, default: '' },
    failureCode: { type: String, trim: true, maxlength: 80, default: '' },
    failureReason: { type: String, trim: true, maxlength: 300, default: '' },
    processedWebhookIds: { type: [String], default: [] },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true }
);

paymentOrderSchema.index(
  { booking: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } },
    name: 'unique_payment_order_idempotency',
  }
);

module.exports = mongoose.model('PaymentOrder', paymentOrderSchema);
