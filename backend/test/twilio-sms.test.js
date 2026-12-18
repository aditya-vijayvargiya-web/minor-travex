const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-twilio-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'twilio-test-secret-0123456789abcdef0123456789abcdef';

const { connectDB, disconnectDB } = require('../src/config/db');
const app = require('../src/app');
const { OtpRecord, User, Operator, TripPackage, TripDeparture, TrustedContact, SharedTrip, NotificationLog } = require('../src/models');
const { validateEnv } = require('../src/config/env');
const {
  classifyTwilioError,
  getSmsConfig,
  smsStatus,
  normalizePhoneToE164,
  verifyTwilioSignature,
  sendSms,
  setSmsSender,
  resetSmsState,
} = require('../src/services/notifications/sms');
const { setEmailSender } = require('../src/services/email.service');

let server;
let base;
const origFetch = global.fetch;

function signTwilio(url, params, token) {
  const sorted = Object.keys(params).sort();
  let str = url;
  for (const k of sorted) str += k + params[k];
  return crypto.createHmac('sha1', token).update(str, 'utf8').digest('base64');
}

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
  delete process.env.SMS_PROVIDER;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_PHONE_NUMBER;
  delete process.env.BACKEND_URL;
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

test('E.164 normalization, disabled fallback, retry on 5xx, dedup, and rate limiting behave reliably', async () => {
  assert.equal(normalizePhoneToE164('+91 98765 43210'), '+919876543210');
  assert.equal(normalizePhoneToE164('9876543210'), '+919876543210');
  assert.equal(normalizePhoneToE164('123'), null);

  assert.equal(smsStatus().configured, false);
  const disabled = await sendSms({ to: '9876543210', body: 'Test alert' });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.provider, 'unconfigured');

  process.env.SMS_PROVIDER = 'twilio';
  process.env.TWILIO_ACCOUNT_SID = 'AC00000000000000000000000000000001';
  process.env.TWILIO_AUTH_TOKEN = 'twilio-secret-token';
  process.env.TWILIO_PHONE_NUMBER = '+15550001111';
  process.env.BACKEND_URL = 'https://travex.example.com';
  process.env.SMS_MAX_PER_HOUR = '3';

  assert.ok(getSmsConfig());
  assert.equal(smsStatus().configured, true);

  let twilioHits = 0;
  global.fetch = async (url, opts) => {
    assert.match(String(url), /api\.twilio\.com\/2010-04-01\/Accounts\/AC/);
    assert.match(String(opts.headers.authorization), /^Basic /);
    twilioHits += 1;
    if (twilioHits === 1) {
      return new Response(JSON.stringify({ message: 'Transient error' }), { status: 500 });
    }
    assert.ok(String(opts.body).includes('StatusCallback=https%3A%2F%2Ftravex.example.com%2Fapi%2Fwebhooks%2Ftwilio'));
    return new Response(JSON.stringify({ sid: `SM_MOCK_${twilioHits}` }), { status: 201 });
  };

  // First call retries 500 -> 201; second with same dedupeKey short-circuits without hitting API
  const r1 = await sendSms({ to: '+91 98765 43210', body: 'OTP 123456', dedupeKey: 'otp-dedupe-1' });
  const r2 = await sendSms({ to: '+91 98765 43210', body: 'OTP 123456', dedupeKey: 'otp-dedupe-1' });
  assert.equal(r1.ok, true);
  assert.equal(r1.messageId, 'SM_MOCK_2');
  assert.equal(r2.ok, true);
  assert.equal(r2.deduplicated, true);
  assert.equal(twilioHits, 2);

  // Subsequent distinct messages consume hourly cap (max=3)
  await sendSms({ to: '9876543210', body: 'Alert 2' });
  await sendSms({ to: '9876543210', body: 'Alert 3' });
  const throttled = await sendSms({ to: '9876543210', body: 'Alert 4' });
  assert.equal(throttled.ok, false);
  assert.equal(throttled.rateLimited, true);
});

test('Phone SMS OTP verification and signed Twilio webhook delivery updates work end-to-end without breaking email', async () => {
  const token = 'twilio-webhook-test-token';
  process.env.SMS_PROVIDER = 'twilio';
  process.env.TWILIO_ACCOUNT_SID = 'AC00000000000000000000000000000002';
  process.env.TWILIO_AUTH_TOKEN = token;
  process.env.TWILIO_PHONE_NUMBER = '+15550002222';
  process.env.BACKEND_URL = base;

  const sentMessages = [];
  global.fetch = async (url, opts) => {
    if (String(url).includes('api.twilio.com')) {
      const form = new URLSearchParams(String(opts.body));
      const sid = `SM_TEST_${sentMessages.length + 1}`;
      sentMessages.push({ to: form.get('To'), body: form.get('Body'), sid });
      return new Response(JSON.stringify({ sid }), { status: 201 });
    }
    return origFetch(url, opts);
  };
  setEmailSender(async () => ({ ok: true, status: 'SENT', provider: 'smtp', messageId: 'em-1' }));

  const u = await User.create({
    name: 'Meera Nair',
    email: 'meera.nair@example.com',
    phone: '+91 98111 22334',
    passwordHash: 'StrongPass#123',
    role: 'traveler',
    emailVerified: true,
  });

  const c = makeClient();
  assert.equal((await c.post('/api/auth/login', { identifier: u.email, password: 'StrongPass#123' })).status, 200);

  // Request SMS phone OTP + verify confirmation
  const reqOtp = await c.post('/api/auth/verify-phone/request-otp', {});
  assert.equal(reqOtp.status, 200);
  const otpMatch = sentMessages.at(-1).body.match(/(\d{6})/);
  assert.ok(otpMatch);

  const badOtp = await c.post('/api/auth/verify-phone/confirm', { otp: '000000' });
  assert.equal(badOtp.status, 400);

  const okOtp = await c.post('/api/auth/verify-phone/confirm', { otp: otpMatch[1] });
  assert.equal(okOtp.status, 200);
  assert.equal(okOtp.data.phoneVerified, true);

  // Safety Share SMS dispatch + Twilio signed StatusCallback webhook
  const op = await Operator.create({ owner: u._id, businessName: 'Himalayan Trail Co', slug: 'himalayan-trail-co', status: 'approved', verified: true });
  const pkg = await TripPackage.create({
    operator: op._id,
    title: 'Spiti Valley Expedition',
    slug: 'spiti-expedition-sms',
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
    message: 'Sharing live trip info.',
  });
  assert.equal(shareRes.status, 201);
  await new Promise((r) => setTimeout(r, 60));

  const smsLog = await NotificationLog.findOne({ sharedTrip: shareRes.data._id, channel: 'sms' }).lean();
  assert.ok(smsLog);
  assert.equal(smsLog.status, 'SENT');
  assert.ok(smsLog.providerMessageId.startsWith('SM_TEST_'));

  // Reject unsigned / forged webhook
  const webhookUrl = `${base}/api/webhooks/twilio`;
  const deliveredParams = { MessageSid: smsLog.providerMessageId, MessageStatus: 'delivered' };
  const forged = await origFetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': 'invalid-sig' },
    body: new URLSearchParams(deliveredParams).toString(),
  });
  assert.equal(forged.status, 401);

  // Accept authentic signed webhook
  const sigDelivered = signTwilio(webhookUrl, deliveredParams, token);
  assert.equal(verifyTwilioSignature({ signature: sigDelivered, url: webhookUrl, params: deliveredParams, authToken: token }), true);
  const validWh = await origFetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sigDelivered },
    body: new URLSearchParams(deliveredParams).toString(),
  });
  assert.equal(validWh.status, 200);
  const updatedShare = await SharedTrip.findById(shareRes.data._id).lean();
  assert.equal(updatedShare.status, 'DELIVERED');

  // Monotonic protection: out-of-order failed callback cannot downgrade DELIVERED
  const failParams = { MessageSid: smsLog.providerMessageId, MessageStatus: 'failed', ErrorCode: '30008' };
  const sigFailed = signTwilio(webhookUrl, failParams, token);
  const outOfOrder = await origFetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sigFailed },
    body: new URLSearchParams(failParams).toString(),
  });
  assert.equal(outOfOrder.status, 200);
  assert.equal((await NotificationLog.findById(smsLog._id).lean()).status, 'DELIVERED');
});

test('Twilio config validation rejects placeholders/non-E.164, auth returns clear 503 diagnostics, and OTP resend/expiry/attempts work end-to-end', async () => {
  // 1. Placeholders, NOT_REQUIRED, empty values, invalid SID, and non-E.164 sender number are rejected
  process.env.SMS_PROVIDER = 'twilio';
  process.env.TWILIO_ACCOUNT_SID = 'NOT_REQUIRED';
  process.env.TWILIO_AUTH_TOKEN = 'your_twilio_auth_token';
  process.env.TWILIO_PHONE_NUMBER = '9876543210'; // missing +country prefix (invalid E.164)

  assert.equal(getSmsConfig(), null);
  const s1 = smsStatus();
  assert.equal(s1.configured, false);
  assert.equal(s1.provider, 'twilio');
  assert.deepEqual(s1.missingKeys, ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN']);
  assert.deepEqual(s1.invalidKeys, ['TWILIO_PHONE_NUMBER']);
  assert.match(s1.reason, /E\.164 format/i);

  // Also reject malformed Account SID when token & E.164 are otherwise present
  process.env.TWILIO_ACCOUNT_SID = 'bad-sid-format';
  process.env.TWILIO_AUTH_TOKEN = 'real_format_token_value';
  process.env.TWILIO_PHONE_NUMBER = '+14155552671';
  assert.equal(getSmsConfig(), null);
  assert.deepEqual(smsStatus().invalidKeys, ['TWILIO_ACCOUNT_SID']);

  const envWarnings = [];
  const envReport = validateEnv(
    { ...process.env, NODE_ENV: 'development' },
    { log: () => {}, warn: (m) => envWarnings.push(m) },
  );
  assert.equal(envReport.capabilities.sms, false);
  assert.ok(envReport.missingOptional.some((m) => /SMS_PROVIDER=twilio incomplete/i.test(m)));

  // Auth SMS OTP routes return clear 503 SMS_NOT_CONFIGURED diagnostics without breaking /api/auth/capabilities or /api/health
  const c = makeClient();
  const caps = await c.get('/api/auth/capabilities');
  assert.equal(caps.status, 200);
  assert.equal(caps.data.sms.configured, false);
  assert.equal(caps.data.sms.provider, 'twilio');
  assert.ok(!JSON.stringify(caps).includes('real_format_token_value'), 'never leak auth token in capabilities');

  const regOtpFail = await c.post('/api/auth/register/phone/request-otp', {
    email: 'sms.test@realmail.org',
    phone: '+91 98765 43210',
  });
  assert.equal(regOtpFail.status, 503);
  assert.equal(regOtpFail.code, 'SMS_NOT_CONFIGURED');
  assert.equal(regOtpFail.needsPermission, true);
  assert.deepEqual(regOtpFail.invalidVariables, ['TWILIO_ACCOUNT_SID']);

  // 2. Valid Twilio config activates SMS gateway, enforces resend cooldown, invalidates expired OTPs, and verifies live flow
  process.env.TWILIO_ACCOUNT_SID = 'AC00000000000000000000000000000003';
  process.env.TWILIO_AUTH_TOKEN = 'valid_twilio_token_123456';
  process.env.TWILIO_PHONE_NUMBER = '+14155552671';
  assert.equal(smsStatus().configured, true);

  const sentBodies = [];
  global.fetch = async (url, opts) => {
    if (String(url).includes('api.twilio.com')) {
      const form = new URLSearchParams(String(opts.body));
      sentBodies.push({ to: form.get('To'), body: form.get('Body') });
      return new Response(JSON.stringify({ sid: `SM_OTP_${sentBodies.length}` }), { status: 201 });
    }
    return origFetch(url, opts);
  };

  const otpReq = await c.post('/api/auth/register/phone/request-otp', { phone: '+91 98765 43210' });
  assert.equal(otpReq.status, 200);
  assert.equal(sentBodies.length, 1);
  assert.equal(sentBodies[0].to, '+919876543210');

  // Immediate resend hits cooldown (rate limiting / abuse prevention)
  const cooldownHit = await c.post('/api/auth/register/phone/resend-otp', { phone: '+91 98765 43210' });
  assert.equal(cooldownHit.status, 429);

  // Move lastSentAt past cooldown window -> resend succeeds with a new OTP & supersedes old OTP
  await OtpRecord.updateMany(
    { phone: '+919876543210', purpose: 'register_phone' },
    { $set: { lastSentAt: new Date(Date.now() - 120 * 1000) } },
  );
  const resendOk = await c.post('/api/auth/register/phone/resend-otp', { phone: '+91 98765 43210' });
  assert.equal(resendOk.status, 200);
  assert.equal(sentBodies.length, 2);
  const firstOtp = sentBodies[0].body.match(/\b(\d{6})\b/)[1];
  const secondOtp = sentBodies[1].body.match(/\b(\d{6})\b/)[1];

  // Old OTP is rejected; verify expiration error cleanly when OTP is expired
  const oldOtpTry = await c.post('/api/auth/register/phone/verify-otp', { phone: '+91 98765 43210', otp: firstOtp });
  if (firstOtp !== secondOtp) assert.equal(oldOtpTry.status, 400);

  await OtpRecord.updateMany(
    { phone: '+919876543210', purpose: 'register_phone', consumedAt: null },
    { $set: { expiresAt: new Date(Date.now() - 1000) } },
  );
  const expiredTry = await c.post('/api/auth/register/phone/verify-otp', { phone: '+91 98765 43210', otp: secondOtp });
  assert.equal(expiredTry.status, 400);
  assert.match(expiredTry.message, /expired/i);

  // Request fresh OTP -> verify succeeds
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

  // 3. Classify additional Twilio HTTP/error codes cleanly
  assert.match(classifyTwilioError({ code: 20003 }, 401), /TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN/i);
  assert.match(classifyTwilioError({ code: 21211 }, 400), /21211/);
  assert.match(classifyTwilioError({ code: 21408 }, 400), /Geo Permissions/i);
});
