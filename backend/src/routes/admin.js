const mongoose = require('mongoose');
const router = require('express').Router();
const {
  Operator, OperatorVerification, OrganizerVerificationRequest, TripPackage, TripDeparture, Booking, PaymentRecord, RefundRecord, Review, GroupMessage, Report, User, Place, SearchLog, SharedTrip, TrustedContact, SavedItinerary, NotificationLog, AuditLog, ListingView,
} = require('../models');
const { verifyToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/roleGuard');
const { asyncHandler } = require('../middleware/errorHandler');
const { rateLimit } = require('../middleware/rateLimit');
const { badRequest, notFoundErr, conflict, queryFilter } = require('../utils/http');
const { escapeRegex, slugify, isEmail, isPhone } = require('../utils/text');
const { validateName } = require('../utils/authValidation');
const { cleanHttpUrl, cleanMediaUrl } = require('./operator/shared');
const { recordAudit, getRecentApiErrors } = require('../services/audit');
const { invalidatePublicTravelCache } = require('../services/cache');
const { sendEmail } = require('../services/brevo');
const { organizerRequestApprovedTemplate, organizerRequestRejectedTemplate } = require('../services/email.templates');
const { issueApprovalToken } = require('../services/organizerVerification');
const { resolvePublicBaseUrl } = require('../config/origins');
const { getStorage, getFallbackStorages } = require('../services/storage');
const { decodeCursor, buildDescCursorMatch, normalizeLimit, sliceWithCursor } = require('../utils/pagination');
const { releaseSeats, adjustConfirmedSeats } = require('../services/seats');
const { runInTransaction } = require('../config/db');
const { expireStaleBookings, ensureRefundForPaidBooking } = require('../services/bookings');
const { emitBookingLifecycleEvent, emitPackageUpdatedEvent } = require('../services/notifications/dispatcher');
const { emitModerationUpdate, revokeDepartureMembership } = require('../realtime');
const { PLACE_KINDS, PLACE_TYPES } = require('../models/contentConstants');
const { runSystemDataHygieneAudit } = require('../services/optimizer/dataHygieneService');
const { effectiveLang } = require('../utils/locale');
const { msg, reqMsg } = require('../locales/messages');

const adminLimiter = rateLimit({
  windowMs: 60000,
  max: Number(process.env.ADMIN_REQUESTS_PER_MIN) || 120,
  name: 'admin',
  key: (req) => String(req.user._id),
  store: 'fast',
});

function assertId(id, label = 'Resource', lang = 'en') {
  if (!mongoose.isValidObjectId(id)) throw notFoundErr(msg(lang, 'operator.resourceNotFound', { label }));
}

router.use(verifyToken, requireRole('admin'), adminLimiter);

router.get('/stats', asyncHandler(async (req, res) => {
  const [opsPending, orgRequestsPending, opsApproved, pkgsPublished, pkgsTotal, bookingsTotal, bookingsRequested, reportsOpen, users, usersSuspended, sharesTotal, notificationFailures] = await Promise.all([
    Operator.countDocuments({ status: 'pending' }),
    OrganizerVerificationRequest.countDocuments({ status: 'pending' }),
    Operator.countDocuments({ status: 'approved' }),
    TripPackage.countDocuments({ status: 'published' }),
    TripPackage.countDocuments({}),
    Booking.countDocuments({}),
    Booking.countDocuments({ status: 'requested' }),
    Report.countDocuments({ status: 'open' }),
    User.countDocuments({}),
    User.countDocuments({ status: 'suspended' }),
    SharedTrip.countDocuments({}),
    NotificationLog.countDocuments({ status: 'FAILED' }),
  ]);
  res.json({
    success: true,
    data: {
      opsPending, orgRequestsPending, opsApproved, pkgsPublished, pkgsTotal, bookingsTotal, bookingsRequested,
      reportsOpen, users, usersSuspended, sharesTotal, notificationFailures,
    },
  });
}));

/* ---------------------------------- Users ----------------------------------- */

router.get('/users', asyncHandler(async (req, res) => {
  const q = {};
  const role = queryFilter(req.query, 'role');
  if (role) q.role = role;
  const status = queryFilter(req.query, 'status');
  if (status) q.status = status;
  const text = queryFilter(req.query, 'q');
  if (text) {
    const rx = new RegExp(escapeRegex(text), 'i');
    q.$or = [{ name: rx }, { email: rx }];
  }
  const limit = normalizeLimit(req.query.limit, 100, 300);
  const cursorMatch = buildDescCursorMatch(decodeCursor(req.query.cursor), 'createdAt');
  const filter = cursorMatch ? { $and: [q, cursorMatch] } : q;
  const [raw, total] = await Promise.all([
    User.find(filter, { name: 1, username: 1, email: 1, phone: 1, role: 1, status: 1, suspendedReason: 1, emailVerified: 1, phoneVerified: 1, isDemo: 1, createdAt: 1 })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean(),
    User.countDocuments(q),
  ]);
  const { items, hasMore, nextCursor } = sliceWithCursor(raw, limit, (u) => ({ v: new Date(u.createdAt).toISOString(), id: String(u._id) }));
  res.json({ success: true, data: items, pagination: { limit, total, hasMore, nextCursor } });
}));

router.get('/users/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(reqMsg(req, 'admin.userNotFound'));
  const user = await User.findById(req.params.id)
    .select('name username email phone role status suspendedReason suspendedAt emailVerified phoneVerified isDemo preferences lastLoginAt lastLoginMethod savedTrips createdAt updatedAt')
    .lean();
  if (!user) throw notFoundErr(reqMsg(req, 'admin.userNotFound'));

  const [bookingsTotal, bookingsConfirmed, bookingsCancelled, recentBookings, contactsCount, sharesCount, savedPlansCount, operators] = await Promise.all([
    Booking.countDocuments({ user: user._id }),
    Booking.countDocuments({ user: user._id, status: 'confirmed' }),
    Booking.countDocuments({ user: user._id, status: 'cancelled' }),
    Booking.find({ user: user._id })
      .sort({ createdAt: -1 })
      .limit(8)
      .populate('package', 'title slug destination')
      .populate('departure', 'startDate endDate')
      .lean(),
    TrustedContact.countDocuments({ user: user._id }),
    SharedTrip.countDocuments({ user: user._id }),
    SavedItinerary.countDocuments({ user: user._id }),
    Operator.find({ owner: user._id }).sort({ createdAt: -1 }).lean(),
  ]);

  res.json({
    success: true,
    data: {
      user: {
        ...user,
        savedTripsCount: Array.isArray(user.savedTrips) ? user.savedTrips.length : 0,
        savedTrips: undefined,
      },
      dashboard: {
        bookingsTotal,
        bookingsConfirmed,
        bookingsCancelled,
        contactsCount,
        sharesCount,
        savedPlansCount,
        savedTripsCount: Array.isArray(user.savedTrips) ? user.savedTrips.length : 0,
      },
      recentBookings,
      operators,
    },
  });
}));

router.put('/users/:id', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(msg(lang, 'admin.userNotFound'));
  const user = await User.findById(req.params.id);
  if (!user) throw notFoundErr(msg(lang, 'admin.userNotFound'));

  const body = req.body || {};
  const isSelf = String(user._id) === String(req.user._id);
  const updates = {};

  if (body.name !== undefined) {
    const nameCheck = validateName(body.name);
    if (!nameCheck.ok) throw badRequest(nameCheck.message);
    updates.name = nameCheck.value;
  }

  if (body.username !== undefined) {
    const rawUsername = String(body.username || '').trim().toLowerCase();
    if (!rawUsername) {
      updates.username = undefined;
    } else {
      if (!/^[a-z0-9._-]{3,30}$/.test(rawUsername) || !/[a-z]/.test(rawUsername)) {
        throw badRequest(msg(lang, 'auth.usernameInvalid'));
      }
      const existing = await User.findOne({ username: rawUsername, _id: { $ne: user._id } }).select('_id').lean();
      if (existing) throw conflict(msg(lang, 'auth.usernameTaken'));
      updates.username = rawUsername;
    }
  }

  if (body.email !== undefined) {
    const email = String(body.email || '').trim().toLowerCase();
    if (!isEmail(email)) throw badRequest(msg(lang, 'auth.emailInvalid'));
    const existing = await User.findOne({ email, _id: { $ne: user._id } }).select('_id').lean();
    if (existing) throw conflict(msg(lang, 'auth.emailExists'));
    updates.email = email;
  }

  if (body.phone !== undefined) {
    const phone = String(body.phone || '').trim();
    if (!phone) {
      updates.phone = null;
      updates.phoneDigits = null;
    } else {
      if (!isPhone(phone)) throw badRequest(msg(lang, 'auth.invalidLoginIdentifier'));
      updates.phone = phone;
      updates.phoneDigits = phone.replace(/\D/g, '');
    }
  }

  if (body.role !== undefined && body.role !== user.role) {
    if (!['traveler', 'operator', 'admin'].includes(body.role)) {
      throw badRequest(msg(lang, 'http.validationFailed'));
    }
    if (isSelf) throw badRequest(msg(lang, 'admin.cannotSuspendSelf'));
    updates.role = body.role;
  }

  if (body.status !== undefined && body.status !== user.status) {
    if (!['active', 'suspended'].includes(body.status)) {
      throw badRequest(msg(lang, 'http.validationFailed'));
    }
    if (isSelf && body.status === 'suspended') throw badRequest(msg(lang, 'admin.cannotSuspendSelf'));
    updates.status = body.status;
    if (body.status === 'active') {
      updates.suspendedReason = '';
      updates.suspendedAt = null;
    } else {
      const reason = String(body.suspendedReason || body.reason || 'Deactivated by administrator').trim();
      updates.suspendedReason = reason;
      updates.suspendedAt = new Date();
    }
  } else if (body.suspendedReason !== undefined && user.status === 'suspended') {
    updates.suspendedReason = String(body.suspendedReason || '').trim();
  }

  if (body.emailVerified !== undefined) {
    updates.emailVerified = Boolean(body.emailVerified);
    updates.emailVerifiedAt = updates.emailVerified ? (user.emailVerifiedAt || new Date()) : null;
  }
  if (body.phoneVerified !== undefined) {
    updates.phoneVerified = Boolean(body.phoneVerified);
    updates.phoneVerifiedAt = updates.phoneVerified ? (user.phoneVerifiedAt || new Date()) : null;
  }

  Object.assign(user, updates);
  await user.save();

  recordAudit({
    actor: req.user,
    action: 'user.update',
    targetType: 'user',
    targetId: user._id,
    summary: `Updated user ${user.email} (${Object.keys(updates).join(', ') || 'no-op'})`,
    req,
  });

  res.json({ success: true, data: user });
}));

router.post('/users/:id/suspend', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(reqMsg(req, 'admin.userNotFound'));
  if (String(req.params.id) === String(req.user._id)) throw badRequest(reqMsg(req, 'admin.cannotSuspendSelf'));
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) throw badRequest(reqMsg(req, 'admin.suspensionReasonRequired'));
  const user = await User.findByIdAndUpdate(
    req.params.id,
    { $set: { status: 'suspended', suspendedReason: reason, suspendedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!user) throw notFoundErr(reqMsg(req, 'admin.userNotFound'));
  recordAudit({ actor: req.user, action: 'user.suspend', targetType: 'user', targetId: user._id, summary: `Suspended ${user.email}: ${reason}`, req });
  res.json({ success: true, data: user });
}));

router.post('/users/:id/activate', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(reqMsg(req, 'admin.userNotFound'));
  const user = await User.findByIdAndUpdate(
    req.params.id,
    { $set: { status: 'active', suspendedReason: '', suspendedAt: null } },
    { returnDocument: 'after' }
  );
  if (!user) throw notFoundErr(reqMsg(req, 'admin.userNotFound'));
  recordAudit({ actor: req.user, action: 'user.activate', targetType: 'user', targetId: user._id, summary: `Reactivated ${user.email}`, req });
  res.json({ success: true, data: user });
}));

/* -------------------------------- Operators --------------------------------- */

router.get('/operators', asyncHandler(async (req, res) => {
  const q = {};
  const status = queryFilter(req.query, 'status');
  if (status) q.status = status;
  const text = queryFilter(req.query, 'q');
  if (text) {
    const rx = new RegExp(escapeRegex(text), 'i');
    q.$or = [{ businessName: rx }, { location: rx }, { contactEmail: rx }];
  }
  const ops = await Operator.find(q).sort({ status: 1, createdAt: -1 }).populate('owner', 'name email phone role status').lean();
  const ids = ops.map((o) => o._id);
  const [verifs, pkgCounts] = await Promise.all([
    OperatorVerification.find({ operator: { $in: ids } }).sort({ createdAt: -1 }).lean(),
    TripPackage.aggregate([{ $match: { operator: { $in: ids } } }, { $group: { _id: '$operator', total: { $sum: 1 }, published: { $sum: { $cond: [{ $eq: ['$status', 'published'] }, 1, 0] } } } }]),
  ]);
  const vm = new Map();
  for (const v of verifs) if (!vm.has(String(v.operator))) vm.set(String(v.operator), v);
  const pm = new Map(pkgCounts.map((p) => [String(p._id), p]));
  res.json({ success: true, data: ops.map((o) => ({ ...o, verification: vm.get(String(o._id)) || null, packages: pm.get(String(o._id)) || { total: 0, published: 0 } })) });
}));

async function setOperatorStatus(req, status) {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Operator', lang);
  const op = await Operator.findById(req.params.id);
  if (!op) throw notFoundErr(msg(lang, 'admin.operatorNotFound'));
  const note = String(req.body?.note || '').trim();
  if (status === 'rejected' && note.length < 3) throw badRequest(msg(lang, 'admin.operatorReasonRequired'));
  op.status = status;
  op.statusNote = note;
  await op.save();
  if (status === 'rejected') await TripPackage.updateMany({ operator: op._id, status: 'published' }, { $set: { status: 'unpublished' } });
  await invalidatePublicTravelCache();
  recordAudit({ actor: req.user, action: `operator.${status}`, targetType: 'operator', targetId: op._id, summary: `${status === 'approved' ? 'Approved' : 'Rejected'} organizer ${op.businessName}`, req });
  return op;
}

router.get('/operators/:id', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Operator', lang);
  const op = await Operator.findById(req.params.id).populate('owner', 'name username email phone role status emailVerified phoneVerified createdAt').lean();
  if (!op) throw notFoundErr(msg(lang, 'admin.operatorNotFound'));

  const [verification, packages, bookingsTotal, bookingsRequested, bookingsConfirmed, bookingsCancelled, recentBookings, departuresCount] = await Promise.all([
    OperatorVerification.findOne({ operator: op._id }).sort({ createdAt: -1 }).lean(),
    TripPackage.find({ operator: op._id })
      .sort({ updatedAt: -1 })
      .select('title slug destination durationDays basePrice currency status approvalStatus createdAt updatedAt')
      .lean(),
    Booking.countDocuments({ operator: op._id }),
    Booking.countDocuments({ operator: op._id, status: 'requested' }),
    Booking.countDocuments({ operator: op._id, status: 'confirmed' }),
    Booking.countDocuments({ operator: op._id, status: 'cancelled' }),
    Booking.find({ operator: op._id })
      .sort({ createdAt: -1 })
      .limit(8)
      .populate('user', 'name email phone')
      .populate('package', 'title slug')
      .populate('departure', 'startDate endDate')
      .lean(),
    TripDeparture.countDocuments({ operator: op._id }),
  ]);

  const pkgsPublished = packages.filter((p) => p.status === 'published').length;
  res.json({
    success: true,
    data: {
      operator: op,
      verification,
      dashboard: {
        packagesTotal: packages.length,
        pkgsPublished,
        departuresCount,
        bookingsTotal,
        bookingsRequested,
        bookingsConfirmed,
        bookingsCancelled,
      },
      packages,
      recentBookings,
    },
  });
}));

router.put('/operators/:id', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Operator', lang);
  const op = await Operator.findById(req.params.id);
  if (!op) throw notFoundErr(msg(lang, 'admin.operatorNotFound'));

  const body = req.body || {};
  const updates = {};

  if (body.businessName !== undefined) {
    const name = String(body.businessName || '').trim();
    if (name.length < 2 || name.length > 120) throw badRequest(msg(lang, 'operator.businessNameRequired'));
    updates.businessName = name;
  }
  if (body.organiserType !== undefined) {
    if (body.organiserType !== null && body.organiserType !== '' && !['independent', 'company', 'community', 'creator'].includes(body.organiserType)) {
      throw badRequest(msg(lang, 'operator.chooseOrganiserType'));
    }
    updates.organiserType = body.organiserType || null;
  }
  if (body.description !== undefined) updates.description = String(body.description || '').trim();
  if (body.contactEmail !== undefined) {
    const email = String(body.contactEmail || '').trim().toLowerCase();
    if (email && !isEmail(email)) throw badRequest(msg(lang, 'operator.validContactEmailRequired'));
    updates.contactEmail = email;
  }
  if (body.contactPhone !== undefined) {
    const phone = String(body.contactPhone || '').trim();
    if (phone && !isPhone(phone)) throw badRequest(msg(lang, 'operator.contactPhoneInvalid'));
    updates.contactPhone = phone;
  }
  if (body.location !== undefined) updates.location = String(body.location || '').trim();
  if (body.instagram !== undefined) updates.instagram = String(body.instagram || '').trim();
  if (body.website !== undefined) updates.website = cleanHttpUrl(body.website, 'Website', lang);
  if (body.logoUrl !== undefined) updates.logoUrl = cleanMediaUrl(body.logoUrl, 'Logo URL', lang);
  if (body.foundedYear !== undefined) {
    if (body.foundedYear === '' || body.foundedYear === null) {
      updates.foundedYear = null;
    } else {
      const y = Number(body.foundedYear);
      if (!Number.isInteger(y) || y < 1950 || y > new Date().getFullYear()) throw badRequest(msg(lang, 'operator.foundedYearInvalid'));
      updates.foundedYear = y;
    }
  }
  if (body.status !== undefined && ['pending', 'approved', 'rejected'].includes(body.status)) {
    updates.status = body.status;
    if (body.status === 'rejected') {
      await TripPackage.updateMany({ operator: op._id, status: 'published' }, { $set: { status: 'unpublished' } });
    }
  }
  if (body.statusNote !== undefined) updates.statusNote = String(body.statusNote || '').trim();

  Object.assign(op, updates);
  await op.save();
  await invalidatePublicTravelCache();

  recordAudit({
    actor: req.user,
    action: 'operator.update',
    targetType: 'operator',
    targetId: op._id,
    summary: `Updated organizer ${op.businessName} (${Object.keys(updates).join(', ') || 'no-op'})`,
    req,
  });

  res.json({ success: true, data: op });
}));

router.post('/operators/:id/activate', asyncHandler(async (req, res) => {
  const op = await setOperatorStatus(req, 'approved');
  if (op.owner && req.body?.activateOwner !== false) {
    await User.findByIdAndUpdate(op.owner, { $set: { status: 'active', suspendedReason: '', suspendedAt: null } });
  }
  res.json({ success: true, data: op });
}));

router.post('/operators/:id/deactivate', asyncHandler(async (req, res) => {
  const reason = String(req.body?.note || req.body?.reason || '').trim();
  req.body = { ...(req.body || {}), note: reason || 'Deactivated by administrator' };
  const op = await setOperatorStatus(req, 'rejected');
  if (op.owner && req.body?.suspendOwner) {
    await User.findByIdAndUpdate(op.owner, {
      $set: { status: 'suspended', suspendedReason: req.body.note, suspendedAt: new Date() },
    });
  }
  res.json({ success: true, data: op });
}));

router.post('/operators/:id/approve', asyncHandler(async (req, res) => res.json({ success: true, data: await setOperatorStatus(req, 'approved') })));
router.post('/operators/:id/reject', asyncHandler(async (req, res) => res.json({ success: true, data: await setOperatorStatus(req, 'rejected') })));

router.post('/operators/:id/verification', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Operator', lang);
  const op = await Operator.findById(req.params.id);
  if (!op) throw notFoundErr(msg(lang, 'admin.operatorNotFound'));
  const v = await OperatorVerification.findOne({ operator: op._id }).sort({ createdAt: -1 });
  if (!v) throw badRequest(msg(lang, 'admin.noVerificationDetails'));
  const decision = req.body?.decision;
  if (!['verified', 'rejected'].includes(decision)) throw badRequest(msg(lang, 'admin.verificationDecisionInvalid'));
  v.status = decision;
  v.reviewNote = String(req.body?.note || '');
  v.reviewedBy = req.user._id;
  v.reviewedAt = new Date();
  await v.save();
  op.verifiedAt = decision === 'verified' ? new Date() : null;
  await op.save();
  recordAudit({ actor: req.user, action: `operator.verification_${decision}`, targetType: 'operator', targetId: op._id, summary: `Verification ${decision} for ${op.businessName}`, req });
  res.json({ success: true, data: { operator: op, verification: v } });
}));

/* --------------------------------- Packages --------------------------------- */

router.get('/packages', asyncHandler(async (req, res) => {
  const q = {};
  const status = queryFilter(req.query, 'status');
  if (status) q.status = status;
  const approval = queryFilter(req.query, 'approvalStatus');
  if (approval) q.approvalStatus = approval;
  const text = queryFilter(req.query, 'q');
  if (text) q.title = new RegExp(escapeRegex(text), 'i');
  const limit = normalizeLimit(req.query.limit, 100, 300);
  const cursorMatch = buildDescCursorMatch(decodeCursor(req.query.cursor), 'updatedAt');
  const filter = cursorMatch ? { $and: [q, cursorMatch] } : q;
  const [raw, total] = await Promise.all([
    TripPackage.find(filter, {
      title: 1,
      slug: 1,
      destination: 1,
      region: 1,
      durationDays: 1,
      basePrice: 1,
      currency: 1,
      status: 1,
      approvalStatus: 1,
      approvalNote: 1,
      removedReason: 1,
      operator: 1,
      isDemo: 1,
      createdAt: 1,
      updatedAt: 1,
    })
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate('operator', 'businessName slug status')
      .lean(),
    TripPackage.countDocuments(q),
  ]);
  const { items, hasMore, nextCursor } = sliceWithCursor(raw, limit, (p) => ({ v: new Date(p.updatedAt).toISOString(), id: String(p._id) }));
  res.json({ success: true, data: items, pagination: { limit, total, hasMore, nextCursor } });
}));

router.post('/packages/:id/approve', asyncHandler(async (req, res) => {
  assertId(req.params.id, 'Package');
  const pkg = await TripPackage.findByIdAndUpdate(
    req.params.id,
    { $set: { approvalStatus: 'approved', approvalNote: String(req.body?.note || '') } },
    { returnDocument: 'after' }
  );
  if (!pkg) throw notFoundErr(reqMsg(req, 'operator.packageNotFound'));
  await invalidatePublicTravelCache();
  recordAudit({ actor: req.user, action: 'package.approve', targetType: 'package', targetId: pkg._id, summary: `Approved trip "${pkg.title}"`, req });
  res.json({ success: true, data: pkg });
}));

router.post('/packages/:id/reject', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Package', lang);
  const note = String(req.body?.note || req.body?.reason || '').trim();
  if (note.length < 3) throw badRequest(msg(lang, 'admin.packageRejectReasonRequired'));
  const beforePkg = await TripPackage.findById(req.params.id).lean();
  const pkg = await TripPackage.findByIdAndUpdate(
    req.params.id,
    { $set: { approvalStatus: 'rejected', approvalNote: note, status: 'unpublished' } },
    { returnDocument: 'after' }
  );
  if (!pkg) throw notFoundErr(msg(lang, 'operator.packageNotFound'));
  if (beforePkg) emitPackageUpdatedEvent({ before: beforePkg, after: pkg.toObject() });
  await invalidatePublicTravelCache();
  recordAudit({ actor: req.user, action: 'package.reject', targetType: 'package', targetId: pkg._id, summary: `Rejected trip "${pkg.title}": ${note}`, req });
  res.json({ success: true, data: pkg });
}));

router.post('/packages/:id/remove', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Package', lang);
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) throw badRequest(msg(lang, 'admin.packageRemoveReasonRequired'));
  const beforePkg = await TripPackage.findById(req.params.id).lean();
  const pkg = await TripPackage.findByIdAndUpdate(req.params.id, { $set: { status: 'removed', removedReason: reason } }, { returnDocument: 'after' });
  if (!pkg) throw notFoundErr(msg(lang, 'operator.packageNotFound'));
  if (beforePkg) emitPackageUpdatedEvent({ before: beforePkg, after: pkg.toObject() });
  await invalidatePublicTravelCache();
  recordAudit({ actor: req.user, action: 'package.remove', targetType: 'package', targetId: pkg._id, summary: `Removed trip "${pkg.title}": ${reason}`, req });
  res.json({ success: true, data: pkg });
}));

router.post('/packages/:id/restore', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Package', lang);
  const beforePkg = await TripPackage.findOne({ _id: req.params.id, status: 'removed' }).lean();
  const pkg = await TripPackage.findOneAndUpdate({ _id: req.params.id, status: 'removed' }, { $set: { status: 'unpublished', removedReason: '' } }, { returnDocument: 'after' });
  if (!pkg) throw notFoundErr(msg(lang, 'admin.removedPackageNotFound'));
  if (beforePkg) emitPackageUpdatedEvent({ before: beforePkg, after: pkg.toObject() });
  await invalidatePublicTravelCache();
  recordAudit({ actor: req.user, action: 'package.restore', targetType: 'package', targetId: pkg._id, summary: `Restored trip "${pkg.title}"`, req });
  res.json({ success: true, data: pkg });
}));

/* ------------------------ Destinations & Pickup Cities ----------------------- */

router.get('/places', asyncHandler(async (req, res) => {
  const q = {};
  const kind = queryFilter(req.query, 'kind');
  if (kind) q.kind = kind;
  const text = queryFilter(req.query, 'q');
  if (text) {
    const rx = new RegExp(escapeRegex(text), 'i');
    q.$or = [{ name: rx }, { state: rx }, { aliases: rx }];
  }
  const limit = normalizeLimit(req.query.limit, 150, 300);
  const cursorObj = decodeCursor(req.query.cursor);
  const filter = cursorObj && mongoose.isValidObjectId(cursorObj.id)
    ? { $and: [q, { _id: { $gt: new mongoose.Types.ObjectId(cursorObj.id) } }] }
    : q;
  const [raw, total] = await Promise.all([
    Place.find(filter, 'slug name kind placeType state country contentStatus featured coordinates aliases order').sort({ featured: -1, kind: 1, name: 1, _id: 1 }).limit(limit + 1).lean(),
    Place.countDocuments(q),
  ]);
  const { items, hasMore, nextCursor } = sliceWithCursor(raw, limit, (p) => ({ id: String(p._id) }));
  res.json({ success: true, data: items, pagination: { limit, total, hasMore, nextCursor } });
}));

router.post('/places', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { name, kind, placeType, state, country, aliases, intro, coordinates } = req.body || {};
  if (!name || String(name).trim().length < 2) throw badRequest(msg(lang, 'admin.placeNameRequired'));
  if (!PLACE_KINDS.includes(kind)) throw badRequest(msg(lang, 'admin.placeKindInvalid'));
  const resolvedType = PLACE_TYPES.includes(placeType) ? placeType : (kind === 'city' ? 'city' : 'town');
  if (!state || String(state).trim().length < 2) throw badRequest(msg(lang, 'admin.stateRequired'));
  const slug = slugify(req.body.slug || name);
  if (await Place.exists({ slug })) throw conflict(msg(lang, 'admin.placeSlugExists'));

  let coords = null;
  if (coordinates && coordinates.lat != null && coordinates.lng != null && coordinates.lat !== '' && coordinates.lng !== '') {
    const lat = Number(coordinates.lat);
    const lng = Number(coordinates.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw badRequest(msg(lang, 'admin.invalidCoords'));
    }
    coords = { lat, lng };
  }

  const place = await Place.create({
    slug,
    name: String(name).trim(),
    kind,
    placeType: resolvedType,
    state: String(state).trim(),
    country: String(country || 'India').trim(),
    aliases: Array.isArray(aliases) ? aliases.map((a) => String(a).trim().toLowerCase()).filter(Boolean) : [],
    intro: String(intro || '').trim().slice(0, 600),
    coordinates: coords,
    featured: false,
    contentStatus: 'published',
  });
  recordAudit({ actor: req.user, action: 'place.create', targetType: 'place', targetId: place._id, summary: `Added ${kind} ${place.name}, ${place.state}`, req });
  await invalidatePublicTravelCache();
  res.status(201).json({ success: true, data: place });
}));

router.put('/places/:id', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(msg(lang, 'misc.placeNotFound'));
  const place = await Place.findById(req.params.id);
  if (!place) throw notFoundErr(msg(lang, 'misc.placeNotFound'));
  const { name, state, country, intro, contentStatus, coordinates } = req.body || {};
  if (name !== undefined) place.name = String(name).trim();
  if (state !== undefined) place.state = String(state).trim();
  if (country !== undefined) place.country = String(country).trim();
  if (intro !== undefined) place.intro = String(intro).trim().slice(0, 600);
  if (['draft', 'published'].includes(contentStatus)) place.contentStatus = contentStatus;
  if (coordinates !== undefined) {
    if (!coordinates || coordinates.lat === '' || coordinates.lng === '' || coordinates.lat == null || coordinates.lng == null) {
      place.coordinates = null;
    } else {
      const lat = Number(coordinates.lat);
      const lng = Number(coordinates.lng);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        throw badRequest(msg(lang, 'admin.invalidCoords'));
      }
      place.coordinates = { lat, lng };
    }
  }
  await place.save();
  await invalidatePublicTravelCache();
  recordAudit({ actor: req.user, action: 'place.update', targetType: 'place', targetId: place._id, summary: `Updated place ${place.name}`, req });
  res.json({ success: true, data: place });
}));

router.delete('/places/:id', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(msg(lang, 'misc.placeNotFound'));
  const place = await Place.findById(req.params.id);
  if (!place) throw notFoundErr(msg(lang, 'misc.placeNotFound'));
  if (place.featured) throw conflict(msg(lang, 'admin.featuredDeleteBlocked'));
  await place.deleteOne();
  await invalidatePublicTravelCache();
  recordAudit({ actor: req.user, action: 'place.delete', targetType: 'place', targetId: place._id, summary: `Deleted place ${place.name}`, req });
  res.json({ success: true, data: { deleted: true } });
}));

/* --------------------------------- Bookings --------------------------------- */

router.get('/bookings', asyncHandler(async (req, res) => {
  await expireStaleBookings({ maxAgeMs: 15_000 });
  const q = {};
  const status = queryFilter(req.query, 'status');
  if (status) q.status = status;
  const text = queryFilter(req.query, 'q');
  if (text) {
    const rx = new RegExp(escapeRegex(text), 'i');
    q.$or = [{ reference: rx }, { 'contact.name': rx }, { 'contact.email': rx }];
  }
  const limit = normalizeLimit(req.query.limit, 100, 300);
  const cursorMatch = buildDescCursorMatch(decodeCursor(req.query.cursor), 'createdAt');
  const filter = cursorMatch ? { $and: [q, cursorMatch] } : q;

  const [raw, total] = await Promise.all([
    Booking.find(filter, {
      reference: 1,
      status: 1,
      seats: 1,
      totalAmount: 1,
      currency: 1,
      contact: 1,
      package: 1,
      operator: 1,
      departure: 1,
      createdAt: 1,
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate('package', 'title slug')
      .populate('operator', 'businessName')
      .populate('departure', 'startDate endDate')
      .lean(),
    Booking.countDocuments(q),
  ]);

  const { items, hasMore, nextCursor } = sliceWithCursor(raw, limit, (b) => ({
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
  res.json({
    success: true,
    data: items.map((b) => ({
      ...b,
      amountReceived: pm.get(String(b._id)) || 0,
      refund: rm.get(String(b._id)) || null,
    })),
    pagination: { limit, total, hasMore, nextCursor },
  });
}));

router.get('/bookings/:id', asyncHandler(async (req, res) => {
  assertId(req.params.id, 'Booking');
  await expireStaleBookings({ bookingId: req.params.id });
  const b = await Booking.findById(req.params.id)
    .populate('package', 'title slug')
    .populate('operator', 'businessName slug contactEmail contactPhone')
    .populate('departure', 'startDate endDate seatsAvailable totalCapacity')
    .populate('user', 'name email phone')
    .lean();
  if (!b) throw notFoundErr(reqMsg(req, 'bookings.notFound'));
  const [payments, refunds] = await Promise.all([
    PaymentRecord.find({ booking: b._id }).sort({ createdAt: -1 }).lean(),
    RefundRecord.find({ booking: b._id }).sort({ createdAt: -1 }).lean(),
  ]);
  res.json({ success: true, data: { ...b, payments, refunds } });
}));

router.post('/bookings/:id/cancel', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Booking', lang);
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (reason.length < 5) throw badRequest(msg(lang, 'admin.cancelReasonMin5'));
  await expireStaleBookings({ bookingId: req.params.id });

  const existing = await Booking.findById(req.params.id).lean();
  if (!existing) throw notFoundErr(msg(lang, 'bookings.notFound'));
  if (!['requested', 'confirmed'].includes(existing.status)) {
    throw conflict(msg(lang, 'bookings.cannotCancelStatus', { status: existing.status }));
  }

  const { before, updated, refund } = await runInTransaction(async (session) => {
    const opt = session ? { session } : {};
    const prev = await Booking.findOneAndUpdate(
      { _id: existing._id, status: { $in: ['requested', 'confirmed'] } },
      {
        $set: { status: 'cancelled' },
        $push: { history: { status: 'cancelled', note: `Cancelled by administrator: ${reason}`, by: req.user._id } },
      },
      { returnDocument: 'before', ...opt }
    );
    if (!prev) throw conflict(msg(lang, 'bookings.statusChangedRefresh'));

    await releaseSeats(prev.departure, prev.seats, { session });
    let createdRefund = null;
    if (prev.status === 'confirmed') {
      await adjustConfirmedSeats(prev.departure, -prev.seats, { session });
      createdRefund = await ensureRefundForPaidBooking({
        booking: prev,
        reason: `Admin intervention: ${reason}`,
        requestedBy: req.user._id,
        session,
      });
    }
    const fresh = await Booking.findById(prev._id, null, opt).lean();
    return { before: prev, updated: fresh, refund: createdRefund };
  });

  recordAudit({
    actor: req.user,
    action: 'admin.booking_cancel',
    targetType: 'booking',
    targetId: before._id,
    summary: `Admin cancelled booking ${before.reference}: ${reason}`,
    req,
  });

  await revokeDepartureMembership(before.departure, before.user, 'Booking cancelled by administrator');
  emitBookingLifecycleEvent({
    bookingId: updated._id,
    kind: 'booking_cancelled',
    reason: `Cancelled by administrator: ${reason}`,
    refundAmount: refund?.amount || null,
  });

  res.json({ success: true, data: { ...updated, ...(refund ? { refund } : {}) } });
}));

/* --------------------------------- Reviews ---------------------------------- */

router.get('/reviews', asyncHandler(async (req, res) => {
  const q = {};
  const hidden = queryFilter(req.query, 'hidden');
  if (hidden === 'true') q.hidden = true;
  else if (hidden === 'false') q.hidden = false;
  const text = queryFilter(req.query, 'q');
  if (text) q.comment = new RegExp(escapeRegex(text), 'i');

  const limit = normalizeLimit(req.query.limit, 100, 300);
  const cursorMatch = buildDescCursorMatch(decodeCursor(req.query.cursor), 'createdAt');
  const filter = cursorMatch ? { $and: [q, cursorMatch] } : q;

  const [raw, total] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate('package', 'title slug')
      .populate('operator', 'businessName slug')
      .populate('user', 'name email')
      .lean(),
    Review.countDocuments(q),
  ]);
  const { items, hasMore, nextCursor } = sliceWithCursor(raw, limit, (r) => ({ v: new Date(r.createdAt).toISOString(), id: String(r._id) }));
  res.json({ success: true, data: items, pagination: { limit, total, hasMore, nextCursor } });
}));

router.post('/reviews/:id/hide', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Review', lang);
  const reason = String(req.body?.reason || req.body?.note || '').trim().slice(0, 500);
  if (reason.length < 3) throw badRequest(msg(lang, 'admin.moderationReasonRequired'));
  const r = await Review.findByIdAndUpdate(
    req.params.id,
    { $set: { hidden: true, moderationReason: reason, moderatedBy: req.user._id, moderatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!r) throw notFoundErr(msg(lang, 'admin.reviewNotFound'));
  recordAudit({ actor: req.user, action: 'review.hide', targetType: 'review', targetId: r._id, summary: `Hid review ${r._id}: ${reason}`, req });
  res.json({ success: true, data: r });
}));

router.post('/reviews/:id/restore', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Review', lang);
  const note = String(req.body?.note || '').trim().slice(0, 500);
  const r = await Review.findByIdAndUpdate(
    req.params.id,
    { $set: { hidden: false, moderationReason: note, moderatedBy: req.user._id, moderatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!r) throw notFoundErr(msg(lang, 'admin.reviewNotFound'));
  recordAudit({ actor: req.user, action: 'review.restore', targetType: 'review', targetId: r._id, summary: `Restored review ${r._id}`, req });
  res.json({ success: true, data: r });
}));

/* --------------------------------- Reports ---------------------------------- */

router.get('/reports', asyncHandler(async (req, res) => {
  const q = {};
  const status = queryFilter(req.query, 'status');
  if (status) q.status = status;
  const reports = await Report.find(q).sort({ createdAt: -1 }).populate('reporter', 'name email').lean();
  const pkgIds = reports.filter((r) => r.targetType === 'package').map((r) => r.targetId);
  const opIds = reports.filter((r) => r.targetType === 'operator').map((r) => r.targetId);
  const bookingIds = reports.filter((r) => r.targetType === 'booking').map((r) => r.targetId);
  const messageIds = reports.filter((r) => r.targetType === 'message').map((r) => r.targetId);
  const [pkgs, ops, bookings, messages] = await Promise.all([
    TripPackage.find({ _id: { $in: pkgIds } }, 'title slug status').lean(),
    Operator.find({ _id: { $in: opIds } }, 'businessName slug status').lean(),
    Booking.find({ _id: { $in: bookingIds } }, 'reference status').lean(),
    GroupMessage.find({ _id: { $in: messageIds } }, 'body hidden authorRole departure createdAt').lean(),
  ]);
  const tm = new Map([...pkgs, ...ops, ...bookings, ...messages].map((t) => [String(t._id), t]));
  res.json({ success: true, data: reports.map((r) => ({ ...r, target: tm.get(String(r.targetId)) || null })) });
}));

router.post('/messages/:id/hide', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Message', lang);
  const reason = String(req.body?.reason || req.body?.note || '').trim().slice(0, 300);
  if (reason.length < 3) throw badRequest(msg(lang, 'admin.moderationReasonRequired'));
  const m = await GroupMessage.findByIdAndUpdate(req.params.id, { $set: { hidden: true } }, { returnDocument: 'after' });
  if (!m) throw notFoundErr(msg(lang, 'groups.messageNotFound'));
  recordAudit({ actor: req.user, action: 'message.hide', targetType: 'message', targetId: m._id, summary: `Hid group message ${m._id}: ${reason}`, req });
  emitModerationUpdate({ departureId: m.departure, messageId: m._id, hidden: true });
  res.json({ success: true, data: m });
}));

router.post('/messages/:id/restore', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Message', lang);
  const m = await GroupMessage.findByIdAndUpdate(req.params.id, { $set: { hidden: false } }, { returnDocument: 'after' });
  if (!m) throw notFoundErr(msg(lang, 'groups.messageNotFound'));
  recordAudit({ actor: req.user, action: 'message.restore', targetType: 'message', targetId: m._id, summary: `Restored group message ${m._id}`, req });
  emitModerationUpdate({ departureId: m.departure, messageId: m._id, hidden: false });
  res.json({ success: true, data: m });
}));

router.post('/reports/:id/resolve', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  assertId(req.params.id, 'Report', lang);
  const status = req.body?.status;
  if (!['resolved', 'dismissed'].includes(status)) throw badRequest(msg(lang, 'admin.reportStatusInvalid'));
  const r = await Report.findByIdAndUpdate(req.params.id, { $set: { status, resolutionNote: String(req.body?.note || ''), resolvedBy: req.user._id } }, { returnDocument: 'after' });
  if (!r) throw notFoundErr(msg(lang, 'admin.reportNotFound'));
  recordAudit({ actor: req.user, action: `report.${status}`, targetType: 'report', targetId: r._id, summary: `Report ${status}`, req });
  res.json({ success: true, data: r });
}));

/* ---------------------- Analytics, Audit Logs & Errors ---------------------- */

router.get('/analytics', asyncHandler(async (req, res) => {
  const [topDestinations, topPickups, topViewed, totalSearches, shareStats] = await Promise.all([
    SearchLog.aggregate([
      { $match: { destination: { $ne: '' } } },
      { $group: { _id: { $toLower: '$destination' }, label: { $first: '$destination' }, searches: { $sum: 1 }, lastAt: { $max: '$createdAt' } } },
      { $sort: { searches: -1 } },
      { $limit: 10 },
    ]),
    SearchLog.aggregate([
      { $match: { pickupCity: { $ne: '' } } },
      { $group: { _id: { $toLower: '$pickupCity' }, label: { $first: '$pickupCity' }, searches: { $sum: 1 } } },
      { $sort: { searches: -1 } },
      { $limit: 10 },
    ]),
    ListingView.aggregate([
      { $group: { _id: '$package', views: { $sum: '$count' } } },
      { $sort: { views: -1 } },
      { $limit: 10 },
      { $lookup: { from: 'trippackages', localField: '_id', foreignField: '_id', as: 'pkg' } },
      { $unwind: { path: '$pkg', preserveNullAndEmptyArrays: true } },
      { $project: { views: 1, title: '$pkg.title', slug: '$pkg.slug', destination: '$pkg.destination' } },
    ]),
    SearchLog.countDocuments({}),
    SharedTrip.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);
  res.json({
    success: true,
    data: {
      totalSearches,
      topDestinations,
      topPickups,
      topViewed,
      sharesByStatus: Object.fromEntries(shareStats.map((s) => [s._id, s.count])),
    },
  });
}));

router.get('/audit-logs', asyncHandler(async (req, res) => {
  const action = queryFilter(req.query, 'action');
  const q = action ? { action: new RegExp(escapeRegex(action), 'i') } : {};
  const logs = await AuditLog.find(q).sort({ createdAt: -1 }).limit(150).lean();
  res.json({ success: true, data: logs });
}));

router.get('/optimization-audit', asyncHandler(async (req, res) => {
  const report = await runSystemDataHygieneAudit();
  res.json({ success: true, data: report });
}));

router.get('/errors', asyncHandler(async (req, res) => {
  const notificationErrors = await NotificationLog.find({ status: 'FAILED' }).sort({ createdAt: -1 }).limit(100).lean();
  res.json({
    success: true,
    data: {
      apiErrors: getRecentApiErrors(),
      notificationErrors,
    },
  });
}));

/* ---------------------- Organizer Verification Requests ---------------------- */

router.get('/organizer-requests', asyncHandler(async (req, res) => {
  const q = {};
  const status = queryFilter(req.query, 'status');
  if (status && ['pending', 'approved', 'rejected'].includes(status)) {
    q.status = status;
  }
  const text = queryFilter(req.query, 'q');
  if (text) {
    const rx = new RegExp(escapeRegex(text), 'i');
    q.$or = [{ fullName: rx }, { email: rx }, { organizationName: rx }, { phone: rx }];
  }
  const limit = normalizeLimit(req.query.limit, 60, 200);
  const cursorMatch = buildDescCursorMatch(decodeCursor(req.query.cursor), 'submittedAt');
  const filter = cursorMatch ? { $and: [q, cursorMatch] } : q;

  const [raw, totalFiltered, pendingCount, approvedCount, rejectedCount] = await Promise.all([
    OrganizerVerificationRequest.find(filter)
      .sort({ submittedAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate('reviewedBy', 'name email')
      .populate('accountCreatedUser', 'name email status organizerApprovalStatus createdAt')
      .lean(),
    OrganizerVerificationRequest.countDocuments(q),
    OrganizerVerificationRequest.countDocuments({ status: 'pending' }),
    OrganizerVerificationRequest.countDocuments({ status: 'approved' }),
    OrganizerVerificationRequest.countDocuments({ status: 'rejected' }),
  ]);

  const { items, hasMore, nextCursor } = sliceWithCursor(raw, limit, (r) => ({
    v: new Date(r.submittedAt || r.createdAt).toISOString(),
    id: String(r._id),
  }));

  res.json({
    success: true,
    data: {
      items,
      counts: {
        pending: pendingCount,
        approved: approvedCount,
        rejected: rejectedCount,
        total: pendingCount + approvedCount + rejectedCount,
      },
      pagination: { limit, total: totalFiltered, hasMore, nextCursor },
    },
  });
}));

router.get('/organizer-requests/:id', asyncHandler(async (req, res) => {
  assertId(req.params.id, 'Verification Request');
  const item = await OrganizerVerificationRequest.findById(req.params.id)
    .populate('reviewedBy', 'name email')
    .populate('accountCreatedUser', 'name email status organizerApprovalStatus createdAt')
    .populate('auditHistory.actor', 'name email role')
    .lean();
  if (!item) throw notFoundErr('Organizer verification request not found.');
  res.json({ success: true, data: item });
}));

router.get('/organizer-requests/:id/documents/:docIndex', asyncHandler(async (req, res) => {
  assertId(req.params.id, 'Verification Request');
  const docIndex = Number(req.params.docIndex);
  if (!Number.isInteger(docIndex) || docIndex < 0) throw badRequest('Invalid document index.');
  const item = await OrganizerVerificationRequest.findById(req.params.id).lean();
  if (!item) throw notFoundErr('Organizer verification request not found.');
  const docMeta = Array.isArray(item.supportingDocuments) ? item.supportingDocuments[docIndex] : null;
  if (!docMeta || !docMeta.storageKey) throw notFoundErr('Supporting document not found.');

  const chain = [getStorage(), ...getFallbackStorages()];
  let file = null;
  for (const adapter of chain) {
    // eslint-disable-next-line no-await-in-loop -- ordered storage fallback resolution
    file = await adapter.open(docMeta.storageKey).catch(() => null);
    if (file) break;
  }
  if (!file) throw notFoundErr('Stored document file is unavailable.');

  const safeName = String(docMeta.fileName || docMeta.storageKey).replace(/[^A-Za-z0-9._-]/g, '_');
  res.set({
    'Content-Type': file.contentType || docMeta.mimeType || 'application/octet-stream',
    'Content-Length': String(file.size),
    'Content-Disposition': `inline; filename="${safeName}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  file.stream.once('error', () => {
    if (res.headersSent) return res.destroy();
    return res.status(500).end();
  });
  return file.stream.pipe(res);
}));

router.post('/organizer-requests/:id/approve', asyncHandler(async (req, res) => {
  assertId(req.params.id, 'Verification Request');
  const doc = await OrganizerVerificationRequest.findById(req.params.id).select('+approvalTokenHash');
  if (!doc) throw notFoundErr('Organizer verification request not found.');
  if (doc.accountCreatedUser) {
    throw conflict('An organizer account has already been created for this verification request.');
  }

  const now = new Date();
  const adminNotes = String(req.body?.note || req.body?.adminNotes || '').trim().slice(0, 1000);
  const { rawToken, tokenHash, expiresAt, expiresHours } = issueApprovalToken(now);

  doc.status = 'approved';
  doc.rejectionReason = '';
  if (adminNotes) doc.adminNotes = adminNotes;
  doc.approvalTokenHash = tokenHash;
  doc.approvalTokenExpiresAt = expiresAt;
  doc.approvalTokenUsedAt = null;
  doc.reviewedBy = req.user._id;
  doc.reviewedAt = now;
  doc.approvedAt = now;
  doc.rejectedAt = null;
  doc.auditHistory.push({
    action: 'request.approved',
    status: 'approved',
    actor: req.user._id,
    actorEmail: req.user.email,
    note: adminNotes || 'Admin approved organizer verification request',
    at: now,
  });
  await doc.save();

  const publicBase = resolvePublicBaseUrl(req, process.env);
  const activationUrl = `${publicBase}/register?role=operator&approvalToken=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(doc.email)}`;
  const mail = organizerRequestApprovedTemplate({
    fullName: doc.fullName,
    organizationName: doc.organizationName,
    email: doc.email,
    activationUrl,
    expiresHours,
    lang: doc.preferredLanguage || 'en',
  });
  const mailRes = await sendEmail({
    to: doc.email,
    ...mail,
    tags: ['organizer-verification-approved'],
  }).catch((e) => ({ ok: false, error: e?.message || 'Email delivery failed' }));

  recordAudit({
    actor: req.user,
    action: 'organizer_verification.approve',
    targetType: 'system',
    targetId: doc._id,
    summary: `Approved organizer request for ${doc.email} (${doc.organizationName})`,
    req,
  });

  const populated = await OrganizerVerificationRequest.findById(doc._id)
    .populate('reviewedBy', 'name email')
    .populate('accountCreatedUser', 'name email status organizerApprovalStatus createdAt')
    .lean();

  res.json({
    success: true,
    data: {
      request: populated,
      activationUrl,
      tokenExpiresAt: expiresAt,
      emailDelivery: {
        ok: Boolean(mailRes?.ok),
        provider: mailRes?.provider || 'brevo',
        error: mailRes?.ok ? '' : (mailRes?.error || 'Failed to send approval email.'),
      },
    },
  });
}));

router.post('/organizer-requests/:id/reject', asyncHandler(async (req, res) => {
  assertId(req.params.id, 'Verification Request');
  const reason = String(req.body?.reason || req.body?.note || '').trim().slice(0, 1000);
  if (reason.length < 3) {
    throw badRequest('Provide a rejection reason (minimum 3 characters).');
  }
  const doc = await OrganizerVerificationRequest.findById(req.params.id).select('+approvalTokenHash');
  if (!doc) throw notFoundErr('Organizer verification request not found.');

  const now = new Date();
  doc.status = 'rejected';
  doc.rejectionReason = reason;
  doc.approvalTokenHash = null;
  doc.approvalTokenExpiresAt = null;
  doc.reviewedBy = req.user._id;
  doc.reviewedAt = now;
  doc.rejectedAt = now;
  doc.auditHistory.push({
    action: 'request.rejected',
    status: 'rejected',
    actor: req.user._id,
    actorEmail: req.user.email,
    note: reason,
    at: now,
  });
  await doc.save();

  if (doc.accountCreatedUser) {
    await User.updateOne(
      { _id: doc.accountCreatedUser },
      {
        $set: { organizerApprovalStatus: 'rejected', organizerRejectionReason: reason },
        $inc: { tokenVersion: 1 },
      },
    );
  }

  const publicBase = resolvePublicBaseUrl(req, process.env);
  const resubmitUrl = `${publicBase}/register?role=operator`;
  const mail = organizerRequestRejectedTemplate({
    fullName: doc.fullName,
    organizationName: doc.organizationName,
    reason,
    resubmitUrl,
    lang: doc.preferredLanguage || 'en',
  });
  const mailRes = await sendEmail({
    to: doc.email,
    ...mail,
    tags: ['organizer-verification-rejected'],
  }).catch((e) => ({ ok: false, error: e?.message || 'Email delivery failed' }));

  recordAudit({
    actor: req.user,
    action: 'organizer_verification.reject',
    targetType: 'system',
    targetId: doc._id,
    summary: `Rejected organizer request for ${doc.email} (${doc.organizationName}): ${reason}`,
    req,
  });

  const populated = await OrganizerVerificationRequest.findById(doc._id)
    .populate('reviewedBy', 'name email')
    .populate('accountCreatedUser', 'name email status organizerApprovalStatus createdAt')
    .lean();

  res.json({
    success: true,
    data: {
      request: populated,
      emailDelivery: {
        ok: Boolean(mailRes?.ok),
        provider: mailRes?.provider || 'brevo',
        error: mailRes?.ok ? '' : (mailRes?.error || 'Failed to send rejection notification email.'),
      },
    },
  });
}));

module.exports = router;
