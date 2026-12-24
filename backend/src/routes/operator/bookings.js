const router = require('express').Router();
const { Booking, PaymentRecord, RefundRecord, TripDeparture } = require('../../models');
const { loadOperator } = require('../../middleware/roleGuard');
const { asyncHandler } = require('../../middleware/errorHandler');
const { badRequest, notFoundErr, conflict, queryFilter } = require('../../utils/http');
const { escapeRegex, csvCell } = require('../../utils/text');
const { releaseSeats, adjustConfirmedSeats } = require('../../services/seats');
const { runInTransaction } = require('../../config/db');
const {
  expireStaleBookings,
  recordOfflinePayment,
  ensureRefundForPaidBooking,
  acknowledgeOfflineRefund,
} = require('../../services/bookings');
const { initiateRazorpayRefund } = require('../../services/payments/razorpay');
const { emitBookingLifecycleEvent } = require('../../services/notifications/dispatcher');
const { revokeDepartureMembership } = require('../../realtime');
const { ensureGroup } = require('../../services/groups');
const { recordAudit } = require('../../services/audit');
const { assertValidObjectId } = require('./shared');
const { decodeCursor, buildDescCursorMatch, normalizeLimit, sliceWithCursor } = require('../../utils/pagination');
const { effectiveLang } = require('../../utils/locale');
const { msg } = require('../../locales/messages');
const { delCache, invalidatePrefix } = require('../../services/cache');

function invalidateCatalogAfterSeatChange() {
  delCache('trips:opt_snapshot').catch(() => {});
  delCache('trips:meta').catch(() => {});
  invalidatePrefix('trips:list:').catch(() => {});
  invalidatePrefix('trips:slug:').catch(() => {});
}

async function bookingQuery(req) {
  const q = { operator: { $in: req.operatorIds } };
  for (const f of ['status', 'departure', 'package']) {
    const v = queryFilter(req.query, f);
    if (v) q[f] = v;
  }
  const text = queryFilter(req.query, 'q');
  if (text) {
    const rx = new RegExp(escapeRegex(text), 'i');
    q.$or = [{ reference: rx }, { 'contact.name': rx }, { 'contact.email': rx }, { 'contact.phone': rx }, { 'travelers.fullName': rx }];
  }
  return q;
}

async function ownBooking(req) {
  const lang = effectiveLang(req);
  assertValidObjectId(req.params.id, 'Booking', lang);
  const b = await Booking.findOne({ _id: req.params.id, operator: { $in: req.operatorIds } });
  if (!b) throw notFoundErr(msg(lang, 'bookings.notFound'));
  return b;
}

router.get('/bookings', loadOperator(), asyncHandler(async (req, res) => {
  await expireStaleBookings({ maxAgeMs: 15_000 });
  const baseQuery = await bookingQuery(req);
  const limit = normalizeLimit(req.query.limit, 100, 300);
  const cursorObj = decodeCursor(req.query.cursor);
  const cursorMatch = buildDescCursorMatch(cursorObj, 'createdAt');
  const findFilter = cursorMatch ? { $and: [baseQuery, cursorMatch] } : baseQuery;

  const [rawItems, total] = await Promise.all([
    Booking.find(findFilter, {
      reference: 1,
      status: 1,
      seats: 1,
      pricePerSeat: 1,
      totalAmount: 1,
      currency: 1,
      amountPaid: 1,
      contact: 1,
      travelers: 1,
      package: 1,
      departure: 1,
      expiresAt: 1,
      createdAt: 1,
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate('package', 'title slug')
      .populate('departure', 'startDate endDate seatsAvailable totalCapacity')
      .lean(),
    Booking.countDocuments(baseQuery),
  ]);

  const { items, hasMore, nextCursor } = sliceWithCursor(rawItems, limit, (b) => ({
    v: new Date(b.createdAt).toISOString(),
    id: String(b._id),
  }));

  const ids = items.map((b) => b._id);
  const [paid, refunds] = ids.length
    ? await Promise.all([
      PaymentRecord.aggregate([{ $match: { booking: { $in: ids } } }, { $group: { _id: '$booking', total: { $sum: '$amount' } } }]),
      RefundRecord.find({ booking: { $in: ids } }).select('booking status amount').lean(),
    ])
    : [[], []];
  const pm = new Map(paid.map((p) => [String(p._id), p.total]));
  const rm = new Map(refunds.map((r) => [String(r.booking), r]));
  const rows = items.map((b) => ({
    ...b,
    amountReceived: pm.get(String(b._id)) || 0,
    refund: rm.get(String(b._id)) || null,
  }));
  res.set('X-Total-Count', String(total));
  if (nextCursor) res.set('X-Next-Cursor', nextCursor);
  res.json({
    success: true,
    data: rows,
    pagination: { limit, total, hasMore, nextCursor },
  });
}));

router.get('/bookings/export.csv', loadOperator(), asyncHandler(async (req, res) => {
  const q = await bookingQuery(req);
  if (!q.status) q.status = { $in: ['requested', 'confirmed'] };
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="travex-travellers.csv"');

  const header = ['Reference', 'Status', 'Trip', 'Departure', 'Traveller', 'Age', 'Gender', 'Traveller phone', 'Emergency contact', 'Booking contact', 'Contact phone', 'Contact email'];
  res.write(`${header.map(csvCell).join(',')}\n`);

  const cursor = Booking.find(q, {
    reference: 1,
    status: 1,
    package: 1,
    departure: 1,
    travelers: 1,
    contact: 1,
    createdAt: 1,
  })
    .sort({ createdAt: 1, _id: 1 })
    .populate('package', 'title')
    .populate('departure', 'startDate')
    .lean()
    .cursor({ batchSize: 200 });

  for await (const b of cursor) {
    const depDate = b.departure ? new Date(b.departure.startDate).toISOString().slice(0, 10) : '';
    for (const t of b.travelers || []) {
      const line = [
        b.reference,
        b.status,
        b.package?.title,
        depDate,
        t.fullName,
        t.age,
        t.gender,
        t.phone,
        t.emergencyContact,
        b.contact?.name,
        b.contact?.phone,
        b.contact?.email,
      ].map(csvCell).join(',');
      res.write(`${line}\n`);
    }
  }
  res.end();
}));

router.get('/bookings/:id', loadOperator(), asyncHandler(async (req, res) => {
  assertValidObjectId(req.params.id, 'Booking');
  await expireStaleBookings({ bookingId: req.params.id });
  const b = await Booking.findOne({ _id: req.params.id, operator: { $in: req.operatorIds } })
    .populate('package', 'title slug').populate('departure').populate('user', 'name email phone').lean();
  if (!b) throw notFoundErr('Booking not found');
  const [payments, refunds] = await Promise.all([
    PaymentRecord.find({ booking: b._id }).sort({ createdAt: -1 }).lean(),
    RefundRecord.find({ booking: b._id }).sort({ createdAt: -1 }).lean(),
  ]);
  res.json({ success: true, data: { ...b, payments, refunds } });
}));

router.post('/bookings/:id/confirm', loadOperator(), asyncHandler(async (req, res) => {
  const b = await ownBooking(req);
  const now = new Date();
  await expireStaleBookings({ bookingId: b._id, now });

  const updated = await runInTransaction(async (session) => {
    const opt = session ? { session } : {};
    const doc = await Booking.findOneAndUpdate(
      {
        _id: b._id,
        operator: b.operator,
        status: 'requested',
        $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
      },
      {
        $set: { status: 'confirmed', operatorNote: String(req.body?.note || '') },
        $push: { history: { status: 'confirmed', note: String(req.body?.note || 'Confirmed by organiser'), by: req.user._id } },
      },
      { returnDocument: 'after', ...opt }
    );

    if (!doc) {
      const lang = effectiveLang(req);
      const fresh = await Booking.findById(b._id, null, opt).lean();
      if (fresh?.status === 'expired') throw conflict(msg(lang, 'bookings.expiredSeatsReleased'));
      throw conflict(msg(lang, 'bookings.confirmRequestedOnly', { status: fresh?.status || b.status }));
    }

    await adjustConfirmedSeats(b.departure, b.seats, { session });
    const dep = await TripDeparture.findById(b.departure, null, opt).lean();
    if (dep) await ensureGroup(dep, { session });
    return doc;
  });

  emitBookingLifecycleEvent({ bookingId: updated._id, kind: 'booking_confirmed' });
  invalidateCatalogAfterSeatChange();

  res.json({ success: true, data: updated });
}));

router.post('/bookings/:id/reject', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const b = await ownBooking(req);
  const note = String(req.body?.note || '').trim();
  if (note.length < 3) throw badRequest(msg(lang, 'bookings.declineReasonRequired'));

  const { updated, refund } = await runInTransaction(async (session) => {
    const opt = session ? { session } : {};
    const before = await Booking.findOneAndUpdate(
      { _id: b._id, operator: b.operator, status: { $in: ['requested', 'confirmed'] } },
      { $set: { status: 'rejected', operatorNote: note }, $push: { history: { status: 'rejected', note, by: req.user._id } } },
      { returnDocument: 'before', ...opt }
    );
    if (!before) throw conflict(msg(lang, 'bookings.alreadyStatus', { status: b.status }));
    await releaseSeats(b.departure, b.seats, { session });
    let createdRefund = null;
    if (before.status === 'confirmed') {
      await adjustConfirmedSeats(b.departure, -b.seats, { session });
      createdRefund = await ensureRefundForPaidBooking({ booking: before, reason: note, requestedBy: req.user._id, session });
    }
    const freshUpdated = await Booking.findById(b._id, null, opt).lean();
    return { updated: freshUpdated, refund: createdRefund };
  });

  await revokeDepartureMembership(b.departure, b.user, 'Booking declined by organiser');
  emitBookingLifecycleEvent({
    bookingId: updated._id,
    kind: 'booking_rejected',
    reason: note,
    refundAmount: refund?.amount || null,
  });
  invalidateCatalogAfterSeatChange();

  res.json({ success: true, data: { ...updated, ...(refund ? { refund } : {}) } });
}));

router.post('/bookings/:id/payments', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const b = await ownBooking(req);
  const { payment, duplicate } = await recordOfflinePayment({
    bookingId: req.params.id,
    operatorId: b.operator,
    userId: req.user._id,
    amount: req.body?.amount,
    method: req.body?.method,
    externalReference: req.body?.externalReference,
    note: req.body?.note,
    idempotencyKey: req.body?.idempotencyKey || req.get('x-idempotency-key'),
    lang,
  });
  res.status(duplicate ? 200 : 201).json({ success: true, data: payment });
}));

router.post('/bookings/:id/refunds/:refundId/acknowledge', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const b = await ownBooking(req);
  assertValidObjectId(req.params.refundId, 'Refund', lang);
  const updated = await acknowledgeOfflineRefund({
    bookingId: req.params.id,
    refundId: req.params.refundId,
    operatorId: b.operator,
    userId: req.user._id,
    method: req.body?.method,
    externalReference: req.body?.externalReference,
    note: req.body?.note,
    lang,
  });
  recordAudit({
    actor: req.user,
    action: 'refund.acknowledged_offline',
    targetType: 'refund',
    targetId: updated._id,
    summary: `Organizer acknowledged offline refund of ${updated.currency} ${updated.amount} for booking ${req.params.id}`,
    req,
  });
  res.json({ success: true, data: updated });
}));

router.post('/bookings/:id/refunds/:refundId/razorpay', loadOperator(), asyncHandler(async (req, res) => {
  const b = await ownBooking(req);
  assertValidObjectId(req.params.refundId, 'Refund');
  const { refund, duplicate } = await initiateRazorpayRefund({
    bookingId: req.params.id,
    refundId: req.params.refundId,
    operatorId: b.operator,
    userId: req.user._id,
    note: req.body?.note,
  });
  if (!duplicate) {
    recordAudit({
      actor: req.user,
      action: 'refund.razorpay_initiated',
      targetType: 'refund',
      targetId: refund._id,
      summary: `Organizer initiated Razorpay refund of ${refund.currency} ${refund.amount} for booking ${req.params.id}`,
      req,
    });
  }
  res.json({ success: true, data: refund, ...(duplicate ? { duplicate: true } : {}) });
}));

module.exports = router;
