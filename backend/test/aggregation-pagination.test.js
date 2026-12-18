const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-agg-page-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'agg-page-test-secret-0123456789abcdef';

const { connectDB, disconnectDB } = require('../src/config/db');
const { User, Operator, TripPackage, TripDeparture, Review, Booking } = require('../src/models');
const app = require('../src/app');

let server;
let base;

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
  return {
    async post(p, body) {
      if (!csrf) updateCookies(await fetch(`${base}/api/auth/csrf`, { headers: { cookie: cookieHeader() } }));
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
      const res = await fetch(`${base}${p}`, { headers: cookieHeader() ? { cookie: cookieHeader() } : {} });
      updateCookies(res);
      const text = await res.text();
      let parsed = {};
      try { parsed = JSON.parse(text); } catch { parsed = { text }; }
      return { status: res.status, headers: res.headers, ...parsed };
    },
  };
}

let depList = [];

before(async () => {
  await connectDB();
  await User.create({ name: 'Agg Admin', email: 'aggadmin@example.com', passwordHash: 'StrongPass#123', role: 'admin', emailVerified: true });
  const orgUser = await User.create({ name: 'Agg Org', email: 'aggorg@example.com', passwordHash: 'StrongPass#123', role: 'operator', emailVerified: true });
  const travUser = await User.create({ name: 'Agg Trav', email: 'aggtrav@example.com', passwordHash: 'StrongPass#123', role: 'traveler', emailVerified: true });
  const op = await Operator.create({ owner: orgUser._id, businessName: 'Scale Travels', slug: 'scale-travels', status: 'approved', verifiedAt: new Date() });

  // Insert 560 packages (> legacy 500 cap!) + 560 departures + 40 reviews + 45 bookings
  const pkgs = [];
  for (let i = 0; i < 560; i += 1) {
    pkgs.push({
      operator: op._id,
      title: `Route Package ${String(i).padStart(3, '0')}`,
      slug: `route-package-${i}`,
      destination: i % 2 === 0 ? 'Manali' : 'Ladakh',
      region: 'Himalayas',
      startLocation: 'Delhi',
      categories: [i % 2 === 0 ? 'adventure' : 'mountains'],
      durationDays: 3 + (i % 6),
      basePrice: i < 520 ? 22000 : 4500, // Note cheapest items live beyond the 500th record!
      status: 'published',
      approvalStatus: 'approved',
    });
  }
  const insertedPkgs = await TripPackage.insertMany(pkgs);
  const now = Date.now();
  const deps = insertedPkgs.map((p, i) => ({
    package: p._id,
    operator: op._id,
    startDate: new Date(now + (10 + (i % 30)) * 86400000),
    endDate: new Date(now + (15 + (i % 30)) * 86400000),
    price: i < 520 ? 22000 + (i % 10) * 500 : 4500 + (i % 5) * 100,
    totalCapacity: 15,
    seatsAvailable: i % 3 === 0 ? 10 : 3,
    status: 'open',
  }));
  depList = await TripDeparture.insertMany(deps);

  const bDocs = [];
  for (let i = 0; i < 45; i += 1) {
    const dep = depList[i];
    bDocs.push({
      reference: `TVX-AG${String(i).padStart(4, '0')}`,
      user: travUser._id,
      operator: op._id,
      package: dep.package,
      departure: dep._id,
      seats: 2,
      pricePerSeat: dep.price,
      totalAmount: dep.price * 2,
      status: i % 2 === 0 ? 'confirmed' : 'requested',
      contact: { name: `Guest ${i}`, email: `g${i}@example.com`, phone: '+91 98765 43210' },
      travelers: [{ fullName: `Guest ${i}`, age: 27, gender: 'other' }],
      createdAt: new Date(now - i * 60000),
    });
  }
  const insertedBookings = await Booking.insertMany(bDocs);

  await Review.insertMany([
    { package: insertedPkgs[550]._id, operator: op._id, booking: insertedBookings[0]._id, user: travUser._id, rating: 5, comment: 'Excellent mountain trip' },
  ]);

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

test('Aggregation pipeline handles >500 packages without truncation and supports cursor pagination across sort modes', async () => {
  const c = makeClient();

  // Items 520..559 (40 packages) have prices 4500..4900; legacy limit(500) would have missed all 40!
  const cheap = await c.get('/api/trips?maxPrice=5000&sort=price_asc&limit=25');
  assert.equal(cheap.status, 200);
  assert.equal(cheap.data.total, 40);
  assert.equal(cheap.data.items.length, 25);
  assert.equal(cheap.data.hasMore, true);
  assert.ok(cheap.data.nextCursor);

  const cheapPage2 = await c.get(`/api/trips?maxPrice=5000&sort=price_asc&limit=25&cursor=${encodeURIComponent(cheap.data.nextCursor)}`);
  assert.equal(cheapPage2.status, 200);
  assert.equal(cheapPage2.data.items.length, 15);
  assert.equal(cheapPage2.data.hasMore, false);
  const allSlugs = new Set([...cheap.data.items, ...cheapPage2.data.items].map((i) => i.slug));
  assert.equal(allSlugs.size, 40, 'keyset cursor pagination must cover all 40 items without duplicates or gaps');

  // Top rating sort works cleanly with database aggregation
  const rated = await c.get('/api/trips?sort=rating_desc&limit=5');
  assert.equal(rated.status, 200);
  assert.equal(rated.data.items[0].slug, 'route-package-550');
  assert.equal(rated.data.items[0].rating.average, 5);

  // Reject malformed or sort-mismatched cursors cleanly
  assert.equal((await c.get('/api/trips?sort=price_desc&cursor=invalid_cursor!')).status, 400);
  assert.equal((await c.get(`/api/trips?sort=price_desc&cursor=${encodeURIComponent(cheap.data.nextCursor)}`)).status, 400);
});

test('Admin/operator cursor pagination and streaming CSV export preserve records cleanly without truncation', async () => {
  const admin = makeClient();
  assert.equal((await admin.post('/api/auth/login', { identifier: 'aggadmin@example.com', password: 'StrongPass#123' })).status, 200);

  const p1 = await admin.get('/api/admin/bookings?limit=20');
  assert.equal(p1.status, 200);
  assert.equal(p1.data.length, 20);
  assert.equal(p1.pagination.total, 45);
  assert.equal(p1.pagination.hasMore, true);

  const p2 = await admin.get(`/api/admin/bookings?limit=20&cursor=${encodeURIComponent(p1.pagination.nextCursor)}`);
  assert.equal(p2.data.length, 20);
  const p3 = await admin.get(`/api/admin/bookings?limit=20&cursor=${encodeURIComponent(p2.pagination.nextCursor)}`);
  assert.equal(p3.data.length, 5);
  assert.equal(p3.pagination.hasMore, false);

  const seenRefs = new Set([...p1.data, ...p2.data, ...p3.data].map((b) => b.reference));
  assert.equal(seenRefs.size, 45);

  const org = makeClient();
  assert.equal((await org.post('/api/auth/login', { identifier: 'aggorg@example.com', password: 'StrongPass#123' })).status, 200);

  const opPage = await org.get('/api/operator/bookings?limit=30');
  assert.equal(opPage.status, 200);
  assert.equal(opPage.data.length, 30);
  assert.equal(opPage.pagination.hasMore, true);

  const csvRes = await org.get('/api/operator/bookings/export.csv');
  assert.equal(csvRes.status, 200);
  const lines = csvRes.text.trim().split('\n');
  assert.equal(lines.length, 46, 'header + all 45 traveller rows exported via streaming cursor');
});
