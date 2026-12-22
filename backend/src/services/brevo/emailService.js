/* Centralized Brevo Transactional Email Service. */

const { cleanEnv } = require('../../config/sentinel');
const { isEmail } = require('../../utils/text');
const { recordNotificationFailure } = require('../observability');
const {
  inspectBrevoEmailConfig,
  getBrevoEmailConfig,
  createBrevoClient,
  classifyBrevoApiError,
  isTransientBrevoError,
  verifyBrevoConnection,
} = require('./brevoClient');

let testSender = null;
const INFLIGHT_EMAILS = new Map();
const SENT_DEDUPE_CACHE = new Map();
const ACTIVE_DISPATCHES = new Set();
const MAX_SENT_DEDUPE = 2000;
const MAX_SEND_ATTEMPTS = 3;

const setEmailSender = (fn) => { testSender = fn || null; };
const isTestEmailSenderActive = () => Boolean(testSender);

function resetEmailDedupeState() {
  INFLIGHT_EMAILS.clear();
  SENT_DEDUPE_CACHE.clear();
}

function pruneSentDedupeCache(now = Date.now()) {
  for (const [k, entry] of SENT_DEDUPE_CACHE.entries()) {
    if (entry.expiresAt <= now) SENT_DEDUPE_CACHE.delete(k);
  }
  while (SENT_DEDUPE_CACHE.size >= MAX_SENT_DEDUPE) {
    const oldest = SENT_DEDUPE_CACHE.keys().next().value;
    SENT_DEDUPE_CACHE.delete(oldest);
  }
}

function emailStatus(env = process.env) {
  if (testSender) {
    return {
      configured: true,
      provider: 'brevo',
      host: 'api.brevo.com',
      port: 443,
      secure: true,
      fromAddress: cleanEnv(env.BREVO_SENDER_EMAIL),
      needsPermission: false,
    };
  }
  const inspected = inspectBrevoEmailConfig(env);
  if (inspected.config) {
    return {
      configured: true,
      provider: 'brevo',
      host: inspected.config.host,
      port: inspected.config.port,
      secure: true,
      fromAddress: inspected.config.senderEmail,
      fromName: inspected.config.senderName,
      needsPermission: false,
    };
  }
  return {
    configured: false,
    provider: 'unconfigured',
    needsPermission: true,
    ...(inspected.missingKeys.length ? { missingKeys: inspected.missingKeys } : {}),
    ...(inspected.invalidKeys.length ? { invalidKeys: inspected.invalidKeys } : {}),
    ...(inspected.reason ? { reason: inspected.reason } : {}),
  };
}

async function verifyEmailTransport(env = process.env) {
  if (testSender) return { ok: true, provider: 'brevo', host: 'api.brevo.com' };
  return verifyBrevoConnection(env);
}

async function deliverSingleEmail({ to, subject, text, html, eventKey = '', headers = {}, tags = [] }) {
  if (testSender) {
    try {
      const res = await testSender({ to, subject, text, html, eventKey, headers, tags });
      if (!res || res.ok === false) {
        const errText = res?.error || 'Brevo email delivery failed';
        recordNotificationFailure({ channel: 'email', provider: res?.provider || 'brevo', error: errText });
        return {
          ok: false,
          status: res?.status || 'FAILED',
          provider: res?.provider || 'brevo',
          messageId: res?.messageId || '',
          error: errText,
        };
      }
      return {
        ...res,
        provider: res.provider || 'brevo',
      };
    } catch (err) {
      const errText = err?.message || 'Brevo email delivery failed';
      recordNotificationFailure({ channel: 'email', provider: 'brevo', error: errText });
      return {
        ok: false,
        status: 'FAILED',
        provider: 'brevo',
        messageId: '',
        error: errText,
      };
    }
  }

  const recipient = String(to || '').trim();
  if (!recipient || !isEmail(recipient)) {
    return {
      ok: false,
      status: 'FAILED',
      provider: 'brevo',
      messageId: '',
      error: 'Valid recipient email address is required.',
    };
  }

  const inspected = inspectBrevoEmailConfig();
  const cfg = inspected.config;
  if (!cfg) {
    return {
      ok: false,
      status: 'FAILED',
      provider: 'unconfigured',
      messageId: '',
      error: inspected.reason || 'Brevo email service is not configured. Set BREVO_API_KEY and BREVO_SENDER_EMAIL in backend/.env.',
    };
  }

  const client = createBrevoClient(cfg.apiKey);
  const customHeaders = {
    ...(eventKey ? { 'X-TraveX-Event': eventKey } : {}),
    ...headers,
  };
  const payload = {
    sender: { name: cfg.senderName, email: cfg.senderEmail },
    to: [{ email: recipient }],
    subject,
    ...(html ? { htmlContent: html } : {}),
    ...(text ? { textContent: text } : {}),
    ...(Object.keys(customHeaders).length ? { headers: customHeaders } : {}),
    ...(Array.isArray(tags) && tags.length ? { tags } : {}),
  };

  const retryDelayMs = process.env.NODE_ENV === 'test' ? 50 : 250;

  const attemptSend = async (attempt) => {
    try {
      const data = await client.transactionalEmails.sendTransacEmail(payload);
      // Brevo acceptance (HTTP 201) means queued/SENT; DELIVERED is only confirmed via delivery events/webhooks.
      return {
        ok: true,
        status: 'SENT',
        provider: 'brevo',
        messageId: String(data?.messageId || ''),
        error: '',
      };
    } catch (err) {
      if (attempt < MAX_SEND_ATTEMPTS && isTransientBrevoError(err)) {
        await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
        return attemptSend(attempt + 1);
      }
      const errMsg = classifyBrevoApiError(err, 'email');
      recordNotificationFailure({ channel: 'email', provider: 'brevo', error: errMsg });
      return {
        ok: false,
        status: 'FAILED',
        provider: 'brevo',
        messageId: '',
        error: errMsg,
      };
    }
  };

  return attemptSend(1);
}

async function sendEmail({
  to,
  subject,
  text,
  html,
  dedupeKey = '',
  dedupeTtlMs = 5 * 60 * 1000,
  headers = {},
  tags = [],
}) {
  const key = dedupeKey ? String(dedupeKey).trim() : '';
  const now = Date.now();
  if (key) {
    const cached = SENT_DEDUPE_CACHE.get(key);
    if (cached && cached.expiresAt > now) {
      return { ...cached.result, deduplicated: true };
    }
    if (INFLIGHT_EMAILS.has(key)) {
      const existing = await INFLIGHT_EMAILS.get(key);
      return { ...existing, deduplicated: true };
    }
  }

  const job = deliverSingleEmail({ to, subject, text, html, eventKey: key, headers, tags })
    .then((result) => {
      if (key && result?.ok && dedupeTtlMs > 0) {
        pruneSentDedupeCache(Date.now());
        SENT_DEDUPE_CACHE.set(key, { expiresAt: Date.now() + dedupeTtlMs, result });
      }
      return result;
    });

  if (key) INFLIGHT_EMAILS.set(key, job);
  ACTIVE_DISPATCHES.add(job);
  try {
    return await job;
  } finally {
    ACTIVE_DISPATCHES.delete(job);
    if (key) INFLIGHT_EMAILS.delete(key);
  }
}

async function sendTestEmail({ to } = {}) {
  const recipient = cleanEnv(to);
  if (!recipient || !isEmail(recipient)) {
    return { ok: false, status: 'FAILED', code: 'INVALID_RECIPIENT', error: 'Valid recipient email address is required.' };
  }
  const cfg = getBrevoEmailConfig();
  if (!cfg && !testSender) {
    const status = emailStatus();
    return { ok: false, status: 'FAILED', code: 'MAIL_NOT_CONFIGURED', error: status.reason || 'Brevo email delivery is not configured.' };
  }
  const verified = await verifyEmailTransport();
  if (!verified.ok) {
    return { ok: false, status: 'FAILED', code: 'BREVO_VERIFY_FAILED', error: verified.error || 'Brevo API verification failed.' };
  }
  const sentAt = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
  const delivery = await deliverSingleEmail({
    to: recipient,
    subject: 'TraveX Brevo Email Delivery Test',
    text: `TraveX live Brevo transactional email delivery test succeeded at ${sentAt} (IST).\n\nProvider: Brevo Transactional Email API\nSender: ${cfg?.from || ''}\n`,
    html: `<p><strong>TraveX live Brevo email delivery test succeeded</strong> at ${sentAt} (IST).</p><p>Provider: Brevo Transactional Email API<br/>Sender: ${cfg?.fromAddress || cfg?.senderEmail || ''}</p>`,
    eventKey: 'brevo-delivery-test',
    tags: ['travex-test'],
  });
  return {
    ...delivery,
    to: recipient,
    host: 'api.brevo.com',
    fromAddress: cfg?.senderEmail || '',
  };
}

async function getEmailDeliveryEvents({ messageId = '', email = '', days = 1, limit = 20 } = {}) {
  const cfg = getBrevoEmailConfig();
  if (!cfg) {
    return { ok: false, events: [], error: 'Brevo email service is not configured.' };
  }
  const client = createBrevoClient(cfg.apiKey);
  try {
    const res = await client.transactionalEmails.getEmailEventReport({
      ...(messageId ? { messageId } : {}),
      ...(email ? { email } : {}),
      days,
      limit,
    });
    return { ok: true, events: Array.isArray(res?.events) ? res.events : [], error: '' };
  } catch (err) {
    return { ok: false, events: [], error: classifyBrevoApiError(err, 'email') };
  }
}

function trackEmailJob(promise) {
  const tracked = Promise.resolve(promise).finally(() => {
    ACTIVE_DISPATCHES.delete(tracked);
  });
  ACTIVE_DISPATCHES.add(tracked);
  return tracked;
}

async function flushPendingEmails(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (ACTIVE_DISPATCHES.size && Date.now() < deadline) {
    const remaining = Math.max(10, deadline - Date.now());
    // eslint-disable-next-line no-await-in-loop -- drain nested dispatches up to deadline
    await Promise.race([
      Promise.allSettled([...ACTIVE_DISPATCHES]),
      new Promise((resolve) => setTimeout(resolve, remaining)),
    ]);
  }
}

module.exports = {
  getBrevoEmailConfig,
  inspectBrevoEmailConfig,
  emailStatus,
  verifyEmailTransport,
  sendTestEmail,
  sendEmail,
  getEmailDeliveryEvents,
  setEmailSender,
  isTestEmailSenderActive,
  trackEmailJob,
  flushPendingEmails,
  resetEmailDedupeState,
};
