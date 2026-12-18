const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { NotificationLog, SharedTrip, UserNotification } = require('../models');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, notFoundErr, unauthorized } = require('../utils/http');
const { cleanEnv } = require('../config/sentinel');
const { verifyTwilioSignature } = require('../services/notifications/sms');
const { processRazorpayWebhook } = require('../services/payments/razorpay');
const { reqMsg } = require('../locales/messages');

// Constant-time secret check when EMAIL_WEBHOOK_SECRET is configured (ignoring sentinel values).
function verifyWebhookSecret(req) {
  const expected = cleanEnv(process.env.EMAIL_WEBHOOK_SECRET);
  if (!expected) return true;
  const provided = String(req.headers['x-webhook-secret'] || '');
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// POST /api/webhooks/email
// Accepts provider delivery confirmation events (e.g. Resend/SMTP relay webhooks)
// and updates NotificationLog + SharedTrip status idempotently (DELIVERED or FAILED).
router.post('/email', asyncHandler(async (req, res) => {
  const configuredSecret = cleanEnv(process.env.EMAIL_WEBHOOK_SECRET);
  if (process.env.NODE_ENV === 'production' && !configuredSecret) {
    throw unauthorized(reqMsg(req, 'misc.webhookSecretNotConfigured'));
  }
  if (!verifyWebhookSecret(req)) throw unauthorized(reqMsg(req, 'misc.invalidWebhookSig'));

  const body = req.body || {};
  const messageId = String(body.messageId || body.data?.email_id || body['Message-Id'] || '').trim();
  const rawEvent = String(body.event || body.type || '').toLowerCase();
  if (!messageId || !rawEvent) throw badRequest(reqMsg(req, 'misc.messageIdEventRequired'));

  const log = await NotificationLog.findOne({ providerMessageId: messageId });
  if (!log) throw notFoundErr(reqMsg(req, 'misc.notificationRecordNotFound'));

  const now = new Date();
  let nextStatus = null;
  if (/deliver/.test(rawEvent)) nextStatus = 'DELIVERED';
  else if (/bounce|fail|drop|reject|complaint/.test(rawEvent)) nextStatus = 'FAILED';
  else throw badRequest(reqMsg(req, 'misc.unsupportedDeliveryEvent', { event: rawEvent }));

  // Idempotent / monotonic terminal transition: do not downgrade a confirmed DELIVERED notification
  // on out-of-order events, and still record the raw webhook event for traceability.
  const alreadyDelivered = log.status === 'DELIVERED';
  const effectiveStatus = alreadyDelivered ? 'DELIVERED' : nextStatus;

  log.webhookEvents.push({ event: rawEvent, at: now, rawStatus: String(body.status || rawEvent) });
  if (!alreadyDelivered) {
    log.status = nextStatus;
    if (nextStatus === 'DELIVERED') log.deliveredAt = log.deliveredAt || now;
    if (nextStatus === 'FAILED') {
      log.failedAt = now;
      log.errorMessage = String(body.reason || body.error || `Provider reported ${rawEvent}`).slice(0, 300);
    }
  }
  await log.save();

  if (log.sharedTrip && !alreadyDelivered) {
    await SharedTrip.updateOne(
      { _id: log.sharedTrip },
      {
        $set: {
          status: nextStatus,
          ...(nextStatus === 'DELIVERED' ? { deliveredAt: now, failureReason: '' } : {}),
          ...(nextStatus === 'FAILED' ? { failedAt: now, failureReason: log.errorMessage } : {}),
        },
      }
    );
  }

  if (!alreadyDelivered && log.user && log.eventKey) {
    await UserNotification.updateOne(
      { user: log.user, eventKey: log.eventKey },
      {
        $set: {
          'channels.email.status': nextStatus,
          'channels.email.error': nextStatus === 'FAILED' ? log.errorMessage : '',
        },
      }
    ).catch(() => { });
  }

  res.json({ success: true, data: { status: effectiveStatus, notificationId: log._id } });
}));

function buildPublicWebhookUrl(req) {
  const configuredBase = cleanEnv(process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  if (configuredBase) return `${configuredBase}${req.originalUrl}`;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost').split(',')[0].trim();
  return `${proto}://${host}${req.originalUrl}`;
}

// POST /api/webhooks/twilio
// Parses form-encoded StatusCallback payloads strictly on this endpoint while keeping
// global /api JSON-only. Requires valid X-Twilio-Signature signed with TWILIO_AUTH_TOKEN.
router.post('/twilio', express.urlencoded({ extended: false, limit: '64kb' }), asyncHandler(async (req, res) => {
  const authToken = cleanEnv(process.env.TWILIO_AUTH_TOKEN);
  if (!authToken) throw unauthorized(reqMsg(req, 'misc.twilioTokenNotConfigured'));

  const sig = String(req.headers['x-twilio-signature'] || '');
  const params = req.body && typeof req.body === 'object' ? req.body : {};
  const candidates = [
    buildPublicWebhookUrl(req),
    `${String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim()}://${String(req.get('host') || 'localhost')}${req.originalUrl}`,
  ];
  const validSig = [...new Set(candidates)].some((u) => verifyTwilioSignature({ signature: sig, url: u, params, authToken }));
  if (!validSig) throw unauthorized(reqMsg(req, 'misc.invalidTwilioSig'));

  const messageId = String(params.MessageSid || params.SmsSid || '').trim();
  const rawStatus = String(params.MessageStatus || params.SmsStatus || '').toLowerCase().trim();
  if (!messageId || !rawStatus) throw badRequest(reqMsg(req, 'misc.twilioSidStatusRequired'));

  let nextStatus = null;
  if (rawStatus === 'delivered' || rawStatus === 'read') nextStatus = 'DELIVERED';
  else if (['queued', 'accepted', 'scheduled', 'sending', 'sent', 'receiving', 'received'].includes(rawStatus)) nextStatus = 'SENT';
  else if (['undelivered', 'failed', 'canceled'].includes(rawStatus)) nextStatus = 'FAILED';
  else throw badRequest(reqMsg(req, 'misc.unsupportedTwilioStatus', { status: rawStatus }));

  const log = await NotificationLog.findOne({ channel: 'sms', providerMessageId: messageId });
  if (!log) throw notFoundErr(reqMsg(req, 'misc.smsRecordNotFound'));

  const alreadyDelivered = log.status === 'DELIVERED';
  const duplicateEvent = (log.webhookEvents || []).some((e) => e.rawStatus === rawStatus && e.event === `twilio:${rawStatus}`);
  if (duplicateEvent) {
    return res.json({ success: true, data: { status: log.status, notificationId: log._id, deduplicated: true } });
  }

  const now = new Date();
  const effectiveStatus = alreadyDelivered ? 'DELIVERED' : nextStatus;
  log.webhookEvents.push({ event: `twilio:${rawStatus}`, at: now, rawStatus });
  if (!alreadyDelivered) {
    log.status = nextStatus;
    if (nextStatus === 'DELIVERED') log.deliveredAt = log.deliveredAt || now;
    if (nextStatus === 'FAILED') {
      log.failedAt = now;
      log.errorMessage = String(params.ErrorMessage || (params.ErrorCode ? `Twilio error ${params.ErrorCode}` : `Twilio status ${rawStatus}`)).slice(0, 300);
    }
  }
  await log.save();

  if (log.sharedTrip && !alreadyDelivered && (nextStatus === 'DELIVERED' || nextStatus === 'FAILED')) {
    await SharedTrip.updateOne(
      { _id: log.sharedTrip, status: { $ne: 'DELIVERED' } },
      {
        $set: {
          status: nextStatus,
          ...(nextStatus === 'DELIVERED' ? { deliveredAt: now, failureReason: '' } : {}),
          ...(nextStatus === 'FAILED' ? { failedAt: now, failureReason: log.errorMessage } : {}),
        },
      }
    );
  }

  if (!alreadyDelivered && log.user && log.eventKey) {
    await UserNotification.updateOne(
      { user: log.user, eventKey: log.eventKey },
      {
        $set: {
          'channels.sms.status': nextStatus,
          'channels.sms.error': nextStatus === 'FAILED' ? log.errorMessage : '',
        },
      }
    ).catch(() => { });
  }

  return res.json({ success: true, data: { status: effectiveStatus, notificationId: log._id } });
}));

// POST /api/webhooks/razorpay
// Requires untouched raw JSON body + valid X-Razorpay-Signature HMAC-SHA256.
router.post('/razorpay', express.raw({ type: 'application/json', limit: '256kb' }), asyncHandler(async (req, res) => {
  const sig = String(req.headers['x-razorpay-signature'] || '');
  const eventId = String(req.headers['x-razorpay-event-id'] || '');
  const result = await processRazorpayWebhook({
    rawBody: req.body,
    signature: sig,
    eventId,
  });
  return res.json({ success: true, data: result });
}));

module.exports = router;
