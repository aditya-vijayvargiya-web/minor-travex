// Production CSRF protection tests: strict Origin/Referer validation, HMAC-signed double-submit
// cookies, custom X-CSRF-Token header, SameSite=None cross-origin deployments, webhooks, and Bearer APIs.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-csrf-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-csrf-jwt-secret-long-enough-32chars';
process.env.EMAIL_WEBHOOK_SECRET = 'test-csrf-webhook-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.LOG_REQUESTS = 'false';
delete process.env.RATE_LIMIT;

const { connectDB, disconnectDB } = require('../src/config/db');
const { seed, DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD } = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { verifyCsrfToken } = require('../src/middleware/csrf');
const app = require('../src/app');

let server;
let base;
const savedFrontendUrl = process.env.FRONTEND_URL;

function extractCookies(res, jar = new Map()) {
  const list = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  for (const raw of list) {
    const pair = raw.split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) {
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (!v || /max-age=0/i.test(raw)) jar.delete(k);
      else jar.set(k, v);
    }
  }
  return jar;
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

before(async () => {
  await connectDB();
  await seed();
  await runFoundation();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => {
  if (savedFrontendUrl === undefined) delete process.env.FRONTEND_URL;
  else process.env.FRONTEND_URL = savedFrontendUrl;
});

after(async () => {
  server?.close();
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('GET /api/auth/csrf issues HMAC-signed HttpOnly cookie and matching header/token', async () => {
  const res = await fetch(`${base}/api/auth/csrf`);
  assert.equal(res.status, 200);
  const json = await res.json();
  const token = json.data?.csrfToken;
  assert.ok(verifyCsrfToken(token), 'issued token carries a valid HMAC signature');
  assert.equal(res.headers.get('x-csrf-token'), token);

  const setCookies = res.headers.getSetCookie();
  const csrfCookieLine = setCookies.find((c) => c.startsWith('travex_csrf='));
  assert.ok(csrfCookieLine, 'travex_csrf cookie is set');
  assert.match(csrfCookieLine, /HttpOnly/i);
  assert.match(csrfCookieLine, /SameSite=Lax/i);
});

test('Full CSRF-protected cookie workflow: login, profile, itinerary, booking, safety sharing, logout', async () => {
  const jar = new Map();
  const csrfRes = await fetch(`${base}/api/auth/csrf`, { headers: { origin: base } });
  extractCookies(csrfRes, jar);
  let csrf = (await csrfRes.json()).data.csrfToken;

  const authed = async (method, urlPath, body) => {
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: base,
        cookie: cookieHeader(jar),
        ...(method !== 'GET' ? { 'x-csrf-token': csrf } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    extractCookies(res, jar);
    const nextCsrf = res.headers.get('x-csrf-token');
    if (nextCsrf) csrf = nextCsrf;
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };

  const login = await authed('POST', '/api/auth/login', {
    email: DEFAULT_DEMO_USER_EMAIL,
    password: DEFAULT_DEMO_USER_PASSWORD,
  });
  assert.equal(login.status, 200);
  assert.ok(jar.has('token'));
  assert.ok(jar.has('travex_csrf'));

  const prof = await authed('PUT', '/api/auth/me', { name: 'Priya Sharma' });
  assert.equal(prof.status, 200);

  const itin = await authed('POST', '/api/planner/itineraries', {
    origin: { name: 'Delhi', lat: 28.61, lng: 77.2 },
    destination: { name: 'Jaipur', lat: 26.91, lng: 75.78 },
    days: 2,
    travellers: 2,
    itineraryDays: [{ day: 1, title: 'Arrival', stops: [] }],
  });
  assert.equal(itin.status, 201);

  const contact = await authed('POST', '/api/trusted-contacts', {
    name: 'Asha Emergency',
    email: 'asha.emergency@example.com',
    phone: '+91 98765 11111',
  });
  assert.equal(contact.status, 201);

  const trips = await authed('GET', '/api/trips');
  const slug = trips.json.data.items.find((t) => t.nextDeparture).slug;
  const detail = await authed('GET', `/api/trips/${slug}`);
  const depId = detail.json.data.departures[0]._id;

  const booking = await authed('POST', '/api/bookings', {
    departureId: depId,
    seats: 1,
    contact: { name: 'Priya', email: DEFAULT_DEMO_USER_EMAIL, phone: '+91 98765 22222' },
    travelers: [{ fullName: 'Priya Sharma', age: 27 }],
  });
  assert.equal(booking.status, 201);

  const logout = await authed('POST', '/api/auth/logout', {});
  assert.equal(logout.status, 200);
  assert.equal(jar.has('token'), false);
});

test('Negative CSRF checks reject missing tokens, invalid/unsigned tokens, foreign origins, and cross-site referers', async () => {
  const jar = new Map();
  const csrfRes = await fetch(`${base}/api/auth/csrf`);
  extractCookies(csrfRes, jar);
  const csrf = (await csrfRes.json()).data.csrfToken;

  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookieHeader(jar), 'x-csrf-token': csrf },
    body: JSON.stringify({ email: DEFAULT_DEMO_USER_EMAIL, password: DEFAULT_DEMO_USER_PASSWORD }),
  });
  extractCookies(loginRes, jar);
  const rotatedCsrf = loginRes.headers.get('x-csrf-token');
  assert.equal(loginRes.status, 200);

  // 1. Cookie-authenticated mutation missing X-CSRF-Token header (even without Origin) -> 403
  const missingHdr = await fetch(`${base}/api/auth/me`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie: cookieHeader(jar) },
    body: JSON.stringify({ name: 'Hijacked' }),
  });
  assert.equal(missingHdr.status, 403);
  assert.equal((await missingHdr.json()).code, 'CSRF_TOKEN_MISSING');

  // 2. Mismatched / invalid X-CSRF-Token -> 403
  const wrongHdr = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookieHeader(jar), 'x-csrf-token': '0'.repeat(64) + '.' + '1'.repeat(64) },
    body: '{}',
  });
  assert.equal(wrongHdr.status, 403);
  assert.equal((await wrongHdr.json()).code, 'CSRF_TOKEN_INVALID');

  // 3. Cookie-tossing attack: unsigned cookie matching header -> 403
  const tossedToken = `${'a'.repeat(64)}.${'b'.repeat(64)}`;
  const tossed = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `token=${jar.get('token')}; travex_csrf=${tossedToken}`,
      'x-csrf-token': tossedToken,
    },
    body: '{}',
  });
  assert.equal(tossed.status, 403);
  assert.equal((await tossed.json()).code, 'CSRF_TOKEN_INVALID');

  // 4. Foreign Origin blocked even when sending valid CSRF token
  const foreignOrigin = await fetch(`${base}/api/auth/me`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      origin: 'https://evil-attacker.example',
      cookie: cookieHeader(jar),
      'x-csrf-token': rotatedCsrf,
    },
    body: JSON.stringify({ name: 'Evil' }),
  });
  assert.equal(foreignOrigin.status, 403);
  assert.equal((await foreignOrigin.json()).code, 'CSRF_ORIGIN_DENIED');

  // 5. Sandboxed 'null' Origin blocked
  const nullOrigin = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'null',
      cookie: cookieHeader(jar),
      'x-csrf-token': rotatedCsrf,
    },
    body: JSON.stringify({ email: DEFAULT_DEMO_USER_EMAIL, password: DEFAULT_DEMO_USER_PASSWORD }),
  });
  assert.equal(nullOrigin.status, 403);
  assert.equal((await nullOrigin.json()).code, 'CSRF_ORIGIN_DENIED');

  // 6. Foreign Referer without Origin blocked
  const foreignReferer = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      referer: 'https://evil-attacker.example/csrf.html',
      cookie: cookieHeader(jar),
      'x-csrf-token': rotatedCsrf,
    },
    body: '{}',
  });
  assert.equal(foreignReferer.status, 403);
  assert.equal((await foreignReferer.json()).code, 'CSRF_REFERER_DENIED');

  // 7. Sec-Fetch-Site: cross-site without trusted Origin -> blocked
  const fetchSite = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'sec-fetch-site': 'cross-site',
    },
    body: JSON.stringify({ email: DEFAULT_DEMO_USER_EMAIL, password: DEFAULT_DEMO_USER_PASSWORD }),
  });
  assert.equal(fetchSite.status, 403);

  // 8. Browser Origin attempting unauthenticated login POST without CSRF token -> blocked (prevents Login CSRF)
  const loginCsrf = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ email: DEFAULT_DEMO_USER_EMAIL, password: DEFAULT_DEMO_USER_PASSWORD }),
  });
  assert.equal(loginCsrf.status, 403);

  // 9. Browser <form> POST without custom header -> blocked
  const formCsrf = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: base,
      cookie: cookieHeader(jar),
    },
    body: 'x=1',
  });
  assert.equal(formCsrf.status, 403);

  // 10. X-Forwarded-Host spoofing does not bypass strict Origin validation
  const spoofHost = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://spoofed.example',
      'x-forwarded-host': 'spoofed.example',
      'x-forwarded-proto': 'https',
    },
    body: '{}',
  });
  assert.equal(spoofHost.status, 403);
});

test('Cross-origin Vercel + Render SameSite=None works with allowlisted Origin, and Bearer/public/webhook routes work safely', async () => {
  process.env.FRONTEND_URL = 'https://travex-ui.vercel.app';
  const jar = new Map();

  // Cross-site HTTPS CSRF fetch sets SameSite=None; Secure; HttpOnly cookie
  const csrfRes = await fetch(`${base}/api/auth/csrf`, {
    headers: {
      origin: 'https://travex-ui.vercel.app',
      'x-forwarded-host': 'travex-api.onrender.com',
      'x-forwarded-proto': 'https',
    },
  });
  assert.equal(csrfRes.status, 200);
  const csrfCookieRaw = csrfRes.headers.get('set-cookie') || '';
  assert.match(csrfCookieRaw, /HttpOnly/i);
  assert.match(csrfCookieRaw, /Secure/i);
  assert.match(csrfCookieRaw, /SameSite=None/i);
  extractCookies(csrfRes, jar);
  const csrf = (await csrfRes.json()).data.csrfToken;

  const crossLogin = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://travex-ui.vercel.app',
      'x-forwarded-host': 'travex-api.onrender.com',
      'x-forwarded-proto': 'https',
      cookie: cookieHeader(jar),
      'x-csrf-token': csrf,
    },
    body: JSON.stringify({ email: DEFAULT_DEMO_USER_EMAIL, password: DEFAULT_DEMO_USER_PASSWORD }),
  });
  assert.equal(crossLogin.status, 200);

  // Public stateless API endpoint without Origin & without cookies works for non-browser callers
  const publicSearch = await fetch(`${base}/api/discover/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prefs: {} }),
  });
  assert.equal(publicSearch.status, 200);

  // Bearer-only API call (no session cookie, no Origin) succeeds without CSRF header
  const { User } = require('../src/models');
  const jwt = require('jsonwebtoken');
  const u = await User.findOne({ email: DEFAULT_DEMO_USER_EMAIL }).lean();
  const bearer = jwt.sign({ id: u._id, tv: u.tokenVersion || 0 }, process.env.JWT_SECRET);
  const bearerRes = await fetch(`${base}/api/auth/comparison-history`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
    body: JSON.stringify({ slugs: ['manali-kasol-escape', 'spiti-overland-expedition'] }),
  });
  assert.equal(bearerRes.status, 201);

  // Webhook endpoint relies on X-Webhook-Secret, not CSRF cookies
  const badWebhook = await fetch(`${base}/api/webhooks/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messageId: 'msg-1', event: 'delivered' }),
  });
  assert.equal(badWebhook.status, 401);

  const validWebhook = await fetch(`${base}/api/webhooks/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-secret': process.env.EMAIL_WEBHOOK_SECRET },
    body: JSON.stringify({ messageId: 'nonexistent-msg', event: 'delivered' }),
  });
  assert.equal(validWebhook.status, 404, 'webhook passed CSRF middleware and enforced secret/lookup');
});
