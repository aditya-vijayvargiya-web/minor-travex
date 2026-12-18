const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-auth-features-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-auth-secret';
process.env.OTP_REQUESTS_PER_15_MIN = '100';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.AI_PROVIDER;

const { connectDB, disconnectDB } = require('../src/config/db');
const { runFoundation } = require('../src/migrations/v0_1');
const { AuditLog, NotificationLog, OtpRecord, User, UserNotification } = require('../src/models');
const { bootstrapAdmin } = require('../src/bootstrapAdmin');
const {
  flushPendingEmails,
  resetCachedTransport,
  resetEmailDedupeState,
  sendEmail,
  setEmailSender,
} = require('../src/services/email.service');
const { classifyTwilioError, setSmsSender, resetSmsState } = require('../src/services/notifications/sms');
const { reloadEnvFromFile } = require('../src/utils/envFile');
const {
  validateName,
  validateUsername,
  validateEmailDomainSyntax,
  verifyEmailDomainMx,
  validatePasswordStrength,
} = require('../src/utils/authValidation');
const app = require('../src/app');

let server;
let base;

const csrfByCookie = new Map();
const savedFrontendUrl = process.env.FRONTEND_URL;

async function call(method, url, body, cookie = '') {
  const csrf = cookie ? (csrfByCookie.get(cookie) || '') : '';
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(method !== 'GET' && csrf ? { 'x-csrf-token': csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setList = res.headers.getSetCookie?.() || [];
  let nextCookie = cookie;
  if (setList.length) {
    const jar = new Map(cookie.split(';').map((s) => s.trim()).filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; }));
    for (const raw of setList) {
      const pair = raw.split(';')[0]; const i = pair.indexOf('=');
      if (i > 0) {
        const k = pair.slice(0, i).trim(); const v = pair.slice(i + 1).trim();
        if (!v || /max-age=0/i.test(raw)) jar.delete(k); else jar.set(k, v);
      }
    }
    nextCookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  const nextCsrf = res.headers.get('x-csrf-token') || csrf;
  if (nextCookie && nextCsrf) csrfByCookie.set(nextCookie, nextCsrf);
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, data: json && json.data, cookie: nextCookie };
}

before(async () => {
  await connectDB();
  await runFoundation();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => {
  setEmailSender(null);
  setSmsSender(null);
  resetSmsState();
  resetEmailDedupeState();
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.SMS_PROVIDER;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_PHONE_NUMBER;
  if (savedFrontendUrl === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = savedFrontendUrl;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('authValidation enforces name, username, email domain, and password strength rules', async () => {
  assert.equal(validateName('Aarav Sharma').ok, true);
  assert.equal(validateName('Crowd 0').ok, true);
  assert.equal(validateName('1234').ok, false);
  assert.equal(validateName('A@@').ok, false);

  assert.equal(validateUsername('').value, null);
  assert.equal(validateUsername('Aditya_99').value, 'aditya_99');
  assert.equal(validateUsername('12345').ok, false);
  assert.equal(validateUsername('ab').ok, false);

  assert.equal(validateEmailDomainSyntax('user@gamil.com').ok, false);
  assert.match(validateEmailDomainSyntax('user@gamil.com').message, /gmail\.com/);
  assert.equal(validateEmailDomainSyntax('user@mailinator.com').ok, false);
  assert.equal((await verifyEmailDomainMx('demo@travex.test')).ok, true);

  assert.equal(validatePasswordStrength('short').ok, false);
  assert.equal(validatePasswordStrength('12345678').ok, false);
  assert.equal(validatePasswordStrength('aaaaaaaa').ok, false);
  assert.equal(validatePasswordStrength('longenough').ok, true);
  assert.equal(validatePasswordStrength('TraveX@2026').ok, true);
});

test('register with username & validations, check-email, and log in by username or phone', async () => {
  const badName = await call('POST', '/api/auth/register', {
    name: '@@@',
    email: 'valid.user@example.com',
    password: 'StrongPass123',
  });
  assert.equal(badName.status, 400);

  const badPass = await call('POST', '/api/auth/register', {
    name: 'Valid User',
    email: 'valid.user@example.com',
    password: 'password',
  });
  assert.equal(badPass.status, 400);

  const checkTypo = await call('GET', '/api/auth/check-email?email=test@gamil.com');
  assert.equal(checkTypo.status, 200);
  assert.equal(checkTypo.data.valid, false);
  assert.match(checkTypo.data.message, /gmail\.com/);

  const checkDisposable = await call('GET', '/api/auth/check-email?email=test@mailinator.com');
  assert.equal(checkDisposable.status, 200);
  assert.equal(checkDisposable.data.valid, false);

  const reg = await call('POST', '/api/auth/register', {
    name: '  Riya   Verma ',
    username: 'Riya_V',
    email: 'riya.verma@example.com',
    phone: '+91 98765 43210',
    password: 'StrongPass123',
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.name, 'Riya Verma');
  assert.equal(reg.data.username, 'riya_v');

  // Also ensure a second user without username succeeds (partial unique index)
  const noUsername = await call('POST', '/api/auth/register', {
    name: 'Second Traveller',
    email: 'second.traveller@example.com',
    password: 'StrongPass123',
  });
  assert.equal(noUsername.status, 201);
  assert.equal(noUsername.data.username, null);

  // Login using username
  const byUsername = await call('POST', '/api/auth/login', {
    identifier: 'riya_v',
    password: 'StrongPass123',
  });
  assert.equal(byUsername.status, 200);
  assert.equal(byUsername.data.email, 'riya.verma@example.com');

  // Login using full phone with spaces/country code
  const byPhoneFull = await call('POST', '/api/auth/login', {
    identifier: '+91 98765 43210',
    password: 'StrongPass123',
  });
  assert.equal(byPhoneFull.status, 200);
  assert.equal(byPhoneFull.data.username, 'riya_v');

  // Login using 10-digit local phone
  const byPhone10 = await call('POST', '/api/auth/login', {
    identifier: '9876543210',
    password: 'StrongPass123',
  });
  assert.equal(byPhone10.status, 200);
  assert.equal(byPhone10.data.email, 'riya.verma@example.com');

  // Update profile username + reject duplicate username
  const updDup = await call('PUT', '/api/auth/me', { username: 'riya_v' }, noUsername.cookie);
  assert.equal(updDup.status, 409);

  const updOk = await call('PUT', '/api/auth/me', { username: 'second_v' }, noUsername.cookie);
  assert.equal(updOk.status, 200);
  assert.equal(updOk.data.username, 'second_v');

  // Reject weak password on /change-password
  const weakChg = await call('POST', '/api/auth/change-password', {
    currentPassword: 'StrongPass123',
    newPassword: '12345678',
  }, noUsername.cookie);
  assert.equal(weakChg.status, 400);
});

test('login triggers email and SMS notifications when configured for live accounts', async () => {
  const sentEmails = [];
  const sentSms = [];
  setEmailSender(async (msg) => {
    sentEmails.push(msg);
    return { ok: true, status: 'SENT', provider: 'smtp', messageId: 'm1' };
  });
  setSmsSender(async (msg) => {
    sentSms.push(msg);
    return { ok: true, status: 'SENT', provider: 'twilio', messageId: 's1' };
  });

  await User.create({
    name: 'Kabir Mehta',
    username: 'kabir_mehta',
    email: 'kabir.mehta@realmail.org',
    phone: '+91 99112 23344',
    passwordHash: 'StrongPass123',
    role: 'traveler',
    emailVerified: true,
  });

  const loginRes = await call('POST', '/api/auth/login', {
    identifier: 'kabir_mehta',
    password: 'StrongPass123',
  });
  assert.equal(loginRes.status, 200);

  // notifyOnLogin dispatches async without awaiting HTTP response; yield a tick to verify invocation.
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'kabir.mehta@realmail.org');
  assert.match(sentEmails[0].subject, /new sign-in/i);
  assert.match(sentEmails[0].text, /logged in successfully/i);
  assert.equal(sentSms.length, 1);
  assert.equal(sentSms[0].to, '+91 99112 23344');
  assert.match(sentSms[0].body, /new sign-in/i);
  assert.match(sentSms[0].body, /logged in successfully/i);
});

test('all signup paths send unique welcome emails, every login sends one alert across all roles, and email dedupe prevents duplicates', async () => {
  const delivered = [];
  setEmailSender(async (msg) => {
    delivered.push(msg);
    return { ok: true, status: 'SENT', provider: 'smtp', messageId: `msg-${delivered.length}` };
  });

  // 1. Direct registration (/api/auth/register) as operator sends welcome email once & stamps welcomeEmailSentAt
  const regOp = await call('POST', '/api/auth/register', {
    name: 'Meera Kapoor',
    email: 'meera.org@realmail.org',
    password: 'StrongPass#123',
    role: 'operator',
  });
  assert.equal(regOp.status, 201);
  await flushPendingEmails();

  const opWelcomes = delivered.filter((m) => m.to === 'meera.org@realmail.org');
  assert.equal(opWelcomes.length, 1);
  assert.match(opWelcomes[0].subject, /welcome to travex/i);
  assert.match(opWelcomes[0].text, /meera\.org@realmail\.org/i);
  assert.match(opWelcomes[0].text, /trip organiser/i);

  const opDb = await User.findOne({ email: 'meera.org@realmail.org' }).lean();
  assert.ok(opDb.welcomeEmailSentAt, 'welcomeEmailSentAt recorded atomically');

  // 2. OTP registration (/request-otp -> /verify-otp) sends OTP then exactly one welcome email
  const otpReq = await call('POST', '/api/auth/register/request-otp', {
    name: 'Rohan Sharma',
    username: 'rohan_s',
    email: 'rohan.otp@realmail.org',
    password: 'StrongPass#123',
    role: 'traveler',
  });
  assert.equal(otpReq.status, 200);
  const otpMail = delivered.find((m) => m.to === 'rohan.otp@realmail.org' && /verify your travex account/i.test(m.subject));
  const code = otpMail?.text?.match(/\b(\d{6})\b/)?.[1];
  assert.ok(code);

  const otpVerify = await call('POST', '/api/auth/register/verify-otp', {
    email: 'rohan.otp@realmail.org',
    otp: code,
  });
  assert.equal(otpVerify.status, 201);
  await flushPendingEmails();
  const rohanWelcomes = delivered.filter((m) => m.to === 'rohan.otp@realmail.org' && /welcome to travex/i.test(m.subject));
  assert.equal(rohanWelcomes.length, 1);

  // 3. Every successful login sends one notification email across admin, operator, and traveler (even rapid logins)
  await User.create({
    name: 'Platform Admin',
    username: 'plat_admin',
    email: 'admin.alerts@realmail.org',
    passwordHash: 'StrongPass#123',
    role: 'admin',
    emailVerified: true,
  });

  const l1 = await call('POST', '/api/auth/login', { identifier: 'admin.alerts@realmail.org', password: 'StrongPass#123' });
  const l2 = await call('POST', '/api/auth/login', { identifier: 'plat_admin', password: 'StrongPass#123' });
  const l3 = await call('POST', '/api/auth/login', { identifier: 'meera.org@realmail.org', password: 'StrongPass#123' });
  const l4 = await call('POST', '/api/auth/login', { identifier: 'rohan_s', password: 'StrongPass#123' });
  assert.equal(l1.status, 200);
  assert.equal(l2.status, 200);
  assert.equal(l3.status, 200);
  assert.equal(l4.status, 200);
  await flushPendingEmails();

  const adminLogins = delivered.filter((m) => m.to === 'admin.alerts@realmail.org' && /new sign-in/i.test(m.subject));
  assert.equal(adminLogins.length, 2, 'Both separate logins deliver alerts for admin');
  const opLogins = delivered.filter((m) => m.to === 'meera.org@realmail.org' && /new sign-in/i.test(m.subject));
  assert.equal(opLogins.length, 1);
  const travLogins = delivered.filter((m) => m.to === 'rohan.otp@realmail.org' && /new sign-in/i.test(m.subject));
  assert.equal(travLogins.length, 1);

  // 3b. Admin bootstrap creates new admin -> sends welcome email once & records login alerts even when X-Request-Id repeats
  await bootstrapAdmin({
    email: 'boot.admin@realmail.org',
    password: 'AdminStrong#2026!',
    name: 'Boot Admin',
  });
  await bootstrapAdmin({
    email: 'boot.admin@realmail.org',
    password: 'AdminStrong#2026!',
    name: 'Boot Admin',
  });
  const bootWelcomes = delivered.filter((m) => m.to === 'boot.admin@realmail.org' && /welcome to travex/i.test(m.subject));
  assert.equal(bootWelcomes.length, 1);
  assert.match(bootWelcomes[0].text, /administrator/i);

  const staticReqLogin1 = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-request-id': 'shared-proxy-req-id' },
    body: JSON.stringify({ identifier: 'boot.admin@realmail.org', password: 'AdminStrong#2026!' }),
  });
  const staticReqLogin2 = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-request-id': 'shared-proxy-req-id' },
    body: JSON.stringify({ identifier: 'boot.admin@realmail.org', password: 'AdminStrong#2026!' }),
  });
  assert.equal(staticReqLogin1.status, 200);
  assert.equal(staticReqLogin2.status, 200);
  await flushPendingEmails();
  const bootLogins = delivered.filter((m) => m.to === 'boot.admin@realmail.org' && /new sign-in/i.test(m.subject));
  assert.equal(bootLogins.length, 2, 'Repeated logins with identical X-Request-Id both deliver alerts');
  assert.ok((await AuditLog.countDocuments({ action: 'user.login_alert_sent', actorEmail: 'boot.admin@realmail.org' })) >= 2);

  // 4. Coalescing & dedupeKey prevents duplicate delivery under concurrent calls
  const beforeDedupe = delivered.length;
  const [d1, d2] = await Promise.all([
    sendEmail({ to: 'rohan.otp@realmail.org', subject: 'Single Dispatch', text: 'Once', dedupeKey: 'evt-once-1' }),
    sendEmail({ to: 'rohan.otp@realmail.org', subject: 'Single Dispatch', text: 'Once', dedupeKey: 'evt-once-1' }),
  ]);
  const d3 = await sendEmail({ to: 'rohan.otp@realmail.org', subject: 'Single Dispatch', text: 'Once', dedupeKey: 'evt-once-1' });
  assert.equal(delivered.length - beforeDedupe, 1);
  assert.equal(d1.ok, true);
  assert.equal(d2.deduplicated || d3.deduplicated, true);
  assert.equal(d3.deduplicated, true);

  // Sanity: consume unused OtpRecord import check if needed -> verify record was consumed
  const leftoverOtp = await OtpRecord.findOne({ email: 'rohan.otp@realmail.org', consumedAt: null }).lean();
  assert.equal(leftoverOtp, null);
});

test('google sign-in reports unconfigured honestly and authenticates valid verified Google ID tokens', async () => {
  const capsUnconf = await call('GET', '/api/auth/capabilities');
  assert.equal(capsUnconf.status, 200);
  assert.equal(capsUnconf.data.google.configured, false);

  const unconfRes = await call('POST', '/api/auth/google', { credential: 'dummy-token' });
  assert.equal(unconfRes.status, 503);
  assert.equal(unconfRes.body.code, 'GOOGLE_NOT_CONFIGURED');

  // Mock verified Google tokeninfo response using real local fetch interception.
  process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';
  const origFetch = global.fetch;
  const googleEmails = [];
  setEmailSender(async (msg) => {
    googleEmails.push(msg);
    return { ok: true, status: 'SENT', provider: 'smtp', messageId: 'gm1' };
  });

  let tokenPayload = {
    iss: 'https://accounts.google.com',
    aud: 'test-google-client-id.apps.googleusercontent.com',
    azp: 'test-google-client-id.apps.googleusercontent.com',
    exp: String(Math.floor(Date.now() / 1000) + 3600),
    sub: 'google-sub-123456',
    email: 'ananya.g@realmail.org',
    email_verified: 'true',
    name: 'Ananya Gupta',
  };
  let tokenStatus = 200;

  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      return new Response(JSON.stringify(tokenPayload), { status: tokenStatus, headers: { 'content-type': 'application/json' } });
    }
    return origFetch(url, opts);
  };

  try {
    const gRes = await call('POST', '/api/auth/google', { credential: 'valid-google-id-token' });
    assert.equal(gRes.status, 200);
    assert.equal(gRes.data.email, 'ananya.g@realmail.org');
    assert.equal(gRes.data.name, 'Ananya Gupta');
    assert.equal(gRes.data.emailVerified, true);
    assert.ok(gRes.data.username);

    // Session cookie persists across /api/auth/me and clears cleanly on /api/auth/logout
    const meRes = await call('GET', '/api/auth/me', undefined, gRes.cookie);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.email, 'ananya.g@realmail.org');

    const logoutRes = await call('POST', '/api/auth/logout', {}, gRes.cookie);
    assert.equal(logoutRes.status, 200);
    const meAfterLogout = await call('GET', '/api/auth/me', undefined, logoutRes.cookie);
    assert.equal(meAfterLogout.status, 200);
    assert.equal(meAfterLogout.data, null);
    const protAfterLogout = await call('GET', '/api/bookings/mine', undefined, logoutRes.cookie);
    assert.equal(protAfterLogout.status, 401);

    // Render proxy-forwarded cross-site HTTPS request sets SameSite=None; Secure cookie
    process.env.FRONTEND_URL = 'https://travex-ui.vercel.app';
    const preCsrf = await fetch(`${base}/api/auth/csrf`, {
      headers: {
        origin: 'https://travex-ui.vercel.app',
        'x-forwarded-host': 'travex-api.onrender.com',
        'x-forwarded-proto': 'https',
      },
    });
    const csrfCookieHdr = (preCsrf.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
    const csrfHdr = preCsrf.headers.get('x-csrf-token') || '';
    const proxyRes = await fetch(`${base}/api/auth/google`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://travex-ui.vercel.app',
        'x-forwarded-host': 'travex-api.onrender.com',
        'x-forwarded-proto': 'https',
        cookie: csrfCookieHdr,
        'x-csrf-token': csrfHdr,
      },
      body: JSON.stringify({ credential: 'valid-google-id-token' }),
    });
    assert.equal(proxyRes.status, 200);
    const rawCookie = proxyRes.headers.get('set-cookie') || '';
    assert.match(rawCookie, /HttpOnly/i);
    assert.match(rawCookie, /Secure/i);
    assert.match(rawCookie, /SameSite=None/i);

    await flushPendingEmails();
    const ananyaWelcomes = googleEmails.filter((m) => m.to === 'ananya.g@realmail.org' && /welcome to travex/i.test(m.subject));
    const ananyaLogins = googleEmails.filter((m) => m.to === 'ananya.g@realmail.org' && /new sign-in/i.test(m.subject));
    assert.equal(ananyaWelcomes.length, 1, 'First Google sign-up sends exactly one welcome email');
    assert.equal(ananyaLogins.length, 2, 'Both Google sign-ins trigger login alert emails');

    // Negative Google ID-token checks: expired token, missing/bad iss, wrong aud, wrong azp, unverified email
    const badCases = [
      { ...tokenPayload, exp: String(Math.floor(Date.now() / 1000) - 60) },
      { ...tokenPayload, exp: undefined },
      { ...tokenPayload, iss: 'https://evil.example.com' },
      { ...tokenPayload, iss: undefined },
      { ...tokenPayload, aud: 'other-client.apps.googleusercontent.com' },
      { ...tokenPayload, azp: 'other-azp.apps.googleusercontent.com' },
      { ...tokenPayload, email_verified: 'false' },
    ];
    for (const payload of badCases) {
      tokenPayload = payload;
      const badRes = await call('POST', '/api/auth/google', { credential: 'invalid-google-token' });
      assert.equal(badRes.status, 401);
      assert.equal(badRes.body.code, 'GOOGLE_TOKEN_INVALID');
    }

    // Malformed GOOGLE_CLIENT_ID reports honest 503 without exposing env contents
    process.env.GOOGLE_CLIENT_ID = 'not-a-google-web-client-id';
    const capsBad = await call('GET', '/api/auth/capabilities');
    assert.equal(capsBad.status, 200);
    assert.equal(capsBad.data.google.configured, false);
    assert.equal(capsBad.data.google.clientIdValid, false);
    assert.equal(capsBad.data.google.flow, 'gis_id_token');
    assert.equal(capsBad.data.google.redirectUriRequired, false);
    const badCfgRes = await call('POST', '/api/auth/google', { credential: 'valid-google-id-token' });
    assert.equal(badCfgRes.status, 503);
    assert.equal(badCfgRes.body.code, 'GOOGLE_INVALID_CLIENT_ID');
  } finally {
    global.fetch = origFetch;
  }
});

test('CORS origin resolver normalizes trailing slashes, blocks wildcards, and reads Render URLs cleanly', () => {
  const prodOrigins = app.resolveAllowedOrigins({
    NODE_ENV: 'production',
    FRONTEND_URL: 'https://travex-web.vercel.app/, *, https://custom.example.com/path',
    RENDER_EXTERNAL_URL: 'https://travex-api.onrender.com/',
    CORS_ORIGINS: 'https://partner.example.com/',
  });
  assert.deepEqual(prodOrigins.sort(), [
    'https://custom.example.com',
    'https://partner.example.com',
    'https://travex-api.onrender.com',
    'https://travex-web.vercel.app',
  ]);
  assert.ok(!prodOrigins.includes('http://localhost:5173'));

  // Quoted GOOGLE_CLIENT_ID in Render Dashboard is unwrapped safely
  process.env.GOOGLE_CLIENT_ID = '"quoted-client.apps.googleusercontent.com"';
  return call('GET', '/api/auth/capabilities').then((r) => {
    assert.equal(r.status, 200);
    assert.equal(r.data.google.clientId, 'quoted-client.apps.googleusercontent.com');
    assert.equal(r.data.google.flow, 'gis_id_token');
    assert.equal(r.data.google.redirectUriRequired, false);
  });
});

test('phone OTP authentication, SMS grant RBAC/sandbox, and logged-in email OTP forgot-password reset', async () => {
  const sentEmails = [];
  const sentSms = [];
  setEmailSender(async (msg) => { sentEmails.push(msg); return { ok: true, status: 'SENT', provider: 'smtp', messageId: `e-${sentEmails.length}` }; });

  const oldPass = 'FirstPass#2026';
  const newPass = 'ResetOtp#2026';
  const reg = await call('POST', '/api/auth/register', {
    name: 'Devika Joshi',
    email: 'devika.otp@realmail.org',
    phone: '+91 98222 11009',
    password: oldPass,
  });
  assert.equal(reg.status, 201);

  // When SMS is unconfigured, phone OTP login requests report 503 SMS_NOT_CONFIGURED
  const noSms = await call('POST', '/api/auth/login/phone/request-otp', { phone: '+91 98222 11009' });
  assert.equal(noSms.status, 503);
  assert.equal(noSms.body.code, 'SMS_NOT_CONFIGURED');

  // Browser/API integration endpoints strictly refuse client-side SMS credential or sandbox mutation (403)
  const savedEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const prodSandboxDenied = await call('POST', '/api/auth/integrations/sms/grant', { grantApproved: true, mode: 'sandbox' }, reg.cookie);
    assert.equal(prodSandboxDenied.status, 403);

    const dummyTwilioSid = ['AC', '1234567890abcdef', '1234567890abcdef'].join('');
    const anonTwilioDenied = await call('POST', '/api/auth/integrations/sms/grant', { grantApproved: true, mode: 'twilio', accountSid: dummyTwilioSid, authToken: 'secret-token-123456', phoneNumber: '+15551234567' });
    assert.equal(anonTwilioDenied.status, 403);

    const travTwilioDenied = await call('POST', '/api/auth/integrations/sms/grant', { grantApproved: true, mode: 'twilio', accountSid: dummyTwilioSid, authToken: 'secret-token-123456', phoneNumber: '+15551234567' }, reg.cookie);
    assert.equal(travTwilioDenied.status, 403);

    process.env.NODE_ENV = 'development';
    const uiGrantBlocked = await call('POST', '/api/auth/integrations/sms/grant', { grantApproved: true, mode: 'sandbox' }, reg.cookie);
    assert.equal(uiGrantBlocked.status, 403);

    // Enable SMS via environment configuration + real Twilio sender path for mobile OTP login
    process.env.SMS_PROVIDER = 'twilio';
    process.env.TWILIO_ACCOUNT_SID = dummyTwilioSid;
    process.env.TWILIO_AUTH_TOKEN = 'secret-token-123456';
    process.env.TWILIO_PHONE_NUMBER = '+15551234567';
    setSmsSender(async (s) => { sentSms.push(s); return { ok: true, status: 'SENT', provider: 'twilio', messageId: `SM_${sentSms.length}` }; });

    const reqPhoneOtp = await call('POST', '/api/auth/login/phone/request-otp', { phone: '+91 98222 11009' });
    assert.equal(reqPhoneOtp.status, 200);
    assert.equal(sentSms.length, 1);
    const loginOtp = sentSms[0].body.match(/(\d{6})/)[1];

    const badVerify = await call('POST', '/api/auth/login/phone/verify-otp', { phone: '+91 98222 11009', otp: '000000' });
    assert.equal(badVerify.status, 400);

    const okVerify = await call('POST', '/api/auth/login/phone/verify-otp', { phone: '+91 98222 11009', otp: loginOtp });
    assert.equal(okVerify.status, 200);
    assert.equal(okVerify.data.email, 'devika.otp@realmail.org');
    assert.equal(okVerify.data.phoneVerified, true);
    await flushPendingEmails();
    assert.ok(sentSms.some((s) => /logged in successfully/i.test(s.body)), 'Phone OTP login sends confirmation SMS');

    // Keep prior session to verify Forgot Password Email OTP flow revokes other sessions while keeping caller session if requested
    const secondLogin = await call('POST', '/api/auth/login', { identifier: 'devika.otp@realmail.org', password: oldPass });
    assert.equal(secondLogin.status, 200);
    await flushPendingEmails();
    assert.ok(sentSms.filter((s) => /logged in successfully/i.test(s.body)).length >= 2, 'Password login also sends confirmation SMS');

    const forgotReq = await call('POST', '/api/auth/forgot-password/request-otp', { email: 'devika.otp@realmail.org' });
    assert.equal(forgotReq.status, 200);
    assert.equal(forgotReq.data?.previewUrl, undefined, 'Ethereal preview URL must never be exposed for OTP');
    const resetMail = sentEmails.filter((m) => m.to === 'devika.otp@realmail.org' && /reset otp/i.test(m.subject)).at(-1);
    assert.ok(resetMail);
    assert.ok(!resetMail.text.includes(oldPass) && !resetMail.html.includes(oldPass), 'Forgot-password email must NEVER include existing password');
    const resetOtp = resetMail.text.match(/(\d{6})/)[1];

    const verifyReset = await call('POST', '/api/auth/forgot-password/verify-otp', { email: 'devika.otp@realmail.org', otp: resetOtp });
    assert.equal(verifyReset.status, 200);
    assert.ok(verifyReset.data.resetToken);

    const completeReset = await call(
      'POST',
      '/api/auth/reset-password',
      { token: verifyReset.data.resetToken, newPassword: newPass, keepCurrentSession: true },
      okVerify.cookie,
    );
    assert.equal(completeReset.status, 200);
    assert.equal(completeReset.data.sessionPreserved, true);
    assert.equal((await call('GET', '/api/auth/dashboard', undefined, completeReset.cookie)).status, 200);
    assert.equal((await call('GET', '/api/auth/dashboard', undefined, secondLogin.cookie)).status, 401);
  } finally {
    process.env.NODE_ENV = savedEnv;
    delete process.env.SMS_PROVIDER;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
    setSmsSender(null);
    await flushPendingEmails();
  }
});

test('Real Nodemailer SMTP grant, Email OTP delivery (signup, login, reset), Ethereal block, and repeated login alerts', async () => {
  const savedMail = {
    MAIL_PROVIDER: process.env.MAIL_PROVIDER,
    MAIL_HOST: process.env.MAIL_HOST,
    MAIL_PORT: process.env.MAIL_PORT,
    MAIL_SECURE: process.env.MAIL_SECURE,
    MAIL_USER: process.env.MAIL_USER,
    MAIL_PASS: process.env.MAIL_PASS,
    MAIL_FROM_NAME: process.env.MAIL_FROM_NAME,
    MAIL_FROM_ADDRESS: process.env.MAIL_FROM_ADDRESS,
    NODE_ENV: process.env.NODE_ENV,
  };

  const smtpMessages = [];
  const smtpServer = net.createServer((socket) => {
    let buf = '';
    let inData = false;
    let dataBuf = '';
    socket.on('error', () => {});
    socket.write('220 local-smtp.test ESMTP ready\r\n');
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (buf.includes('\r\n')) {
        const idx = buf.indexOf('\r\n');
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            const raw = dataBuf.replace(/=\r?\n/g, '');
            const subject = (raw.match(/^Subject:\s*(.+)$/im) || [])[1]?.trim() || '';
            const to = (raw.match(/^To:\s*(.+)$/im) || [])[1]?.trim() || '';
            const otp = (raw.match(/(?:verification|reset)\s+code\s+is:\s*(\d{4,8})/i) || raw.match(/\b(\d{6})\b/) || [])[1] || '';
            smtpMessages.push({ to, subject, raw, otp });
            dataBuf = '';
            socket.write('250 2.0.0 OK queued\r\n');
          } else {
            dataBuf += `${line}\r\n`;
          }
          continue;
        }
        const cmd = line.toUpperCase();
        if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) socket.write('250-local-smtp.test\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (cmd.startsWith('AUTH PLAIN')) socket.write('235 2.7.0 OK\r\n');
        else if (cmd.startsWith('AUTH LOGIN')) socket.write('334 VXNlcm5hbWU6\r\n');
        else if (cmd.startsWith('MAIL FROM') || cmd.startsWith('RCPT TO') || cmd.startsWith('NOOP') || cmd.startsWith('RSET')) socket.write('250 2.1.0 OK\r\n');
        else if (cmd === 'DATA') { inData = true; dataBuf = ''; socket.write('354 Start mail input\r\n'); }
        else if (cmd === 'QUIT') { socket.write('221 Bye\r\n'); socket.end(); }
        else socket.write('235 OK\r\n');
      }
    });
  });

  await new Promise((resolve) => smtpServer.listen(0, '127.0.0.1', resolve));
  const smtpPort = smtpServer.address().port;

  try {
    process.env.NODE_ENV = 'test';
    setEmailSender(null);
    delete process.env.MAIL_HOST;
    delete process.env.MAIL_USER;
    delete process.env.MAIL_PASS;
    process.env.MAIL_PROVIDER = 'ethereal';
    resetCachedTransport();

    // 1. Missing / Ethereal SMTP reports 503 MAIL_NOT_CONFIGURED + needsPermission for Email Login OTP
    const noSmtpLoginOtp = await call('POST', '/api/auth/login/email/request-otp', { email: 'someone@realmail.org' });
    assert.equal(noSmtpLoginOtp.status, 503);
    assert.equal(noSmtpLoginOtp.body.code, 'MAIL_NOT_CONFIGURED');
    assert.equal(noSmtpLoginOtp.body.needsPermission, true);

    // 2. UI/API SMTP credential mutation is blocked (403); configure SMTP strictly via backend/.env
    const adminUser = await User.create({
      name: 'SMTP Admin',
      email: `smtp.admin.${Date.now()}@realmail.org`,
      passwordHash: 'AdminPass#2026!',
      role: 'admin',
      emailVerified: true,
    });
    const adminLogin = await call('POST', '/api/auth/login', { email: adminUser.email, password: 'AdminPass#2026!' });
    assert.equal(adminLogin.status, 200);

    const uiSmtpGrantBlocked = await call('POST', '/api/auth/integrations/smtp/grant', {
      grantApproved: true,
      host: '127.0.0.1',
      port: smtpPort,
      user: 'noreply@realmail.org',
      pass: 'real-smtp-secret',
    }, adminLogin.cookie);
    assert.equal(uiSmtpGrantBlocked.status, 403);

    // 3. Configure REAL Nodemailer SMTP via environment variables (.env) over local TCP server
    process.env.MAIL_PROVIDER = 'smtp';
    process.env.MAIL_HOST = '127.0.0.1';
    process.env.MAIL_PORT = String(smtpPort);
    process.env.MAIL_SECURE = 'false';
    process.env.MAIL_USER = 'noreply@realmail.org';
    process.env.MAIL_PASS = 'real-smtp-secret';
    process.env.MAIL_FROM_ADDRESS = 'noreply@realmail.org';
    resetCachedTransport();

    const userEmail = `real.smtp.${Date.now()}@realmail.org`;
    const pass1 = 'RealSmtp#2026';
    const pass2 = 'RealSmtpNew#2026';

    // 4. Signup OTP delivered via real Nodemailer SMTP transport (no previewUrl)
    const regReq = await call('POST', '/api/auth/register/request-otp', {
      name: 'Karan Mehta',
      email: userEmail,
      password: pass1,
    });
    assert.equal(regReq.status, 200);
    assert.equal(regReq.data.previewUrl, undefined);
    const regMail = smtpMessages.filter((m) => m.to.includes(userEmail) && /verify your travex account/i.test(m.subject)).at(-1);
    assert.ok(regMail?.otp, 'Signup OTP arrived via Nodemailer SMTP');

    const regVerify = await call('POST', '/api/auth/register/verify-otp', { email: userEmail, otp: regMail.otp });
    assert.equal(regVerify.status, 201);
    await flushPendingEmails();

    // 5. Email OTP Login + separate security login alert email with date and time
    const prevAlertsBeforeLogin = smtpMessages.filter((m) => m.to.includes(userEmail) && /new sign-in/i.test(m.subject)).length;
    const loginOtpReq = await call('POST', '/api/auth/login/email/request-otp', { email: userEmail });
    assert.equal(loginOtpReq.status, 200);
    assert.equal(loginOtpReq.data.otp, undefined);
    assert.equal(loginOtpReq.data.previewUrl, undefined);
    const loginOtpMail = smtpMessages.filter((m) => m.to.includes(userEmail) && /login otp/i.test(m.subject)).at(-1);
    assert.ok(loginOtpMail?.otp, 'Email login OTP delivered via Nodemailer SMTP');

    const loginOtpVerify = await call('POST', '/api/auth/login/email/verify-otp', { email: userEmail, otp: loginOtpMail.otp });
    assert.equal(loginOtpVerify.status, 200);
    await flushPendingEmails();

    // 6. Password Reset OTP delivered via real Nodemailer SMTP
    const resetReq = await call('POST', '/api/auth/forgot-password/request-otp', { email: userEmail });
    assert.equal(resetReq.status, 200);
    assert.equal(resetReq.data.previewUrl, undefined);
    const resetMail = smtpMessages.filter((m) => m.to.includes(userEmail) && /password reset otp/i.test(m.subject)).at(-1);
    assert.ok(resetMail?.otp, 'Password reset OTP delivered via Nodemailer SMTP');
    const resetVerify = await call('POST', '/api/auth/forgot-password/verify-otp', { email: userEmail, otp: resetMail.otp });
    assert.equal(resetVerify.status, 200);
    const resetDone = await call('POST', '/api/auth/reset-password', { token: resetVerify.data.resetToken, newPassword: pass2 });
    assert.equal(resetDone.status, 200);

    // 7. Two repeated password logins send 2 MORE separate security notification emails with date/time
    const loginA = await call('POST', '/api/auth/login', { identifier: userEmail, password: pass2 });
    const loginB = await call('POST', '/api/auth/login', { identifier: userEmail, password: pass2 });
    assert.equal(loginA.status, 200);
    assert.equal(loginB.status, 200);
    await flushPendingEmails();

    const allUserLoginAlerts = smtpMessages.filter((m) => m.to.includes(userEmail) && /new sign-in/i.test(m.subject));
    assert.equal(allUserLoginAlerts.length - prevAlertsBeforeLogin, 3, 'Every login (1 Email OTP + 2 password logins) sends a separate security email');
    assert.match(allUserLoginAlerts.at(-1).raw, /Time:/i);

    // 8. Admin SMTP verify & test delivery endpoints + RBAC enforcement for non-admins
    const verifyOk = await call('POST', '/api/auth/integrations/smtp/verify', {}, adminLogin.cookie);
    assert.equal(verifyOk.status, 200);
    assert.equal(verifyOk.data.ok, true);

    const testDelivery = await call('POST', '/api/auth/integrations/smtp/test', { to: 'verify-box@realmail.org' }, adminLogin.cookie);
    assert.equal(testDelivery.status, 200);
    assert.equal(testDelivery.data.ok, true);
    assert.equal(testDelivery.data.status, 'SENT');
    assert.ok(smtpMessages.some((m) => m.to.includes('verify-box@realmail.org') && /delivery test/i.test(m.subject)));

    // Non-admin traveler cannot configure, verify, or trigger test SMTP endpoints in production
    const nonAdminLogin = await call('POST', '/api/auth/login', { identifier: userEmail, password: pass2 });
    assert.equal(nonAdminLogin.status, 200);
    process.env.NODE_ENV = 'production';
    const nonAdminCaps = await call('GET', '/api/auth/capabilities', undefined, nonAdminLogin.cookie);
    assert.equal(nonAdminCaps.data.email.canConfigure, false);
    const adminCaps = await call('GET', '/api/auth/capabilities', undefined, adminLogin.cookie);
    assert.equal(adminCaps.data.email.canConfigure, true);
    assert.equal((await call('POST', '/api/auth/integrations/smtp/verify', {}, nonAdminLogin.cookie)).status, 403);
    assert.equal((await call('POST', '/api/auth/integrations/smtp/test', { to: userEmail }, nonAdminLogin.cookie)).status, 403);
    assert.equal((await call('POST', '/api/auth/integrations/smtp/grant', {
      grantApproved: true,
      host: '127.0.0.1',
      port: smtpPort,
      user: 'x@realmail.org',
      pass: 'secret',
    }, nonAdminLogin.cookie)).status, 403);
    process.env.NODE_ENV = 'test';
  } finally {
    await flushPendingEmails();
    resetCachedTransport();
    await new Promise((resolve) => smtpServer.close(resolve));
    for (const [k, v] of Object.entries(savedMail)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Dual Email OTP + Mobile OTP registration, single-use prevention, zero OTP leakage, username/email/phone login, and login activity alerts', async () => {
  const sentEmails = [];
  const sentSms = [];
  setEmailSender(async (msg) => { sentEmails.push(msg); return { ok: true, status: 'SENT', provider: 'smtp', messageId: `em-${sentEmails.length}` }; });
  setSmsSender(async (s) => { sentSms.push(s); return { ok: true, status: 'SENT', provider: 'twilio', messageId: `SM_${sentSms.length}` }; });

  const ts = Date.now().toString().slice(-6);
  const email = `dual.otp.${ts}@realmail.org`;
  const username = `dual_${ts}`;
  const phone = `+91 98765 ${ts.slice(0, 5)}`;
  const rawTenDigit = `98765${ts.slice(0, 5)}`;
  const password = 'DualOtp#2026';

  // 1. Initiate registration with email + mobile -> sends separate Email OTP & marks mobile verification required
  const regReq = await call('POST', '/api/auth/register/request-otp', {
    name: 'Aarav Verma',
    username,
    email,
    phone,
    password,
    requirePhoneVerification: true,
  });
  assert.equal(regReq.status, 200);
  assert.equal(regReq.data.phoneVerificationRequired, true);
  assert.equal(regReq.data.otp, undefined);
  assert.equal(regReq.data.devOtpCode, undefined);
  assert.equal(regReq.data.previewUrl, undefined);

  const emailOtpMsg = sentEmails.filter((m) => m.to === email && /verify your travex account/i.test(m.subject)).at(-1);
  const emailOtp = emailOtpMsg?.text?.match(/\b(\d{6})\b/)?.[1];
  assert.ok(emailOtp, 'Email registration OTP delivered via Nodemailer');

  // 2. Request separate Mobile registration OTP -> delivered via SMS, never leaked in JSON
  const phoneReq = await call('POST', '/api/auth/register/phone/request-otp', { email, phone });
  assert.equal(phoneReq.status, 200);
  assert.equal(phoneReq.data.otp, undefined);
  assert.equal(phoneReq.data.devOtpCode, undefined);
  assert.equal(sentSms.length, 1);
  const phoneOtp = sentSms.at(-1).body.match(/\b(\d{6})\b/)?.[1];
  assert.ok(phoneOtp, 'Mobile registration OTP delivered via SMS provider');

  // 3. Verify Email OTP first -> waits for Mobile OTP before creating account; Email OTP cannot be reused
  const verifyEmail = await call('POST', '/api/auth/register/verify-otp', { email, otp: emailOtp });
  assert.equal(verifyEmail.status, 200);
  assert.equal(verifyEmail.data.accountCreated, false);
  assert.equal(verifyEmail.data.emailVerified, true);
  assert.equal(verifyEmail.data.phoneVerified, false);

  const reuseEmailOtp = await call('POST', '/api/auth/register/verify-otp', { email, otp: emailOtp });
  assert.equal(reuseEmailOtp.status, 400);

  // 4. Verify Mobile OTP -> finishes dual-OTP registration (emailVerified + phoneVerified); Mobile OTP cannot be reused
  const verifyPhone = await call('POST', '/api/auth/register/phone/verify-otp', { email, phone, otp: phoneOtp });
  assert.equal(verifyPhone.status, 201);
  assert.equal(verifyPhone.data.accountCreated, true);
  assert.equal(verifyPhone.data.user.emailVerified, true);
  assert.equal(verifyPhone.data.user.phoneVerified, true);
  assert.equal(verifyPhone.data.user.username, username);

  const reusePhoneOtp = await call('POST', '/api/auth/register/phone/verify-otp', { email, phone, otp: phoneOtp });
  assert.equal(reusePhoneOtp.status, 400);

  // 5. Log in using username, email, and local phone formats + password; confirm Login Activity & emails for each
  const byUsername = await call('POST', '/api/auth/login', { identifier: username, password });
  assert.equal(byUsername.status, 200);
  const byEmail = await call('POST', '/api/auth/login', { identifier: email, password });
  assert.equal(byEmail.status, 200);
  const byPhone = await call('POST', '/api/auth/login', { identifier: `0${rawTenDigit}`, password });
  assert.equal(byPhone.status, 200);
  assert.ok(byPhone.data.lastLoginAt);
  assert.equal(byPhone.data.lastLoginMethod, 'password');

  await flushPendingEmails();
  const loginAlerts = sentEmails.filter((m) => m.to === email && /new sign-in/i.test(m.subject));
  assert.equal(loginAlerts.length, 3, 'All 3 logins (username, email, phone) triggered separate security emails');

  const activityRes = await call('GET', '/api/auth/login-activity', undefined, byPhone.cookie);
  assert.equal(activityRes.status, 200);
  assert.ok(activityRes.data.items.length >= 3);
  assert.equal(activityRes.data.items[0].emailStatus, 'SENT');

  // 6. Verify SMS OTP endpoints refuse dev-sandbox and never leak devOtpCode in response
  setSmsSender(null);
  process.env.SMS_PROVIDER = 'dev-sandbox';
  const savedNodeEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'development';
    const sandboxBlocked = await call('POST', '/api/auth/login/phone/request-otp', { phone });
    assert.equal(sandboxBlocked.status, 503);
    assert.equal(sandboxBlocked.body.code, 'SMS_NOT_CONFIGURED');
    assert.equal(sandboxBlocked.body.needsPermission, true);
  } finally {
    process.env.NODE_ENV = savedNodeEnv;
  }
});

test('Twilio error classification and reloadEnvFromFile work cleanly without inventing env vars', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');

  const tplErr = classifyTwilioError({ message: 'Invalid template name. Trial accounts can only use predefined SMS templates.' }, 400);
  assert.match(tplErr, /predefined SMS templates/i);

  const callerErr = classifyTwilioError({ code: 21608, message: 'Unverified number' }, 400);
  assert.match(callerErr, /Verified Caller IDs/i);

  const senderErr = classifyTwilioError({ code: 21606, message: 'The From phone number is not a valid' }, 400);
  assert.match(senderErr, /TWILIO_PHONE_NUMBER/i);

  const tmpEnv = path.join(os.tmpdir(), `travex-env-${Date.now()}.env`);
  const prevMailHost = process.env.MAIL_HOST;
  try {
    fs.writeFileSync(tmpEnv, 'MAIL_HOST=smtp.example.org\n', 'utf8');
    const changed = reloadEnvFromFile(tmpEnv);
    assert.ok(changed.includes('MAIL_HOST'));
    assert.equal(process.env.MAIL_HOST, 'smtp.example.org');
  } finally {
    if (prevMailHost === undefined) delete process.env.MAIL_HOST;
    else process.env.MAIL_HOST = prevMailHost;
    fs.rmSync(tmpEnv, { force: true });
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
    delete process.env.SMS_PROVIDER;
  }
});

test('Login confirmation handles SMS-only delivery, provider exceptions, and webhook delivery sync cleanly', async () => {
  const email = `fallback.${Date.now()}@realmail.org`;
  const phone = '+91 98111 22334';
  const password = 'LoginSafe#2026';

  const user = await User.create({
    name: 'Devika Nair',
    email,
    phone,
    passwordHash: password,
    role: 'traveler',
    emailVerified: true,
    phoneVerified: true,
  });

  // 1. Email unconfigured / disabled -> SMS confirmation still delivers cleanly without failing login
  const smsOnly = [];
  setEmailSender(null);
  setSmsSender(async (msg) => {
    smsOnly.push(msg);
    return { ok: true, status: 'SENT', provider: 'twilio', messageId: 'SM_LOGIN_1', normalizedTo: msg.normalizedTo };
  });

  const login1 = await call('POST', '/api/auth/login', { identifier: email, password });
  assert.equal(login1.status, 200);
  await flushPendingEmails();

  assert.equal(smsOnly.length, 1);
  assert.match(smsOnly[0].body, /new sign-in confirmed/i);
  assert.match(smsOnly[0].body, /logged in successfully/i);

  const act1 = await call('GET', '/api/auth/login-activity', undefined, login1.cookie);
  assert.equal(act1.status, 200);
  assert.equal(act1.data.smsConfigured, true);
  assert.equal(act1.data.items[0].emailStatus, 'SKIPPED_UNCONFIGURED');
  assert.equal(act1.data.items[0].smsStatus, 'SENT');

  // 2. Email webhook marks login email DELIVERED when email log exists, and exception in providers is captured safely
  setEmailSender(async () => { throw new Error('SMTP socket dropped'); });
  setSmsSender(async () => { throw new Error('Twilio gateway timeout'); });

  const login2 = await call('POST', '/api/auth/login', { identifier: email, password });
  assert.equal(login2.status, 200, 'Login succeeds even if notification providers throw');
  await flushPendingEmails();

  const act2 = await call('GET', '/api/auth/login-activity', undefined, login2.cookie);
  assert.equal(act2.status, 200);
  assert.equal(act2.data.items[0].emailStatus, 'FAILED');
  assert.match(act2.data.items[0].emailError, /SMTP socket dropped/i);
  assert.equal(act2.data.items[0].smsStatus, 'FAILED');
  assert.match(act2.data.items[0].smsError, /Twilio gateway timeout/i);

  const failedLogs = await NotificationLog.countDocuments({ user: user._id, eventType: 'login_alert', status: 'FAILED' });
  assert.equal(failedLogs, 2);

  // 3. Email delivery webhook syncs NotificationLog + UserNotification.channels.email to DELIVERED
  setEmailSender(async () => ({ ok: true, status: 'SENT', provider: 'smtp', messageId: '<login-wh-1@realmail.org>' }));
  setSmsSender(null);
  const login3 = await call('POST', '/api/auth/login', { identifier: email, password });
  assert.equal(login3.status, 200);
  await flushPendingEmails();

  const whRes = await fetch(`${base}/api/webhooks/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messageId: '<login-wh-1@realmail.org>', event: 'delivered' }),
  });
  assert.equal(whRes.status, 200);

  const act3 = await call('GET', '/api/auth/login-activity', undefined, login3.cookie);
  assert.equal(act3.data.items[0].emailStatus, 'DELIVERED');
  const latestNotif = await UserNotification.findOne({ user: user._id }).sort({ createdAt: -1, _id: -1 }).lean();
  assert.equal(latestNotif.channels.email.status, 'DELIVERED');
});
