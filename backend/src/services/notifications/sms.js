const crypto = require('crypto');
const { cleanEnv, isSet } = require('../../config/sentinel');
const { recordNotificationFailure } = require('../observability');

let testSmsSender = null;
const devSmsOutbox = new Map();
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
  devSmsOutbox.clear();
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

function isValidTwilioAccountSid(sid) {
  const clean = cleanEnv(sid);
  return /^AC[a-f0-9]{32}$/i.test(clean);
}

function isValidTwilioAuthToken(token) {
  const clean = cleanEnv(token);
  if (!clean || clean.length < 8) return false;
  if (/^(.)\1+$/i.test(clean)) return false;
  if (/^(AC|SK|MG|SM)[a-f0-9]{32}$/i.test(clean)) return false;
  return true;
}

function normalizeStrictE164(phone) {
  const clean = cleanEnv(phone);
  if (!clean) return null;
  const compact = clean.replace(/[\s()-]/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return null;
  return compact;
}

function inspectSmsConfig(env = process.env) {
  const provider = String(env.SMS_PROVIDER || '').toLowerCase().trim() || 'disabled';
  if (provider === 'brevo') {
    const apiKey = cleanEnv(env.BREVO_API_KEY);
    const rawSender = cleanEnv(env.BREVO_SMS_SENDER || env.MAIL_FROM_NAME || 'TraveX') || 'TraveX';
    const sender = /^\+[1-9]\d{7,14}$/.test(rawSender)
      ? rawSender
      : (rawSender.replace(/[^a-zA-Z0-9]/g, '').slice(0, 11) || 'TraveX');
    if (!apiKey) {
      return {
        provider: 'brevo',
        config: null,
        missingKeys: ['BREVO_API_KEY'],
        invalidKeys: [],
        reason: 'Missing in backend/.env: BREVO_API_KEY.',
      };
    }
    return {
      provider: 'brevo',
      config: {
        provider: 'brevo',
        apiKey,
        sender,
      },
      missingKeys: [],
      invalidKeys: [],
      reason: '',
    };
  }

  if (provider !== 'twilio') {
    return {
      provider,
      config: null,
      missingKeys: [],
      invalidKeys: [],
      reason: provider === 'dev-sandbox'
        ? ''
        : 'SMS_PROVIDER is disabled in backend/.env. Set SMS_PROVIDER=brevo (with BREVO_API_KEY) or SMS_PROVIDER=twilio (with TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER).',
    };
  }

  const rawSid = env.TWILIO_ACCOUNT_SID;
  const rawToken = env.TWILIO_AUTH_TOKEN;
  const rawFrom = env.TWILIO_PHONE_NUMBER;
  const missingKeys = [];
  const invalidKeys = [];

  if (!isSet(rawSid)) missingKeys.push('TWILIO_ACCOUNT_SID');
  else if (!isValidTwilioAccountSid(rawSid)) invalidKeys.push('TWILIO_ACCOUNT_SID');

  if (!isSet(rawToken)) missingKeys.push('TWILIO_AUTH_TOKEN');
  else if (!isValidTwilioAuthToken(rawToken)) invalidKeys.push('TWILIO_AUTH_TOKEN');

  const e164From = isSet(rawFrom) ? normalizeStrictE164(rawFrom) : null;
  if (!isSet(rawFrom)) missingKeys.push('TWILIO_PHONE_NUMBER');
  else if (!e164From) invalidKeys.push('TWILIO_PHONE_NUMBER');

  if (missingKeys.length || invalidKeys.length) {
    const parts = [];
    if (missingKeys.length) parts.push(`Missing in backend/.env: ${missingKeys.join(', ')}`);
    if (invalidKeys.length) {
      parts.push(
        `Invalid format in backend/.env: ${invalidKeys.join(', ')}${invalidKeys.includes('TWILIO_PHONE_NUMBER') ? ' (TWILIO_PHONE_NUMBER must use E.164 format, e.g. +14155552671)' : ''}${invalidKeys.includes('TWILIO_AUTH_TOKEN') ? ' (TWILIO_AUTH_TOKEN must be your Twilio Account Auth Token, not an API Key/SID starting with SK/AC)' : ''}`,
      );
    }
    return {
      provider: 'twilio',
      config: null,
      missingKeys,
      invalidKeys,
      reason: `${parts.join('. ')}.`,
    };
  }

  return {
    provider: 'twilio',
    config: {
      provider: 'twilio',
      sid: cleanEnv(rawSid),
      token: cleanEnv(rawToken),
      from: e164From,
    },
    missingKeys: [],
    invalidKeys: [],
    reason: '',
  };
}

function getSmsConfig(env = process.env) {
  return inspectSmsConfig(env).config;
}

function classifyTwilioError(json = {}, httpStatus = 500) {
  const code = Number(json?.code);
  const msg = String(json?.message || '').trim();
  if (code === 20003 || httpStatus === 401) {
    return 'Twilio authentication failed (HTTP 401). Verify TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in backend/.env.';
  }
  if (code === 20404 || httpStatus === 404) {
    return 'Twilio Account SID was not found (HTTP 404). Verify TWILIO_ACCOUNT_SID in backend/.env.';
  }
  if (code === 21608) {
    return 'Twilio Trial accounts can only send SMS to numbers verified under Verified Caller IDs in Twilio Console (or upgrade your Twilio account).';
  }
  if (code === 21606 || code === 21212 || code === 21614) {
    return 'Twilio rejected the sender phone number: TWILIO_PHONE_NUMBER in backend/.env must be an active SMS-capable number in valid E.164 format.';
  }
  if (code === 21211) {
    return 'Recipient mobile number is invalid or cannot receive SMS (Twilio error 21211). Include a valid country code (e.g. +91...).';
  }
  if (code === 21408) {
    return 'SMS delivery is disabled for the recipient country/region in your Twilio Messaging Geo Permissions.';
  }
  if (code === 14107 || httpStatus === 429) {
    return 'Twilio SMS rate limit exceeded. Please wait briefly and try again.';
  }
  return msg || `Twilio returned HTTP ${httpStatus}`;
}

function classifyBrevoSmsError(json = {}, httpStatus = 500) {
  const msg = String(json?.message || '').trim();
  const code = String(json?.code || '').toLowerCase();
  if (httpStatus === 401) {
    return 'Brevo SMS authentication failed (HTTP 401). Verify BREVO_API_KEY in backend/.env.';
  }
  if (httpStatus === 403 || code === 'permission_denied') {
    return 'BREVO_API_KEY lacks Transactional SMS permission (HTTP 403). Enable transactional.sms permission on your Brevo API key.';
  }
  if (httpStatus === 402 || /credit|balance|insufficient/i.test(msg)) {
    return 'Insufficient Brevo SMS credits. Purchase SMS credits in Brevo before sending OTPs.';
  }
  if (httpStatus === 429) {
    return 'Brevo SMS rate limit exceeded. Please wait briefly and try again.';
  }
  return msg || `Brevo SMS returned HTTP ${httpStatus}`;
}

function isDevSmsSandboxActive(env = process.env) {
  if (env.NODE_ENV === 'production') return false;
  return (env.SMS_PROVIDER || '').toLowerCase() === 'dev-sandbox';
}

function getLastDevSms(phone) {
  const normalizedTo = normalizePhoneToE164(phone);
  return normalizedTo ? (devSmsOutbox.get(normalizedTo) || null) : null;
}

function smsStatus(env = process.env) {
  if (testSmsSender) {
    return {
      configured: true,
      provider: 'twilio',
      canConfigure: false,
      webhookVerificationReady: Boolean(cleanEnv(env.TWILIO_AUTH_TOKEN)),
    };
  }
  const inspected = inspectSmsConfig(env);
  if (inspected.config) {
    return {
      configured: true,
      provider: inspected.config.provider,
      canConfigure: false,
      webhookVerificationReady: Boolean(inspected.config.token),
    };
  }
  if (isDevSmsSandboxActive(env)) {
    return { configured: true, provider: 'dev-sandbox', simulated: true, canConfigure: false, needsPermission: false, webhookVerificationReady: false };
  }
  return {
    configured: false,
    provider: (inspected.provider === 'twilio' || inspected.provider === 'brevo') ? inspected.provider : 'disabled',
    canConfigure: false,
    needsPermission: true,
    webhookVerificationReady: false,
    ...(inspected.missingKeys.length ? { missingKeys: inspected.missingKeys } : {}),
    ...(inspected.invalidKeys.length ? { invalidKeys: inspected.invalidKeys } : {}),
    ...(inspected.reason ? { reason: inspected.reason } : {}),
  };
}

function resolveTwilioStatusCallbackUrl(env = process.env) {
  const base = cleanEnv(env.BACKEND_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  if (!base || !/^https:\/\//i.test(base)) return '';
  return `${base}/api/webhooks/twilio`;
}

function verifyTwilioSignature({ signature, url, params = {}, authToken }) {
  const sig = String(signature || '').trim();
  const token = String(authToken || '').trim();
  if (!sig || !token || !url) return false;

  const sortedKeys = Object.keys(params || {}).sort();
  let dataStr = String(url);
  for (const key of sortedKeys) {
    const val = params[key];
    dataStr += key + (val == null ? '' : String(val));
  }

  const expected = crypto.createHmac('sha1', token).update(dataStr, 'utf8').digest('base64');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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

async function sendSms({ to, body, dedupeKey = '', dedupeWindowMs = DEFAULT_DEDUPE_MS }) {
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
      const mockRes = await testSmsSender({ to: rawTo, normalizedTo, body: cleanText, dedupeKey });
      if (!mockRes || mockRes.ok === false) {
        const errText = mockRes?.error || 'SMS delivery failed';
        recordNotificationFailure({ channel: 'sms', provider: mockRes?.provider || 'twilio', error: errText });
        return {
          ok: false,
          status: mockRes?.status || 'FAILED',
          provider: mockRes?.provider || 'twilio',
          messageId: mockRes?.messageId || '',
          normalizedTo,
          error: errText,
        };
      }
      if (dedupeKey && mockRes.ok) {
        dedupeStore.set(dedupeKey, { expiresAt: Date.now() + Math.max(1000, dedupeWindowMs), result: mockRes });
        pruneStore(dedupeStore);
      }
      return mockRes;
    } catch (err) {
      const errText = err?.message || 'SMS delivery failed';
      recordNotificationFailure({ channel: 'sms', provider: 'twilio', error: errText });
      return { ok: false, status: 'FAILED', provider: 'twilio', messageId: '', normalizedTo, error: errText };
    }
  }

  const inspected = inspectSmsConfig();
  const cfg = inspected.config;
  if (!cfg && isDevSmsSandboxActive()) {
    const throttle = checkRecipientRateLimit(normalizedTo);
    if (!throttle.allowed) {
      return {
        ok: false,
        status: 'FAILED',
        provider: 'dev-sandbox',
        simulated: true,
        messageId: '',
        rateLimited: true,
        retryAfterSeconds: throttle.retryAfterSeconds,
        error: `SMS recipient rate limit exceeded. Try again in ${throttle.retryAfterSeconds}s.`,
      };
    }
    const result = {
      ok: true,
      status: 'SENT',
      provider: 'dev-sandbox',
      simulated: true,
      messageId: `DEV_SMS_${crypto.randomBytes(6).toString('hex')}`,
      normalizedTo,
      error: '',
    };
    devSmsOutbox.set(normalizedTo, { normalizedTo, body: cleanText, messageId: result.messageId, sentAt: new Date().toISOString() });
    pruneStore(devSmsOutbox);
    if (dedupeKey) {
      dedupeStore.set(dedupeKey, { expiresAt: Date.now() + Math.max(1000, dedupeWindowMs), result });
      pruneStore(dedupeStore);
    }
    return result;
  }
  if (!cfg) {
    return {
      ok: false,
      status: 'FAILED',
      provider: (inspected.provider === 'twilio' || inspected.provider === 'brevo') ? inspected.provider : 'unconfigured',
      messageId: '',
      error: inspected.reason || 'SMS provider is disabled or unconfigured.',
    };
  }

  const throttle = checkRecipientRateLimit(normalizedTo);
  if (!throttle.allowed) {
    return {
      ok: false,
      status: 'FAILED',
      provider: cfg.provider,
      messageId: '',
      rateLimited: true,
      retryAfterSeconds: throttle.retryAfterSeconds,
      error: `SMS recipient rate limit exceeded. Try again in ${throttle.retryAfterSeconds}s.`,
    };
  }

  if (cfg.provider === 'brevo') {
    // Keep transactional OTPs within 1 GSM-7 segment (<=160 ASCII chars) to consume 1 SMS credit max.
    const compactBody = cleanText.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    const sendBrevoAttempt = async (attempt) => {
      try {
        const res = await fetch('https://api.brevo.com/v3/transactionalSMS/send', {
          method: 'POST',
          headers: {
            'api-key': cfg.apiKey,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            sender: cfg.sender,
            recipient: normalizedTo,
            content: compactBody,
            type: 'transactional',
            unicodeEnabled: false,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const json = await res.json().catch(() => ({}));
        if (res.ok) {
          const result = {
            ok: true,
            status: 'SENT',
            provider: 'brevo',
            messageId: String(json.messageId || json.reference || ''),
            normalizedTo,
            error: '',
          };
          if (dedupeKey) {
            dedupeStore.set(dedupeKey, { expiresAt: Date.now() + Math.max(1000, dedupeWindowMs), result });
            pruneStore(dedupeStore);
          }
          return result;
        }
        const errText = classifyBrevoSmsError(json, res.status);
        if (res.status >= 500 && attempt < MAX_RETRIES) {
          await delay(200 * (attempt + 1));
          return sendBrevoAttempt(attempt + 1);
        }
        recordNotificationFailure({ channel: 'sms', provider: 'brevo', error: errText });
        return { ok: false, status: 'FAILED', provider: 'brevo', messageId: '', normalizedTo, error: errText };
      } catch (err) {
        const errText = err?.name === 'TimeoutError' ? 'Brevo SMS request timed out' : (err?.message || 'Brevo SMS delivery failed');
        if (attempt < MAX_RETRIES) {
          await delay(200 * (attempt + 1));
          return sendBrevoAttempt(attempt + 1);
        }
        recordNotificationFailure({ channel: 'sms', provider: 'brevo', error: errText });
        return { ok: false, status: 'FAILED', provider: 'brevo', messageId: '', normalizedTo, error: errText };
      }
    };
    return sendBrevoAttempt(0);
  }

  const callbackUrl = resolveTwilioStatusCallbackUrl();
  const auth = Buffer.from(`${cfg.sid}:${cfg.token}`).toString('base64');
  const form = new URLSearchParams({ To: normalizedTo, From: cfg.from, Body: cleanText });
  if (callbackUrl) form.set('StatusCallback', callbackUrl);

  let lastError = 'SMS delivery failed';
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop -- bounded retry backoff on transient errors
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${auth}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(15000),
      });
      // eslint-disable-next-line no-await-in-loop -- parsing Twilio JSON response
      const json = await res.json().catch(() => ({}));

      if (res.ok) {
        const result = {
          ok: true,
          status: 'SENT',
          provider: 'twilio',
          messageId: json.sid || '',
          normalizedTo,
          error: '',
        };
        if (dedupeKey) {
          dedupeStore.set(dedupeKey, { expiresAt: Date.now() + Math.max(1000, dedupeWindowMs), result });
          pruneStore(dedupeStore);
        }
        return result;
      }

      lastError = classifyTwilioError(json, res.status);
      if (res.status === 429 || res.status >= 500) {
        if (attempt < MAX_RETRIES) {
          // eslint-disable-next-line no-await-in-loop -- retry transient 429/5xx response
          await delay(200 * (attempt + 1));
          continue;
        }
      }
      recordNotificationFailure({ channel: 'sms', provider: 'twilio', error: lastError });
      return { ok: false, status: 'FAILED', provider: 'twilio', messageId: '', normalizedTo, error: lastError };
    } catch (err) {
      lastError = err?.name === 'TimeoutError' ? 'Twilio SMS request timed out' : (err?.message || 'SMS delivery failed');
      if (attempt < MAX_RETRIES) {
        // eslint-disable-next-line no-await-in-loop -- retry transient network failure
        await delay(200 * (attempt + 1));
        continue;
      }
    }
  }

  recordNotificationFailure({ channel: 'sms', provider: 'twilio', error: lastError });
  return { ok: false, status: 'FAILED', provider: 'twilio', messageId: '', normalizedTo, error: lastError };
}

module.exports = {
  getSmsConfig,
  inspectSmsConfig,
  isValidTwilioAccountSid,
  isValidTwilioAuthToken,
  normalizeStrictE164,
  smsStatus,
  getLastDevSms,
  normalizePhoneToE164,
  verifyTwilioSignature,
  resolveTwilioStatusCallbackUrl,
  sendSms,
  classifyTwilioError,
  classifyBrevoSmsError,
  setSmsSender,
  isTestSmsSenderActive,
  resetSmsState,
};
