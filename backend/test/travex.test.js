const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-feature-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-secret';
process.env.UPLOAD_DIR = tmp;
process.env.LOG_REQUESTS = 'false';
process.env.RATE_LIMIT = 'off';
delete process.env.OTP_TTL_MINUTES;
delete process.env.OTP_LENGTH;
delete process.env.OTP_MAX_ATTEMPTS;
delete process.env.OTP_RESEND_COOLDOWN_SECONDS;

const app = require('../src/app');
const { connectDB, disconnectDB } = require('../src/config/db');
const {
  seed,
  seedAdditionalTrips,
  syncDemoAccounts,
  clearAll,
  DEFAULT_DEMO_USER_EMAIL,
  DEFAULT_DEMO_USER_PASSWORD,
  DEFAULT_DEMO_ORGANIZER_EMAIL,
  DEFAULT_DEMO_ORGANIZER_PASSWORD,
} = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { bootstrapAdmin } = require('../src/bootstrapAdmin');
const { setEmailSender } = require('../src/services/brevo');
const {
  User, Operator, TripPackage, Place, TrustedContact, SharedTrip, NotificationLog, OtpRecord, SearchLog, AuditLog,
} = require('../src/models');

let server;
let base;

function client() {
  const cookies = new Map();
  let csrf = '';
  const call = async (method, urlPath, body) => {
    const cookieStr = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookieStr ? { cookie: cookieStr } : {}),
        ...(method !== 'GET' && csrf ? { 'x-csrf-token': csrf } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const raw of res.headers.getSetCookie?.() || []) {
      const pair = raw.split(';')[0]; const i = pair.indexOf('=');
      if (i > 0) {
        const k = pair.slice(0, i).trim(); const v = pair.slice(i + 1).trim();
        if (!v || /max-age=0/i.test(raw)) cookies.delete(k); else cookies.set(k, v);
      }
    }
    const hdr = res.headers.get('x-csrf-token'); if (hdr) csrf = hdr;
    const json = await res.json().catch(() => ({}));
    return { status: res.status, body: json, data: json.data };
  };
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b),
    put: (p, b) => call('PUT', p, b),
    del: (p) => call('DELETE', p),
    login: (email, password) => call('POST', '/api/auth/login', { email, password }),
  };
}

async function waitFor(fn, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 40));
  }
  return fn();
}

before(async () => {
  await connectDB();
  await seed();
  await runFoundation();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  setEmailSender(null);
  server?.close();
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Seed policy: strictly 2 demo accounts, zero seeded admins, production opt-in guard', async () => {
  const users = await User.find({}).lean();
  assert.equal(users.length, 2, 'strictly two demo users are seeded');
  assert.deepEqual(
    users.map((u) => u.email).sort(),
    [DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_USER_EMAIL].sort()
  );
  assert.equal(users.filter((u) => u.role === 'admin').length, 0, 'no hardcoded public admin user');

  const ops = await Operator.find({ isDemo: true }).lean();
  assert.ok(ops.length >= 5, 'multiple clearly-labelled sample provider profiles exist');

  // Both demo accounts work and are pre-verified; old Ghummoo credentials are rejected.
  const orgLogin = await client().login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD);
  assert.equal(orgLogin.status, 200);
  assert.equal(orgLogin.data.emailVerified, true);
  const userLogin = await client().login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD);
  assert.equal(userLogin.status, 200);
  assert.equal(userLogin.data.emailVerified, true);
  assert.equal((await client().login('traveller@ghumo.demo', 'ghumo123')).status, 401);
  assert.equal((await client().login('operator@ghumo.demo', 'ghumo123')).status, 401);

  // syncDemoAccounts removes obsolete demo records without deleting real users.
  const realUser = await User.create({ name: 'Real Traveller', email: 'real.traveller@example.com', passwordHash: 'RealPassword123', role: 'traveler' });
  await User.create({ name: 'Old Ghummoo', email: 'traveller@ghumo.demo', passwordHash: 'OldPass123', role: 'traveler', isDemo: true });
  await syncDemoAccounts();
  assert.equal(await User.findOne({ email: 'traveller@ghumo.demo' }), null);
  assert.ok(await User.findById(realUser._id));
  await User.deleteOne({ _id: realUser._id });
  // Verify NODE_ENV=production without DEMO_ACCOUNTS_ENABLED skips demo user seeding cleanly.
  const prevEnv = process.env.NODE_ENV;
  const prevDemo = process.env.DEMO_ACCOUNTS_ENABLED;
  process.env.NODE_ENV = 'production';
  delete process.env.DEMO_ACCOUNTS_ENABLED;
  try {
    await clearAll();
    await seed();
    assert.equal(await User.countDocuments({}), 0, 'production skips demo users unless DEMO_ACCOUNTS_ENABLED=true');
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevDemo === undefined) delete process.env.DEMO_ACCOUNTS_ENABLED;
    else process.env.DEMO_ACCOUNTS_ENABLED = prevDemo;
    await clearAll();
    await seed();
    await runFoundation();
  }
});

test('Expanded catalog & non-destructive additive trip seeding', async () => {
  const { TripDeparture } = require('../src/models');
  assert.equal(await TripPackage.countDocuments({ status: 'published', approvalStatus: 'approved' }), 25);
  const noopRun = await seedAdditionalTrips();
  assert.deepEqual(noopRun, { operatorsAdded: 0, packagesAdded: 0, departuresAdded: 0 });

  const targetPkg = await TripPackage.findOne({ slug: 'ranthambore-tiger-safari-weekend' }).lean();
  assert.ok(targetPkg);
  await TripDeparture.deleteMany({ package: targetPkg._id });
  await TripPackage.deleteOne({ _id: targetPkg._id });

  const restored = await seedAdditionalTrips();
  assert.equal(restored.packagesAdded, 1);
  assert.equal(restored.departuresAdded, 3);
  assert.equal(restored.operatorsAdded, 0);
  await runFoundation();
});

test('Smart search & NL AI search: Indore to Manali under 15,000 for 5 days returns real package', async () => {
  const pub = client();
  // Structured search with travellers, pickup, budget, min/max, rating_desc sort and pagination
  const structured = await pub.get('/api/trips?departureCity=indore&place=manali&maxPrice=15000&maxDays=5&travellers=2&sort=rating_desc&page=1&limit=5');
  assert.equal(structured.status, 200);
  assert.ok(structured.data.items.some((t) => t.slug === 'manali-adventure-trail-from-indore'));
  assert.equal(typeof structured.data.total, 'number');
  assert.equal(structured.data.page, 1);

  // Natural-language search with deterministic rule-based fallback
  const interp = await pub.post('/api/discover/interpret', {
    text: 'Find a group trip to Manali from Indore for five days, with a budget below ₹15,000, preferably adventure activities.',
  });
  assert.equal(interp.status, 200);
  assert.equal(interp.data.prefs.departureCity?.slug, 'indore');
  assert.equal(interp.data.prefs.days, 5);
  assert.equal(interp.data.prefs.maxPrice, 15000);

  const searched = await pub.post('/api/discover/search', { prefs: interp.data.prefs });
  assert.equal(searched.status, 200);
  assert.ok(searched.data.results.some((r) => r.trip.slug === 'manali-adventure-trail-from-indore'));

  // SearchLog persisted search analytics
  const searchCount = await SearchLog.countDocuments({ destination: /manali/i });
  assert.ok(searchCount >= 1, 'searches record SearchLog entries for analytics');
});

test('User dashboard: preferences, recently viewed, comparison history and password management persist', async () => {
  const u = client();
  assert.equal((await u.login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD)).status, 200);

  // Save travel preferences
  const prefRes = await u.put('/api/auth/me', {
    preferences: {
      departureCity: 'Indore',
      maxBudget: 16000,
      categories: ['adventure', 'mountains'],
    },
  });
  assert.equal(prefRes.status, 200);
  assert.equal(prefRes.data.preferences.departureCity, 'Indore');

  // Viewing a trip logs recentlyViewed
  const detail = await u.get('/api/trips/manali-adventure-trail-from-indore');
  assert.equal(detail.status, 200);
  assert.ok(detail.data.coordinates?.lat, 'trip detail exposes resolved coordinates for interactive map');
  assert.ok(Array.isArray(detail.data.activities) && detail.data.activities.length > 0);
  assert.ok(detail.data.termsAndConditions, 'trip detail exposes terms and conditions');

  // Record comparison history
  const cmpRes = await u.post('/api/auth/comparison-history', {
    slugs: ['manali-adventure-trail-from-indore', 'manali-kasol-escape'],
    titles: ['Manali Adventure Trail from Indore', 'Manali & Kasol Escape'],
  });
  assert.equal(cmpRes.status, 201);

  const dash = await u.get('/api/auth/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.data.profile.preferences.departureCity, 'Indore');
  assert.ok(dash.data.recentlyViewed.some((x) => x.trip.slug === 'manali-adventure-trail-from-indore'));
  assert.equal(dash.data.comparisonHistory.length, 1);

  // Forgot-password cleanly returns 503 MAIL_NOT_CONFIGURED when Brevo email is unconfigured
  const prevKey = process.env.BREVO_API_KEY;
  delete process.env.BREVO_API_KEY;
  setEmailSender(null);
  const unconfiguredReset = await pubPost('/api/auth/forgot-password', { email: 'someone@example.com' });
  if (prevKey !== undefined) process.env.BREVO_API_KEY = prevKey;
  assert.equal(unconfiguredReset.status, 503);
  assert.equal(unconfiguredReset.body.code, 'MAIL_NOT_CONFIGURED');

  // Registration OTP + cooldown + invalid/expired OTP + forgot-password OTP + session invalidation
  let lastMail = null;
  setEmailSender(async (mail) => {
    lastMail = mail;
    return { ok: true, status: 'SENT', provider: 'brevo', messageId: `otp-${Date.now()}` };
  });
  const prevCooldown = process.env.OTP_RESEND_COOLDOWN_SECONDS;
  process.env.OTP_RESEND_COOLDOWN_SECONDS = '60';
  try {
    const regClient = client();
    const reqOtp = await regClient.post('/api/auth/register/request-otp', {
      name: 'OTP Traveller',
      email: 'otp.traveller@example.com',
      password: 'OtpPassword123',
      role: 'traveler',
    });
    assert.equal(reqOtp.status, 200);
    const otpMatch = lastMail?.text?.match(/\b(\d{6})\b/);
    assert.ok(otpMatch, 'OTP email contains 6-digit code');
    const otpCode = otpMatch[1];

    // Stored OTP must be hashed, never plain
    const storedOtp = await OtpRecord.findOne({ email: 'otp.traveller@example.com', purpose: 'register' }).select('+otpHash').lean();
    assert.ok(storedOtp && storedOtp.otpHash !== otpCode);

    // Resend within cooldown returns 429
    const resendTooSoon = await regClient.post('/api/auth/register/resend-otp', { email: 'otp.traveller@example.com' });
    assert.equal(resendTooSoon.status, 429);

    // Wrong OTP is rejected
    const badOtp = await regClient.post('/api/auth/register/verify-otp', { email: 'otp.traveller@example.com', otp: '000000' === otpCode ? '111111' : '000000' });
    assert.equal(badOtp.status, 400);

    // Valid OTP completes registration & marks emailVerified
    const verified = await regClient.post('/api/auth/register/verify-otp', { email: 'otp.traveller@example.com', otp: otpCode });
    assert.equal(verified.status, 201);
    assert.equal(verified.data.user.emailVerified, true);

    // Reusing consumed OTP fails
    const reused = await regClient.post('/api/auth/register/verify-otp', { email: 'otp.traveller@example.com', otp: otpCode });
    assert.equal(reused.status, 400);

    // Log in with new verified account (captures session cookie)
    const oldSession = client();
    assert.equal((await oldSession.login('otp.traveller@example.com', 'OtpPassword123')).status, 200);
    assert.equal((await oldSession.get('/api/auth/dashboard')).status, 200);

    // Expired OTP is rejected
    await OtpRecord.create({
      email: 'otp.traveller@example.com',
      purpose: 'forgot_password',
      otpHash: 'expired-hash',
      expiresAt: new Date(Date.now() - 60000),
      lastSentAt: new Date(Date.now() - 120000),
    });
    const expRes = await pubPost('/api/auth/forgot-password/verify-otp', { email: 'otp.traveller@example.com', otp: '123456' });
    assert.equal(expRes.status, 400);

    // Forgot-password OTP -> verify -> reset password -> invalidates oldSession
    process.env.OTP_RESEND_COOLDOWN_SECONDS = '0';
    const fpReq = await pubPost('/api/auth/forgot-password', { email: 'otp.traveller@example.com' });
    assert.equal(fpReq.status, 200);
    const fpOtp = lastMail?.text?.match(/\b(\d{6})\b/)?.[1];
    assert.ok(fpOtp);

    const fpVerify = await pubPost('/api/auth/forgot-password/verify-otp', { email: 'otp.traveller@example.com', otp: fpOtp });
    assert.equal(fpVerify.status, 200);
    assert.ok(fpVerify.data.resetToken);

    const resetDone = await pubPost('/api/auth/reset-password', { token: fpVerify.data.resetToken, newPassword: 'NewOtpPassword456' });
    assert.equal(resetDone.status, 200);

    // Old session token is invalidated after password reset
    assert.equal((await oldSession.get('/api/auth/dashboard')).status, 401);
    assert.equal((await client().login('otp.traveller@example.com', 'NewOtpPassword456')).status, 200);
  } finally {
    setEmailSender(null);
    if (prevCooldown === undefined) delete process.env.OTP_RESEND_COOLDOWN_SECONDS;
    else process.env.OTP_RESEND_COOLDOWN_SECONDS = prevCooldown;
  }
});

async function pubPost(p, body) {
  const c = client();
  return c.post(p, body);
}

test('Trusted contacts CRUD & owner isolation, trip sharing statuses (FAILED -> SENT -> DELIVERED/FAILED webhook)', async () => {
  const owner = client();
  const intruder = client();
  await owner.login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD);
  await intruder.post('/api/auth/register', { name: 'Intruder', email: 'intruder@example.com', password: 'password123' });

  // Create trusted contact
  const created = await owner.post('/api/trusted-contacts', {
    name: 'Meera Kapoor',
    email: 'meera.kapoor@example.com',
    phone: '+91 98260 55501',
    relationship: 'family',
    isPrimary: false,
  });
  assert.equal(created.status, 201);
  const contactId = created.data._id;

  // Intruder cannot read/edit/delete or share with owner's trusted contact
  assert.equal((await intruder.put(`/api/trusted-contacts/${contactId}`, { name: 'Hacked' })).status, 404);
  assert.equal((await intruder.del(`/api/trusted-contacts/${contactId}`)).status, 404);
  assert.equal((await intruder.post('/api/shares', { tripSlug: 'manali-kasol-escape', contactId })).status, 404);

  // Preview trip briefing
  const preview = await owner.post('/api/shares/preview', {
    tripSlug: 'manali-adventure-trail-from-indore',
    contactId,
    message: 'Sharing my schedule for safety.',
  });
  assert.equal(preview.status, 200);
  assert.match(preview.data.emailSubject, /TraveX Trip Safety Briefing/);
  assert.match(preview.data.emailText, /Manali Adventure Trail from Indore/);
  assert.match(preview.data.emailText, /Organizer/);

  // Share without email configured -> async job records FAILED accurately without crashing
  setEmailSender(null);
  const failedShare = await owner.post('/api/shares', {
    tripSlug: 'manali-adventure-trail-from-indore',
    contactId,
    message: 'Unconfigured email test',
  });
  assert.equal(failedShare.status, 201);
  const failedDoc = await waitFor(async () => {
    const s = await SharedTrip.findById(failedShare.data._id).lean();
    return s?.status === 'FAILED' ? s : null;
  });
  assert.equal(failedDoc?.status, 'FAILED');
  assert.match(failedDoc?.failureReason || '', /Missing in backend\/\.env|not configured/i);

  // Share with mocked Brevo failure -> records FAILED with provider error
  setEmailSender(async () => ({ ok: false, status: 'FAILED', provider: 'brevo', messageId: '', error: 'Brevo API rejected request' }));
  const failShare = await owner.post('/api/shares', {
    tripSlug: 'manali-adventure-trail-from-indore',
    contactId,
    message: 'Brevo fail test',
  });
  const failDoc = await waitFor(async () => {
    const s = await SharedTrip.findById(failShare.data._id).lean();
    return s?.status === 'FAILED' ? s : null;
  });
  assert.equal(failDoc?.status, 'FAILED');
  assert.match(failDoc?.failureReason || '', /Brevo API rejected request/);

  // Share with working mocked Brevo -> stays SENT until webhook confirms DELIVERED
  let nextMessageId = 'travex-msg-delivered-1';
  setEmailSender(async () => ({ ok: true, status: 'SENT', provider: 'brevo', messageId: nextMessageId }));
  const sentShare = await owner.post('/api/shares', {
    tripSlug: 'manali-adventure-trail-from-indore',
    contactId,
    message: 'Active email test',
  });
  assert.equal(sentShare.status, 201);
  const sentLog = await waitFor(async () => NotificationLog.findOne({ sharedTrip: sentShare.data._id, status: 'SENT' }).lean());
  assert.equal(sentLog?.status, 'SENT');
  assert.equal((await SharedTrip.findById(sentShare.data._id).lean()).status, 'SENT', 'Brevo accept reports SENT, never falsely DELIVERED');

  // Delivery webhook transitions SENT -> DELIVERED
  const whDelivered = await pubPost('/api/webhooks/email', { messageId: nextMessageId, event: 'delivered' });
  assert.equal(whDelivered.status, 200);
  assert.equal((await SharedTrip.findById(sentShare.data._id).lean()).status, 'DELIVERED');

  // Bounce webhook transitions SENT -> FAILED
  nextMessageId = 'travex-msg-bounced-2';
  const bouncedShare = await owner.post('/api/shares', {
    tripSlug: 'manali-kasol-escape',
    contactId,
    message: 'Bounce webhook test',
  });
  await waitFor(async () => NotificationLog.findOne({ sharedTrip: bouncedShare.data._id, status: 'SENT' }).lean());
  const whBounce = await pubPost('/api/webhooks/email', { messageId: nextMessageId, event: 'bounced', reason: 'Mailbox unreachable' });
  assert.equal(whBounce.status, 200);
  const updatedBounce = await SharedTrip.findById(bouncedShare.data._id).lean();
  assert.equal(updatedBounce.status, 'FAILED');
  assert.equal(updatedBounce.failureReason, 'Mailbox unreachable');

  // Delete contact
  assert.equal((await owner.del(`/api/trusted-contacts/${contactId}`)).status, 200);
  assert.equal(await TrustedContact.findById(contactId), null);
});

test('Admin bootstrap, suspension, package moderation, places CRUD, analytics & locations API', async () => {
  await bootstrapAdmin({ email: 'superadmin@travex.test', password: 'AdminStrongPassword#2026', name: 'Platform Admin' });

  const admin = client();
  assert.equal((await admin.login('superadmin@travex.test', 'AdminStrongPassword#2026')).status, 200);

  // Suspend and reactivate a user
  const victimClient = client();
  assert.equal((await victimClient.post('/api/auth/register', { name: 'Suspend Target', email: 'victim@example.com', password: 'password123' })).status, 201);
  const victim = await User.findOne({ email: 'victim@example.com' }).lean();

  const susp = await admin.post(`/api/admin/users/${victim._id}/suspend`, { reason: 'Policy check' });
  assert.equal(susp.status, 200);
  assert.equal((await victimClient.get('/api/auth/dashboard')).status, 403, 'suspended session is rejected immediately');
  assert.equal((await victimClient.login('victim@example.com', 'password123')).status, 403, 'suspended account cannot log in');

  assert.equal((await admin.post(`/api/admin/users/${victim._id}/activate`)).status, 200);
  assert.equal((await victimClient.login('victim@example.com', 'password123')).status, 200);

  // Package reject -> hides public listing & unpublishes -> admin approve + organizer re-publish -> live again
  const pkg = await TripPackage.findOne({ slug: 'manali-kasol-escape' }).lean();
  assert.equal((await admin.post(`/api/admin/packages/${pkg._id}/reject`, { reason: 'Verify pickup timings' })).status, 200);
  const afterReject = await client().get('/api/trips/manali-kasol-escape');
  assert.equal(afterReject.status, 404, 'rejected packages are hidden from public catalogue');
  const approvedPkg = await admin.post(`/api/admin/packages/${pkg._id}/approve`);
  assert.equal(approvedPkg.status, 200);
  assert.equal(approvedPkg.data.approvalStatus, 'approved');
  const orgClient = client();
  await orgClient.login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD);
  assert.equal((await orgClient.post(`/api/operator/packages/${pkg._id}/publish`)).status, 200);
  assert.equal((await client().get('/api/trips/manali-kasol-escape')).status, 200);

  // Admin Places CRUD + public /api/locations
  const placeRes = await admin.post('/api/admin/places', {
    name: 'Udaipur Test',
    kind: 'destination',
    state: 'Rajasthan',
    coordinates: { lat: 24.5854, lng: 73.7125 },
  });
  assert.equal(placeRes.status, 201);
  const locSearch = await client().get('/api/locations?q=Udaipur%20Test');
  assert.equal(locSearch.status, 200);
  assert.equal(locSearch.data[0].coordinates.lat, 24.5854);
  assert.equal((await admin.del(`/api/admin/places/${placeRes.data._id}`)).status, 200);
  assert.equal(await Place.findById(placeRes.data._id), null);

  // Non-secret map configuration endpoint
  const mapCfg = await client().get('/api/locations/config');
  assert.equal(mapCfg.status, 200);
  assert.equal(mapCfg.data.fallback, 'leaflet');

  // Analytics, audit logs, errors endpoints
  const [analytics, logs, errs] = await Promise.all([
    admin.get('/api/admin/analytics'),
    admin.get('/api/admin/audit-logs'),
    admin.get('/api/admin/errors'),
  ]);
  assert.equal(analytics.status, 200);
  assert.ok(analytics.data.totalSearches >= 1);
  assert.equal(logs.status, 200);
  assert.ok((await AuditLog.countDocuments({ action: 'admin.bootstrap' })) >= 1);
  assert.equal(errs.status, 200);
});

test('SRS NFR-01/NFR-05 & OTP TTL: search/comparison latency under 2000ms and 3-minute OTP default', async () => {
  const pub = client();
  const caps = await pub.get('/api/auth/capabilities');
  assert.equal(caps.status, 200);
  assert.equal(caps.data.otp.ttlMinutes, 3);
  assert.equal(caps.data.otp.length, 6);
  assert.equal(caps.data.otp.resendCooldownSeconds, 60);

  const pageRes = await pub.get('/api/trips?page=1&limit=6');
  assert.equal(pageRes.status, 200);
  const slugs = pageRes.data.items.slice(0, 2).map((t) => t.slug);
  assert.equal(slugs.length, 2);

  const endpoints = [
    '/api/trips?destination=Manali&travellers=2',
    '/api/trips?page=1&limit=6',
    `/api/trips?slugs=${slugs.join(',')}`,
    `/api/trips/${slugs[0]}`,
  ];

  const t0 = performance.now();
  const responses = await Promise.all(endpoints.map((ep) => pub.get(ep)));
  const elapsedMs = performance.now() - t0;

  for (const res of responses) {
    assert.equal(res.status, 200);
  }
  assert.ok(Array.isArray(responses[0].data.items));
  assert.ok(Array.isArray(responses[1].data.items) && responses[1].data.items.length <= 6);
  assert.equal(responses[2].data.items.length, 2);
  assert.equal(responses[3].data.slug, slugs[0]);
  assert.ok(elapsedMs < 2000, `Expected combined search/comparison latency < 2000ms, got ${Math.round(elapsedMs)}ms`);
});
