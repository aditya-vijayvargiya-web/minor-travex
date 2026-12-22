/* Centralized Brevo Transactional SMS Service. */

const { cleanEnv } = require('../../config/sentinel');
const { recordNotificationFailure } = require('../observability');
const {
  inspectBrevoSmsConfig,
  getBrevoSmsConfig,
  createBrevoClient,
  classifyBrevoApiError,
  isTransientBrevoError,
  verifyBrevoSmsCapability,
} = require('./brevoClient');

let testSmsSender = null;
const setSmsSender = (fn) => { testSmsSender = fn || null; };
const isTestSmsSenderActive = () => Boolean(testSmsSender);

const DEFAULT_DEDUPE_MS = 60 * 1000;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_MAX_PER_HOUR = 5;
const MAX_RETRIES = 2;

const dedupeStore = new Map();
const recipientHits = new Map();

function resetSmsState() {
  dedupeStore.clear();
  recipientHits.clear();
}

function normalizePhoneToE164(phone, defaultCountryPrefix = '+91') {
  const raw = String(phone || '').trim();
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits || digits.length < 8 || digits.length > 15) return null;

  if (raw.startsWith('+')) {
    return `+${digits}`;
  }
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `${defaultCountryPrefix}${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]\d{9}$/.test(digits.slice(1))) {
    return `${defaultCountryPrefix}${digits.slice(1)}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

function normalizeStrictE164(phone) {
  const clean = cleanEnv(phone);
  if (!clean) return null;
  const compact = clean.replace(/[\s()-]/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return null;
  return compact;
}

function smsStatus(env = process.env) {
  const webhookReady = Boolean(cleanEnv(env.BREVO_WEBHOOK_SECRET || env.EMAIL_WEBHOOK_SECRET));
  if (testSmsSender) {
    return {
      configured: true,
      enabled: true,
      provider: 'brevo',
      sender: cleanEnv(env.BREVO_SMS_SENDER) || 'TraveX',
      canConfigure: false,
      webhookVerificationReady: webhookReady,
    };
  }
  const inspected = inspectBrevoSmsConfig(env);
  if (inspected.config) {
    return {
      configured: true,
      enabled: true,
      provider: 'brevo',
      sender: inspected.config.sender,
      canConfigure: false,
      webhookVerificationReady: webhookReady,
    };
  }
  return {
    configured: false,
    enabled: inspected.enabled,
    provider: inspected.enabled ? 'brevo' : 'disabled',
    canConfigure: false,
    needsPermission: true,
    webhookVerificationReady: false,
    ...(inspected.missingKeys.length ? { missingKeys: inspected.missingKeys } : {}),
    ...(inspected.invalidKeys.length ? { invalidKeys: inspected.invalidKeys } : {}),
    ...(inspected.reason ? { reason: inspected.reason } : {}),
  };
}

async function verifySmsTransport(env = process.env) {
  if (testSmsSender) return { ok: true, enabled: true, configured: true, provider: 'brevo' };
  return verifyBrevoSmsCapability(env);
}

function pruneStore(map) {
  if (map.size <= 1000) return;
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if ((v.expiresAt || 0) <= now) map.delete(k);
  }
  if (map.size > 1000) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

function checkRecipientRateLimit(toKey) {
  const maxPerHour = Number(process.env.SMS_MAX_PER_HOUR) || DEFAULT_MAX_PER_HOUR;
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const arr = (recipientHits.get(toKey) || []).filter((ts) => ts > cutoff);
  if (arr.length >= maxPerHour) {
    const retryAfterSeconds = Math.max(1, Math.ceil((arr[0] + RATE_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  arr.push(now);
  recipientHits.set(toKey, arr);
  if (recipientHits.size > 1000) {
    const oldest = recipientHits.keys().next().value;
    if (oldest !== undefined) recipientHits.delete(oldest);
  }
  return { allowed: true };
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function prepareBrevoSmsContent(cleanText) {
  const isAscii = /^[\x20-\x7E\r\n\t]+$/.test(cleanText);
  if (isAscii) {
    return {
      content: cleanText.replace(/\s+/g, ' ').trim().slice(0, 160),
      unicodeEnabled: false,
    };
  }
  return {
    content: cleanText.replace(/\s+/g, ' ').trim().slice(0, 300),
    unicodeEnabled: true,
  };
}

async function sendSms({ to, body, dedupeKey = '', dedupeWindowMs = DEFAULT_DEDUPE_MS, tag = '' }) {
  const rawTo = String(to || '').trim();
  if (!rawTo) {
    return { ok: false, status: 'FAILED', provider: 'unconfigured', messageId: '', error: 'Contact phone number is missing' };
  }

  const normalizedTo = normalizePhoneToE164(rawTo);
  if (!normalizedTo) {
    return { ok: false, status: 'FAILED', provider: 'validation', messageId: '', error: 'Contact phone number format is invalid for SMS delivery' };
  }

  const cleanText = String(body || '').trim().slice(0, 1200);
  if (!cleanText) {
    return { ok: false, status: 'FAILED', provider: 'validation', messageId: '', error: 'SMS message body is empty' };
  }

  if (dedupeKey) {
    const existing = dedupeStore.get(dedupeKey);
    if (existing && existing.expiresAt > Date.now()) {
      return { ...existing.result, deduplicated: true };
    }
  }

  if (testSmsSender) {
    try {
      const mockRes = await testSmsSender({ to: rawTo, normalizedTo, body: cleanText, dedupeKey, tag });
      if (!mockRes || mockRes.ok === false) {
        const errText = mockRes?.error || 'Brevo SMS delivery failed';
        recordNotificationFailure({ channel: 'sms', provider: mockRes?.provider || 'brevo', error: errText });
        return {
          ok: false,
          status: mockRes?.status || 'FAILED',
          provider: mockRes?.provider || 'brevo',
          messageId: mockRes?.messageId || '',
          normalizedTo,
          error: errText,
        };
      }
      const normalizedRes = { ...mockRes, provider: mockRes.provider || 'brevo' };
      if (dedupeKey && normalizedRes.ok) {
        dedupeStore.set(dedupeKey, { expiresAt: Date.now() + Math.max(1000, dedupeWindowMs), result: normalizedRes });
        pruneStore(dedupeStore);
      }
      return normalizedRes;
    } catch (err) {
      const errText = err?.message || 'Brevo SMS delivery failed';
      recordNotificationFailure({ channel: 'sms', provider: 'brevo', error: errText });
      return { ok: false, status: 'FAILED', provider: 'brevo', messageId: '', normalizedTo, error: errText };
    }
  }

  const inspected = inspectBrevoSmsConfig();
  const cfg = inspected.config;
  if (!cfg) {
    return {
      ok: false,
      status: 'FAILED',
      provider: inspected.enabled ? 'brevo' : 'unconfigured',
      messageId: '',
      error: inspected.reason || 'Brevo Transactional SMS is disabled or unconfigured.',
    };
  }

  const throttle = checkRecipientRateLimit(normalizedTo);
  if (!throttle.allowed) {
    return {
      ok: false,
      status: 'FAILED',
      provider: 'brevo',
      messageId: '',
      rateLimited: true,
      retryAfterSeconds: throttle.retryAfterSeconds,
      error: `SMS recipient rate limit exceeded. Try again in ${throttle.retryAfterSeconds}s.`,
    };
  }

  const client = createBrevoClient(cfg.apiKey);
  const { content, unicodeEnabled } = prepareBrevoSmsContent(cleanText);
  const retryDelayMs = process.env.NODE_ENV === 'test' ? 20 : 200;

  const attemptSend = async (attempt) => {
    try {
      const json = await client.transactionalSms.sendAsyncTransactionalSms({
        sender: cfg.sender,
        recipient: normalizedTo,
        content,
        type: 'transactional',
        unicodeEnabled,
        ...(tag ? { tag } : {}),
      });
      const result = {
        ok: true,
        status: 'SENT',
        provider: 'brevo',
        messageId: String(json?.messageId || json?.reference || ''),
        normalizedTo,
        error: '',
      };
      if (dedupeKey) {
        dedupeStore.set(dedupeKey, { expiresAt: Date.now() + Math.max(1000, dedupeWindowMs), result });
        pruneStore(dedupeStore);
      }
      return result;
    } catch (err) {
      if (attempt < MAX_RETRIES && isTransientBrevoError(err)) {
        await delay(retryDelayMs * (attempt + 1));
        return attemptSend(attempt + 1);
      }
      const errText = classifyBrevoApiError(err, 'sms');
      recordNotificationFailure({ channel: 'sms', provider: 'brevo', error: errText });
      return { ok: false, status: 'FAILED', provider: 'brevo', messageId: '', normalizedTo, error: errText };
    }
  };

  return attemptSend(0);
}

async function getSmsDeliveryEvents({ phoneNumber = '', days = 1, limit = 20, tags = '' } = {}) {
  const cfg = getBrevoSmsConfig();
  if (!cfg) {
    return { ok: false, events: [], error: 'Brevo Transactional SMS is not configured.' };
  }
  const client = createBrevoClient(cfg.apiKey);
  try {
    const res = await client.transactionalSms.getSmsEvents({
      ...(phoneNumber ? { phoneNumber } : {}),
      ...(tags ? { tags } : {}),
      days,
      limit,
    });
    return { ok: true, events: Array.isArray(res?.events) ? res.events : [], error: '' };
  } catch (err) {
    return { ok: false, events: [], error: classifyBrevoApiError(err, 'sms') };
  }
}

module.exports = {
  inspectSmsConfig: inspectBrevoSmsConfig,
  getSmsConfig: getBrevoSmsConfig,
  normalizeStrictE164,
  normalizePhoneToE164,
  smsStatus,
  verifySmsTransport,
  sendSms,
  getSmsDeliveryEvents,
  classifyBrevoSmsError: (err) => classifyBrevoApiError(err, 'sms'),
  setSmsSender,
  isTestSmsSenderActive,
  resetSmsState,
};
