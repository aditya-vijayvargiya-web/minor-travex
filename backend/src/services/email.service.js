const crypto = require('crypto');
const nodemailer = require('nodemailer');
const {
  getMailConfig,
  isDevMailFallbackActive,
  isEtherealConfig,
  isGmailHost,
} = require('../config/email.config');
const { cleanEnv } = require('../config/sentinel');
const { isEmail } = require('../utils/text');
const { recordNotificationFailure } = require('./observability');

let testSender = null;
let cachedTransport = { key: '', transporter: null };
const INFLIGHT_EMAILS = new Map();
const SENT_DEDUPE_CACHE = new Map();
const ACTIVE_DISPATCHES = new Set();
const MAX_SENT_DEDUPE = 2000;
const TRANSIENT_CODES = new Set(['ECONNECTION', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ESOCKET', 'EPIPE', 'EAI_AGAIN']);

const setEmailSender = (fn) => { testSender = fn || null; };
const isTestEmailSenderActive = () => Boolean(testSender);

function resetEmailDedupeState() {
  INFLIGHT_EMAILS.clear();
  SENT_DEDUPE_CACHE.clear();
}

function resetCachedTransport() {
  if (cachedTransport.transporter) {
    try { cachedTransport.transporter.close?.(); } catch { /* noop */ }
  }
  cachedTransport = { key: '', transporter: null };
}

function createTransporter(cfg) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    ...(cfg.requireTLS ? { requireTLS: true } : {}),
    pool: true,
    maxConnections: 3,
    maxMessages: 100,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    tls: { minVersion: 'TLSv1.2' },
  });
}

function classifySmtpError(err, cfg = {}) {
  const rawMsg = String(err?.message || 'SMTP verification failed');
  const safeMsg = cfg?.pass ? rawMsg.split(String(cfg.pass)).join('[REDACTED]') : rawMsg;
  const code = String(err?.code || '').toUpperCase();
  const respCode = Number(err?.responseCode);

  if (code === 'EAUTH' || respCode === 535 || respCode === 534 || /Invalid login|Username and Password not accepted|Authentication failed/i.test(safeMsg)) {
    return isGmailHost(cfg.host)
      ? 'Gmail rejected SMTP login. Enable 2-Step Verification and use a 16-character Google App Password (myaccount.google.com/apppasswords) with your full Gmail address.'
      : 'SMTP authentication failed. Verify your SMTP email/username and password or App Password.';
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return `Could not reach SMTP host "${cfg.host || 'server'}". Check the hostname spelling and DNS/network access.`;
  }
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'ESOCKET' || /wrong version number|SSL routines|Greeting never received/i.test(safeMsg)) {
    return `Could not connect to SMTP server ${cfg.host || ''}:${cfg.port || 587}. Check host, port (use 587 for STARTTLS or 465 for SSL/TLS), and outbound firewall access.`;
  }
  if (respCode === 550 || respCode === 553 || respCode === 554 || respCode === 501) {
    return `SMTP server rejected the sender or recipient address (${safeMsg}). Confirm Sender From Email is verified for your SMTP account.`;
  }
  return safeMsg;
}

function getOrCreateTransporter(cfg) {
  const key = `${cfg.host}|${cfg.port}|${cfg.secure}|${cfg.user}|${cfg.pass}|${cfg.from}`;
  if (cachedTransport.transporter && cachedTransport.key === key) {
    return cachedTransport.transporter;
  }
  resetCachedTransport();
  const transporter = createTransporter(cfg);
  cachedTransport = { key, transporter };
  return transporter;
}

function isTransientSmtpError(err) {
  if (!err) return false;
  if (TRANSIENT_CODES.has(String(err.code || '').toUpperCase())) return true;
  const codeNum = Number(err.responseCode);
  return codeNum === 421 || codeNum === 450 || codeNum === 451 || codeNum === 454;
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

function mailStatus() {
  if (testSender) return { configured: true, provider: 'smtp', needsPermission: false };
  const cfg = getMailConfig();
  if (cfg) {
    return {
      configured: true,
      provider: cfg.provider,
      host: cfg.host,
      port: cfg.port,
      secure: Boolean(cfg.secure),
      fromAddress: cfg.fromAddress,
      needsPermission: false,
    };
  }
  if (process.env.NODE_ENV !== 'production' && isDevMailFallbackActive()) {
    return { configured: true, provider: 'dev-fallback', simulated: true };
  }
  return {
    configured: false,
    provider: 'unconfigured',
    needsPermission: true,
    etherealDisabled: isEtherealConfig(),
  };
}

async function verifyMailTransport() {
  if (testSender) return { ok: true, provider: 'smtp' };
  const cfg = getMailConfig();
  if (!cfg) {
    if (process.env.NODE_ENV !== 'production' && isDevMailFallbackActive()) {
      return { ok: true, provider: 'dev-fallback', simulated: true };
    }
    return { ok: false, provider: 'unconfigured', error: 'SMTP is not configured' };
  }
  if (cfg.provider === 'brevo') {
    try {
      const res = await fetch('https://api.brevo.com/v3/account', {
        method: 'GET',
        headers: { 'api-key': cfg.apiKey, accept: 'application/json' },
      });
      if (res.ok) {
        return { ok: true, provider: 'brevo', host: cfg.host, port: cfg.port, fromAddress: cfg.fromAddress };
      }
      const body = await res.json().catch(() => ({}));
      // Transactional-only Brevo keys authenticate (not 401) but lack /v3/account read scope (403).
      if (res.status === 403 && /not authorized/i.test(String(body?.message || ''))) {
        return { ok: true, provider: 'brevo', host: cfg.host, port: cfg.port, fromAddress: cfg.fromAddress };
      }
      const errMsg = res.status === 401
        ? 'Brevo API authentication failed. Verify BREVO_API_KEY in backend/.env.'
        : (body?.message || `Brevo verification failed (HTTP ${res.status})`);
      return { ok: false, provider: 'brevo', host: cfg.host, port: cfg.port, error: errMsg };
    } catch (err) {
      return { ok: false, provider: 'brevo', host: cfg.host, port: cfg.port, error: err?.message || 'Could not reach Brevo API.' };
    }
  }
  try {
    const transporter = getOrCreateTransporter(cfg);
    await transporter.verify();
    return { ok: true, provider: cfg.provider, host: cfg.host, port: cfg.port, fromAddress: cfg.fromAddress };
  } catch (err) {
    resetCachedTransport();
    return { ok: false, provider: cfg.provider, host: cfg.host, port: cfg.port, error: classifySmtpError(err, cfg) };
  }
}

async function sendTestEmail({ to } = {}) {
  const recipient = cleanEnv(to);
  if (!recipient || !isEmail(recipient)) {
    return { ok: false, status: 'FAILED', code: 'INVALID_RECIPIENT', error: 'Valid recipient email address is required.' };
  }
  const cfg = getMailConfig();
  if (!cfg && !testSender) {
    return { ok: false, status: 'FAILED', code: 'MAIL_NOT_CONFIGURED', error: 'SMTP email delivery is not configured.' };
  }
  const verified = await verifyMailTransport();
  if (!verified.ok) {
    return { ok: false, status: 'FAILED', code: 'SMTP_VERIFY_FAILED', error: verified.error || 'SMTP verification failed.' };
  }
  const sentAt = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
  const delivery = await deliverSingleEmail({
    to: recipient,
    subject: 'TraveX Email Delivery Test',
    text: `TraveX live SMTP delivery test succeeded at ${sentAt} (IST).\n\nHost: ${cfg?.host || 'smtp'}:${cfg?.port || 587}\nFrom: ${cfg?.fromAddress || ''}\n`,
    html: `<p><strong>TraveX live SMTP delivery test succeeded</strong> at ${sentAt} (IST).</p><p>Host: ${cfg?.host || 'smtp'}:${cfg?.port || 587}<br/>From: ${cfg?.fromAddress || ''}</p>`,
    eventKey: 'smtp-delivery-test',
  });
  return {
    ...delivery,
    to: recipient,
    host: cfg?.host || '',
    port: cfg?.port || 587,
    fromAddress: cfg?.fromAddress || '',
  };
}

async function deliverSingleEmail({ to, subject, text, html, eventKey = '', headers = {} }) {
  if (testSender) {
    try {
      const res = await testSender({ to, subject, text, html, eventKey });
      if (!res || res.ok === false) {
        const errText = res?.error || 'Email delivery failed';
        recordNotificationFailure({ channel: 'email', provider: res?.provider || 'smtp', error: errText });
        return {
          ok: false,
          status: res?.status || 'FAILED',
          provider: res?.provider || 'smtp',
          messageId: res?.messageId || '',
          previewUrl: '',
          error: errText,
        };
      }
      return res;
    } catch (err) {
      const errText = err?.message || 'Email delivery failed';
      recordNotificationFailure({ channel: 'email', provider: 'smtp', error: errText });
      return {
        ok: false,
        status: 'FAILED',
        provider: 'smtp',
        messageId: '',
        previewUrl: '',
        error: errText,
      };
    }
  }
  const cfg = getMailConfig();
  if (!cfg) {
    if (isDevMailFallbackActive()) {
      console.log(`[mail] DEV-FALLBACK ONLY (Ethereal unavailable; NO real email sent) -> to=${to} | subject="${subject}"`);
      return {
        ok: true,
        status: 'DEV_FALLBACK',
        simulated: true,
        provider: 'dev-fallback',
        messageId: `dev-fallback-${Date.now()}`,
        previewUrl: '',
        error: '',
      };
    }
    return {
      ok: false,
      status: 'FAILED',
      provider: 'unconfigured',
      messageId: '',
      previewUrl: '',
      error: 'SMTP email service is not configured. Set MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASS, and MAIL_FROM_ADDRESS in backend/.env.',
    };
  }

  if (cfg.provider === 'brevo') {
    const customHeaders = {
      ...(eventKey ? { 'X-TraveX-Event': eventKey } : {}),
      ...headers,
    };
    const payload = {
      sender: { name: cfg.fromName, email: cfg.fromAddress },
      to: [{ email: to }],
      subject,
      ...(html ? { htmlContent: html } : {}),
      ...(text ? { textContent: text } : {}),
      ...(Object.keys(customHeaders).length ? { headers: customHeaders } : {}),
    };
    const retryDelayMs = process.env.NODE_ENV === 'test' ? 50 : 250;
    const sendBrevoAttempt = async (attempt) => {
      try {
        const res = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': cfg.apiKey,
            'Content-Type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          return {
            ok: true,
            status: 'SENT',
            provider: 'brevo',
            messageId: data?.messageId || '',
            previewUrl: '',
            error: '',
          };
        }
        const errMsg = data?.message || `Brevo email delivery failed (HTTP ${res.status})`;
        if (res.status >= 500 && attempt < 3) {
          await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
          return sendBrevoAttempt(attempt + 1);
        }
        recordNotificationFailure({ channel: 'email', provider: 'brevo', error: errMsg });
        return { ok: false, status: 'FAILED', provider: 'brevo', messageId: '', previewUrl: '', error: errMsg };
      } catch (err) {
        const errMsg = err?.message || 'Brevo network error';
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
          return sendBrevoAttempt(attempt + 1);
        }
        recordNotificationFailure({ channel: 'email', provider: 'brevo', error: errMsg });
        return { ok: false, status: 'FAILED', provider: 'brevo', messageId: '', previewUrl: '', error: errMsg };
      }
    };
    return sendBrevoAttempt(1);
  }

  const fromDomain = String(cfg.fromAddress || 'travex.app').split('@')[1] || 'travex.app';
  const rfcMessageId = `<${crypto.randomUUID()}@${fromDomain}>`;
  const mailPayload = {
    from: cfg.from,
    to,
    subject,
    text,
    html,
    messageId: rfcMessageId,
    headers: {
      ...(eventKey ? { 'X-TraveX-Event': eventKey } : {}),
      ...headers,
    },
  };

  const maxAttempts = 3;
  const retryDelayMs = process.env.NODE_ENV === 'test' ? 50 : 250;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const transporter = getOrCreateTransporter(cfg);
      // eslint-disable-next-line no-await-in-loop -- bounded retry on transient socket/4xx failure
      const info = await transporter.sendMail(mailPayload);
      const accepted = Array.isArray(info.accepted) && info.accepted.length > 0;
      if (!accepted) {
        recordNotificationFailure({ channel: 'email', provider: cfg.provider, error: 'Recipient address rejected by SMTP' });
        return {
          ok: false,
          status: 'FAILED',
          provider: cfg.provider,
          messageId: info.messageId || '',
          previewUrl: '',
          error: 'Recipient address was rejected by the SMTP server',
        };
      }
      // Accepted by SMTP relay — never falsely marked DELIVERED until a provider delivery event confirms it.
      return {
        ok: true,
        status: 'SENT',
        provider: cfg.provider,
        messageId: info.messageId || rfcMessageId,
        previewUrl: '',
        error: '',
      };
    } catch (err) {
      resetCachedTransport();
      if (attempt < maxAttempts && isTransientSmtpError(err)) {
        // eslint-disable-next-line no-await-in-loop -- brief exponential backoff before retry
        await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
        continue;
      }
      const friendlyErr = classifySmtpError(err, cfg);
      recordNotificationFailure({ channel: 'email', provider: cfg.provider, error: friendlyErr });
      return {
        ok: false,
        status: 'FAILED',
        provider: cfg.provider,
        messageId: '',
        previewUrl: '',
        error: friendlyErr,
      };
    }
  }
  return { ok: false, status: 'FAILED', provider: cfg.provider, messageId: '', previewUrl: '', error: 'Email delivery failed' };
}

async function sendEmail({
  to,
  subject,
  text,
  html,
  dedupeKey = '',
  dedupeTtlMs = 5 * 60 * 1000,
  headers = {},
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

  const job = deliverSingleEmail({ to, subject, text, html, eventKey: key, headers })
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
  getMailConfig,
  mailStatus,
  verifyMailTransport,
  sendTestEmail,
  sendEmail,
  setEmailSender,
  isTestEmailSenderActive,
  trackEmailJob,
  flushPendingEmails,
  resetEmailDedupeState,
  resetCachedTransport,
};
