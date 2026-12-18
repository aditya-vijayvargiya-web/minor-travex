const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-tx-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.EMBEDDED_REPLSET = 'true';
process.env.JWT_SECRET = 'tx-test-secret-0123456789abcdef01';

const { connectDB, disconnectDB, runInTransaction, getDbTopology, supportsTransactions } = require('../src/config/db');
const { User, Operator, TripPackage, TripDeparture, Booking, PaymentRecord, RefundRecord, TripGroup } = require('../src/models');
const { holdSeats } = require('../src/services/seats');
const { recordOfflinePayment } = require('../src/services/bookings');
const app = require('../src/app');

let server;
let base;
let orgUser;
let op;
let pkg;
let dep;

function makeClient() {
  const jar = new Map();
  let csrf = '';
  const updateCookies = (res) => {
    for (const c of (res.headers.getSetCookie?.() || [])) {
      const nv = c.split(';')[0];
      const eq = nv.indexOf('=');
      if (eq > 0) jar.set(nv.slice(0, eq).trim(), nv.slice(eq + 1).trim());
    }
    const h = res.headers.get('x-csrf-token');
    if (h) csrf = h;
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  async function req(method, p, body, extraHeaders = {}) {
    if (method !== 'GET' && !csrf) {
      updateCookies(await fetch(`${base}/api/auth/csrf`, { headers: { cookie: cookieHeader() } }));
    }
    const res = await fetch(`${base}${p}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        origin: 'http://localhost:5173',
        ...(cookieHeader() ? { cookie: cookieHeader() } : {}),
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...extraHeaders,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    updateCookies(res);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ...data };
  }
  return {
    get: (p) => req('GET', p),
    post: (p, b, h) => req('POST', p, b, h),
  };
}

before(async () => {
  await connectDB();
  orgUser = await User.create({ name: 'Tx Organiser', email: 'txorg@example.com', passwordHash: 'StrongPass#123', role: 'operator', emailVerified: true });
  await User.create({ name: 'Tx Traveller 1', email: 'txtrav1@example.com', passwordHash: 'StrongPass#123', role: 'traveler', emailVerified: true });
  await User.create({ name: 'Tx Traveller 2', email: 'txtrav2@example.com', passwordHash: 'StrongPass#123', role: 'traveler', emailVerified: true });
  op = await Operator.create({ owner: orgUser._id, businessName: 'ACID Travels', slug: 'acid-travels', status: 'approved', verifiedAt: new Date() });
  pkg = await TripPackage.create({
    operator: op._id,
    title: 'Transactional Ladakh',
    slug: 'transactional-ladakh',
    destination: 'Ladakh',
    region: 'Himalayas',
    startLocation: 'Delhi',
    categories: ['mountains'],
    durationDays: 5,
    basePrice: 12000,
    status: 'published',
    approvalStatus: 'approved',
  });
  const now = Date.now();
  dep = await TripDeparture.create({
    package: pkg._id,
    operator: op._id,
    startDate: new Date(now + 10 * 86400000),
    endDate: new Date(now + 15 * 86400000),
    price: 12000,
    totalCapacity: 4,
    seatsAvailable: 4,
    confirmedSeats: 0,
    status: 'open',
  });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Replica set topology enables ACID transactions and exposes safe health status', async () => {
  const topo = getDbTopology();
  assert.equal(topo.topology, 'replicaSet');
  assert.equal(topo.supportsTransactions, true);
  assert.equal(supportsTransactions(), true);

  const c = makeClient();
  const health = await c.get('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.dbTopology.topology, 'replicaSet');
  assert.equal(health.data.dbTopology.supportsTransactions, true);
});

test('Transaction aborts and rolls back seat holds atomically on mid-transaction failure', async () => {
  const beforeDep = await TripDeparture.findById(dep._id).lean();
  await assert.rejects(
    runInTransaction(async (session) => {
      assert.ok(session, 'Expected active MongoDB ClientSession inside replica set transaction');
      const held = await holdSeats(dep._id, 2, { session });
      assert.equal(held.seatsAvailable, beforeDep.seatsAvailable - 2);
      throw new Error('simulated_booking_write_failure');
    }),
    /simulated_booking_write_failure/
  );
  const afterDep = await TripDeparture.findById(dep._id).lean();
  assert.equal(afterDep.seatsAvailable, beforeDep.seatsAvailable);
});

test('Booking creation idempotency and concurrent race requests prevent overselling and duplicates', async () => {
  const c1 = makeClient();
  const c2 = makeClient();
  await c1.post('/api/auth/login', { email: 'txtrav1@example.com', password: 'StrongPass#123' });
  await c2.post('/api/auth/login', { email: 'txtrav2@example.com', password: 'StrongPass#123' });

  const bodyFor = (name, email) => ({
    departureId: String(dep._id),
    seats: 3,
    travelers: [
      { fullName: `${name} A`, age: 25, gender: 'other' },
      { fullName: `${name} B`, age: 26, gender: 'other' },
      { fullName: `${name} C`, age: 27, gender: 'other' },
    ],
    contact: { name, email, phone: '+91 98765 43210' },
  });

  // Concurrent requests for 3 seats each when capacity is 4: strictly one succeeds.
  const [r1, r2] = await Promise.all([
    c1.post('/api/bookings', bodyFor('User One', 'txtrav1@example.com'), { 'x-idempotency-key': 'bk-idem-001' }),
    c2.post('/api/bookings', bodyFor('User Two', 'txtrav2@example.com'), { 'x-idempotency-key': 'bk-idem-002' }),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 409]);

  const winnerClient = r1.status === 201 ? c1 : c2;
  const winnerRes = r1.status === 201 ? r1 : r2;
  const winnerKey = r1.status === 201 ? 'bk-idem-001' : 'bk-idem-002';
  const winnerEmail = r1.status === 201 ? 'txtrav1@example.com' : 'txtrav2@example.com';

  // Retrying with the exact same X-Idempotency-Key returns the existing booking without double-holding seats.
  const retry = await winnerClient.post('/api/bookings', bodyFor('Retry Winner', winnerEmail), { 'x-idempotency-key': winnerKey });
  assert.equal(retry.status, 200);
  assert.equal(retry.duplicate, true);
  assert.equal(String(retry.data._id), String(winnerRes.data._id));

  const freshDep = await TripDeparture.findById(dep._id).lean();
  assert.equal(freshDep.seatsAvailable, 1);

  // Confirm -> idempotent concurrent payment -> cancel -> atomic refund + seat restore.
  const orgClient = makeClient();
  await orgClient.post('/api/auth/login', { email: 'txorg@example.com', password: 'StrongPass#123' });

  const confirmed = await orgClient.post(`/api/operator/bookings/${winnerRes.data._id}/confirm`, { note: 'Seat locked' });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.status, 'confirmed');

  const depAfterConfirm = await TripDeparture.findById(dep._id).lean();
  assert.equal(depAfterConfirm.confirmedSeats, 3);
  assert.ok(await TripGroup.exists({ departure: dep._id }));

  const [p1, p2] = await Promise.all([
    recordOfflinePayment({
      bookingId: winnerRes.data._id,
      operatorId: op._id,
      userId: orgUser._id,
      amount: 10000,
      method: 'upi',
      idempotencyKey: 'pay-idem-tx-1',
    }),
    recordOfflinePayment({
      bookingId: winnerRes.data._id,
      operatorId: op._id,
      userId: orgUser._id,
      amount: 10000,
      method: 'upi',
      idempotencyKey: 'pay-idem-tx-1',
    }),
  ]);
  assert.equal(p1.duplicate || p2.duplicate, true);
  const payCount = await PaymentRecord.countDocuments({ booking: winnerRes.data._id });
  assert.equal(payCount, 1);
  const bPaid = await Booking.findById(winnerRes.data._id).lean();
  assert.equal(bPaid.amountPaid, 10000);

  const cancelled = await winnerClient.post(`/api/bookings/${winnerRes.data._id}/cancel`, { reason: 'Schedule change' });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.status, 'cancelled');
  assert.ok(cancelled.data.refund, 'Refund record must be atomically created inside cancellation transaction');
  assert.equal(cancelled.data.refund.amount, 10000);

  const depAfterCancel = await TripDeparture.findById(dep._id).lean();
  assert.equal(depAfterCancel.seatsAvailable, 4);
  assert.equal(depAfterCancel.confirmedSeats, 0);
  assert.equal(await RefundRecord.countDocuments({ booking: winnerRes.data._id }), 1);
});
