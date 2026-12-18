// Comprehensive regression, concurrency, security, and workflow tests for TraveX stabilization.
// Covers: pending booking expiry, atomic capacity edits, atomic payment recording & idempotency,
// offline refund accountability, MongoDB-backed rate limiting, logout-all & JWT tv enforcement,
// post-signup email verification, stored XSS URL/webhook guards, and admin moderation workflows.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const jwt = require('jsonwebtoken');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-stabilization-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'stabilization-test-secret-key-at-least-32-chars';
process.env.UPLOAD_DIR = tmp;
process.env.LOG_REQUESTS = 'false';
process.env.RATE_LIMIT = 'off';

const app = require('../src/app');
const { connectDB, disconnectDB } = require('../src/config/db');
const {
  seed,
  DEFAULT_DEMO_USER_EMAIL,
  DEFAULT_DEMO_USER_PASSWORD,
  DEFAULT_DEMO_ORGANIZER_EMAIL,
  DEFAULT_DEMO_ORGANIZER_PASSWORD,
} = require('../src/seedData');
const { bootstrapAdmin } = require('../src/bootstrapAdmin');
const { setEmailSender } = require('../src/services/email.service');
const {
  resolveHoldTtlMs,
  computeBookingExpiresAt,
  expireStaleBookings,
} = require('../src/services/bookings');
const { rateLimit } = require('../src/middleware/rateLimit');
const {
  User,
  Operator,
  TripPackage,
  TripDeparture,
  Booking,
  PaymentRecord,
  RefundRecord,
  Review,
  GroupMessage,
  TripGroup,
  SharedTrip,
  NotificationLog,
  TrustedContact,
  AuditLog,
  RateLimitBucket,
} = require('../src/models');

let server;
let base;

function client() {
  const cookies = new Map();
  let csrf = '';
  const call = async (method, urlPath, body, headers = {}) => {
    const cookieStr = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookieStr ? { cookie: cookieStr } : {}),
        ...(method !== 'GET' && csrf ? { 'x-csrf-token': csrf } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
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
    return { status: res.status, headers: res.headers, body: json, data: json.data };
  };
  return {
    get: (p, h) => call('GET', p, undefined, h),
    post: (p, b, h) => call('POST', p, b ?? {}, h),
    put: (p, b, h) => call('PUT', p, b ?? {}, h),
    del: (p, h) => call('DELETE', p, undefined, h),
    login: (email, password) => call('POST', '/api/auth/login', { email, password }),
  };
}

const contact = { name: 'Asha Mehta', email: 'asha@example.com', phone: '+91 98765 12345' };
const travelers = (n) => Array.from({ length: n }, (_, i) => ({ fullName: `Traveller ${i + 1}`, age: 27 }));

async function createTestTripAndDeparture({ capacity = 10, price = 5000 } = {}) {
  const orgUser = await User.findOne({ email: DEFAULT_DEMO_ORGANIZER_EMAIL }).lean();
  const op = await Operator.findOne({ owner: orgUser._id }).lean();
  const pkg = await TripPackage.create({
    operator: op._id,
    title: `Stabilization Trip ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    slug: `stab-trip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    destination: 'Manali',
    startLocation: 'Delhi',
    durationDays: 3,
    durationNights: 2,
    basePrice: price,
    coverImage: 'https://images.unsplash.com/photo-1626621341517-bbf3d9990a23',
    overview: 'Test trip overview for stabilization verification.',
    itinerary: [{ day: 1, title: 'Arrival' }],
    inclusions: ['Stay'],
    cancellationPolicy: 'Full refund 7 days prior.',
    status: 'published',
    approvalStatus: 'approved',
  });
  const startDate = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
  const endDate = new Date(Date.now() + 23 * 24 * 60 * 60 * 1000);
  const dep = await TripDeparture.create({
    package: pkg._id,
    operator: op._id,
    startDate,
    endDate,
    price,
    totalCapacity: capacity,
    seatsAvailable: capacity,
    status: 'open',
  });
  return { op, pkg, dep };
}

before(async () => {
  await connectDB();
  await seed();
  await bootstrapAdmin({ email: 'stab-admin@travex.test', password: 'StabAdminPassword#2026', name: 'Stab Admin' });
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  setEmailSender(null);
  server?.close();
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Expiry utilities respect BOOKING_HOLD_TTL_HOURS and clamp to departure startDate', () => {
  assert.equal(resolveHoldTtlMs({ BOOKING_HOLD_TTL_HOURS: '0.25' }), 15 * 60 * 1000);
  assert.equal(resolveHoldTtlMs({ BOOKING_HOLD_TTL_HOURS: '24' }), 24 * 60 * 60 * 1000);
  assert.equal(resolveHoldTtlMs({}), 48 * 60 * 60 * 1000);

  const now = new Date('2026-12-01T10:00:00Z');
  const soonStart = new Date('2026-12-01T12:00:00Z');
  const farStart = new Date('2026-12-20T10:00:00Z');
  assert.equal(computeBookingExpiresAt(soonStart, now, {}).getTime(), soonStart.getTime());
  assert.equal(computeBookingExpiresAt(farStart, now, { BOOKING_HOLD_TTL_HOURS: '48' }).getTime(), now.getTime() + 48 * 3600 * 1000);
});

test('Pending booking expiry is idempotent, releases seats once, blocks confirmation, and allows rebooking', async () => {
  const { dep } = await createTestTripAndDeparture({ capacity: 8, price: 4000 });
  const trav = client();
  const org = client();
  assert.equal((await trav.login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD)).status, 200);
  assert.equal((await org.login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD)).status, 200);

  // Create a booking request holding 3 seats (8 -> 5)
  const created = await trav.post('/api/bookings', {
    departureId: String(dep._id),
    seats: 3,
    contact,
    travelers: travelers(3),
  });
  assert.equal(created.status, 201);
  assert.ok(created.data.expiresAt, 'booking has an expiry timestamp');
  assert.equal((await TripDeparture.findById(dep._id).lean()).seatsAvailable, 5);

  // Simulate expiry elapsed and run concurrent expiry sweeps
  await Booking.updateOne({ _id: created.data._id }, { $set: { expiresAt: new Date(Date.now() - 5000) } });
  const sweepResults = await Promise.all([
    expireStaleBookings({ departureId: dep._id }),
    expireStaleBookings({ departureId: dep._id }),
    expireStaleBookings({ departureId: dep._id }),
  ]);
  const totalExpired = sweepResults.reduce((s, n) => s + n, 0);
  assert.equal(totalExpired, 1, 'concurrent expiry sweeps transition the booking exactly once');

  const expiredDoc = await Booking.findById(created.data._id).lean();
  assert.equal(expiredDoc.status, 'expired');
  assert.equal((await TripDeparture.findById(dep._id).lean()).seatsAvailable, 8, 'all 3 seats released exactly once');

  // Confirming an expired booking fails with 409
  const confirmExpired = await org.post(`/api/operator/bookings/${created.data._id}/confirm`);
  assert.equal(confirmExpired.status, 409);
  assert.match(confirmExpired.body.message, /expired/i);

  // Traveller can submit a fresh booking for the same departure once the previous request expired
  const rebook = await trav.post('/api/bookings', {
    departureId: String(dep._id),
    seats: 2,
    contact,
    travelers: travelers(2),
  });
  assert.equal(rebook.status, 201);
  assert.equal((await TripDeparture.findById(dep._id).lean()).seatsAvailable, 6);
});

test('Departure capacity updates preserve Available = Total - ActiveReserved even concurrently with bookings', async () => {
  const { dep } = await createTestTripAndDeparture({ capacity: 10, price: 3000 });
  const org = client();
  assert.equal((await org.login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD)).status, 200);

  const travClients = await Promise.all(
    [1, 2, 3].map(async (n) => {
      const c = client();
      const email = `cap-race-${n}-${Date.now()}@example.com`;
      await c.post('/api/auth/register', { name: `Cap User ${n}`, email, password: 'Password123' });
      return c;
    })
  );

  // Run 3 concurrent 2-seat booking requests alongside a capacity increase (10 -> 14)
  await Promise.all([
    ...travClients.map((c) => c.post('/api/bookings', { departureId: String(dep._id), seats: 2, contact, travelers: travelers(2) })),
    org.put(`/api/operator/departures/${dep._id}`, { totalCapacity: 14 }),
  ]);

  const finalDep = await TripDeparture.findById(dep._id).lean();
  const activeAgg = await Booking.aggregate([
    { $match: { departure: dep._id, status: { $in: ['requested', 'confirmed'] } } },
    { $group: { _id: null, seats: { $sum: '$seats' } } },
  ]);
  const activeSeats = activeAgg[0]?.seats || 0;
  assert.equal(finalDep.totalCapacity, 14);
  assert.equal(finalDep.seatsAvailable, finalDep.totalCapacity - activeSeats, 'invariant holds under concurrent booking + capacity update');
});

test('Payment recording is atomic, idempotent, and refund accountability works for reject and cancel', async () => {
  const { dep } = await createTestTripAndDeparture({ capacity: 10, price: 2500 });
  const trav = client();
  const org = client();
  assert.equal((await trav.login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD)).status, 200);
  assert.equal((await org.login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD)).status, 200);

  const bRes = await trav.post('/api/bookings', { departureId: String(dep._id), seats: 2, contact, travelers: travelers(2) });
  assert.equal(bRes.status, 201);
  const bookingId = bRes.data._id; // totalAmount = 5000
  assert.equal((await org.post(`/api/operator/bookings/${bookingId}/confirm`)).status, 200);

  // Idempotent payment submission with identical idempotencyKey creates only 1 PaymentRecord
  const idem = await Promise.all([
    org.post(`/api/operator/bookings/${bookingId}/payments`, { amount: 2000, method: 'upi', externalReference: 'UTR-1', idempotencyKey: 'same-key-1' }),
    org.post(`/api/operator/bookings/${bookingId}/payments`, { amount: 2000, method: 'upi', externalReference: 'UTR-1', idempotencyKey: 'same-key-1' }),
  ]);
  assert.deepEqual(idem.map((r) => r.status).sort(), [200, 201]);
  assert.equal(await PaymentRecord.countDocuments({ booking: bookingId }), 1);

  // Concurrent payments of 3000 each when only 3000 remains: only ONE may succeed
  const race = await Promise.all([
    org.post(`/api/operator/bookings/${bookingId}/payments`, { amount: 3000, method: 'cash', idempotencyKey: 'race-k1' }),
    org.post(`/api/operator/bookings/${bookingId}/payments`, { amount: 3000, method: 'cash', idempotencyKey: 'race-k2' }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 400]);
  const totalPaid = (await PaymentRecord.find({ booking: bookingId }).lean()).reduce((s, p) => s + p.amount, 0);
  assert.equal(totalPaid, 5000, 'never exceeds booking totalAmount');

  // Rejecting a confirmed paid booking preserves PaymentRecords and creates a RefundRecord ('requested')
  const rej = await org.post(`/api/operator/bookings/${bookingId}/reject`, { note: 'Weather cancellation' });
  assert.equal(rej.status, 200);
  assert.equal(rej.data.status, 'rejected');
  assert.equal(await PaymentRecord.countDocuments({ booking: bookingId }), 2, 'original payment records preserved');

  const refund = await RefundRecord.findOne({ booking: bookingId }).lean();
  assert.ok(refund, 'refund record created');
  assert.equal(refund.status, 'requested');
  assert.equal(refund.amount, 5000);

  // Acknowledge offline refund once; second attempt returns 409
  const ack = await org.post(`/api/operator/bookings/${bookingId}/refunds/${refund._id}/acknowledge`, {
    method: 'upi',
    externalReference: 'REFUND-UTR-99',
    note: 'Returned via UPI',
  });
  assert.equal(ack.status, 200);
  assert.equal(ack.data.status, 'acknowledged_offline');
  assert.equal((await org.post(`/api/operator/bookings/${bookingId}/refunds/${refund._id}/acknowledge`, { method: 'upi' })).status, 409);

  // Traveller cancelling a confirmed paid booking also creates a refund request
  const b2 = await trav.post('/api/bookings', { departureId: String(dep._id), seats: 1, contact, travelers: travelers(1) });
  await org.post(`/api/operator/bookings/${b2.data._id}/confirm`);
  await org.post(`/api/operator/bookings/${b2.data._id}/payments`, { amount: 1500, method: 'upi' });
  const canc = await trav.post(`/api/bookings/${b2.data._id}/cancel`, { reason: 'Schedule change' });
  assert.equal(canc.status, 200);
  const refund2 = await RefundRecord.findOne({ booking: b2.data._id }).lean();
  assert.ok(refund2 && refund2.status === 'requested' && refund2.amount === 1500);
});

test('Auth hardening: logout-all, missing tv claim rejection, and post-signup email verification', async () => {
  const email = `verify-later-${Date.now()}@example.com`;
  const c1 = client();
  const c2 = client();
  assert.equal((await c1.post('/api/auth/register', { name: 'Verify Later', email, password: 'Password123' })).status, 201);
  assert.equal((await c2.login(email, 'Password123')).status, 200);
  assert.equal((await c1.get('/api/auth/me')).data.emailVerified, false);

  // Post-signup email verification via OTP
  let capturedOtp = '';
  setEmailSender(async (mail) => {
    capturedOtp = mail.text.match(/\b(\d{6})\b/)?.[1] || '';
    return { ok: true, status: 'SENT', provider: 'smtp', messageId: 'verify-1' };
  });
  assert.equal((await c1.post('/api/auth/verify-email/request-otp')).status, 200);
  assert.ok(capturedOtp, 'OTP emailed');
  const verified = await c1.post('/api/auth/verify-email/confirm', { otp: capturedOtp });
  assert.equal(verified.status, 200);
  assert.equal(verified.data.emailVerified, true);

  // Sign out all devices revokes c2 immediately
  assert.equal((await c1.post('/api/auth/logout-all')).status, 200);
  assert.equal((await c2.get('/api/auth/dashboard')).status, 401, 'c2 token invalidated by tokenVersion increment');

  // A forged/legacy JWT omitting `tv` must be rejected once tokenVersion > 0
  const userDoc = await User.findOne({ email }).lean();
  const tokenNoTv = jwt.sign({ id: userDoc._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const resNoTv = await fetch(`${base}/api/auth/dashboard`, { headers: { authorization: `Bearer ${tokenNoTv}` } });
  assert.equal(resNoTv.status, 401);
});

test('MongoDB-backed rate limiter persists counts across separate limiter instances', async () => {
  const prev = process.env.RATE_LIMIT;
  delete process.env.RATE_LIMIT;
  try {
    await RateLimitBucket.deleteMany({ key: /^rl-test:/ });
    const l1 = rateLimit({ windowMs: 60000, max: 2, name: 'rl-test', key: () => 'shared-user', store: 'mongo' });
    const l2 = rateLimit({ windowMs: 60000, max: 2, name: 'rl-test', key: () => 'shared-user', store: 'mongo' });

    const invoke = (limiter) => new Promise((resolve) => {
      const headers = {};
      const res = {
        set: (k, v) => { headers[k] = v; },
        status: (code) => ({ json: (body) => resolve({ status: code, headers, body }) }),
      };
      limiter({ ip: '127.0.0.1' }, res, () => resolve({ status: 200, headers }));
    });

    assert.equal((await invoke(l1)).status, 200);
    assert.equal((await invoke(l2)).status, 200);
    const blocked = await invoke(l1);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'RATE_LIMITED');
  } finally {
    process.env.RATE_LIMIT = prev;
  }
});

test('Security fixes: URL XSS guards, rejected package publish block, and webhook sentinel/monotonic protection', async () => {
  const org = client();
  assert.equal((await org.login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD)).status, 200);

  assert.equal((await org.post('/api/operator/verification', { registrationType: 'gst', registrationNumber: '22AAAAA0000A1Z5', documentUrl: 'javascript:alert(1)' })).status, 400);
  assert.equal((await org.put('/api/operator/profile', { website: 'javascript:alert(1)' })).status, 400);
  assert.equal((await org.put('/api/operator/profile', { logoUrl: 'data:text/html,<script>alert(1)</script>' })).status, 400);
  assert.equal((await org.post('/api/operator/packages', { title: 'XSS Cover Test', coverImage: 'javascript:alert(1)' })).status, 400);

  // Rejected package cannot be re-published directly without admin approval
  const admin = client();
  assert.equal((await admin.login('stab-admin@travex.test', 'StabAdminPassword#2026')).status, 200);
  const { pkg } = await createTestTripAndDeparture();
  assert.equal((await admin.post(`/api/admin/packages/${pkg._id}/reject`, { note: 'Needs itinerary fix' })).status, 200);
  assert.equal((await org.post(`/api/operator/packages/${pkg._id}/publish`)).status, 403);
  assert.equal((await org.put(`/api/operator/packages/${pkg._id}`, { summary: 'Updated summary' })).data.approvalStatus, 'pending');

  // Webhook sentinel secret is rejected in production and DELIVERED is monotonic
  const trav = client();
  await trav.login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD);
  const contactDoc = await TrustedContact.create({ user: (await User.findOne({ email: DEFAULT_DEMO_USER_EMAIL }))._id, name: 'Web Hook', email: 'wh@example.com' });
  const shareDoc = await SharedTrip.create({
    user: contactDoc.user,
    trip: pkg._id,
    contact: contactDoc._id,
    contactSnapshot: { name: 'Web Hook', email: 'wh@example.com' },
    tripSnapshot: { slug: pkg.slug, title: pkg.title },
    status: 'SENT',
  });
  const logDoc = await NotificationLog.create({
    sharedTrip: shareDoc._id,
    user: contactDoc.user,
    channel: 'email',
    provider: 'smtp',
    recipient: 'wh@example.com',
    status: 'SENT',
    providerMessageId: 'mono-msg-1',
  });

  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.EMAIL_WEBHOOK_SECRET;
  process.env.NODE_ENV = 'production';
  process.env.EMAIL_WEBHOOK_SECRET = 'NOT_REQUIRED';
  try {
    const sentinelAttempt = await client().post('/api/webhooks/email', { messageId: 'mono-msg-1', event: 'delivered' }, { 'x-webhook-secret': 'NOT_REQUIRED' });
    assert.equal(sentinelAttempt.status, 401, 'sentinel secret must not pass in production');
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevSecret === undefined) delete process.env.EMAIL_WEBHOOK_SECRET;
    else process.env.EMAIL_WEBHOOK_SECRET = prevSecret;
  }

  assert.equal((await client().post('/api/webhooks/email', { messageId: 'mono-msg-1', event: 'delivered' })).status, 200);
  assert.equal((await client().post('/api/webhooks/email', { messageId: 'mono-msg-1', event: 'bounced' })).status, 200);
  assert.equal((await SharedTrip.findById(shareDoc._id).lean()).status, 'DELIVERED', 'out-of-order bounce does not downgrade DELIVERED');
  assert.equal((await NotificationLog.findById(logDoc._id).lean()).webhookEvents.length, 2);
});

test('Admin moderation: reviews hide/restore, booking intervention, message moderation, place coord validation & locations config', async () => {
  const admin = client();
  const trav = client();
  const org = client();
  assert.equal((await admin.login('stab-admin@travex.test', 'StabAdminPassword#2026')).status, 200);
  assert.equal((await trav.login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD)).status, 200);
  assert.equal((await org.login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD)).status, 200);

  const { op, pkg, dep } = await createTestTripAndDeparture({ capacity: 6, price: 2000 });
  const travUser = await User.findOne({ email: DEFAULT_DEMO_USER_EMAIL }).lean();

  const bRes = await trav.post('/api/bookings', { departureId: String(dep._id), seats: 2, contact, travelers: travelers(2) });
  await org.post(`/api/operator/bookings/${bRes.data._id}/confirm`);
  await org.post(`/api/operator/bookings/${bRes.data._id}/payments`, { amount: 1000, method: 'upi' });

  // Review moderation
  const rev = await Review.create({ package: pkg._id, operator: op._id, booking: bRes.data._id, user: travUser._id, rating: 5, comment: 'Spam link inside' });
  assert.equal((await trav.get('/api/admin/reviews')).status, 403, 'traveller cannot access admin reviews');
  assert.equal((await admin.post(`/api/admin/reviews/${rev._id}/hide`, { reason: 'Spam policy' })).status, 200);
  assert.equal((await client().get(`/api/trips/${pkg.slug}`)).data.reviews.count, 0);
  assert.equal((await admin.post(`/api/admin/reviews/${rev._id}/restore`)).status, 200);
  assert.equal((await client().get(`/api/trips/${pkg.slug}`)).data.reviews.count, 1);

  // Admin booking detail + intervention cancel creates refund & audit log
  const bDetail = await admin.get(`/api/admin/bookings/${bRes.data._id}`);
  assert.equal(bDetail.status, 200);
  assert.equal(bDetail.data.payments.length, 1);
  const adminCanc = await admin.post(`/api/admin/bookings/${bRes.data._id}/cancel`, { reason: 'Dispute resolved for traveller' });
  assert.equal(adminCanc.status, 200);
  assert.equal((await TripDeparture.findById(dep._id).lean()).seatsAvailable, 6);
  assert.equal((await RefundRecord.findOne({ booking: bRes.data._id }).lean()).status, 'requested');
  assert.ok((await AuditLog.countDocuments({ action: 'admin.booking_cancel', targetId: bRes.data._id })) >= 1);

  // Message report resolution & moderation
  const grp = (await TripGroup.findOne({ departure: dep._id })) || (await TripGroup.create({ departure: dep._id, package: pkg._id, operator: op._id }));
  const msg = await GroupMessage.create({ group: grp._id, departure: dep._id, author: travUser._id, authorRole: 'traveller', body: 'Bad message' });
  assert.equal((await admin.post(`/api/admin/messages/${msg._id}/hide`, { reason: 'Abusive text' })).status, 200);
  assert.equal((await GroupMessage.findById(msg._id).lean()).hidden, true);
  assert.equal((await admin.post(`/api/admin/messages/${msg._id}/restore`)).status, 200);
  assert.equal((await GroupMessage.findById(msg._id).lean()).hidden, false);

  // Place update coordinate validation + honest locations/config
  const p = await admin.post('/api/admin/places', { name: 'Coord Test', kind: 'destination', state: 'Goa', coordinates: { lat: 15.29, lng: 74.12 } });
  assert.equal((await admin.put(`/api/admin/places/${p.data._id}`, { coordinates: { lat: 999, lng: 74.12 } })).status, 400);
  assert.equal((await admin.put(`/api/admin/places/${p.data._id}`, { coordinates: { lat: 15.49, lng: 73.82 } })).status, 200);
  assert.equal((await admin.del(`/api/admin/places/${p.data._id}`)).status, 200);

  const prevMap = process.env.MAP_PROVIDER;
  process.env.MAP_PROVIDER = 'google';
  try {
    const cfg = await client().get('/api/locations/config');
    assert.equal(cfg.data.provider, 'leaflet', 'reports actual implemented frontend renderer');
    assert.equal(cfg.data.requestedProvider, 'google');
  } finally {
    if (prevMap === undefined) delete process.env.MAP_PROVIDER;
    else process.env.MAP_PROVIDER = prevMap;
  }
});
