const mongoose = require('mongoose');
const router = require('express').Router();
const { Booking, TripDeparture, TripPackage, Operator, TripAnnouncement, Review, PaymentRecord, PaymentOrder, RefundRecord } = require('../models');
const { verifyToken } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, notFoundErr, forbidden, conflict } = require('../utils/http');
const { bookingReference, isEmail, isPhone, EMERGENCY_CONTACT_MAX_LENGTH } = require('../utils/text');
const { validateName } = require('../utils/authValidation');
const { holdSeats, releaseSeats, adjustConfirmedSeats } = require('../services/seats');
const { runInTransaction, supportsTransactions } = require('../config/db');
const { computeBookingExpiresAt, expireStaleBookings, ensureRefundForPaidBooking } = require('../services/bookings');
const { emitBookingLifecycleEvent } = require('../services/notifications/dispatcher');
const { revokeDepartureMembership } = require('../realtime');
const {
  razorpayStatus,
  createCheckoutOrder,
  verifyCheckoutPayment,
  markOrderAttemptStatus,
} = require('../services/payments/razorpay');
const { isBookable } = require('../services/trips');
const { findBookingAlternatives } = require('../services/optimizer/availabilityOptimizer');
const { delCache, invalidatePrefix } = require('../services/cache');
const { rateLimit } = require('../middleware/rateLimit');
const { effectiveLang } = require('../utils/locale');
const { reqMsg, msg } = require('../locales/messages');

const MAX_SEATS = 10;
const openRequestExists = (lang) => conflict(msg(lang, 'bookings.openRequestExists'));
// Per account, like the group report limiter: a review is written once per booking, so 10 a minute is generous.
const reviewLimiter = rateLimit({ windowMs: 60000, max: Number(process.env.REVIEWS_PER_MIN) || 10, name: 'review', key: (req) => String(req.user._id) });

router.use(verifyToken);

function validateTravelers(list, seats, lang = 'en') {
  if (!Array.isArray(list) || list.length !== seats) throw badRequest(msg(lang, 'bookings.provideTravelers', { seats }));
  const normalized = list.map((t, i) => {
    const n = i + 1;
    if (!t || typeof t !== 'object') throw badRequest(msg(lang, 'bookings.travelerFullName', { n }));
    const rawName = String(t.fullName || '').replace(/\s+/g, ' ').trim();
    const ageRaw = typeof t.age === 'string' ? t.age.trim() : t.age;
    const age = ageRaw === '' || ageRaw == null ? NaN : Number(ageRaw);
    if (rawName.length < 2) throw badRequest(msg(lang, 'bookings.travelerFullName', { n }));
    const nameCheck = validateName(rawName);
    if (!nameCheck.ok) throw badRequest(`Traveller ${n}: ${nameCheck.message}`);
    if (!Number.isInteger(age) || age < 0 || age > 100) throw badRequest(msg(lang, 'bookings.travelerAge', { n }));
    const email = String(t.email || '').trim().toLowerCase();
    if (email && !isEmail(email)) throw badRequest(msg(lang, 'bookings.travelerEmail', { n }));
    const phone = String(t.phone || '').trim();
    if (phone && !isPhone(phone)) throw badRequest(msg(lang, 'bookings.travelerPhone', { n }));
    const emergencyContact = String(t.emergencyContact || '').trim();
    if (emergencyContact.length > EMERGENCY_CONTACT_MAX_LENGTH) {
      throw badRequest(msg(lang, 'bookings.travelerEmergencyMax', { n, max: EMERGENCY_CONTACT_MAX_LENGTH }));
    }
    return {
      fullName: nameCheck.value,
      age,
      gender: ['female', 'male', 'other', 'prefer_not'].includes(t.gender) ? t.gender : 'prefer_not',
      phone,
      email,
      emergencyContact,
    };
  });
  if (!normalized.some((t) => t.age >= 18)) {
    throw badRequest(msg(lang, 'bookings.adultAccompany'));
  }
  return normalized;
}

// POST /api/bookings — create a booking request and hold seats atomically.
router.post('/', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  if (req.user.role !== 'traveler') throw forbidden(msg(lang, 'bookings.useTravelerAccount'));
  const { departureId, specialRequests } = req.body || {};
  const contact = req.body?.contact && typeof req.body.contact === 'object' ? req.body.contact : {};
  const seatsRaw = typeof req.body?.seats === 'string' ? req.body.seats.trim() : req.body?.seats;
  const seats = seatsRaw === '' || seatsRaw == null ? NaN : Number(seatsRaw);
  if (!departureId || typeof departureId !== 'string' || !mongoose.isValidObjectId(departureId)) {
    throw badRequest(msg(lang, 'bookings.chooseDeparture'));
  }
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) throw badRequest(msg(lang, 'bookings.seatRange', { max: MAX_SEATS }));
  const travelers = validateTravelers(req.body.travelers, seats, lang);
  const contactName = String(contact.name || '').replace(/\s+/g, ' ').trim();
  const contactEmail = String(contact.email || '').trim().toLowerCase();
  const contactPhone = String(contact.phone || '').trim();
  if (!contactName || !contactEmail || !contactPhone) throw badRequest(msg(lang, 'bookings.contactRequired'));
  const contactNameCheck = validateName(contactName);
  if (!contactNameCheck.ok) throw badRequest(`Contact: ${contactNameCheck.message}`);
  if (!isEmail(contactEmail)) throw badRequest(msg(lang, 'bookings.contactEmailInvalid'));
  if (!isPhone(contactPhone)) throw badRequest(msg(lang, 'bookings.contactPhoneInvalid'));
  if (specialRequests !== undefined && specialRequests !== null && typeof specialRequests !== 'string') {
    throw badRequest('Special requests must be text');
  }
  const cleanSpecialRequests = String(specialRequests || '').trim();
  if (cleanSpecialRequests.length > 1000) {
    throw badRequest('Special requests must be 1000 characters or fewer');
  }

  const cleanIdemKey = String(req.body?.idempotencyKey || req.get('x-idempotency-key') || '').trim().slice(0, 120);

  await expireStaleBookings({ departureId });

  if (cleanIdemKey) {
    const existing = await Booking.findOne({ user: req.user._id, idempotencyKey: cleanIdemKey }).lean();
    if (existing) return res.status(200).json({ success: true, data: existing, duplicate: true });
  }

  const sessOpt = (session) => (session ? { session } : {});
  try {
    const { booking, duplicate } = await runInTransaction(async (session) => {
      if (cleanIdemKey) {
        const dup = await Booking.findOne({ user: req.user._id, idempotencyKey: cleanIdemKey }, null, sessOpt(session)).lean();
        if (dup) return { booking: dup, duplicate: true };
      }

      const departure = await TripDeparture.findById(departureId, null, sessOpt(session)).lean();
      if (!departure) throw notFoundErr(msg(lang, 'bookings.departureNotFound'));
      const [pkg, operator] = await Promise.all([
        TripPackage.findById(departure.package, null, sessOpt(session)).lean(),
        Operator.findById(departure.operator, null, sessOpt(session)).lean(),
      ]);
      if (!pkg || pkg.status !== 'published' || !operator || operator.status !== 'approved') throw badRequest(msg(lang, 'bookings.tripNotAccepting'));
      if (!isBookable(departure)) {
        const alternatives = await findBookingAlternatives({ packageId: pkg._id, excludeDepartureId: departure._id, seats }).catch(() => ({ departures: [], similarTrips: [] }));
        throw conflict(msg(lang, 'bookings.departureClosed'), { alternatives });
      }
      if (departure.price == null || !Number.isFinite(Number(departure.price)) || Number(departure.price) < 0) {
        throw conflict('Pricing is unavailable for this departure right now');
      }
      if (departure.seatsAvailable < seats) {
        const alternatives = await findBookingAlternatives({ packageId: pkg._id, excludeDepartureId: departure._id, seats }).catch(() => ({ departures: [], similarTrips: [] }));
        throw conflict(msg(lang, 'bookings.seatsLeft', { count: departure.seatsAvailable }), { alternatives });
      }

      // At most one open request per traveller per departure, so one account can't tie up a departure.
      // (The unique partial index on Booking is the race-free backstop for this check.)
      const existingOpen = await Booking.findOne({ user: req.user._id, departure: departure._id, status: 'requested' }, '_id', sessOpt(session)).lean();
      if (existingOpen) throw openRequestExists(lang);

      const held = await holdSeats(departure._id, seats, { session });
      if (!held) {
        const fresh = await TripDeparture.findById(departure._id, null, sessOpt(session)).lean();
        const alternatives = await findBookingAlternatives({ packageId: pkg._id, excludeDepartureId: departure._id, seats }).catch(() => ({ departures: [], similarTrips: [] }));
        throw conflict(msg(lang, 'bookings.seatsLeft', { count: fresh ? fresh.seatsAvailable : 0 }), { alternatives });
      }

      try {
        const pricePerSeat = Math.round(Number(departure.price) * 100) / 100;
        const totalAmount = Math.round(pricePerSeat * seats * 100) / 100;
        const expiresAt = computeBookingExpiresAt(departure.startDate);
        const [created] = await Booking.create(
          [{
            reference: bookingReference(),
            user: req.user._id,
            operator: operator._id,
            package: pkg._id,
            departure: departure._id,
            seats,
            pricePerSeat,
            totalAmount,
            currency: pkg.currency || 'INR',
            ...(cleanIdemKey ? { idempotencyKey: cleanIdemKey } : {}),
            travelers,
            contact: { name: contactNameCheck.value, email: contactEmail, phone: contactPhone },
            specialRequests: cleanSpecialRequests,
            expiresAt,
            history: [{ status: 'requested', note: 'Booking request submitted', by: req.user._id }],
          }],
          sessOpt(session)
        );
        return { booking: created, duplicate: false };
      } catch (err) {
        if (!session) await releaseSeats(departure._id, seats);
        throw err;
      }
    });
    if (!duplicate && booking?._id) {
      delCache('trips:opt_snapshot').catch(() => {});
      invalidatePrefix('trips:list:').catch(() => {});
      invalidatePrefix('trips:slug:').catch(() => {});
      emitBookingLifecycleEvent({ bookingId: booking._id, kind: 'booking_requested' });
    }
    return res.status(duplicate ? 200 : 201).json({ success: true, data: booking, ...(duplicate ? { duplicate: true } : {}) });
  } catch (err) {
    if (err?.code === 11000 && (err?.keyPattern?.idempotencyKey || /unique_booking_idempotency/.test(String(err.message))) && cleanIdemKey) {
      const existing = await Booking.findOne({ user: req.user._id, idempotencyKey: cleanIdemKey }).lean();
      if (existing) return res.status(200).json({ success: true, data: existing, duplicate: true });
    }
    if (err?.code === 11000 && (err?.keyPattern?.departure || /one_open_request_per_user_departure/.test(String(err.message)))) {
      throw openRequestExists(lang);
    }
    if (err?.code === 11000 && !supportsTransactions()) throw openRequestExists(lang);
    throw err;
  }
}));

const populateBooking = (q) => q
  .populate('package', 'title slug destination coverImage durationDays durationNights itinerary cancellationPolicy pickupInfo inclusions exclusions')
  .populate('departure')
  .populate('operator', 'businessName slug contactEmail contactPhone verifiedAt');

router.get('/mine', asyncHandler(async (req, res) => {
  await expireStaleBookings({ userId: req.user._id });
  const items = await populateBooking(Booking.find({ user: req.user._id }).sort({ createdAt: -1 })).lean();
  res.json({ success: true, data: items });
}));

async function loadAccessible(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(reqMsg(req, 'bookings.notFound'));
  await expireStaleBookings({ bookingId: req.params.id });
  const booking = await populateBooking(Booking.findById(req.params.id));
  if (!booking) throw notFoundErr(reqMsg(req, 'bookings.notFound'));
  const isOwner = String(booking.user) === String(req.user._id);
  let isOperator = false;
  if (req.user.role === 'operator') {
    const ops = await Operator.find({ owner: req.user._id }, '_id').lean();
    isOperator = ops.some((o) => String(o._id) === String(booking.operator._id));
  }
  const isAdmin = req.user.role === 'admin';
  if (!isOwner && !isOperator && !isAdmin) throw notFoundErr(reqMsg(req, 'bookings.notFound'));
  return { booking, isOwner, isOperator, isAdmin };
}

router.get('/payment-config', asyncHandler(async (req, res) => {
  res.json({ success: true, data: razorpayStatus() });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const { booking } = await loadAccessible(req);
  const [review, payments, paymentOrders, refunds] = await Promise.all([
    Review.findOne({ booking: booking._id }).lean(),
    PaymentRecord.find({ booking: booking._id }).sort({ createdAt: -1 }).lean(),
    PaymentOrder.find({ booking: booking._id }).sort({ createdAt: -1 }).select('-processedWebhookIds').lean(),
    RefundRecord.find({ booking: booking._id }).sort({ createdAt: -1 }).lean(),
  ]);
  res.json({ success: true, data: { ...booking.toObject(), review, payments, paymentOrders, refunds } });
}));

router.post('/:id/razorpay/order', asyncHandler(async (req, res) => {
  const { booking, isOwner } = await loadAccessible(req);
  if (!isOwner) throw forbidden(reqMsg(req, 'bookings.checkoutOwnerOnly'));
  const idempotencyKey = req.body?.idempotencyKey || req.get('x-idempotency-key') || '';
  const data = await createCheckoutOrder({
    bookingId: booking._id,
    userId: req.user._id,
    requestedAmountInr: req.body?.amount,
    idempotencyKey,
  });
  res.status(data.duplicate ? 200 : 201).json({ success: true, data });
}));

router.post('/:id/razorpay/verify', asyncHandler(async (req, res) => {
  const { booking, isOwner } = await loadAccessible(req);
  if (!isOwner) throw forbidden(reqMsg(req, 'bookings.verifyOwnerOnly'));
  const result = await verifyCheckoutPayment({
    bookingId: booking._id,
    userId: req.user._id,
    orderId: req.body?.razorpay_order_id,
    paymentId: req.body?.razorpay_payment_id,
    signature: req.body?.razorpay_signature,
  });
  res.json({ success: true, data: result });
}));

router.post('/:id/razorpay/status', asyncHandler(async (req, res) => {
  const { booking, isOwner } = await loadAccessible(req);
  if (!isOwner) throw forbidden(reqMsg(req, 'bookings.statusOwnerOnly'));
  const updated = await markOrderAttemptStatus({
    bookingId: booking._id,
    userId: req.user._id,
    orderId: req.body?.razorpay_order_id,
    status: req.body?.status,
    errorCode: req.body?.errorCode,
    errorDescription: req.body?.errorDescription,
  });
  res.json({ success: true, data: updated });
}));

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { booking, isOwner } = await loadAccessible(req);
  if (!isOwner) throw forbidden(msg(lang, 'bookings.cancelOwnerOnly'));
  if (!['requested', 'confirmed'].includes(booking.status)) throw conflict(msg(lang, 'bookings.cannotCancelStatus', { status: booking.status }));
  if (new Date(booking.departure.startDate) <= new Date()) throw conflict(msg(lang, 'bookings.tripAlreadyStarted'));
  const reason = String(req.body?.reason || 'Cancelled by traveller').slice(0, 300);
  const { updated, refund } = await runInTransaction(async (session) => {
    const opt = session ? { session } : {};
    const before = await Booking.findOneAndUpdate(
      { _id: booking._id, status: { $in: ['requested', 'confirmed'] } },
      { $set: { status: 'cancelled' }, $push: { history: { status: 'cancelled', note: reason, by: req.user._id } } },
      { returnDocument: 'before', ...opt }
    );
    if (!before) throw conflict(msg(lang, 'bookings.statusChangedRefresh'));
    await releaseSeats(booking.departure._id, booking.seats, { session });
    let createdRefund = null;
    if (before.status === 'confirmed') {
      await adjustConfirmedSeats(booking.departure._id, -booking.seats, { session });
      createdRefund = await ensureRefundForPaidBooking({ booking: before, reason, requestedBy: req.user._id, session });
    }
    const freshUpdated = await Booking.findById(booking._id, null, opt).lean();
    return { updated: freshUpdated, refund: createdRefund };
  });
  await revokeDepartureMembership(booking.departure._id, req.user._id, 'Booking cancelled');
  delCache('trips:opt_snapshot').catch(() => {});
  invalidatePrefix('trips:list:').catch(() => {});
  invalidatePrefix('trips:slug:').catch(() => {});
  emitBookingLifecycleEvent({
    bookingId: booking._id,
    kind: 'booking_cancelled',
    reason,
    refundAmount: refund?.amount || null,
  });
  res.json({ success: true, data: { ...updated, ...(refund ? { refund } : {}) } });
}));

// Trip updates board for a booking. Only confirmed bookings (or the operator/admin) can read it.
router.get('/:id/announcements', asyncHandler(async (req, res) => {
  const { booking, isOwner } = await loadAccessible(req);
  if (isOwner && booking.status !== 'confirmed') {
    return res.json({ success: true, data: { locked: true, items: [] } });
  }
  const items = await TripAnnouncement.find({ departure: booking.departure._id }).sort({ pinned: -1, createdAt: -1 }).lean();
  return res.json({ success: true, data: { locked: false, items } });
}));

router.post('/:id/review', reviewLimiter, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { booking, isOwner } = await loadAccessible(req);
  if (!isOwner) throw forbidden();
  if (booking.status !== 'confirmed') throw conflict(msg(lang, 'bookings.reviewConfirmedOnly'));
  if (new Date(booking.departure.endDate) > new Date()) throw conflict(msg(lang, 'bookings.reviewAfterEnds'));
  const rating = Number(req.body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw badRequest(msg(lang, 'bookings.reviewRatingRange'));
  const ALREADY = msg(lang, 'bookings.alreadyReviewed');
  if (await Review.exists({ booking: booking._id })) throw conflict(ALREADY);
  let review;
  try {
    review = await Review.create({
      package: booking.package._id, operator: booking.operator._id, booking: booking._id, user: req.user._id,
      rating, comment: String(req.body?.comment || '').slice(0, 2000),
    });
  } catch (err) {
    // Two requests at once: the unique index on Review.booking lets only one through.
    if (err && err.code === 11000) throw conflict(ALREADY);
    throw err;
  }
  delCache('trips:opt_snapshot').catch(() => {});
  invalidatePrefix('trips:list:').catch(() => {});
  invalidatePrefix('trips:slug:').catch(() => {});
  invalidatePrefix('trips:organiser').catch(() => {});
  res.status(201).json({ success: true, data: review });
}));

module.exports = router;
