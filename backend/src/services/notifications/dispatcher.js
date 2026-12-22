const crypto = require('crypto');
const EventEmitter = require('events');
const mongoose = require('mongoose');
const {
  User,
  Booking,
  TripDeparture,
  TripPackage,
  NotificationLog,
  UserNotification,
} = require('../../models');
const {
  sendEmail,
  emailStatus,
  getBrevoBaseUrl,
  isTestEmailSenderActive,
  trackEmailJob,
  sendSms,
  smsStatus,
  isTestSmsSenderActive,
} = require('../brevo');
const { bookingNotificationTemplate, tripUpdatedNotificationTemplate } = require('../email.templates');
const { emitUserNotification } = require('../../realtime');
const { normalizeLanguage } = require('../../utils/locale');
const { getCommsText, fmtDate: fmtLocaleDate, formatMoney } = require('../../locales/commsI18n');

const notificationBus = new EventEmitter();
notificationBus.setMaxListeners(30);

const NON_ROUTABLE_EMAIL_DOMAINS = new Set([
  'example.com', 'example.org', 'example.net', 'travex', 'travex.demo', 'travex.local', 'travex.test',
]);

function isLoopbackBrevoBaseUrl() {
  try {
    const h = new URL(getBrevoBaseUrl()).hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

function canSendEmailNotification(user) {
  const status = emailStatus();
  if (!status.configured) return false;
  const email = String(user?.email || '').toLowerCase().trim();
  if (!email || !email.includes('@')) return false;
  if (isTestEmailSenderActive()) return true;
  if (user?.isDemo) return false;
  if (isLoopbackBrevoBaseUrl()) return true;
  const domain = email.split('@')[1] || '';
  if (!domain || !domain.includes('.')) return false;
  return !NON_ROUTABLE_EMAIL_DOMAINS.has(domain)
    && !domain.endsWith('.demo')
    && !domain.endsWith('.test')
    && !domain.endsWith('.local');
}

function canSendLiveSms(email) {
  const domain = String(email || '').split('@')[1] || '';
  if (!domain) return false;
  return !NON_ROUTABLE_EMAIL_DOMAINS.has(domain)
    && !domain.endsWith('.demo')
    && !domain.endsWith('.test')
    && !domain.endsWith('.local');
}

const fmtDate = (d) => (d
  ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
  : 'TBD');

const fmtFare = (n, currency = 'INR') => (n != null && Number.isFinite(Number(n))
  ? `${currency === 'INR' ? '₹' : `${currency} `}${Number(n).toLocaleString('en-IN')}`
  : 'Not set');

function resolveVerifiedTargets(user, { requireVerifiedContacts = true } = {}) {
  const email = String(user?.email || '').trim().toLowerCase();
  const phone = String(user?.phone || '').trim();
  const emailVerified = Boolean(user?.emailVerified);
  const phoneVerified = Boolean(user?.phoneVerified);

  const emailCap = emailStatus();
  const smsCap = smsStatus();
  const emailAllowed = canSendEmailNotification(user) && (!requireVerifiedContacts || emailVerified);
  const smsAllowed = Boolean(phone)
    && smsCap.configured
    && (isTestEmailSenderActive() || isTestSmsSenderActive() || (!user?.isDemo && canSendLiveSms(email)))
    && (!requireVerifiedContacts || phoneVerified);

  return {
    email,
    phone,
    emailVerified,
    phoneVerified,
    emailAllowed,
    smsAllowed,
    emailSkipReason: !emailCap.configured
      ? 'SKIPPED_UNCONFIGURED'
      : (requireVerifiedContacts && !emailVerified)
        ? 'SKIPPED_UNVERIFIED'
        : 'SKIPPED',
    smsSkipReason: !phone
      ? 'SKIPPED_NO_PHONE'
      : (requireVerifiedContacts && !phoneVerified)
        ? 'SKIPPED_UNVERIFIED'
        : !smsCap.configured
          ? 'SKIPPED_UNCONFIGURED'
          : 'SKIPPED',
  };
}

async function dispatchExternalChannels({
  user,
  targets,
  notifDoc,
  eventType,
  eventKey,
  bookingId = null,
  departureId = null,
  emailPayload = null,
  smsBody = '',
}) {
  const updates = {};
  const tasks = [];

  if (emailPayload && targets.emailAllowed) {
    tasks.push(
      sendEmail({
        to: targets.email,
        ...emailPayload,
        dedupeKey: `${eventKey}:${user._id}:email`,
        dedupeTtlMs: 24 * 60 * 60 * 1000,
      })
        .then(async (res) => {
          const now = new Date();
          const log = await NotificationLog.create({
            user: user._id,
            booking: bookingId,
            departure: departureId,
            eventType,
            eventKey,
            channel: 'email',
            provider: res.provider || 'brevo',
            recipient: targets.email,
            subject: emailPayload.subject || '',
            status: res.status || (res.ok ? 'SENT' : 'FAILED'),
            providerMessageId: res.messageId || '',
            previewUrl: '',
            errorMessage: res.error || '',
            sentAt: res.ok ? now : null,
            failedAt: res.ok ? null : now,
          }).catch(() => null);
          updates['channels.email'] = {
            status: res.status || (res.ok ? 'SENT' : 'FAILED'),
            recipient: targets.email,
            verified: targets.emailVerified,
            logId: log?._id || null,
            error: res.error || '',
          };
        })
        .catch((err) => {
          updates['channels.email'] = {
            status: 'FAILED',
            recipient: targets.email,
            verified: targets.emailVerified,
            logId: null,
            error: err?.message || 'Email delivery failed',
          };
        })
    );
  }

  if (smsBody && targets.smsAllowed) {
    tasks.push(
      sendSms({
        to: targets.phone,
        body: smsBody,
        dedupeKey: `${eventKey}:${user._id}:sms`,
        dedupeWindowMs: 24 * 60 * 60 * 1000,
      })
        .then(async (res) => {
          const now = new Date();
          const log = await NotificationLog.create({
            user: user._id,
            booking: bookingId,
            departure: departureId,
            eventType,
            eventKey,
            channel: 'sms',
            provider: res.provider || 'brevo',
            recipient: res.normalizedTo || targets.phone,
            subject: notifDoc.title || eventType,
            status: res.status || (res.ok ? 'SENT' : 'FAILED'),
            providerMessageId: res.messageId || '',
            errorMessage: res.error || '',
            sentAt: res.ok ? now : null,
            failedAt: res.ok ? null : now,
          }).catch(() => null);
          updates['channels.sms'] = {
            status: res.status || (res.ok ? 'SENT' : 'FAILED'),
            recipient: res.normalizedTo || targets.phone,
            verified: targets.phoneVerified,
            logId: log?._id || null,
            error: res.error || '',
          };
        })
        .catch((err) => {
          updates['channels.sms'] = {
            status: 'FAILED',
            recipient: targets.phone,
            verified: targets.phoneVerified,
            logId: null,
            error: err?.message || 'SMS delivery failed',
          };
        })
    );
  }

  await Promise.all(tasks);
  if (Object.keys(updates).length) {
    await UserNotification.updateOne({ _id: notifDoc._id }, { $set: updates }).catch(() => { });
  }
}

async function dispatchUserNotification({
  userId,
  userDoc = null,
  eventKey,
  eventType,
  title,
  message,
  details = {},
  bookingId = null,
  departureId = null,
  packageId = null,
  emailPayload = null,
  smsBody = '',
  requireVerifiedContacts = true,
}) {
  const user = userDoc || (userId ? await User.findById(userId).lean() : null);
  if (!user?._id || !eventKey) return { ok: false, skipped: 'missing_user_or_key' };

  const targets = resolveVerifiedTargets(user, { requireVerifiedContacts });
  const initialChannels = {
    inApp: { status: 'DELIVERED', at: new Date() },
    email: {
      status: emailPayload && targets.emailAllowed ? 'PENDING' : targets.emailSkipReason,
      recipient: targets.email,
      verified: targets.emailVerified,
      logId: null,
      error: '',
    },
    sms: {
      status: smsBody && targets.smsAllowed ? 'PENDING' : targets.smsSkipReason,
      recipient: targets.phone,
      verified: targets.phoneVerified,
      logId: null,
      error: '',
    },
  };

  let created;
  try {
    created = await UserNotification.create({
      user: user._id,
      eventKey: String(eventKey).slice(0, 180),
      eventType,
      title: String(title || '').slice(0, 200),
      message: String(message || '').slice(0, 2000),
      details,
      booking: bookingId,
      departure: departureId,
      package: packageId,
      channels: initialChannels,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return { ok: true, deduplicated: true };
    }
    throw err;
  }

  const unreadCount = await UserNotification.countDocuments({ user: user._id, readAt: null }).catch(() => 1);
  emitUserNotification({ userId: user._id, notification: created, unreadCount });

  await trackEmailJob(
    dispatchExternalChannels({
      user,
      targets,
      notifDoc: created,
      eventType,
      eventKey,
      bookingId,
      departureId,
      emailPayload,
      smsBody,
    })
  );

  return { ok: true, notification: created };
}

async function loadBookingNotificationContext(bookingId) {
  const booking = await Booking.findById(bookingId)
    .populate('package', 'title slug destination region startLocation pickupInfo currency')
    .populate('departure', 'startDate endDate price pickupPoint reportingTime driverName driverPhone vehicleModel vehicleNumber status')
    .populate('operator', 'businessName contactPhone contactEmail')
    .populate('user', 'name email phone emailVerified phoneVerified isDemo preferences')
    .lean();
  if (!booking || !booking.user) return null;
  return booking;
}

function buildTripDetailsPayload(booking) {
  const pkg = booking.package || {};
  const dep = booking.departure || {};
  const op = booking.operator || {};
  return {
    reference: booking.reference,
    tripTitle: pkg.title || 'TraveX Trip',
    destination: [pkg.destination, pkg.region].filter(Boolean).join(', '),
    pickupPoint: dep.pickupPoint || pkg.pickupInfo || pkg.startLocation || 'To be confirmed',
    startDate: dep.startDate || null,
    endDate: dep.endDate || null,
    reportingTime: dep.reportingTime || '',
    seats: booking.seats,
    totalAmount: booking.totalAmount,
    currency: booking.currency || pkg.currency || 'INR',
    status: booking.status,
    driverName: dep.driverName || '',
    driverPhone: dep.driverPhone || '',
    vehicleModel: dep.vehicleModel || '',
    vehicleNumber: dep.vehicleNumber || '',
    organizerName: op.businessName || '',
    organizerPhone: op.contactPhone || '',
  };
}

async function handleBookingLifecycleEvent({ bookingId, kind, reason = '', refundAmount = null }) {
  if (mongoose.connection.readyState !== 1) return { ok: false, skipped: 'db_disconnected' };
  const booking = await loadBookingNotificationContext(bookingId);
  if (!booking) return { ok: false, skipped: 'booking_not_found' };

  const uLang = normalizeLanguage(booking.user?.preferences?.preferredLanguage);
  const c = getCommsText(uLang);
  const bk = c.booking;
  const details = buildTripDetailsPayload(booking);
  if (reason) details.reason = reason;
  if (refundAmount != null) details.refundAmount = refundAmount;

  const title = bk.inAppTitles[kind] ? bk.inAppTitles[kind](kind === 'booking_confirmed' || kind === 'trip_completed' ? details.tripTitle : booking.reference) : `${details.tripTitle} (${booking.reference})`;
  const fareStr = formatMoney(booking.totalAmount, details.currency, uLang);
  const refundStr = refundAmount ? formatMoney(refundAmount, details.currency, uLang) : '';
  const emailPayload = bookingNotificationTemplate({
    kind,
    userName: booking.user.name,
    ...details,
    status: kind === 'trip_completed' ? 'completed' : booking.status,
    lang: uLang,
  });

  const summaryParts = [
    `${details.tripTitle} (${details.destination || 'India'})`,
    `${bk.labels.pickup}: ${details.pickupPoint}`,
    `${fmtLocaleDate(details.startDate, uLang)}`,
    fareStr,
    reason ? `${bk.labels.note}: ${reason}` : '',
    refundStr ? `${bk.labels.refund}: ${refundStr}` : '',
  ].filter(Boolean).join(' · ');

  const smsExtras = [
    details.driverName ? `${bk.labels.driver}: ${details.driverName}${details.driverPhone ? ` (${details.driverPhone})` : ''}` : '',
    details.vehicleNumber ? `${bk.labels.vehicle}: ${details.vehicleModel ? `${details.vehicleModel} ` : ''}${details.vehicleNumber}` : '',
  ].filter(Boolean).join('. ');

  const smsBody = `TraveX ${title}: ${summaryParts}${smsExtras ? `. ${smsExtras}` : ''}`;

  return dispatchUserNotification({
    userId: booking.user._id,
    userDoc: booking.user,
    eventKey: `${kind}:${booking._id}`,
    eventType: kind,
    title,
    message: summaryParts || emailPayload.subject,
    details,
    bookingId: booking._id,
    departureId: booking.departure?._id || null,
    packageId: booking.package?._id || null,
    emailPayload,
    smsBody,
    requireVerifiedContacts: true,
  });
}

function diffDepartureFields(before, after) {
  const changes = [];
  const norm = (v) => String(v || '').trim();
  const normDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

  if (norm(before.pickupPoint) !== norm(after.pickupPoint)) {
    changes.push({ field: 'pickup', label: 'Pickup location', before: before.pickupPoint || 'Not set', after: after.pickupPoint || 'Not set' });
  }
  if (normDate(before.startDate) !== normDate(after.startDate) || normDate(before.endDate) !== normDate(after.endDate)) {
    changes.push({
      field: 'date',
      label: 'Trip dates',
      before: `${fmtDate(before.startDate)} – ${fmtDate(before.endDate)}`,
      after: `${fmtDate(after.startDate)} – ${fmtDate(after.endDate)}`,
    });
  }
  if (norm(before.reportingTime) !== norm(after.reportingTime)) {
    changes.push({ field: 'time', label: 'Reporting time', before: before.reportingTime || 'Not set', after: after.reportingTime || 'Not set' });
  }
  if (Number(before.price) !== Number(after.price)) {
    changes.push({ field: 'fare', label: 'Fare per person', before: fmtFare(before.price), after: fmtFare(after.price) });
  }
  const beforeDriver = [before.driverName, before.driverPhone].filter(Boolean).join(' · ');
  const afterDriver = [after.driverName, after.driverPhone].filter(Boolean).join(' · ');
  if (beforeDriver !== afterDriver) {
    changes.push({ field: 'driver', label: 'Driver', before: beforeDriver || 'Not assigned', after: afterDriver || 'Not assigned' });
  }
  const beforeVehicle = [before.vehicleModel, before.vehicleNumber].filter(Boolean).join(' · ');
  const afterVehicle = [after.vehicleModel, after.vehicleNumber].filter(Boolean).join(' · ');
  if (beforeVehicle !== afterVehicle) {
    changes.push({ field: 'vehicle', label: 'Vehicle', before: beforeVehicle || 'Not assigned', after: afterVehicle || 'Not assigned' });
  }
  if (norm(before.status) !== norm(after.status)) {
    changes.push({ field: 'status', label: 'Trip status', before: before.status, after: after.status });
  }
  return changes;
}

function diffPackageFields(before, after) {
  const changes = [];
  const norm = (v) => String(v || '').trim();
  const beforeDest = [before.destination, before.region].filter(Boolean).join(', ');
  const afterDest = [after.destination, after.region].filter(Boolean).join(', ');
  if (beforeDest !== afterDest) {
    changes.push({ field: 'destination', label: 'Destination', before: beforeDest || 'Not set', after: afterDest || 'Not set' });
  }
  const beforePickup = norm(before.pickupInfo || before.startLocation);
  const afterPickup = norm(after.pickupInfo || after.startLocation);
  if (beforePickup !== afterPickup) {
    changes.push({ field: 'pickup', label: 'Pickup instructions', before: beforePickup || 'Not set', after: afterPickup || 'Not set' });
  }
  if (before.basePrice !== after.basePrice) {
    changes.push({ field: 'fare', label: 'Base fare', before: fmtFare(before.basePrice, before.currency), after: fmtFare(after.basePrice, after.currency) });
  }
  if (norm(before.transport) !== norm(after.transport)) {
    changes.push({ field: 'vehicle', label: 'Transport / vehicle', before: before.transport || 'Not set', after: after.transport || 'Not set' });
  }
  if (norm(before.status) !== norm(after.status)) {
    changes.push({ field: 'status', label: 'Trip listing status', before: before.status, after: after.status });
  }
  return changes;
}

async function handleDepartureUpdated({ before, after }) {
  if (!before || !after) return;

  if (after.status === 'completed' && before.status !== 'completed') {
    await emitDepartureCompleted(after._id);
    return;
  }

  const changes = diffDepartureFields(before, after);
  if (!changes.length) return;

  const pkg = await TripPackage.findById(after.package, 'title destination region startLocation pickupInfo currency').lean();
  const bookings = await Booking.find({
    departure: after._id,
    status: { $in: ['requested', 'confirmed'] },
  }).populate('user', 'name email phone emailVerified phoneVerified isDemo preferences').lean();

  if (!bookings.length) return;

  const changeHash = crypto.createHash('sha1').update(JSON.stringify(changes)).digest('hex').slice(0, 12);

  const seenUsers = new Set();
  await Promise.all(bookings.map(async (b) => {
    if (!b.user?._id) return;
    const uid = String(b.user._id);
    if (seenUsers.has(uid)) return;
    seenUsers.add(uid);

    const uLang = normalizeLanguage(b.user?.preferences?.preferredLanguage);
    const tu = getCommsText(uLang).tripUpdate;
    const locSummary = changes.map((c) => `${tu.fields[c.field] || c.label}: ${c.after}`).join(' · ');

    const emailPayload = tripUpdatedNotificationTemplate({
      userName: b.user.name,
      reference: b.reference,
      tripTitle: pkg?.title || 'TraveX Trip',
      destination: [pkg?.destination, pkg?.region].filter(Boolean).join(', '),
      pickupPoint: after.pickupPoint || pkg?.pickupInfo || pkg?.startLocation || '',
      startDate: after.startDate,
      endDate: after.endDate,
      reportingTime: after.reportingTime,
      fare: after.price,
      currency: pkg?.currency || 'INR',
      driverName: after.driverName || '',
      driverPhone: after.driverPhone || '',
      vehicleModel: after.vehicleModel || '',
      vehicleNumber: after.vehicleNumber || '',
      status: after.status,
      changes,
      lang: uLang,
    });

    await dispatchUserNotification({
      userId: b.user._id,
      userDoc: b.user,
      eventKey: `trip_updated:dep:${after._id}:${changeHash}`,
      eventType: 'trip_updated',
      title: tu.inAppTitle(pkg?.title || ''),
      message: locSummary,
      details: {
        reference: b.reference,
        tripTitle: pkg?.title || '',
        destination: [pkg?.destination, pkg?.region].filter(Boolean).join(', '),
        pickupPoint: after.pickupPoint || pkg?.pickupInfo || '',
        startDate: after.startDate,
        endDate: after.endDate,
        reportingTime: after.reportingTime || '',
        fare: after.price,
        driverName: after.driverName || '',
        driverPhone: after.driverPhone || '',
        vehicleModel: after.vehicleModel || '',
        vehicleNumber: after.vehicleNumber || '',
        status: after.status,
        changes,
      },
      bookingId: b._id,
      departureId: after._id,
      packageId: after.package,
      emailPayload,
      smsBody: `TraveX ${tu.inAppTitle(pkg?.title || '')} (${b.reference}): ${locSummary}`,
      requireVerifiedContacts: true,
    });
  }));
}

async function handlePackageUpdated({ before, after }) {
  if (!before || !after) return;
  const changes = diffPackageFields(before, after);
  if (!changes.length) return;

  const departures = await TripDeparture.find({
    package: after._id,
    status: { $nin: ['cancelled', 'completed'] },
    endDate: { $gte: new Date() },
  }).lean();
  if (!departures.length) return;

  const depMap = new Map(departures.map((d) => [String(d._id), d]));
  const bookings = await Booking.find({
    departure: { $in: departures.map((d) => d._id) },
    status: { $in: ['requested', 'confirmed'] },
  }).populate('user', 'name email phone emailVerified phoneVerified isDemo preferences').lean();
  if (!bookings.length) return;

  const changeHash = crypto.createHash('sha1').update(JSON.stringify(changes)).digest('hex').slice(0, 12);

  const seenUsers = new Set();
  await Promise.all(bookings.map(async (b) => {
    if (!b.user?._id) return;
    const uid = String(b.user._id);
    if (seenUsers.has(uid)) return;
    seenUsers.add(uid);

    const uLang = normalizeLanguage(b.user?.preferences?.preferredLanguage);
    const tu = getCommsText(uLang).tripUpdate;
    const locSummary = changes.map((c) => `${tu.fields[c.field] || c.label}: ${c.after}`).join(' · ');

    const dep = depMap.get(String(b.departure)) || {};
    const emailPayload = tripUpdatedNotificationTemplate({
      userName: b.user.name,
      reference: b.reference,
      tripTitle: after.title,
      destination: [after.destination, after.region].filter(Boolean).join(', '),
      pickupPoint: dep.pickupPoint || after.pickupInfo || after.startLocation || '',
      startDate: dep.startDate || null,
      endDate: dep.endDate || null,
      reportingTime: dep.reportingTime || '',
      fare: dep.price ?? after.basePrice,
      currency: after.currency || 'INR',
      driverName: dep.driverName || '',
      driverPhone: dep.driverPhone || '',
      vehicleModel: dep.vehicleModel || after.transport || '',
      vehicleNumber: dep.vehicleNumber || '',
      status: after.status,
      changes,
      lang: uLang,
    });

    await dispatchUserNotification({
      userId: b.user._id,
      userDoc: b.user,
      eventKey: `trip_updated:pkg:${after._id}:${changeHash}`,
      eventType: 'trip_updated',
      title: tu.inAppTitle(after.title),
      message: locSummary,
      details: {
        reference: b.reference,
        tripTitle: after.title,
        destination: [after.destination, after.region].filter(Boolean).join(', '),
        pickupPoint: dep.pickupPoint || after.pickupInfo || after.startLocation || '',
        status: after.status,
        changes,
      },
      bookingId: b._id,
      departureId: dep._id || null,
      packageId: after._id,
      emailPayload,
      smsBody: `TraveX ${tu.inAppTitle(after.title)} (${b.reference}): ${locSummary}`,
      requireVerifiedContacts: true,
    });
  }));
}

async function emitDepartureCompleted(departureId) {
  const confirmed = await Booking.find({ departure: departureId, status: 'confirmed' }, '_id').lean();
  await Promise.all(confirmed.map((b) => handleBookingLifecycleEvent({ bookingId: b._id, kind: 'trip_completed' })));
  return confirmed.length;
}

async function completeFinishedTrips({ now = new Date() } = {}) {
  const finishedDeps = await TripDeparture.find(
    { endDate: { $lte: now }, status: { $in: ['open', 'closed'] } },
    '_id'
  ).limit(100).lean();

  let completedCount = 0;
  for (const dep of finishedDeps) {
    // eslint-disable-next-line no-await-in-loop -- atomic single-transition check per finished departure
    const transitioned = await TripDeparture.findOneAndUpdate(
      { _id: dep._id, status: { $in: ['open', 'closed'] }, endDate: { $lte: now } },
      { $set: { status: 'completed', completedAt: now } },
      { returnDocument: 'after' }
    );
    if (transitioned) {
      completedCount += 1;
      // eslint-disable-next-line no-await-in-loop -- notify confirmed bookings sequentially after completion transition
      await emitDepartureCompleted(transitioned._id).catch(() => { });
    }
  }
  return completedCount;
}

// Register domain event listeners once on the backend notification bus
notificationBus.on('booking:lifecycle', (payload) => {
  trackEmailJob(
    handleBookingLifecycleEvent(payload).catch((err) => {
      if (mongoose.connection.readyState === 1) {
        console.warn('[notifications] booking lifecycle dispatch failed:', err?.message || err);
      }
    })
  );
});

notificationBus.on('trip:departure_updated', (payload) => {
  trackEmailJob(
    handleDepartureUpdated(payload).catch((err) => {
      if (mongoose.connection.readyState === 1) {
        console.warn('[notifications] departure update dispatch failed:', err?.message || err);
      }
    })
  );
});

notificationBus.on('trip:package_updated', (payload) => {
  trackEmailJob(
    handlePackageUpdated(payload).catch((err) => {
      if (mongoose.connection.readyState === 1) {
        console.warn('[notifications] package update dispatch failed:', err?.message || err);
      }
    })
  );
});

function emitBookingLifecycleEvent({ bookingId, kind, reason = '', refundAmount = null }) {
  notificationBus.emit('booking:lifecycle', { bookingId, kind, reason, refundAmount });
}

function emitDepartureUpdatedEvent({ before, after }) {
  notificationBus.emit('trip:departure_updated', { before, after });
}

function emitPackageUpdatedEvent({ before, after }) {
  notificationBus.emit('trip:package_updated', { before, after });
}

module.exports = {
  notificationBus,
  canSendEmailNotification,
  canSendLiveSms,
  resolveVerifiedTargets,
  dispatchUserNotification,
  handleBookingLifecycleEvent,
  handleDepartureUpdated,
  handlePackageUpdated,
  emitBookingLifecycleEvent,
  emitDepartureUpdatedEvent,
  emitPackageUpdatedEvent,
  emitDepartureCompleted,
  completeFinishedTrips,
};
