const crypto = require('crypto');
const Razorpay = require('razorpay');
const { validatePaymentVerification, validateWebhookSignature } = require('razorpay/dist/utils/razorpay-utils');
const { cleanEnv } = require('../../config/sentinel');
const { runInTransaction } = require('../../config/db');
const { Booking, PaymentOrder, PaymentRecord, RefundRecord } = require('../../models');
const { badRequest, conflict, forbidden, notFoundErr } = require('../../utils/http');

let testRazorpayClient = null;
function setRazorpayClient(client) {
  testRazorpayClient = client || null;
}

const sessOpt = (session) => (session ? { session } : {});

function getRazorpayConfig(env = process.env) {
  const keyId = cleanEnv(env.RAZORPAY_KEY_ID || '');
  const keySecret = cleanEnv(env.RAZORPAY_KEY_SECRET || '');
  const webhookSecret = cleanEnv(env.RAZORPAY_WEBHOOK_SECRET || '');
  const liveExplicitlyAllowed = String(env.RAZORPAY_LIVE_ENABLED || '').toLowerCase() === 'true';

  const isLiveKey = /^rzp_live_/i.test(keyId);
  const configured = Boolean(keyId && keySecret);
  const liveBlocked = isLiveKey && !liveExplicitlyAllowed;

  if (liveBlocked) {
    return {
      configured: false,
      mode: 'live',
      keyId: '',
      keySecret,
      webhookSecret,
      liveBlocked: true,
    };
  }

  if (testRazorpayClient && env === process.env) {
    return {
      configured: true,
      mode: 'sandbox',
      keyId: keyId || 'rzp_test_mock_key',
      keySecret: keySecret || 'rzp_test_mock_secret',
      webhookSecret: webhookSecret || 'rzp_webhook_mock_secret',
      liveBlocked: false,
    };
  }

  return {
    configured,
    mode: !configured ? 'unconfigured' : (isLiveKey ? 'live' : 'sandbox'),
    keyId: configured ? keyId : '',
    keySecret,
    webhookSecret,
    liveBlocked: false,
  };
}

function razorpayStatus(env = process.env) {
  const cfg = getRazorpayConfig(env);
  return {
    configured: cfg.configured,
    mode: cfg.mode,
    keyId: cfg.configured ? cfg.keyId : null,
    onlineCheckoutReady: cfg.configured,
    webhookVerificationReady: Boolean(cfg.webhookSecret),
    liveBlocked: cfg.liveBlocked,
    routeMarketplaceActive: false,
    complianceNote: 'Razorpay Standard Checkout settles directly under RBI Payment Aggregator escrow into the registered merchant account. Multi-party Razorpay Route split payouts remain disabled until full KYB/KYC and GSTR-3B (>₹40L) approval.',
  };
}

function createSdkClient(cfg) {
  if (testRazorpayClient) return testRazorpayClient;
  if (!cfg.configured) {
    throw Object.assign(new Error('Online checkout via Razorpay is not configured on this environment'), { statusCode: 503 });
  }
  return new Razorpay({ key_id: cfg.keyId, key_secret: cfg.keySecret });
}

function normalizeRzpMethod(rawMethod) {
  const m = String(rawMethod || '').toLowerCase().trim();
  if (['upi', 'card', 'netbanking', 'wallet'].includes(m)) return m;
  if (m) return 'razorpay';
  return 'razorpay';
}

// Creates (or returns idempotent) Razorpay checkout order sized server-side from remaining balance.
async function createCheckoutOrder({ bookingId, userId, requestedAmountInr = null, idempotencyKey = '' }) {
  const cfg = getRazorpayConfig();
  const sdk = createSdkClient(cfg);

  const cleanKey = String(idempotencyKey || '').trim().slice(0, 120);
  if (cleanKey) {
    const existing = await PaymentOrder.findOne({ booking: bookingId, user: userId, idempotencyKey: cleanKey }).lean();
    if (existing) {
      return { order: existing, keyId: cfg.keyId, mode: cfg.mode, duplicate: true };
    }
  }

  const booking = await Booking.findById(bookingId).populate('package', 'title').lean();
  if (!booking) throw notFoundErr('Booking not found');
  if (String(booking.user) !== String(userId)) throw forbidden('Only the booking traveller can initiate online payment');
  if (booking.status !== 'confirmed') throw conflict('Online payment opens once the organiser confirms your booking');

  const agg = await PaymentRecord.aggregate([
    { $match: { booking: booking._id, status: { $in: ['captured', null] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  const capturedPaid = Math.max(booking.amountPaid || 0, agg[0]?.total || 0);
  const remainingInr = Math.max(0, Math.round((booking.totalAmount - capturedPaid) * 100) / 100);
  if (remainingInr < 1) throw conflict('This booking has already been paid in full');

  let amountInr = remainingInr;
  if (requestedAmountInr !== null && requestedAmountInr !== undefined) {
    const rawStr = typeof requestedAmountInr === 'string' ? requestedAmountInr.trim() : requestedAmountInr;
    const parsedReq = rawStr === '' ? NaN : Number(rawStr);
    if (!Number.isFinite(parsedReq)) {
      throw badRequest(`Payment amount must be a valid number between ₹1 and ₹${remainingInr}`);
    }
    const reqRounded = Math.round(parsedReq * 100) / 100;
    if (reqRounded < 1 || reqRounded > remainingInr) {
      throw badRequest(`Payment amount must be between ₹1 and ₹${remainingInr}`);
    }
    amountInr = reqRounded;
  }

  const amountPaise = Math.round(amountInr * 100);
  const receipt = `tvx_${booking.reference}_${Date.now().toString(36)}`.slice(0, 40);

  const rzpOrder = await sdk.orders.create({
    amount: amountPaise,
    currency: booking.currency || 'INR',
    receipt,
    notes: {
      bookingId: String(booking._id),
      reference: booking.reference,
      operatorId: String(booking.operator),
    },
  });

  if (!rzpOrder || !rzpOrder.id) {
    throw Object.assign(new Error('Razorpay order creation did not return an order ID'), { statusCode: 502 });
  }

  try {
    const orderDoc = await runInTransaction(async (session) => {
      const [created] = await PaymentOrder.create(
        [{
          booking: booking._id,
          user: userId,
          operator: booking.operator,
          gateway: 'razorpay',
          razorpayOrderId: rzpOrder.id,
          receipt,
          amountPaise,
          amountInr,
          currency: booking.currency || 'INR',
          status: 'created',
          ...(cleanKey ? { idempotencyKey: cleanKey } : {}),
        }],
        sessOpt(session)
      );
      return created;
    });
    return {
      order: orderDoc,
      keyId: cfg.keyId,
      mode: cfg.mode,
      bookingSummary: {
        reference: booking.reference,
        title: booking.package?.title || 'TraveX Trip',
      },
      duplicate: false,
    };
  } catch (err) {
    if (err?.code === 11000 && cleanKey) {
      const existing = await PaymentOrder.findOne({ booking: bookingId, user: userId, idempotencyKey: cleanKey }).lean();
      if (existing) return { order: existing, keyId: cfg.keyId, mode: cfg.mode, duplicate: true };
    }
    throw err;
  }
}

// Atomically commits a verified payment to PaymentOrder, PaymentRecord, and Booking.amountPaid.
async function recordCapturedGatewayPayment({
  orderDoc,
  paymentId,
  amountPaise,
  method = 'razorpay',
  recordedBy,
  webhookEventId = '',
  source = 'checkout_verify',
}) {
  return runInTransaction(async (session) => {
    const opt = sessOpt(session);

    // 1. Check webhook/payment duplicate BEFORE touching Booking.amountPaid.
    const existingPay = await PaymentRecord.findOne({ razorpayPaymentId: paymentId }, null, opt);
    if (existingPay) {
      if (webhookEventId) {
        await PaymentOrder.updateOne(
          { _id: orderDoc._id },
          { $set: { status: 'paid', razorpayPaymentId: paymentId, paidAt: orderDoc.paidAt || new Date() }, $addToSet: { processedWebhookIds: webhookEventId } },
          opt
        );
      }
      return { payment: existingPay, duplicate: true };
    }

    const freshOrder = await PaymentOrder.findById(orderDoc._id, null, opt);
    if (!freshOrder) throw notFoundErr('Payment order not found');
    if (webhookEventId && (freshOrder.processedWebhookIds || []).includes(webhookEventId)) {
      const linked = freshOrder.razorpayPaymentId
        ? await PaymentRecord.findOne({ razorpayPaymentId: freshOrder.razorpayPaymentId }, null, opt)
        : null;
      return { payment: linked, duplicate: true };
    }

    const paidInr = Math.round((Number(amountPaise) / 100) * 100) / 100;
    if (!Number.isFinite(paidInr) || paidInr < 1) throw badRequest('Invalid captured payment amount');

    // Enforce server-side amount integrity against authoritative order total
    if (Math.abs(Number(amountPaise) - freshOrder.amountPaise) > 1) {
      throw conflict('Captured amount does not match the authorized order amount');
    }

    const updatedBooking = await Booking.findOneAndUpdate(
      {
        _id: freshOrder.booking,
        status: 'confirmed',
        $expr: { $lte: [{ $add: [{ $ifNull: ['$amountPaid', 0] }, paidInr] }, '$totalAmount'] },
      },
      {
        $inc: { amountPaid: paidInr },
        $push: {
          history: {
            status: 'payment_captured',
            note: `Online payment of ${freshOrder.currency} ${paidInr} verified via Razorpay (${paymentId})`,
            by: recordedBy || freshOrder.user,
            at: new Date(),
          },
        },
      },
      { returnDocument: 'after', ...opt }
    );

    if (!updatedBooking) {
      throw conflict('Booking state cannot accept additional payment (check booking status or balance)');
    }

    const [payment] = await PaymentRecord.create(
      [{
        booking: freshOrder.booking,
        operator: freshOrder.operator,
        amount: paidInr,
        currency: freshOrder.currency || 'INR',
        method: normalizeRzpMethod(method),
        externalReference: paymentId,
        note: `Verified Razorpay payment (${source})`,
        recordedBy: recordedBy || freshOrder.user,
        gateway: 'razorpay',
        status: 'captured',
        razorpayOrderId: freshOrder.razorpayOrderId,
        razorpayPaymentId: paymentId,
      }],
      opt
    );

    await PaymentOrder.updateOne(
      { _id: freshOrder._id },
      {
        $set: {
          status: 'paid',
          razorpayPaymentId: paymentId,
          method: normalizeRzpMethod(method),
          paidAt: freshOrder.paidAt || new Date(),
        },
        ...(webhookEventId ? { $addToSet: { processedWebhookIds: webhookEventId } } : {}),
      },
      opt
    );

    return { payment, booking: updatedBooking, duplicate: false };
  });
}

// Verifies Checkout callback HMAC-SHA256 signature on server before syncing captured payment.
async function verifyCheckoutPayment({ bookingId, userId, orderId, paymentId, signature }) {
  if (!orderId || !paymentId || !signature) {
    throw badRequest('razorpay_order_id, razorpay_payment_id, and razorpay_signature are required');
  }
  const cfg = getRazorpayConfig();
  if (!cfg.configured) {
    throw Object.assign(new Error('Online checkout via Razorpay is not configured on this environment'), { statusCode: 503 });
  }

  const orderDoc = await PaymentOrder.findOne({ booking: bookingId, user: userId, razorpayOrderId: String(orderId) });
  if (!orderDoc) throw notFoundErr('Payment order not found for this booking');

  const sigOk = validatePaymentVerification(
    { order_id: String(orderId), payment_id: String(paymentId) },
    String(signature),
    cfg.keySecret
  );
  if (!sigOk) {
    throw badRequest('Invalid Razorpay payment signature');
  }

  if (orderDoc.status === 'paid' && orderDoc.razorpayPaymentId === String(paymentId)) {
    const existing = await PaymentRecord.findOne({ razorpayPaymentId: String(paymentId) }).lean();
    if (existing) return { payment: existing, order: orderDoc, duplicate: true };
  }

  const sdk = createSdkClient(cfg);
  let rzpPayment = null;
  try {
    if (typeof sdk.payments?.fetch === 'function') {
      rzpPayment = await sdk.payments.fetch(String(paymentId));
    }
  } catch {
    // Allow fallback to verified order amount if upstream fetch transiently fails after valid HMAC proof,
    // except when upstream explicitly confirms failed/refunded status.
    rzpPayment = null;
  }

  if (rzpPayment) {
    if (rzpPayment.order_id && String(rzpPayment.order_id) !== String(orderId)) {
      throw badRequest('Payment does not belong to this Razorpay order');
    }
    if (rzpPayment.status === 'failed') {
      await markOrderAttemptStatus({
        bookingId,
        userId,
        orderId,
        status: 'failed',
        errorCode: rzpPayment.error_code || '',
        errorDescription: rzpPayment.error_description || 'Payment failed at gateway',
      });
      throw conflict(rzpPayment.error_description || 'Payment failed at gateway');
    }
    if (rzpPayment.status && !['captured', 'authorized'].includes(rzpPayment.status)) {
      throw conflict(`Payment is currently ${rzpPayment.status}`);
    }
  }

  try {
    const result = await recordCapturedGatewayPayment({
      orderDoc,
      paymentId: String(paymentId),
      amountPaise: rzpPayment?.amount ?? orderDoc.amountPaise,
      method: rzpPayment?.method || 'razorpay',
      recordedBy: userId,
      source: 'checkout_verify',
    });
    const updatedOrder = await PaymentOrder.findById(orderDoc._id).lean();
    return { ...result, order: updatedOrder };
  } catch (err) {
    if (err?.code === 11000) {
      const existing = await PaymentRecord.findOne({ razorpayPaymentId: String(paymentId) }).lean();
      if (existing) return { payment: existing, order: await PaymentOrder.findById(orderDoc._id).lean(), duplicate: true };
    }
    throw err;
  }
}

async function markOrderAttemptStatus({ bookingId, userId, orderId, status, errorCode = '', errorDescription = '' }) {
  if (!['failed', 'cancelled', 'attempted'].includes(status)) {
    throw badRequest('Invalid order state transition');
  }
  const updated = await PaymentOrder.findOneAndUpdate(
    { booking: bookingId, user: userId, razorpayOrderId: String(orderId), status: { $nin: ['paid'] } },
    {
      $set: {
        status,
        failureCode: String(errorCode || '').slice(0, 80),
        failureReason: String(errorDescription || '').slice(0, 300),
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    const existing = await PaymentOrder.findOne({ booking: bookingId, user: userId, razorpayOrderId: String(orderId) }).lean();
    if (!existing) throw notFoundErr('Payment order not found');
    return existing;
  }
  return updated;
}

// Processes verified raw-body webhooks from Razorpay idempotently.
async function processRazorpayWebhook({ rawBody, signature, eventId = '', env = process.env }) {
  const cfg = getRazorpayConfig(env);
  if (!cfg.webhookSecret) {
    throw Object.assign(new Error('Razorpay webhook secret is not configured'), { statusCode: 401 });
  }

  const rawStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const sigStr = String(signature || '');
  if (!rawStr || !sigStr || !validateWebhookSignature(rawStr, sigStr, cfg.webhookSecret)) {
    throw Object.assign(new Error('Invalid Razorpay webhook signature'), { statusCode: 401 });
  }

  let payload;
  try {
    payload = JSON.parse(rawStr);
  } catch {
    throw badRequest('Invalid webhook JSON payload');
  }

  const eventName = String(payload?.event || '').trim();
  const paymentEntity = payload?.payload?.payment?.entity || null;
  const orderEntity = payload?.payload?.order?.entity || null;
  const refundEntity = payload?.payload?.refund?.entity || null;
  const entityId = paymentEntity?.id || refundEntity?.id || orderEntity?.id || '';
  const dedupeEventId = String(eventId || `${eventName}:${entityId}`).slice(0, 120);

  if (eventName === 'payment.captured' || eventName === 'order.paid') {
    const rzpOrderId = paymentEntity?.order_id || orderEntity?.id;
    const rzpPaymentId = paymentEntity?.id;
    if (!rzpOrderId || !rzpPaymentId) {
      return { handled: false, event: eventName, reason: 'missing_order_or_payment_id' };
    }
    const orderDoc = await PaymentOrder.findOne({ razorpayOrderId: rzpOrderId });
    if (!orderDoc) return { handled: false, event: eventName, reason: 'order_not_found' };

    if ((orderDoc.processedWebhookIds || []).includes(dedupeEventId)) {
      return { handled: true, duplicate: true, event: eventName, orderId: rzpOrderId };
    }

    const res = await recordCapturedGatewayPayment({
      orderDoc,
      paymentId: rzpPaymentId,
      amountPaise: paymentEntity?.amount ?? orderDoc.amountPaise,
      method: paymentEntity?.method || 'razorpay',
      recordedBy: orderDoc.user,
      webhookEventId: dedupeEventId,
      source: `webhook:${eventName}`,
    });
    return { handled: true, duplicate: res.duplicate, event: eventName, orderId: rzpOrderId, paymentId: rzpPaymentId };
  }

  if (eventName === 'payment.failed') {
    const rzpOrderId = paymentEntity?.order_id;
    if (!rzpOrderId) return { handled: false, event: eventName, reason: 'missing_order_id' };
    const orderDoc = await PaymentOrder.findOne({ razorpayOrderId: rzpOrderId });
    if (!orderDoc) return { handled: false, event: eventName, reason: 'order_not_found' };
    if ((orderDoc.processedWebhookIds || []).includes(dedupeEventId) || orderDoc.status === 'paid') {
      return { handled: true, duplicate: true, event: eventName, orderId: rzpOrderId };
    }

    await PaymentOrder.updateOne(
      { _id: orderDoc._id, status: { $ne: 'paid' } },
      {
        $set: {
          status: 'failed',
          failureCode: String(paymentEntity?.error_code || '').slice(0, 80),
          failureReason: String(paymentEntity?.error_description || 'Payment failed').slice(0, 300),
        },
        $addToSet: { processedWebhookIds: dedupeEventId },
      }
    );
    return { handled: true, duplicate: false, event: eventName, orderId: rzpOrderId };
  }

  if (eventName === 'refund.processed' || eventName === 'refund.failed') {
    const rzpRefundId = refundEntity?.id;
    const rzpPaymentId = refundEntity?.payment_id;
    if (!rzpRefundId && !rzpPaymentId) return { handled: false, event: eventName, reason: 'missing_refund_ref' };

    const refundDoc = await RefundRecord.findOne({
      $or: [
        ...(rzpRefundId ? [{ razorpayRefundId: rzpRefundId }] : []),
        ...(rzpPaymentId ? [{ razorpayPaymentId: rzpPaymentId }] : []),
      ],
    });
    if (!refundDoc) return { handled: false, event: eventName, reason: 'refund_not_found' };

    const nextStatus = eventName === 'refund.processed' ? 'processed' : 'failed';
    if (refundDoc.status === 'processed') {
      return { handled: true, duplicate: true, event: eventName, refundId: refundDoc._id };
    }

    await runInTransaction(async (session) => {
      const opt = sessOpt(session);
      await RefundRecord.updateOne(
        { _id: refundDoc._id, status: { $ne: 'processed' } },
        {
          $set: {
            status: nextStatus,
            razorpayRefundId: rzpRefundId || refundDoc.razorpayRefundId,
            ...(nextStatus === 'processed' ? { processedAt: new Date(), failureReason: '' } : { failureReason: String(refundEntity?.status_details?.error || 'Gateway refund failed').slice(0, 300) }),
          },
        },
        opt
      );
      await Booking.updateOne(
        { _id: refundDoc.booking },
        {
          $push: {
            history: {
              status: nextStatus === 'processed' ? 'refund_processed' : 'refund_failed',
              note: nextStatus === 'processed'
                ? `Razorpay refund ${rzpRefundId || ''} settled (${refundDoc.currency} ${refundDoc.amount})`
                : `Razorpay refund ${rzpRefundId || ''} failed`,
              at: new Date(),
            },
          },
        },
        opt
      );
    });
    return { handled: true, duplicate: false, event: eventName, refundId: refundDoc._id, status: nextStatus };
  }

  return { handled: false, event: eventName || 'unknown', ignored: true };
}

// Initiates a Razorpay gateway refund for a booking paid via Razorpay.
async function initiateRazorpayRefund({ bookingId, refundId, operatorId, userId, note = '' }) {
  const cfg = getRazorpayConfig();
  const sdk = createSdkClient(cfg);

  const refundDoc = await RefundRecord.findOne({ _id: refundId, booking: bookingId, operator: operatorId });
  if (!refundDoc) throw notFoundErr('Refund record not found');
  if (refundDoc.status === 'processed') return { refund: refundDoc, duplicate: true };
  if (refundDoc.status !== 'requested' && refundDoc.status !== 'failed') {
    throw conflict(`Refund is already ${refundDoc.status.replace('_', ' ')}`);
  }

  const paidPayment = await PaymentRecord.findOne({
    booking: bookingId,
    gateway: 'razorpay',
    status: 'captured',
    razorpayPaymentId: { $ne: null },
  }).sort({ createdAt: -1 }).lean();

  if (!paidPayment?.razorpayPaymentId) {
    throw conflict('No captured Razorpay payment found for this booking; record an offline refund instead');
  }

  const amountPaise = Math.round(refundDoc.amount * 100);
  const idemKey = crypto.createHash('sha256').update(`refund:${refundDoc._id}:${paidPayment.razorpayPaymentId}`).digest('hex').slice(0, 32);

  const rzpRefund = await sdk.payments.refund(
    paidPayment.razorpayPaymentId,
    {
      amount: amountPaise,
      speed: 'normal',
      notes: {
        bookingId: String(bookingId),
        refundRecordId: String(refundDoc._id),
        ...(note ? { note: String(note).slice(0, 120) } : {}),
      },
    },
    { 'X-Refund-Idempotency': idemKey }
  );

  const finalStatus = rzpRefund?.status === 'processed' ? 'processed' : 'requested';
  const now = new Date();

  const updated = await runInTransaction(async (session) => {
    const opt = sessOpt(session);
    const saved = await RefundRecord.findOneAndUpdate(
      { _id: refundDoc._id, status: { $ne: 'processed' } },
      {
        $set: {
          gateway: 'razorpay',
          method: 'razorpay',
          status: finalStatus,
          razorpayPaymentId: paidPayment.razorpayPaymentId,
          razorpayRefundId: rzpRefund?.id || null,
          externalReference: rzpRefund?.id || '',
          note: String(note || refundDoc.note || '').trim().slice(0, 500),
          acknowledgedBy: userId,
          acknowledgedAt: now,
          ...(finalStatus === 'processed' ? { processedAt: now } : {}),
        },
      },
      { returnDocument: 'after', ...opt }
    );
    await Booking.updateOne(
      { _id: bookingId },
      {
        $push: {
          history: {
            status: finalStatus === 'processed' ? 'refund_processed' : 'refund_initiated',
            note: `Razorpay refund ${rzpRefund?.id || ''} (${finalStatus}) for ${refundDoc.currency} ${refundDoc.amount}`,
            by: userId,
            at: now,
          },
        },
      },
      opt
    );
    return saved;
  });

  return { refund: updated, duplicate: false };
}

module.exports = {
  getRazorpayConfig,
  razorpayStatus,
  setRazorpayClient,
  createCheckoutOrder,
  verifyCheckoutPayment,
  markOrderAttemptStatus,
  processRazorpayWebhook,
  initiateRazorpayRefund,
};
