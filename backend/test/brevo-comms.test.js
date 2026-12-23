const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-brevo-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'brevo-test-secret-0123456789abcdef0123456789abcdef';

const { connectDB, disconnectDB } = require('../src/config/db');
const app = require('../src/app');
const { OtpRecord, User, Operator, TripPackage, TripDeparture, TrustedContact, SharedTrip, NotificationLog } = require('../src/models');
const { validateEnv } = require('../src/config/env');
const {
  classifyBrevoApiError,
  getBrevoEmailConfig,
  getBrevoSmsConfig,
  emailStatus,
  smsStatus,
  verifyEmailTransport,
  verifySmsTransport,
  sendEmail,
  sendSms,
  normalizePhoneToE164,
  setEmailSender,
  setSmsSender,
  resetEmailDedupeState,
  resetSmsState,
} = require('../src/services/brevo');

let server;
let base;
const origFetch = global.fetch;

function makeClient() {
  const jar = new Map();
  let csrf = '';
  const updateCookies = (res) => {
    const raw = res.headers.getSetCookie?.() || [];
    for (const c of raw) {
      const nv = c.split(';')[0];
      const eq = nv.indexOf('=');
      if (eq > 0) {
        const k = nv.slice(0, eq).trim();
        const v = nv.slice(eq + 1).trim();
        if (!v) jar.delete(k);
        else jar.set(k, v);
      }
    }
    const h = res.headers.get('x-csrf-token');
    if (h) csrf = h;
  };
  const cookieHeader = () => Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join('; ');

  return {
    async post(p, body) {
      if (!csrf) {
        const cr = await fetch(`${base}/api/auth/csrf`, { headers: { cookie: cookieHeader() } });
        updateCookies(cr);
      }
      const res = await fetch(`${base}${p}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:5173',
          ...(cookieHeader() ? { cookie: cookieHeader() } : {}),
          ...(csrf ? { 'x-csrf-token': csrf } : {}),
        },
        body: JSON.stringify(body),
      });
      updateCookies(res);
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    },
    async get(p) {
      const res = await fetch(`${base}${p}`, {
        headers: cookieHeader() ? { cookie: cookieHeader() } : {},
      });
      updateCookies(res);
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    },
  };
}

before(async () => {
  await connectDB();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

afterEach(() => {
  global.fetch = origFetch;
  setSmsSender(null);
  setEmailSender(null);
  resetSmsState();
  resetEmailDedupeState();
  delete process.env.BREVO_API_KEY;
  delete process.env.BREVO_SENDER_EMAIL;
  delete process.env.BREVO_SENDER_NAME;
  delete process.env.BREVO_SMS_ENABLED;
  delete process.env.BREVO_SMS_SENDER;
  delete process.env.BREVO_WEBHOOK_SECRET;
  delete process.env.EMAIL_WEBHOOK_SECRET;
  delete process.env.SMS_MAX_PER_HOUR;
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Brevo SMS E.164 normalization, disabled default, retry on 5xx, unicode flag, dedup, and rate limiting', async () => {
  assert.equal(normalizePhoneToE164('+91 98765 43210'), '+919876543210');
  assert.equal(normalizePhoneToE164('9876543210'), '+919876543210');
  assert.equal(normalizePhoneToE164('123'), null);

  assert.equal(smsStatus().configured, false);
  const disabled = await sendSms({ to: '9876543210', body: 'Test alert' });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.provider, 'unconfigured');

  process.env.BREVO_API_KEY = 'xkeysib-sms-unit-test';
  process.env.BREVO_SMS_ENABLED = 'true';
  process.env.BREVO_SMS_SENDER = 'TraveX';
  process.env.SMS_MAX_PER_HOUR = '3';

  assert.ok(getBrevoSmsConfig());
  assert.equal(smsStatus().configured, true);

  let smsHits = 0;
  let capturedUnicodePayload = null;
  global.fetch = async (url, init) => {
    assert.match(String(url), /api\.brevo\.com\/v3\/transactionalSMS\/send/);
    const parsed = JSON.parse(String(init.body || '{}'));
    smsHits += 1;
    if (smsHits === 1) {
      return new Response(JSON.stringify({ message: 'Transient Brevo error' }), { status: 500, headers: { 'content-type': 'application/json' } });
    }
    if (parsed.unicodeEnabled) capturedUnicodePayload = parsed;
    return new Response(JSON.stringify({ reference: `brevo-sms-${smsHits}`, remainingCredits: 50 }), { status: 201, headers: { 'content-type': 'application/json' } });
  };

  // Retries 500 -> 201 and deduplicates identical dedupeKey
  const r1 = await sendSms({ to: '+91 98765 43210', body: 'OTP 123456', dedupeKey: 'brevo-otp-dedupe-1' });
  const r2 = await sendSms({ to: '+91 98765 43210', body: 'OTP 123456', dedupeKey: 'brevo-otp-dedupe-1' });
  assert.equal(r1.ok, true);
  assert.equal(r1.provider, 'brevo');
  assert.equal(r1.messageId, 'brevo-sms-2');
  assert.equal(r2.ok, true);
  assert.equal(r2.deduplicated, true);
  assert.equal(smsHits, 2);

  // Non-ASCII Hindi alert sets unicodeEnabled: true and preserves text
  const r3 = await sendSms({ to: '9876543210', body: 'TraveX: आपका OTP 654321 है।' });
  assert.equal(r3.ok, true);
  assert.equal(capturedUnicodePayload?.unicodeEnabled, true);
  assert.match(capturedUnicodePayload?.content || '', /आपका OTP/);

  // Hourly cap enforcement (max=3 -> 4th is throttled)
  await sendSms({ to: '9876543210', body: 'Alert 3' });
  const throttled = await sendSms({ to: '9876543210', body: 'Alert 4' });
  assert.equal(throttled.ok, false);
  assert.equal(throttled.rateLimited, true);
});

test('Phone SMS OTP verification and signed Brevo webhook (/api/webhooks/brevo) update delivery status monotonically', async () => {
  process.env.BREVO_API_KEY = 'xkeysib-brevo-wh-test';
  process.env.BREVO_SENDER_NAME = 'TraveX';
  process.env.BREVO_SENDER_EMAIL = 'noreply@realmail.org';
  process.env.BREVO_SMS_ENABLED = 'true';
  process.env.BREVO_SMS_SENDER = 'TraveX';
  process.env.BREVO_WEBHOOK_SECRET = 'brevo-webhook-secret-value';

  const sentSmsPayloads = [];
  const sentEmailPayloads = [];
  global.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('api.brevo.com/v3/transactionalSMS/send')) {
      const parsed = JSON.parse(String(init.body || '{}'));
      const ref = `BREVO_REF_${sentSmsPayloads.length + 1}`;
      sentSmsPayloads.push({ ...parsed, ref });
      return new Response(JSON.stringify({ reference: ref, smsCount: 1, remainingCredits: 40 }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('api.brevo.com/v3/smtp/email')) {
      const parsed = JSON.parse(String(init.body || '{}'));
      const messageId = `<brevo-share-${sentEmailPayloads.length + 1}@realmail.org>`;
      sentEmailPayloads.push({ ...parsed, messageId });
      return new Response(JSON.stringify({ messageId }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    return origFetch(url, init);
  };

  const u = await User.create({
    name: 'Meera Nair',
    email: 'meera.brevo@example.com',
    phone: '+91 98111 22334',
    passwordHash: 'StrongPass#123',
    role: 'traveler',
    emailVerified: true,
  });

  const c = makeClient();
  assert.equal((await c.post('/api/auth/login', { identifier: u.email, password: 'StrongPass#123' })).status, 200);

  // Request SMS phone OTP + confirm
  const reqOtp = await c.post('/api/auth/verify-phone/request-otp', {});
  assert.equal(reqOtp.status, 200);
  const otpMatch = sentSmsPayloads.at(-1).content.match(/(\d{6})/);
  assert.ok(otpMatch);

  const badOtp = await c.post('/api/auth/verify-phone/confirm', { otp: '000000' });
  assert.equal(badOtp.status, 400);

  const okOtp = await c.post('/api/auth/verify-phone/confirm', { otp: otpMatch[1] });
  assert.equal(okOtp.status, 200);
  assert.equal(okOtp.data.phoneVerified, true);

  // Safety Share Email + SMS via Brevo + /api/webhooks/brevo confirmation
  const op = await Operator.create({ owner: u._id, businessName: 'Himalayan Trail Co', slug: 'himalayan-brevo-co', status: 'approved', verified: true });
  const pkg = await TripPackage.create({
    operator: op._id,
    title: 'Spiti Valley Expedition',
    slug: 'spiti-expedition-brevo',
    destination: 'Spiti Valley',
    region: 'Himachal Pradesh',
    durationDays: 5,
    status: 'published',
  });
  const dep = await TripDeparture.create({
    package: pkg._id,
    operator: op._id,
    startDate: new Date(Date.now() + 14 * 86400000),
    endDate: new Date(Date.now() + 19 * 86400000),
    totalCapacity: 10,
    seatsAvailable: 9,
    confirmedSeats: 1,
    price: 15000,
    status: 'open',
  });
  const contact = await TrustedContact.create({
    user: u._id,
    name: 'Vikram Nair',
    email: 'vikram@example.com',
    phone: '+91 98222 33445',
    relationship: 'partner',
  });

  const shareRes = await c.post('/api/shares', {
    tripId: String(pkg._id),
    departureId: String(dep._id),
    contactId: String(contact._id),
    includeSms: true,
    message: 'Sharing live trip info via Brevo.',
  });
  assert.equal(shareRes.status, 201);
  await new Promise((r) => setTimeout(r, 80));

  const smsLog = await NotificationLog.findOne({ sharedTrip: shareRes.data._id, channel: 'sms' }).lean();
  const emailLog = await NotificationLog.findOne({ sharedTrip: shareRes.data._id, channel: 'email' }).lean();
  assert.equal(smsLog?.provider, 'brevo');
  assert.equal(emailLog?.provider, 'brevo');
  assert.equal(smsLog?.status, 'SENT');
  assert.equal(emailLog?.status, 'SENT');

  // Legacy /api/webhooks/twilio must be completely gone (404)
  const legacyTwilio = await origFetch(`${base}/api/webhooks/twilio`, { method: 'POST' });
  assert.equal(legacyTwilio.status, 404);

  // Reject wrong webhook secret on /api/webhooks/brevo
  const forged = await origFetch(`${base}/api/webhooks/brevo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-secret': 'wrong-secret' },
    body: JSON.stringify({ messageId: smsLog.providerMessageId, event: 'delivered' }),
  });
  assert.equal(forged.status, 401);

  // Accept valid /api/webhooks/brevo SMS delivery confirmation + enforce monotonic lock
  const validWh = await origFetch(`${base}/api/webhooks/brevo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-secret': 'brevo-webhook-secret-value' },
    body: JSON.stringify({ reference: smsLog.providerMessageId, msg_status: 'delivered' }),
  });
  assert.equal(validWh.status, 200);
  assert.equal((await SharedTrip.findById(shareRes.data._id).lean()).status, 'DELIVERED');

  const downgradeAttempt = await origFetch(`${base}/api/webhooks/brevo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-secret': 'brevo-webhook-secret-value' },
    body: JSON.stringify({ reference: smsLog.providerMessageId, msg_status: 'hard_bounce' }),
  });
  assert.equal(downgradeAttempt.status, 200);
  assert.equal((await NotificationLog.findById(smsLog._id).lean()).status, 'DELIVERED');
});

test('Brevo config validation, SMS capability checks, OTP cooldown/expiry, and honest 401/403/402 error classification', async () => {
  process.env.BREVO_API_KEY = 'NOT_REQUIRED';
  process.env.BREVO_SMS_ENABLED = 'true';
  process.env.BREVO_SMS_SENDER = 'Invalid With Spaces';

  assert.equal(getBrevoEmailConfig(), null);
  assert.equal(getBrevoSmsConfig(), null);
  const s1 = smsStatus();
  assert.equal(s1.configured, false);
  assert.equal(s1.provider, 'brevo');
  assert.deepEqual(s1.missingKeys, ['BREVO_API_KEY']);
  assert.deepEqual(s1.invalidKeys, ['BREVO_SMS_SENDER']);

  const envReport = validateEnv({ ...process.env, NODE_ENV: 'development' }, { log: () => {}, warn: () => {} });
  assert.equal(envReport.capabilities.mail, false);
  assert.equal(envReport.capabilities.sms, false);

  const c = makeClient();
  const regOtpFail = await c.post('/api/auth/register/phone/request-otp', {
    email: 'sms.test@realmail.org',
    phone: '+91 98765 43210',
  });
  assert.equal(regOtpFail.status, 503);
  assert.equal(regOtpFail.code, 'SMS_NOT_CONFIGURED');
  assert.equal(regOtpFail.needsPermission, true);
  assert.deepEqual(regOtpFail.invalidVariables, ['BREVO_SMS_SENDER']);

  // Enable valid Brevo config and verify capability probe + 403 scope detection + SMS credits check
  process.env.BREVO_API_KEY = 'xkeysib-capability-check';
  process.env.BREVO_SENDER_EMAIL = 'noreply@realmail.org';
  process.env.BREVO_SMS_SENDER = 'TraveX';
  assert.equal(emailStatus().configured, true);
  assert.equal(smsStatus().configured, true);

  // Verify email transport accepts verified sender and checks zero SMS credits accurately
  global.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/account')) {
      return new Response(JSON.stringify({ email: 'acct@realmail.org', plan: [{ type: 'sms', credits: 0 }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.endsWith('/senders')) {
      return new Response(JSON.stringify({ senders: [{ email: 'noreply@realmail.org', active: true }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/transactionalSMS/statistics/aggregatedReport')) {
      return new Response(JSON.stringify({ requests: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return origFetch(url);
  };
  const emailVerify = await verifyEmailTransport();
  assert.equal(emailVerify.ok, true);
  assert.equal(emailVerify.smsCredits, 0);

  const zeroSmsCredits = await verifySmsTransport();
  assert.equal(zeroSmsCredits.ok, false);
  assert.match(zeroSmsCredits.error, /0 transactional SMS credits/i);

  // Direct sendEmail retries transient 5xx and surfaces honest failure on 403 permission_denied
  let emailAttempts = 0;
  global.fetch = async (url) => {
    if (String(url).includes('api.brevo.com/v3/smtp/email')) {
      emailAttempts += 1;
      if (emailAttempts === 1) {
        return new Response(JSON.stringify({ message: 'Transient' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ messageId: '<brevo-direct-1@realmail.org>' }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    return origFetch(url);
  };
  const okEmail = await sendEmail({ to: 'traveller@realmail.org', subject: 'Brevo Email Check', text: 'Body', dedupeKey: 'brevo-email-direct-1' });
  assert.equal(okEmail.ok, true);
  assert.equal(okEmail.provider, 'brevo');
  assert.equal(okEmail.messageId, '<brevo-direct-1@realmail.org>');
  assert.equal(emailAttempts, 2);

  global.fetch = async () => new Response(
    JSON.stringify({ code: 'permission_denied', message: 'api key is not authorized for resource "account"' }),
    { status: 403, headers: { 'content-type': 'application/json' } },
  );
  const deniedVerify = await verifyEmailTransport();
  assert.equal(deniedVerify.ok, false);
  assert.match(deniedVerify.error, /403/);

  global.fetch = async () => new Response(
    JSON.stringify({ code: 'permission_denied', message: 'api key is not authorized for resource "transactional.email"' }),
    { status: 403, headers: { 'content-type': 'application/json' } },
  );
  const deniedEmail = await sendEmail({ to: 'traveller@realmail.org', subject: 'Scope Check', text: 'Body' });
  assert.equal(deniedEmail.ok, false);
  assert.equal(deniedEmail.status, 'FAILED');
  assert.match(deniedEmail.error, /transactional\.email/i);

  // OTP resend, supersede old OTP, expiry, and verification end-to-end via Brevo SMS fetch mock
  const sentBodies = [];
  global.fetch = async (url, opts) => {
    if (String(url).includes('api.brevo.com/v3/transactionalSMS/send')) {
      const parsed = JSON.parse(String(opts.body || '{}'));
      sentBodies.push({ to: parsed.recipient, body: parsed.content });
      return new Response(JSON.stringify({ reference: `BREVO_OTP_${sentBodies.length}` }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    return origFetch(url, opts);
  };

  const otpReq = await c.post('/api/auth/register/phone/request-otp', { phone: '+91 98765 43210' });
  assert.equal(otpReq.status, 200);
  assert.equal(sentBodies.length, 1);
  assert.equal(sentBodies[0].to, '+919876543210');

  const cooldownHit = await c.post('/api/auth/register/phone/resend-otp', { phone: '+91 98765 43210' });
  assert.equal(cooldownHit.status, 429);

  await OtpRecord.updateMany(
    { phone: '+919876543210', purpose: 'register_phone' },
    { $set: { lastSentAt: new Date(Date.now() - 120 * 1000) } },
  );
  const resendOk = await c.post('/api/auth/register/phone/resend-otp', { phone: '+91 98765 43210' });
  assert.equal(resendOk.status, 200);
  assert.equal(sentBodies.length, 2);

  await OtpRecord.updateMany(
    { phone: '+919876543210', purpose: 'register_phone', consumedAt: null },
    { $set: { expiresAt: new Date(Date.now() - 1000) } },
  );
  const secondOtp = sentBodies[1].body.match(/\b(\d{6})\b/)[1];
  const expiredTry = await c.post('/api/auth/register/phone/verify-otp', { phone: '+91 98765 43210', otp: secondOtp });
  assert.equal(expiredTry.status, 400);
  assert.match(expiredTry.message, /expired/i);

  await OtpRecord.updateMany(
    { phone: '+919876543210', purpose: 'register_phone' },
    { $set: { lastSentAt: new Date(Date.now() - 120 * 1000) } },
  );
  const freshReq = await c.post('/api/auth/register/phone/request-otp', { phone: '+91 98765 43210' });
  assert.equal(freshReq.status, 200);
  const freshOtp = sentBodies.at(-1).body.match(/\b(\d{6})\b/)[1];
  const verifyOk = await c.post('/api/auth/register/phone/verify-otp', { phone: '+91 98765 43210', otp: freshOtp });
  assert.equal(verifyOk.status, 200);
  assert.equal(verifyOk.data.phoneVerified, true);

  // Error classifications: unrecognised IP, API key scope denial, and insufficient SMS credits
  assert.match(
    classifyBrevoApiError({ statusCode: 401, body: { message: 'We have detected an unrecognised IP address 152.56.171.4' } }, 'email'),
    /Authorised IPs/i,
  );
  assert.match(
    classifyBrevoApiError({ statusCode: 403, body: { code: 'permission_denied', message: 'api key is not authorized for resource "transactional.email"' } }, 'email'),
    /transactional\.email/i,
  );
  assert.match(
    classifyBrevoApiError({ statusCode: 402, body: { message: 'not enough credits' } }, 'sms'),
    /credits/i,
  );
});

test('verifyEmailTransport falls back to transactional SMTP report when scoped key lacks account scope', async () => {
  process.env.BREVO_API_KEY = 'xkeysib-scoped-transac-only';
  process.env.BREVO_SENDER_EMAIL = 'noreply@realmail.org';

  global.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/account')) {
      return new Response(
        JSON.stringify({ code: 'permission_denied', message: 'api key is not authorized for resource "account"' }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      );
    }
    if (u.includes('/smtp/statistics/aggregatedReport')) {
      return new Response(JSON.stringify({ requests: 5 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return origFetch(url);
  };
  const scopedOk = await verifyEmailTransport();
  assert.equal(scopedOk.ok, true);
  assert.equal(scopedOk.accountScopeLimited, true);

  global.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/account')) {
      return new Response(
        JSON.stringify({ code: 'permission_denied', message: 'api key is not authorized for resource "account"' }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      );
    }
    if (u.includes('/smtp/statistics/aggregatedReport')) {
      return new Response(
        JSON.stringify({ code: 'permission_denied', message: 'api key is not authorized for resource "transactional.email"' }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      );
    }
    return origFetch(url);
  };
  const transacDenied = await verifyEmailTransport();
  assert.equal(transacDenied.ok, false);
  assert.match(transacDenied.error, /transactional\.email/i);
});
