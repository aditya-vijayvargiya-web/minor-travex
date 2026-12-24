const { Booking, PaymentRecord, RefundRecord } = require('../models');
const { runInTransaction } = require('../config/db');
const { releaseSeats } = require('./seats');
const { emitBookingLifecycleEvent } = require('./notifications/dispatcher');
const { badRequest, conflict, notFoundErr } = require('../utils/http');
const { msg } = require('../locales/messages');
const { invalidatePrefix, delCache } = require('./cache');
const { onInvalidate } = require('./cache/invalidationHub');

let earliestPendingExpiryMs = 0;
let lastGlobalSweepAt = 0;
onInvalidate('bookings', () => {
  earliestPendingExpiryMs = 0;
  lastGlobalSweepAt = 0;
});

const PAYMENT_METHODS = ['upi', 'bank_transfer', 'cash', 'card', 'other'];
const sessOpt = (session) => (session ? { session } : {});

function resolveHoldTtlMs(env = process.env) {
  const hours = Number(env.BOOKING_HOLD_TTL_HOURS);
  const effectiveHours = Number.isFinite(hours) && hours > 0 ? hours : 48;
  return effectiveHours * 60 * 60 * 1000;
}

function computeBookingExpiresAt(departureStartDate, now = new Date(), env = process.env) {
  const ttlMs = resolveHoldTtlMs(env);
  const defaultExpiry = now.getTime() + ttlMs;
  const depStart = departureStartDate ? new Date(departureStartDate).getTime() : NaN;
  const targetMs = Number.isFinite(depStart) ? Math.min(defaultExpiry, depStart) : defaultExpiry;
  return new Date(Math.max(now.getTime() + 1000, targetMs));
}

// Atomically transitions expired 'requested' bookings to 'expired' and releases their held seats
// exactly once. Safe under concurrent sweeps, confirmations, or cancellations.
async function expireStaleBookings({ departureId, bookingId, userId, maxAgeMs = 0, force = false, now = new Date() } = {}) {
  const isScoped = Boolean(departureId || bookingId || userId);
  const nowMs = now.getTime();
  if (!isScoped && !force) {
    if (maxAgeMs > 0 && lastGlobalSweepAt > 0 && (nowMs - lastGlobalSweepAt) < maxAgeMs) {
      return 0;
    }
    if (earliestPendingExpiryMs > nowMs) {
      lastGlobalSweepAt = nowMs;
      return 0;
    }
  }

  const query = {
    status: 'requested',
    expiresAt: { $ne: null, $lte: now },
  };
  if (departureId) query.departure = departureId;
  if (bookingId) query._id = bookingId;
  if (userId) query.user = userId;

  const candidates = await Booking.find(query, '_id departure seats').limit(200).lean();
  let expiredCount = 0;

  for (const c of candidates) {
    try {
      // eslint-disable-next-line no-await-in-loop -- sequential transactional expiry per booking
      const expired = await runInTransaction(async (session) => {
        const before = await Booking.findOneAndUpdate(
          { _id: c._id, status: 'requested', expiresAt: { $ne: null, $lte: now } },
          {
            $set: { status: 'expired' },
            $push: { history: { status: 'expired', note: 'Booking request expired after hold window elapsed', at: now } },
          },
          { returnDocument: 'before', ...sessOpt(session) }
        );
        if (!before) return false;
        await releaseSeats(before.departure, before.seats, { session });
        return true;
      });
      if (expired) {
        expiredCount += 1;
        emitBookingLifecycleEvent({
          bookingId: c._id,
          kind: 'booking_expired',
          reason: 'Booking request expired after hold window elapsed',
        });
      }
    } catch {
      // Never abort caller endpoints when a single hold expiry encounters transient contention
    }
  }
  if (!isScoped) {
    lastGlobalSweepAt = nowMs;
    const nextPending = await Booking.findOne(
      { status: 'requested', expiresAt: { $ne: null } },
      'expiresAt',
    ).sort({ expiresAt: 1 }).lean().catch(() => null);
    earliestPendingExpiryMs = nextPending?.expiresAt ? new Date(nextPending.expiresAt).getTime() : Infinity;
  }
  if (expiredCount > 0) {
    delCache('trips:opt_snapshot').catch(() => {});
    invalidatePrefix('trips:list:').catch(() => {});
    invalidatePrefix('trips:slug:').catch(() => {});
  }
  return expiredCount;
}

async function syncBookingAmountPaid(bookingId, { session = null } = {}) {
  const match = { booking: bookingId, status: { $in: ['captured', null] } };
  const agg = session
    ? await PaymentRecord.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: '$amount' } } }]).session(session)
    : await PaymentRecord.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
  const total = Math.round((agg[0]?.total || 0) * 100) / 100;
  await Booking.updateOne({ _id: bookingId }, { $set: { amountPaid: total } }, sessOpt(session));
  return total;
}

// Atomically records an offline payment against a confirmed booking, preventing read-then-write
// races and duplicate submissions when an idempotencyKey is provided.
async function recordOfflinePayment({ bookingId, operatorId, userId, amount, method, externalReference = '', note = '', idempotencyKey = '', gateway = 'offline', session: outerSession = null, lang = 'en' }) {
  const rawStr = typeof amount === 'string' ? amount.trim() : amount;
  const parsedAmount = rawStr === '' || rawStr == null ? NaN : Number(rawStr);
  const numAmount = Math.round(parsedAmount * 100) / 100;
  if (!Number.isFinite(numAmount) || numAmount < 1) throw badRequest(msg(lang, 'bookings.validOfflineAmount'));
  if (!PAYMENT_METHODS.includes(method)) throw badRequest(msg(lang, 'bookings.validPaymentMethod'));

  const cleanKey = String(idempotencyKey || '').trim().slice(0, 120);
  const cleanRef = String(externalReference || '').trim().slice(0, 120);
  const cleanNote = String(note || '').trim().slice(0, 500);

  if (cleanKey) {
    const existing = await PaymentRecord.findOne({ booking: bookingId, operator: operatorId, idempotencyKey: cleanKey }, null, sessOpt(outerSession));
    if (existing) return { payment: existing, duplicate: true };
  }

  try {
    return await runInTransaction(async (session) => {
      if (cleanKey) {
        const dup = await PaymentRecord.findOne({ booking: bookingId, operator: operatorId, idempotencyKey: cleanKey }, null, sessOpt(session));
        if (dup) return { payment: dup, duplicate: true };
      }

      // Ensure legacy bookings created before `amountPaid` existed have an accurate baseline before atomic increment.
      const current = await Booking.findOne({ _id: bookingId, operator: operatorId }, 'status totalAmount amountPaid currency', sessOpt(session)).lean();
      if (!current) throw notFoundErr(msg(lang, 'bookings.notFound'));
      if (current.status !== 'confirmed') throw conflict(msg(lang, 'bookings.paymentsConfirmedOnly'));
      if (!current.amountPaid) {
        await syncBookingAmountPaid(current._id, { session });
      }

      const reserved = await Booking.findOneAndUpdate(
        {
          _id: bookingId,
          operator: operatorId,
          status: 'confirmed',
          $expr: { $lte: [{ $add: [{ $ifNull: ['$amountPaid', 0] }, numAmount] }, { $add: ['$totalAmount', 0.005] }] },
        },
        { $inc: { amountPaid: numAmount } },
        { returnDocument: 'after', ...sessOpt(session) }
      );

      if (!reserved) {
        const fresh = await Booking.findOne({ _id: bookingId, operator: operatorId }, null, sessOpt(session)).lean();
        if (!fresh) throw notFoundErr(msg(lang, 'bookings.notFound'));
        if (fresh.status !== 'confirmed') throw conflict(msg(lang, 'bookings.paymentsConfirmedOnly'));
        throw badRequest(msg(lang, 'bookings.exceedsTotal'));
      }

      try {
        const [payment] = await PaymentRecord.create(
          [{
            booking: bookingId,
            operator: operatorId,
            amount: numAmount,
            currency: reserved.currency || 'INR',
            method,
            externalReference: cleanRef,
            note: cleanNote,
            gateway,
            ...(cleanKey ? { idempotencyKey: cleanKey } : {}),
            recordedBy: userId,
          }],
          sessOpt(session)
        );
        return { payment, duplicate: false };
      } catch (err) {
        if (!session) {
          await Booking.updateOne(
            { _id: bookingId },
            [{ $set: { amountPaid: { $max: [0, { $subtract: [{ $ifNull: ['$amountPaid', 0] }, numAmount] }] } } }],
            { updatePipeline: true }
          );
        }
        throw err;
      }
    }, { session: outerSession });
  } catch (err) {
    if (err?.code === 11000 && cleanKey) {
      const existing = await PaymentRecord.findOne({ booking: bookingId, operator: operatorId, idempotencyKey: cleanKey });
      if (existing) return { payment: existing, duplicate: true };
    }
    throw err;
  }
}

// Creates a 'requested' refund record when a confirmed booking with recorded payments
// is declined or cancelled. Preserves all PaymentRecord entries and prevents duplicate refunds.
async function ensureRefundForPaidBooking({ booking, reason, requestedBy, session: outerSession = null }) {
  return runInTransaction(async (session) => {
    const opt = sessOpt(session);
    const pipeline = [
      { $match: { booking: booking._id, status: { $in: ['captured', null] } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ];
    const agg = session
      ? await PaymentRecord.aggregate(pipeline).session(session)
      : await PaymentRecord.aggregate(pipeline);
    const paidTotal = agg[0]?.total || 0;
    if (paidTotal <= 0) return null;

    const existing = await RefundRecord.findOne(
      { booking: booking._id, status: { $in: ['requested', 'acknowledged_offline', 'processed'] } },
      null,
      opt
    );
    if (existing) return existing;

    const rzpPay = await PaymentRecord.findOne(
      { booking: booking._id, gateway: 'razorpay', status: { $in: ['captured', null] }, razorpayPaymentId: { $ne: null } },
      'razorpayPaymentId',
      opt
    ).lean();

    try {
      const [refund] = await RefundRecord.create(
        [{
          booking: booking._id,
          operator: booking.operator?._id || booking.operator,
          amount: paidTotal,
          currency: booking.currency || 'INR',
          status: 'requested',
          gateway: rzpPay ? 'razorpay' : 'offline',
          ...(rzpPay ? { razorpayPaymentId: rzpPay.razorpayPaymentId } : {}),
          reason: String(reason || 'Booking terminated after payment was recorded').trim().slice(0, 500),
          requestedBy,
          requestedAt: new Date(),
        }],
        opt
      );
      return refund;
    } catch (err) {
      if (err?.code === 11000 && !session) {
        return RefundRecord.findOne({ booking: booking._id, status: { $in: ['requested', 'acknowledged_offline', 'processed'] } });
      }
      throw err;
    }
  }, { session: outerSession });
}

async function acknowledgeOfflineRefund({ bookingId, refundId, operatorId, userId, method, externalReference = '', note = '', session: outerSession = null, lang = 'en' }) {
  if (!PAYMENT_METHODS.includes(method)) throw badRequest(msg(lang, 'bookings.refundMethodRequired'));
  const cleanRef = String(externalReference || '').trim().slice(0, 120);
  const cleanNote = String(note || '').trim().slice(0, 500);

  return runInTransaction(async (session) => {
    const now = new Date();
    const updated = await RefundRecord.findOneAndUpdate(
      { _id: refundId, booking: bookingId, operator: operatorId, status: 'requested' },
      {
        $set: {
          status: 'acknowledged_offline',
          method,
          externalReference: cleanRef,
          note: cleanNote,
          acknowledgedBy: userId,
          acknowledgedAt: now,
        },
      },
      { returnDocument: 'after', ...sessOpt(session) }
    );

    if (!updated) {
      const existing = await RefundRecord.findOne({ _id: refundId, booking: bookingId, operator: operatorId }, null, sessOpt(session)).lean();
      if (!existing) throw notFoundErr(msg(lang, 'bookings.refundNotFound'));
      throw conflict(msg(lang, 'bookings.refundAlready', { status: existing.status.replace('_', ' ') }));
    }

    await Booking.updateOne(
      { _id: bookingId },
      {
        $push: {
          history: {
            status: 'refund_acknowledged',
            note: `Offline refund of ${updated.currency} ${updated.amount} recorded (${method}${cleanRef ? `, ref ${cleanRef}` : ''})`,
            by: userId,
            at: now,
          },
        },
      },
      sessOpt(session)
    );

    return updated;
  }, { session: outerSession });
}

module.exports = {
  PAYMENT_METHODS,
  resolveHoldTtlMs,
  computeBookingExpiresAt,
  expireStaleBookings,
  syncBookingAmountPaid,
  recordOfflinePayment,
  ensureRefundForPaidBooking,
  acknowledgeOfflineRefund,
};
