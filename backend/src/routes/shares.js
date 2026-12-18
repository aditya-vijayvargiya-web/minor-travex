const mongoose = require('mongoose');
const router = require('express').Router();
const { TripPackage, TripDeparture, Operator, TrustedContact, SharedTrip, NotificationLog } = require('../models');
const { verifyToken } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, notFoundErr } = require('../utils/http');
const { rateLimit } = require('../middleware/rateLimit');
const { sendEmail, mailStatus } = require('../services/email.service');
const { tripSharingNotificationTemplate } = require('../services/email.templates');
const { sendSms, smsStatus } = require('../services/notifications/sms');
const { recordAudit } = require('../services/audit');
const { effectiveLang } = require('../utils/locale');
const { msg, reqMsg } = require('../locales/messages');
const { getCommsText } = require('../locales/commsI18n');

const shareLimiter = rateLimit({
  windowMs: 60000,
  max: 15,
  name: 'trip-share',
  key: (req) => String(req.user._id),
});

router.use(verifyToken);

async function buildBriefingPayload({ user, tripSlug, tripId, departureId, contactId, lang = 'en' }) {
  if (!contactId || !mongoose.isValidObjectId(contactId)) throw badRequest(msg(lang, 'shares.selectTrustedContact'));
  const contact = await TrustedContact.findOne({ _id: contactId, user: user._id }).lean();
  if (!contact) throw notFoundErr(msg(lang, 'shares.contactNotFound'));

  const pkgQuery = tripId && mongoose.isValidObjectId(tripId)
    ? { _id: tripId }
    : tripSlug
      ? { slug: String(tripSlug).trim() }
      : null;
  if (!pkgQuery) throw badRequest(msg(lang, 'shares.selectTrip'));

  const pkg = await TripPackage.findOne({ ...pkgQuery, status: 'published' }).lean();
  if (!pkg) throw notFoundErr(msg(lang, 'shares.tripNotFound'));
  const op = await Operator.findOne({ _id: pkg.operator, status: 'approved' }).lean();
  if (!op) throw notFoundErr(msg(lang, 'shares.organizerUnavailable'));

  let dep = null;
  if (departureId) {
    if (!mongoose.isValidObjectId(departureId)) throw badRequest(msg(lang, 'shares.invalidDeparture'));
    dep = await TripDeparture.findOne({ _id: departureId, package: pkg._id }).lean();
    if (!dep) throw notFoundErr(msg(lang, 'shares.departureNotFound'));
  } else {
    dep = await TripDeparture.findOne({ package: pkg._id, status: { $ne: 'cancelled' }, startDate: { $gte: new Date() } }).sort({ startDate: 1 }).lean();
  }

  const tripSnapshot = {
    slug: pkg.slug,
    title: pkg.title,
    destination: [pkg.destination, pkg.region].filter(Boolean).join(', '),
    pickupLocation: dep?.pickupPoint || pkg.pickupInfo || pkg.startLocation || getCommsText(lang).notSpecified,
    departureDate: dep?.startDate || null,
    returnDate: dep?.endDate || null,
    durationDays: pkg.durationDays || null,
    organizerName: op.businessName,
    organizerContact: {
      email: op.contactEmail || '',
      phone: op.contactPhone || '',
    },
    accommodation: pkg.accommodation || '',
    itinerary: (pkg.itinerary || []).map((d) => ({
      day: d.day,
      title: d.title,
      description: d.description || '',
      meals: d.meals || '',
      stay: d.stay || '',
    })),
    instructions: [pkg.pickupInfo, dep?.reportingTime ? `Reporting time: ${dep.reportingTime}` : '', pkg.termsAndConditions].filter(Boolean).join(' '),
    travellerName: user.name,
    travellerPhone: user.phone || '',
  };

  return { contact, pkg, dep, op, tripSnapshot };
}

async function dispatchNotifications({ shareDoc, contact, tripSnapshot, message, channels, user, retryNonce = '', lang = 'en' }) {
  const effectiveLangCode = lang || user?.preferences?.preferredLanguage || 'en';
  const emailPayload = tripSharingNotificationTemplate({ contact, trip: tripSnapshot, message, lang: effectiveLangCode });
  const results = [];

  if (channels.includes('email')) {
    const res = await sendEmail({ to: contact.email, ...emailPayload });
    const now = new Date();
    const log = await NotificationLog.create({
      sharedTrip: shareDoc._id,
      user: user._id,
      channel: 'email',
      provider: res.provider,
      recipient: contact.email,
      subject: emailPayload.subject,
      status: res.status,
      providerMessageId: res.messageId || '',
      previewUrl: '',
      errorMessage: res.error || '',
      sentAt: res.status === 'SENT' ? now : null,
      failedAt: res.status === 'FAILED' ? now : null,
    });
    results.push(log);
  }

  if (channels.includes('sms') && contact.phone) {
    const smsBody = msg(effectiveLangCode, 'shares.safetySms', {
      travellerName: tripSnapshot.travellerName,
      title: tripSnapshot.title,
      destination: tripSnapshot.destination,
      pickup: tripSnapshot.pickupLocation,
      organizer: tripSnapshot.organizerName,
      phone: tripSnapshot.organizerContact?.phone || '',
    });
    const dedupeKey = `share:${shareDoc._id}:${contact.phone}${retryNonce ? `:${retryNonce}` : ''}`;
    const res = await sendSms({ to: contact.phone, body: smsBody, dedupeKey });
    const now = new Date();
    const log = await NotificationLog.create({
      sharedTrip: shareDoc._id,
      user: user._id,
      channel: 'sms',
      provider: res.provider,
      recipient: res.normalizedTo || contact.phone,
      subject: 'Trip safety briefing SMS',
      status: res.status,
      providerMessageId: res.messageId || '',
      errorMessage: res.error || '',
      sentAt: res.status === 'SENT' ? now : null,
      failedAt: res.status === 'FAILED' ? now : null,
    });
    results.push(log);
  }

  const anyDeliveredOrAccepted = results.some((r) => r.status === 'SENT' || r.status === 'DEV_FALLBACK');
  const emailLog = results.find((r) => r.channel === 'email');
  const primary = emailLog || results[0];
  const now = new Date();

  await SharedTrip.updateOne(
    { _id: shareDoc._id },
    {
      $set: {
        status: anyDeliveredOrAccepted ? 'SENT' : 'FAILED',
        sentAt: anyDeliveredOrAccepted ? now : null,
        failedAt: anyDeliveredOrAccepted ? null : now,
        failureReason: anyDeliveredOrAccepted ? '' : (primary?.errorMessage || 'Notification delivery failed'),
      },
    }
  );
}

router.get('/capabilities', (req, res) => {
  res.json({ success: true, data: { email: mailStatus(), sms: smsStatus() } });
});

router.get('/', asyncHandler(async (req, res) => {
  const shares = await SharedTrip.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(50).lean();
  const ids = shares.map((s) => s._id);
  const logs = ids.length ? await NotificationLog.find({ sharedTrip: { $in: ids } }).sort({ createdAt: -1 }).lean() : [];
  const byShare = new Map();
  for (const l of logs) {
    const k = String(l.sharedTrip);
    if (!byShare.has(k)) byShare.set(k, []);
    byShare.get(k).push(l);
  }
  res.json({
    success: true,
    data: shares.map((s) => ({ ...s, notifications: byShare.get(String(s._id)) || [] })),
  });
}));

router.post('/preview', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { tripSlug, tripId, departureId, contactId, message } = req.body || {};
  const { contact, pkg, dep, tripSnapshot } = await buildBriefingPayload({
    user: req.user, tripSlug, tripId, departureId, contactId, lang,
  });
  const emailPreview = tripSharingNotificationTemplate({
    contact,
    trip: tripSnapshot,
    message: String(message || '').trim().slice(0, 500),
    lang,
  });
  res.json({
    success: true,
    data: {
      contact: { _id: contact._id, name: contact.name, email: contact.email, phone: contact.phone, relationship: contact.relationship },
      trip: { _id: pkg._id, slug: pkg.slug, departureId: dep?._id || null },
      briefing: tripSnapshot,
      emailSubject: emailPreview.subject,
      emailText: emailPreview.text,
      capabilities: { email: mailStatus(), sms: smsStatus() },
    },
  });
}));

router.post('/', shareLimiter, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { tripSlug, tripId, departureId, contactId, message, includeSms } = req.body || {};
  const { contact, pkg, dep, tripSnapshot } = await buildBriefingPayload({
    user: req.user, tripSlug, tripId, departureId, contactId, lang,
  });

  const cleanMsg = String(message || '').trim().slice(0, 500);
  const channels = ['email'];
  if (includeSms && contact.phone) channels.push('sms');

  const shareDoc = await SharedTrip.create({
    user: req.user._id,
    trip: pkg._id,
    departure: dep?._id || null,
    contact: contact._id,
    contactSnapshot: {
      name: contact.name,
      email: contact.email,
      phone: contact.phone || '',
      relationship: contact.relationship || 'family',
    },
    tripSnapshot,
    message: cleanMsg,
    channels,
    status: 'SENT',
    sentAt: new Date(),
  });

  // Asynchronous notification dispatch: failures are recorded in DB without breaking the caller.
  setImmediate(() => {
    dispatchNotifications({ shareDoc, contact, tripSnapshot, message: cleanMsg, channels, user: req.user, lang })
      .catch((err) => console.error('[shares] async dispatch error:', err.message));
  });

  recordAudit({
    actor: req.user,
    action: 'trip.share',
    targetType: 'shared_trip',
    targetId: shareDoc._id,
    summary: `Queued safety briefing for ${pkg.title} to ${contact.name} (${contact.email})`,
    req,
  });

  res.status(201).json({ success: true, data: shareDoc });
}));

router.post('/:id/retry', shareLimiter, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(reqMsg(req, 'shares.recordNotFound'));
  const shareDoc = await SharedTrip.findOne({ _id: req.params.id, user: req.user._id });
  if (!shareDoc) throw notFoundErr(reqMsg(req, 'shares.recordNotFound'));
  if (shareDoc.status !== 'FAILED') throw badRequest(reqMsg(req, 'shares.retryFailedOnly'));

  setImmediate(() => {
    dispatchNotifications({
      shareDoc,
      contact: shareDoc.contactSnapshot,
      tripSnapshot: shareDoc.tripSnapshot,
      message: shareDoc.message,
      channels: shareDoc.channels || ['email'],
      user: req.user,
      retryNonce: String(Date.now()),
      lang,
    }).catch((err) => console.error('[shares] retry dispatch error:', err.message));
  });

  res.json({ success: true, data: { retrying: true, id: shareDoc._id } });
}));

module.exports = router;
module.exports.dispatchNotifications = dispatchNotifications;
