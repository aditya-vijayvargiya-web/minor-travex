const mongoose = require('mongoose');

// PaymentRecord stores both offline payments recorded manually by the organiser (gateway: 'offline')
// and server-verified online Razorpay payments (gateway: 'razorpay', status: 'captured').
const paymentSchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    operator: { type: mongoose.Schema.Types.ObjectId, ref: 'Operator', required: true, index: true },
    amount: { type: Number, required: [true, 'Amount is required'], min: 1 },
    currency: { type: String, default: 'INR' },
    method: { type: String, enum: ['upi', 'bank_transfer', 'cash', 'card', 'netbanking', 'wallet', 'razorpay', 'other'], required: true },
    externalReference: { type: String, trim: true, maxlength: 120, default: '' },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    idempotencyKey: { type: String, trim: true, maxlength: 120, default: null },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    gateway: { type: String, enum: ['offline', 'razorpay'], default: 'offline', index: true },
    status: { type: String, enum: ['created', 'authorized', 'captured', 'failed', 'cancelled'], default: 'captured', index: true },
    razorpayOrderId: { type: String, trim: true, maxlength: 80, default: null },
    razorpayPaymentId: { type: String, trim: true, maxlength: 80, default: null },
    errorCode: { type: String, trim: true, maxlength: 80, default: '' },
    errorDescription: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { timestamps: true }
);

paymentSchema.index({ operator: 1, createdAt: -1 });

paymentSchema.index(
  { booking: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } }, name: 'unique_payment_idempotency' }
);

paymentSchema.index(
  { razorpayPaymentId: 1 },
  { unique: true, partialFilterExpression: { razorpayPaymentId: { $type: 'string', $gt: '' } }, name: 'unique_razorpay_payment_id' }
);

module.exports = mongoose.model('PaymentRecord', paymentSchema);
