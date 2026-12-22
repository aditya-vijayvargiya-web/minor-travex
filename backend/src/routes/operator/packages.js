const mongoose = require('mongoose');
const router = require('express').Router();
const { TripPackage, TripDeparture, Booking, Place } = require('../../models');
const { linkPackagePlaces } = require('../../migrations/v0_1');
const { invalidatePublicTravelCache } = require('../../services/cache');
const { emitPackageUpdatedEvent } = require('../../services/notifications/dispatcher');
const { loadOperator } = require('../../middleware/roleGuard');
const { asyncHandler } = require('../../middleware/errorHandler');
const { badRequest, notFoundErr, conflict, forbidden } = require('../../utils/http');
const { uniqueSlug, toList } = require('../../utils/text');
const { dedupeStringsCaseInsensitive, normalizeItineraryDays } = require('../../services/optimizer/dataHygieneService');
const { analyzeOperatorPackageOptimization } = require('../../services/optimizer/availabilityOptimizer');
const { pick, assertValidObjectId, cleanHttpUrl, cleanMediaUrl } = require('./shared');
const { effectiveLang } = require('../../utils/locale');
const { msg } = require('../../locales/messages');

const PKG_FIELDS = [
  'title', 'destination', 'region', 'country', 'startLocation', 'categories', 'activities', 'durationDays', 'durationNights', 'basePrice',
  'currency', 'coverImage', 'images', 'summary', 'overview', 'highlights', 'itinerary', 'accommodation', 'transport', 'meals',
  'inclusions', 'exclusions', 'pickupInfo', 'cancellationPolicy', 'termsAndConditions', 'externalBookingUrl', 'coordinates', 'pickupCoordinates',
  'groupSize', 'source', 'aiWarnings', 'destinationRefs', 'departureCityRefs',
];

// Validates optional links to the India content directory. Departure cities must be cities.
async function validatePlaceRefs(data, lang = 'en') {
  const fields = [['destinationRefs', 'Destination', false], ['departureCityRefs', 'Departure city', true]];
  await Promise.all(
    fields.map(async ([field, label, onlyCities]) => {
      if (data[field] === undefined) return;
      const ids = Array.isArray(data[field]) ? [...new Set(data[field].map(String))] : null;
      if (!ids || ids.some((id) => !mongoose.isValidObjectId(id))) throw badRequest(msg(lang, 'operator.placeLinksList', { label }));
      if (ids.length > 12) throw badRequest(msg(lang, 'operator.placeLinksMax', { label: `${label.toLowerCase()}s` }));
      const found = await Place.find({ _id: { $in: ids }, contentStatus: 'published' }, 'kind').lean();
      if (found.length !== ids.length) throw badRequest(msg(lang, 'operator.placeLinksNotFound', { label }));
      if (onlyCities && found.some((p) => p.kind !== 'city')) throw badRequest(msg(lang, 'operator.departureCitiesOnly'));
      data[field] = ids;
    })
  );
}

function cleanPackage(body, lang = 'en') {
  const data = pick(body || {}, PKG_FIELDS);
  for (const k of ['highlights', 'activities', 'inclusions', 'exclusions', 'images', 'aiWarnings']) {
    if (data[k] !== undefined) {
      data[k] = dedupeStringsCaseInsensitive(toList(data[k]), { maxItems: 60, maxLen: k === 'images' ? 500 : 240 }).items;
    }
  }
  if (data.categories !== undefined) {
    data.categories = [...new Set(toList(data.categories).filter((c) => TripPackage.CATEGORIES.includes(c)))];
  }
  if (data.externalBookingUrl !== undefined) data.externalBookingUrl = cleanHttpUrl(data.externalBookingUrl, 'External booking link', lang);
  if (data.coverImage !== undefined) data.coverImage = cleanMediaUrl(data.coverImage, 'Cover photo', lang);
  if (data.images !== undefined) data.images = data.images.map((u) => cleanMediaUrl(u, 'Gallery photo', lang)).filter(Boolean);
  for (const ck of ['coordinates', 'pickupCoordinates']) {
    if (data[ck] !== undefined) {
      if (!data[ck] || (data[ck].lat == null && data[ck].lng == null) || (data[ck].lat === '' && data[ck].lng === '')) {
        data[ck] = null;
      } else {
        const lat = Number(data[ck].lat);
        const lng = Number(data[ck].lng);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
          throw badRequest(msg(lang, 'operator.coordsValid', { field: ck }));
        }
        data[ck] = { lat, lng };
      }
    }
  }
  for (const k of ['durationDays', 'durationNights', 'basePrice']) {
    if (data[k] === '' || data[k] === null) data[k] = null;
    else if (data[k] !== undefined) {
      const rawVal = typeof data[k] === 'string' ? data[k].trim() : data[k];
      const n = rawVal === '' ? NaN : Number(rawVal);
      if (!Number.isFinite(n) || n < 0) throw badRequest(msg(lang, 'operator.fieldPositiveNumber', { field: k }));
      if (k === 'durationDays' && (!Number.isInteger(n) || n < 1 || n > 60)) {
        throw badRequest('Duration days must be a whole number between 1 and 60');
      }
      if (k === 'durationNights' && (!Number.isInteger(n) || n < 0 || n > 60)) {
        throw badRequest('Duration nights must be a whole number between 0 and 60');
      }
      if (k === 'basePrice' && n > 5000000) {
        throw badRequest('Base price cannot exceed ₹50,00,000');
      }
      data[k] = k === 'basePrice' ? Math.round(n * 100) / 100 : n;
    }
  }
  if (data.durationDays != null && data.durationNights != null && data.durationNights > data.durationDays) {
    throw badRequest('Duration nights cannot exceed duration days');
  }
  if (data.currency !== undefined) {
    const cur = String(data.currency || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur)) throw badRequest('Currency must be a valid 3-letter ISO code (e.g. INR, USD)');
    data.currency = cur;
  }
  if (data.summary !== undefined && String(data.summary).length > 300) throw badRequest('Summary must be 300 characters or fewer');
  if (data.overview !== undefined && String(data.overview).length > 5000) throw badRequest('Overview must be 5000 characters or fewer');
  if (data.termsAndConditions !== undefined && String(data.termsAndConditions).length > 5000) throw badRequest('Terms must be 5000 characters or fewer');
  if (data.itinerary !== undefined) {
    if (!Array.isArray(data.itinerary)) throw badRequest(msg(lang, 'operator.itineraryList'));
    data.itinerary = normalizeItineraryDays(data.itinerary).items;
  }
  if (data.source !== undefined && !['manual', 'ai'].includes(data.source)) delete data.source;
  if (data.title !== undefined && String(data.title).trim().length < 4) throw badRequest(msg(lang, 'operator.titleMin4'));
  return data;
}

async function ownPackage(req) {
  const lang = effectiveLang(req);
  assertValidObjectId(req.params.id, 'Package', lang);
  const pkg = await TripPackage.findOne({ _id: req.params.id, operator: { $in: req.operatorIds } });
  if (!pkg) throw notFoundErr(msg(lang, 'operator.packageNotFound'));
  return pkg;
}

function ownerOpStatus(req, opId) {
  const match = (req.operators || []).find((o) => String(o._id) === String(opId));
  return match?.status || req.operator.status;
}

router.get('/packages', loadOperator(), asyncHandler(async (req, res) => {
  const opFilter = { $in: req.operatorIds };
  const pkgs = await TripPackage.find({ operator: opFilter }).sort({ updatedAt: -1 }).lean();
  const deps = await TripDeparture.aggregate([
    { $match: { operator: opFilter, status: { $ne: 'cancelled' }, startDate: { $gte: new Date() } } },
    { $group: { _id: '$package', count: { $sum: 1 }, seatsLeft: { $sum: '$seatsAvailable' }, capacity: { $sum: '$totalCapacity' }, next: { $min: '$startDate' } } },
  ]);
  const pending = await Booking.aggregate([
    { $match: { operator: opFilter, status: 'requested' } },
    { $group: { _id: '$package', count: { $sum: 1 } } },
  ]);
  const dm = new Map(deps.map((d) => [String(d._id), d]));
  const pm = new Map(pending.map((d) => [String(d._id), d.count]));
  res.json({
    success: true,
    data: pkgs.map((p) => ({ ...p, upcoming: dm.get(String(p._id)) || null, pendingRequests: pm.get(String(p._id)) || 0 })),
  });
}));

router.post('/packages', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const data = cleanPackage(req.body, lang);
  if (!data.title) throw badRequest(msg(lang, 'operator.titleRequired'));
  await validatePlaceRefs(data, lang);
  const pkg = new TripPackage({ ...data, operator: req.operator._id, slug: await uniqueSlug(TripPackage, data.title), status: 'draft' });
  await linkPackagePlaces(pkg);
  await pkg.save();
  res.status(201).json({ success: true, data: pkg });
}));

router.get('/packages/:id/optimization', loadOperator(), asyncHandler(async (req, res) => {
  const pkg = await ownPackage(req);
  const departures = await TripDeparture.find({ package: pkg._id }).sort({ startDate: 1 }).lean();
  const optimization = analyzeOperatorPackageOptimization(pkg.toObject(), departures);
  res.json({ success: true, data: optimization });
}));

router.get('/packages/:id', loadOperator(), asyncHandler(async (req, res) => {
  const pkg = await ownPackage(req);
  const departures = await TripDeparture.find({ package: pkg._id }).sort({ startDate: 1 }).lean();
  const counts = await Booking.aggregate([
    { $match: { package: pkg._id } },
    { $group: { _id: { d: '$departure', s: '$status' }, count: { $sum: 1 }, seats: { $sum: '$seats' } } },
  ]);
  const byDep = {};
  for (const c of counts) {
    const k = String(c._id.d);
    byDep[k] = byDep[k] || {};
    byDep[k][c._id.s] = { count: c.count, seats: c.seats };
  }
  const activeDeps = departures.filter((d) => d.status !== 'cancelled' && new Date(d.startDate) >= new Date()).length;
  res.json({
    success: true,
    data: {
      package: pkg,
      departures: departures.map((d) => ({ ...d, bookingCounts: byDep[String(d._id)] || {} })),
      publishBlockers: pkg.publishBlockers(activeDeps),
      operatorStatus: ownerOpStatus(req, pkg.operator),
    },
  });
}));

router.put('/packages/:id', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const pkg = await ownPackage(req);
  if (pkg.status === 'removed') throw forbidden(msg(lang, 'operator.listingRemoved'));
  const beforeSnapshot = pkg.toObject();
  const data = cleanPackage(req.body, lang);
  await validatePlaceRefs(data, lang);
  Object.assign(pkg, data);
  if (pkg.approvalStatus === 'rejected') pkg.approvalStatus = 'pending';
  await linkPackagePlaces(pkg);
  if (data.title && pkg.status === 'draft') pkg.slug = await uniqueSlug(TripPackage, data.title, pkg._id);
  if (pkg.status === 'published') {
    const active = await TripDeparture.countDocuments({ package: pkg._id, status: { $ne: 'cancelled' }, startDate: { $gte: new Date() } });
    const blockers = pkg.publishBlockers(active);
    if (blockers.length) throw badRequest(msg(lang, 'operator.publishedNeedsBlockers', { blockers: blockers.join(', ') }));
  }
  await pkg.save();
  emitPackageUpdatedEvent({ before: beforeSnapshot, after: pkg.toObject() });
  await invalidatePublicTravelCache();
  res.json({ success: true, data: pkg });
}));

router.post('/packages/:id/publish', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const pkg = await ownPackage(req);
  if (pkg.status === 'removed') throw forbidden(msg(lang, 'operator.listingRemoved'));
  if (pkg.status === 'archived') throw conflict(msg(lang, 'operator.restoreArchiveBeforePublish'));
  if (pkg.approvalStatus === 'rejected') throw forbidden(msg(lang, 'operator.rejectedNeedsApproval'));
  if (ownerOpStatus(req, pkg.operator) !== 'approved') throw forbidden(msg(lang, 'operator.operatorNeedsApproval'));
  const active = await TripDeparture.countDocuments({ package: pkg._id, status: { $ne: 'cancelled' }, startDate: { $gte: new Date() } });
  const blockers = pkg.publishBlockers(active);
  if (blockers.length) throw badRequest(msg(lang, 'operator.addBeforePublishing', { blockers: blockers.join(', ') }), { blockers });
  const beforeSnapshot = pkg.toObject();
  pkg.status = 'published';
  await pkg.save();
  emitPackageUpdatedEvent({ before: beforeSnapshot, after: pkg.toObject() });
  await invalidatePublicTravelCache();
  res.json({ success: true, data: pkg });
}));

router.post('/packages/:id/unpublish', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const pkg = await ownPackage(req);
  if (pkg.status !== 'published') throw conflict(msg(lang, 'operator.notPublished'));
  const beforeSnapshot = pkg.toObject();
  pkg.status = 'unpublished';
  await pkg.save();
  emitPackageUpdatedEvent({ before: beforeSnapshot, after: pkg.toObject() });
  await invalidatePublicTravelCache();
  res.json({ success: true, data: pkg });
}));

router.post('/packages/:id/archive', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const pkg = await ownPackage(req);
  if (pkg.status === 'removed') throw forbidden(msg(lang, 'operator.listingRemoved'));
  if (pkg.status === 'archived') throw conflict(msg(lang, 'operator.alreadyArchived'));
  const beforeSnapshot = pkg.toObject();
  pkg.status = 'archived';
  await pkg.save();
  emitPackageUpdatedEvent({ before: beforeSnapshot, after: pkg.toObject() });
  await invalidatePublicTravelCache();
  res.json({ success: true, data: pkg });
}));

router.post('/packages/:id/restore', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const pkg = await ownPackage(req);
  if (pkg.status !== 'archived') throw conflict(msg(lang, 'operator.onlyArchivedRestored'));
  const beforeSnapshot = pkg.toObject();
  pkg.status = 'draft';
  await pkg.save();
  emitPackageUpdatedEvent({ before: beforeSnapshot, after: pkg.toObject() });
  await invalidatePublicTravelCache();
  res.json({ success: true, data: pkg });
}));

const COPY_FIELDS = PKG_FIELDS.filter((f) => !['source', 'aiWarnings'].includes(f));
router.post('/packages/:id/duplicate', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const pkg = await ownPackage(req);
  if (pkg.status === 'removed') throw forbidden(msg(lang, 'operator.listingRemoved'));
  const src = pkg.toObject();
  const data = Object.fromEntries(COPY_FIELDS.filter((f) => src[f] !== undefined).map((f) => [f, src[f]]));
  const title = `Copy of ${src.title}`.slice(0, 140);
  const copy = await TripPackage.create({ ...data, title, operator: src.operator || req.operator._id, slug: await uniqueSlug(TripPackage, title), status: 'draft', source: 'manual' });
  res.status(201).json({ success: true, data: copy });
}));

router.delete('/packages/:id', loadOperator(), asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const pkg = await ownPackage(req);
  if (await Booking.exists({ package: pkg._id })) throw conflict(msg(lang, 'operator.packageHasBookingsDelete'));
  await TripDeparture.deleteMany({ package: pkg._id });
  await pkg.deleteOne();
  await invalidatePublicTravelCache();
  res.json({ success: true, data: { deleted: true } });
}));

module.exports = router;
