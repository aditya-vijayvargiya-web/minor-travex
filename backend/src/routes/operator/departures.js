const router = require('express').Router();
const { TripPackage, TripDeparture, Booking, TripAnnouncement } = require('../../models');
const { loadOperator } = require('../../middleware/roleGuard');
const { asyncHandler } = require('../../middleware/errorHandler');
const { badRequest, notFoundErr, conflict } = require('../../utils/http');
const { updateDepartureAtomic } = require('../../services/seats');
const { invalidatePublicTravelCache } = require('../../services/cache');
const { expireStaleBookings } = require('../../services/bookings');
const { emitDepartureUpdatedEvent, emitDepartureCompleted } = require('../../services/notifications/dispatcher');
const { assertValidObjectId } = require('./shared');
const { emitAnnouncementEvent } = require('../../realtime');
const { effectiveLang } = require('../../utils/locale');
const { msg, reqMsg } = require('../../locales/messages');
const { isPhone } = require('../../utils/text');
const { parseStrictDateInput, startOfTodayIst, toIstDateKey } = require('../../utils/dateValidation');

const MAX_DEPARTURE_PRICE = 5000000;

function startOfToday() {
  return startOfTodayIst();
}

function parseDeparture(body, existing, lang = 'en') {
  const out = {};
  const date = (v, label, endOfDay = false) => {
    const d = parseStrictDateInput(v, { endOfDay });
    if (!d) throw badRequest(msg(lang, 'operator.invalidDateField', { label }));
    return d;
  };
  if (body.startDate !== undefined) out.startDate = date(body.startDate, 'Departure date');
  if (body.endDate !== undefined) out.endDate = date(body.endDate, 'Return date');
  if (body.bookingDeadline !== undefined) {
    out.bookingDeadline = body.bookingDeadline ? date(body.bookingDeadline, 'Booking deadline') : null;
  }
  const todayStart = startOfToday();
  const existingStartKey = existing?.startDate ? toIstDateKey(existing.startDate) : '';
  const nextStartKey = out.startDate ? toIstDateKey(out.startDate) : '';
  const startChanged = !existing || (out.startDate && nextStartKey !== existingStartKey);
  if (out.startDate && startChanged && out.startDate < todayStart) {
    throw badRequest(msg(lang, 'operator.departureDateTodayOrLater'));
  }
  const existingDeadlineKey = existing?.bookingDeadline ? toIstDateKey(existing.bookingDeadline) : '';
  const nextDeadlineKey = out.bookingDeadline ? toIstDateKey(out.bookingDeadline) : '';
  const deadlineChanged = !existing || (out.bookingDeadline && (!existing.bookingDeadline || nextDeadlineKey !== existingDeadlineKey));
  if (out.bookingDeadline && deadlineChanged && out.bookingDeadline < todayStart) {
    throw badRequest(msg(lang, 'operator.bookingDeadlineTodayOrLater'));
  }
  if (body.price !== undefined) {
    const rawPrice = typeof body.price === 'string' ? body.price.trim() : body.price;
    if (rawPrice === '' || rawPrice === null) {
      throw badRequest(msg(lang, 'operator.pricePositive'));
    }
    const numPrice = Number(rawPrice);
    if (!Number.isFinite(numPrice) || numPrice < 0 || numPrice > MAX_DEPARTURE_PRICE) {
      throw badRequest(numPrice > MAX_DEPARTURE_PRICE ? `Price cannot exceed ₹${MAX_DEPARTURE_PRICE.toLocaleString('en-IN')}` : msg(lang, 'operator.pricePositive'));
    }
    out.price = Math.round(numPrice * 100) / 100;
  }
  if (body.totalCapacity !== undefined) {
    const rawCap = typeof body.totalCapacity === 'string' ? body.totalCapacity.trim() : body.totalCapacity;
    out.totalCapacity = rawCap === '' || rawCap === null ? NaN : Number(rawCap);
    if (!Number.isInteger(out.totalCapacity) || out.totalCapacity < 1 || out.totalCapacity > 500) {
      throw badRequest(msg(lang, 'operator.capacityRange'));
    }
  }
  for (const k of ['pickupPoint', 'reportingTime', 'driverName', 'driverPhone', 'vehicleModel', 'vehicleNumber']) {
    if (body[k] !== undefined) out[k] = String(body[k] || '').trim();
  }
  if (out.driverPhone && !isPhone(out.driverPhone)) {
    throw badRequest('Enter a valid driver phone number');
  }
  if (out.vehicleNumber !== undefined) out.vehicleNumber = out.vehicleNumber.toUpperCase();
  if (body.status !== undefined) {
    if (!['open', 'closed', 'cancelled', 'completed'].includes(body.status)) throw badRequest(msg(lang, 'operator.invalidStatus'));
    out.status = body.status;
    if (body.status === 'completed' && existing?.status !== 'completed') {
      out.completedAt = new Date();
    }
  }
  const start = out.startDate || existing?.startDate;
  const end = out.endDate || existing?.endDate;
  if (start && end && end < start) throw badRequest(msg(lang, 'operator.returnAfterDeparture'));
  const deadline = out.bookingDeadline !== undefined ? out.bookingDeadline : existing?.bookingDeadline;
  if (deadline && start && deadline > start) throw badRequest(msg(lang, 'operator.deadlineBeforeDeparture'));
  return out;
}

async function assertNoDuplicateDeparture({ packageId, startDate, endDate, excludeId = null }) {
  if (!packageId || !startDate || !endDate) return;
  const q = {
    package: packageId,
    startDate,
    endDate,
    status: { $ne: 'cancelled' },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  };
  const dup = await TripDeparture.exists(q);
  if (dup) {
    throw conflict('An active departure with these exact start and return dates already exists for this package');
  }
}

async function ownDeparture(req) {
  const lang = effectiveLang(req);
  assertValidObjectId(req.params.id, 'Departure', lang);
  const dep = await TripDeparture.findOne({ _id: req.params.id, operator: { $in: req.operatorIds } });
  if (!dep) throw notFoundErr(msg(lang, 'bookings.departureNotFound'));
  return dep;
}

router.post('/packages/:id/departures', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertValidObjectId(req.params.id, 'Package', lang);
  const pkg = await TripPackage.findOne({ _id: req.params.id, operator: { $in: req.operatorIds } });
  if (!pkg) throw notFoundErr(msg(lang, 'operator.packageNotFound'));
  const data = parseDeparture(req.body || {}, null, lang);
  if (!data.startDate || !data.endDate) throw badRequest(msg(lang, 'operator.datesRequired'));
  if (data.startDate < startOfToday()) throw badRequest(msg(lang, 'operator.departureFutureRequired'));
  if (data.price === undefined) {
    if (pkg.basePrice == null) throw badRequest(msg(lang, 'operator.priceRequired'));
    data.price = pkg.basePrice;
  }
  if (!data.totalCapacity) throw badRequest(msg(lang, 'operator.capacityRequired'));
  await assertNoDuplicateDeparture({ packageId: pkg._id, startDate: data.startDate, endDate: data.endDate });
  const dep = await TripDeparture.create({ ...data, package: pkg._id, operator: pkg.operator, seatsAvailable: data.totalCapacity });
  await invalidatePublicTravelCache();
  res.status(201).json({ success: true, data: dep });
}));

router.put('/departures/:id', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const dep = await ownDeparture(req);
  const beforeSnapshot = dep.toObject();
  await expireStaleBookings({ departureId: dep._id });
  const data = parseDeparture(req.body || {}, dep, lang);
  const nextStart = data.startDate || dep.startDate;
  const nextEnd = data.endDate || dep.endDate;
  const nextStatus = data.status || dep.status;
  if (nextStatus !== 'cancelled' && (data.startDate || data.endDate)) {
    await assertNoDuplicateDeparture({ packageId: dep.package, startDate: nextStart, endDate: nextEnd, excludeId: dep._id });
  }
  const { totalCapacity, ...setFields } = data;
  const cancelRequested = data.status === 'cancelled';

  const updated = await updateDepartureAtomic({
    departureId: dep._id,
    operatorId: dep.operator,
    setFields,
    totalCapacity,
    cancelRequested,
  });

  if (!updated) {
    const fresh = await TripDeparture.findOne({ _id: dep._id, operator: dep.operator }).lean();
    if (!fresh) throw notFoundErr(msg(lang, 'bookings.departureNotFound'));
    const held = Math.max(0, fresh.totalCapacity - fresh.seatsAvailable);
    if (cancelRequested && held > 0) {
      throw conflict(msg(lang, 'operator.cancelActiveBookingsFirst'));
    }
    if (totalCapacity !== undefined && totalCapacity < held) {
      throw conflict(msg(lang, 'operator.capacityBelowHeld', { held }));
    }
    throw conflict(msg(lang, 'operator.capacityUpdateRetry'));
  }

  emitDepartureUpdatedEvent({ before: beforeSnapshot, after: updated.toObject() });
  await invalidatePublicTravelCache();
  res.json({ success: true, data: updated });
}));

router.post('/departures/:id/complete', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const dep = await ownDeparture(req);
  if (dep.status === 'cancelled') throw conflict(msg(lang, 'operator.cancelledNotCompleted'));
  const updated = dep.status === 'completed'
    ? dep
    : await TripDeparture.findOneAndUpdate(
      { _id: dep._id, operator: dep.operator, status: { $ne: 'cancelled' } },
      { $set: { status: 'completed', completedAt: new Date() } },
      { returnDocument: 'after' }
    );
  if (!updated) throw notFoundErr(msg(lang, 'bookings.departureNotFound'));
  const notifiedCount = await emitDepartureCompleted(updated._id);
  await invalidatePublicTravelCache();
  res.json({ success: true, data: { departure: updated, notifiedCount } });
}));

router.delete('/departures/:id', loadOperator(), asyncHandler(async (req, res) => {
  const dep = await ownDeparture(req);
  if (await Booking.exists({ departure: dep._id })) throw conflict(reqMsg(req, 'operator.departureHasBookingsDelete'));
  await dep.deleteOne();
  await invalidatePublicTravelCache();
  res.json({ success: true, data: { deleted: true } });
}));

router.get('/departures/:id', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertValidObjectId(req.params.id, 'Departure', lang);
  await expireStaleBookings({ departureId: req.params.id });
  const dep = await TripDeparture.findOne({ _id: req.params.id, operator: { $in: req.operatorIds } }).populate('package', 'title slug destination coverImage').lean();
  if (!dep) throw notFoundErr(msg(lang, 'bookings.departureNotFound'));
  const [bookings, announcements] = await Promise.all([
    Booking.find({ departure: dep._id }).sort({ createdAt: -1 }).lean(),
    TripAnnouncement.find({ departure: dep._id }).sort({ pinned: -1, createdAt: -1 }).lean(),
  ]);
  res.json({ success: true, data: { departure: dep, bookings, announcements } });
}));

router.post('/departures/:id/announcements', loadOperator(), asyncHandler(async (req, res) => {
  const dep = await ownDeparture(req);
  const { title, body, kind, pinned } = req.body || {};
  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body || '').trim();
  if (cleanTitle.length < 3 || cleanTitle.length > 160) {
    throw badRequest('Announcement title must be between 3 and 160 characters');
  }
  if (cleanBody.length < 3 || cleanBody.length > 2000) {
    throw badRequest('Announcement message must be between 3 and 2000 characters');
  }
  const a = await TripAnnouncement.create({
    departure: dep._id, package: dep.package, operator: dep.operator, author: req.user._id,
    title: cleanTitle, body: cleanBody, kind: ['announcement', 'pickup', 'instruction', 'itinerary'].includes(kind) ? kind : 'announcement', pinned: Boolean(pinned),
  });
  emitAnnouncementEvent({ departureId: dep._id, announcement: a });
  res.status(201).json({ success: true, data: a });
}));

router.delete('/announcements/:id', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertValidObjectId(req.params.id, 'Announcement', lang);
  const a = await TripAnnouncement.findOneAndDelete({ _id: req.params.id, operator: { $in: req.operatorIds } });
  if (!a) throw notFoundErr(msg(lang, 'operator.announcementNotFound'));
  res.json({ success: true, data: { deleted: true } });
}));

module.exports = router;
