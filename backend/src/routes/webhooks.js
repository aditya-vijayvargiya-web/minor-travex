const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { NotificationLog, SharedTrip, UserNotification } = require('../models');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, notFoundErr, unauthorized } = require('../utils/http');
const { cleanEnv } = require('../config/sentinel');
const { processRazorpayWebhook } = require('../services/payments/razorpay');
const { reqMsg } = require('../locales/messages');

// Constant-time secret check when BREVO_WEBHOOK_SECRET or EMAIL_WEBHOOK_SECRET is configured (ignoring sentinel values).
function verifyWebhookSecret(req) {
  const expected = cleanEnv(process.env.BREVO_WEBHOOK_SECRET || process.env.EMAIL_WEBHOOK_SECRET);
  if (!expected) return true;
  const provided = String(req.headers['x-webhook-secret'] || '');
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function applyDeliveryWebhookUpdate({ body = {}, channel = '' }) {
  const messageId = String(
    body.messageId
    || body['message-id']
    || body.reference
    || body.data?.email_id
    || body['Message-Id']
    || ''
  ).trim();
  const rawEvent = String(body.event || body.msg_status || body.type || '').toLowerCase().trim();
  if (!messageId || !rawEvent) {
    return { errorType: 'badRequest', msgKey: 'misc.messageIdEventRequired' };
  }

  const query = channel ? { channel, providerMessageId: messageId } : { providerMessageId: messageId };
  const log = await NotificationLog.findOne(query);
  if (!log) {
    return { errorType: 'notFound', msgKey: 'misc.notificationRecordNotFound' };
  }

  const now = new Date();
  let nextStatus = null;
  if (/deliver/.test(rawEvent)) nextStatus = 'DELIVERED';
  else if (/^(sent|accepted|queued|request)$/.test(rawEvent)) nextStatus = 'SENT';
  else if (/bounce|fail|drop|reject|complaint|block|spam|invalid|error/.test(rawEvent)) nextStatus = 'FAILED';
  else return { errorType: 'badRequest', msgKey: 'misc.unsupportedDeliveryEvent', vars: { event: rawEvent } };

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

  if (log.sharedTrip && !alreadyDelivered && (nextStatus === 'DELIVERED' || nextStatus === 'FAILED')) {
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

  const channelField = log.channel === 'sms' ? 'channels.sms' : 'channels.email';
  if (!alreadyDelivered && log.user && log.eventKey) {
    await UserNotification.updateOne(
      { user: log.user, eventKey: log.eventKey },
      {
        $set: {
          [`${channelField}.status`]: nextStatus,
          [`${channelField}.error`]: nextStatus === 'FAILED' ? log.errorMessage : '',
        },
      }
    ).catch(() => { });
  }

  return { ok: true, status: effectiveStatus, notificationId: log._id };
}

// POST /api/webhooks/email
// Accepts Brevo transactional email delivery confirmation events
// and updates NotificationLog + SharedTrip status idempotently (DELIVERED or FAILED).
router.post('/email', asyncHandler(async (req, res) => {
  const configuredSecret = cleanEnv(process.env.BREVO_WEBHOOK_SECRET || process.env.EMAIL_WEBHOOK_SECRET);
  if (process.env.NODE_ENV === 'production' && !configuredSecret) {
    throw unauthorized(reqMsg(req, 'misc.webhookSecretNotConfigured'));
  }
  if (!verifyWebhookSecret(req)) throw unauthorized(reqMsg(req, 'misc.invalidWebhookSig'));

  const result = await applyDeliveryWebhookUpdate({ body: req.body || {}, channel: 'email' });
  if (result.errorType === 'badRequest') throw badRequest(reqMsg(req, result.msgKey, result.vars));
  if (result.errorType === 'notFound') throw notFoundErr(reqMsg(req, result.msgKey));

  res.json({ success: true, data: { status: result.status, notificationId: result.notificationId } });
}));

// POST /api/webhooks/brevo
// Accepts Brevo transactional email and SMS webhook events authenticated via BREVO_WEBHOOK_SECRET / EMAIL_WEBHOOK_SECRET.
router.post('/brevo', asyncHandler(async (req, res) => {
  const configuredSecret = cleanEnv(process.env.BREVO_WEBHOOK_SECRET || process.env.EMAIL_WEBHOOK_SECRET);
  if (process.env.NODE_ENV === 'production' && !configuredSecret) {
    throw unauthorized(reqMsg(req, 'misc.webhookSecretNotConfigured'));
  }
  if (!verifyWebhookSecret(req)) throw unauthorized(reqMsg(req, 'misc.invalidWebhookSig'));

  const result = await applyDeliveryWebhookUpdate({ body: req.body || {} });
  if (result.errorType === 'badRequest') throw badRequest(reqMsg(req, result.msgKey, result.vars));
  if (result.errorType === 'notFound') throw notFoundErr(reqMsg(req, result.msgKey));

  return res.json({ success: true, data: { status: result.status, notificationId: result.notificationId } });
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
