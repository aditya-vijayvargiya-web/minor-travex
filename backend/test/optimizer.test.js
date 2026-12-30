/* Unit and API integration tests for TraveX automated optimization system:
   data hygiene/deduplication, availability ranking, 409 booking alternatives,
   deterministic trip date/price optimization, in-flight cache coalescing, and RBAC. */
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-optimizer-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-optimizer-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');

const { connectDB, disconnectDB } = require('../src/config/db');
const {
  seed,
  DEFAULT_DEMO_USER_EMAIL,
  DEFAULT_DEMO_USER_PASSWORD,
  DEFAULT_DEMO_ORGANIZER_EMAIL,
  DEFAULT_DEMO_ORGANIZER_PASSWORD,
} = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { User, Operator, TripPackage, TripDeparture } = require('../src/models');
const {
  dedupeStringsCaseInsensitive,
  dedupeIds,
  dedupeWaypoints,
  normalizeItineraryDays,
  detectOverlappingDepartures,
  runSystemDataHygieneAudit,
} = require('../src/services/optimizer/dataHygieneService');
const {
  analyzePackageDepartures,
  findBookingAlternatives,
  analyzeOperatorPackageOptimization,
} = require('../src/services/optimizer/availabilityOptimizer');
const { optimizeTripPlan } = require('../src/services/optimizer/tripOptimizer');
const { calculateTripBudget } = require('../src/services/planner/budgetService');
const { cachedFetch, clearMemoryCache } = require('../src/services/providers/cache');
const { addDaysIso, dayOfWeekIso, todayIsoInTz } = require('../src/utils/dateValidation');
const app = require('../src/app');

function nextFutureFridayIso() {
  const today = todayIsoInTz();
  const delta = (5 - dayOfWeekIso(today) + 7) % 7 || 7;
  return addDaysIso(today, delta);
}

let server;
let base;
const origFetch = global.fetch;

function makeClient() {
  const cookies = new Map();
  let csrf = '';
  const call = async (method, url, body) => {
    const cookieStr = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await origFetch(base + url, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(cookieStr ? { cookie: cookieStr } : {}),
        ...(method !== 'GET' && csrf ? { 'x-csrf-token': csrf } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const raw of res.headers.getSetCookie?.() || []) {
      const [pair] = raw.split(';');
      const i = pair.indexOf('=');
      if (i > 0) cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    const hdr = res.headers.get('x-csrf-token');
    if (hdr) csrf = hdr;
    const json = await res.json().catch(() => null);
    return { status: res.status, headers: res.headers, body: json, data: json?.data };
  };
  return {
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b),
    put: (u, b) => call('PUT', u, b),
    login: (email, password) => call('POST', '/api/auth/login', { email, password }),
  };
}

function installMocks() {
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:')) return origFetch(url, opts);
    if (u.includes('nominatim.openstreetmap.org/search')) {
      const q = new URL(u).searchParams.get('q') || '';
      const map = {
        indore: { lat: 22.7196, lng: 75.8577, state: 'Madhya Pradesh' },
        manali: { lat: 32.2432, lng: 77.1892, state: 'Himachal Pradesh' },
        jaipur: { lat: 26.9124, lng: 75.7873, state: 'Rajasthan' },
        goa: { lat: 15.2993, lng: 74.124, state: 'Goa' },
      };
      const hit = Object.entries(map).find(([k]) => q.toLowerCase().includes(k))?.[1] || { lat: 22.72, lng: 75.86, state: 'India' };
      return new Response(JSON.stringify([{
        name: q,
        display_name: `${q}, ${hit.state}, India`,
        lat: String(hit.lat),
        lon: String(hit.lng),
        type: 'city',
        address: { city: q, state: hit.state, country: 'India', country_code: 'in' },
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('router.project-osrm.org/route')) {
      return new Response(JSON.stringify({
        code: 'Ok',
        routes: [{ distance: 950000, duration: 54000, legs: [{ summary: 'NH' }], geometry: { coordinates: [[75.85, 22.71], [77.18, 32.24]] } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('overpass-api.de')) {
      return new Response(JSON.stringify({ elements: [{ type: 'node', id: 1, lat: 32.24, lon: 77.18, tags: { name: 'Mall Road', tourism: 'attraction' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('en.wikipedia.org')) {
      return new Response(JSON.stringify({ query: { search: [{ title: 'Manali' }] }, title: 'Manali', extract: 'Hill station' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('api.open-meteo.com')) {
      return new Response(JSON.stringify({ timezone: 'Asia/Kolkata', current: { temperature_2m: 18, relative_humidity_2m: 45, weather_code: 1, wind_speed_10m: 8 }, daily: { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return origFetch(url, opts);
  };
}

before(async () => {
  await connectDB();
  await runFoundation();
  await seed();
  await User.findOneAndUpdate(
    { email: 'admin-opt@travex.demo' },
    {
      $setOnInsert: {
        name: 'Admin Optimizer',
        email: 'admin-opt@travex.demo',
        passwordHash: await bcrypt.hash('AdminPass#2026', 10),
        role: 'admin',
        status: 'active',
        emailVerified: true,
      },
    },
    { upsert: true, new: true },
  );
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => {
  global.fetch = origFetch;
  clearMemoryCache();
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('data hygiene helpers deduplicate strings, ids, waypoints, itinerary days, and detect overlaps', () => {
  const s = dedupeStringsCaseInsensitive(['  Hotel Stay ', 'hotel stay', '', 'Meals', 'MEALS']);
  assert.deepEqual(s.items, ['Hotel Stay', 'Meals']);
  assert.equal(s.removed, 3);

  const ids = dedupeIds(['a', ' b ', 'a', '', 'c']);
  assert.deepEqual(ids.items, ['a', 'b', 'c']);
  assert.equal(ids.removed, 2);

  const wps = dedupeWaypoints(['Indore', 'Jaipur', ' jaipur ', 'Manali', 'Shimla'], { originName: 'Indore', destName: 'Manali' });
  assert.deepEqual(wps.items, ['Jaipur', 'Shimla']);
  assert.equal(wps.removed, 3);

  const days = normalizeItineraryDays([
    { title: '  Arrival  ', description: 'Check in', meals: ' Dinner ' },
    { title: '   ', description: 'Empty' },
    { title: 'Sightseeing', stay: ' Hotel ' },
  ]);
  assert.equal(days.items.length, 2);
  assert.equal(days.removed, 1);
  assert.equal(days.items[0].day, 1);
  assert.equal(days.items[0].title, 'Arrival');
  assert.equal(days.items[1].day, 2);

  const ov = detectOverlappingDepartures([
    { _id: '1', status: 'open', startDate: '2027-01-10', endDate: '2027-01-14', price: 9000 },
    { _id: '2', status: 'open', startDate: '2027-01-12', endDate: '2027-01-16', price: 9500 },
    { _id: '3', status: 'open', startDate: '2027-01-10', endDate: '2027-01-14', price: 9200 },
    { _id: '4', status: 'cancelled', startDate: '2027-01-10', endDate: '2027-01-14', price: 8000 },
  ]);
  assert.ok(ov.some((o) => o.type === 'duplicate_dates'));
  assert.ok(ov.some((o) => o.type === 'overlapping_dates'));
  assert.ok(!ov.some((o) => o.firstId === '4' || o.secondId === '4'));
});

test('availability optimizer ranks cheapest open departure, flags closing soon/low seats, and reports operator insights', () => {
  const now = new Date('2026-12-19T06:00:00Z');
  const deps = [
    {
      _id: 'd-sold',
      status: 'open',
      availability: 'sold_out',
      startDate: '2026-12-25T00:00:00Z',
      endDate: '2026-12-28T00:00:00Z',
      price: 7000,
      seatsAvailable: 0,
      totalCapacity: 12,
    },
    {
      _id: 'd-soon-high',
      status: 'open',
      availability: 'available',
      startDate: '2026-12-22T00:00:00Z',
      endDate: '2026-12-25T00:00:00Z',
      bookingDeadline: '2026-12-21T00:00:00Z',
      price: 12000,
      seatsAvailable: 2,
      totalCapacity: 12,
    },
    {
      _id: 'd-cheap',
      status: 'open',
      availability: 'available',
      startDate: '2027-01-11T00:00:00Z',
      endDate: '2027-01-14T00:00:00Z',
      price: 9500,
      seatsAvailable: 8,
      totalCapacity: 12,
    },
  ];

  const report = analyzePackageDepartures(deps, { requestedSeats: 2, now });
  assert.equal(report.openCount, 2);
  assert.equal(report.soldOutCount, 1);
  assert.equal(report.closingSoonCount, 1);
  assert.equal(report.lowSeatCount, 1);
  assert.equal(report.bestAvailableDeparture._id, 'd-cheap');
  assert.equal(report.earliestAvailableDeparture._id, 'd-soon-high');
  assert.equal(report.priceSpreadInr, 2500);
  assert.equal(report.needsAlternativeTrip, false);
  assert.ok(report.recommendations.some((r) => r.includes('2,500')));

  const opReport = analyzeOperatorPackageOptimization(
    { _id: 'p1', basePrice: 11000, highlights: ['Camp', 'camp'], inclusions: [], exclusions: [] },
    deps,
    now,
  );
  assert.equal(opReport.metrics.minLivePrice, 9500);
  assert.ok(opReport.dataQualityIssues.some((x) => x.includes('Base price') === false && x.includes('duplicate')));
  assert.ok(opReport.insights.some((i) => i.type === 'demand'));
  assert.ok(opReport.insights.some((i) => i.type === 'pricing'));
});

test('trip optimizer suggests cheaper future weekday dates matching exact calculateTripBudget math', () => {
  const now = new Date('2026-12-19T06:00:00Z');
  const currentStart = '2026-12-25'; // Fri + Christmas
  const curBudget = calculateTripBudget({
    routeDistanceKm: 600,
    days: 4,
    travellers: 5,
    style: 'balanced',
    accommodationType: 'resort',
    startDate: currentStart,
    exploreData: { profile: { bestMonths: [10, 11, 12] } },
  });

  const opt = optimizeTripPlan({
    routeDistanceKm: 600,
    days: 4,
    travellers: 5,
    style: 'balanced',
    accommodationType: 'resort',
    startDate: currentStart,
    exploreData: { profile: { bestMonths: [10, 11, 12] } },
    budgetSummary: curBudget,
    now,
  });

  assert.equal(opt.hasRecommendations, true);
  assert.ok(opt.bestDateOption, 'Should find a cheaper future alternative date');
  assert.ok(opt.bestDateOption.startDate >= '2026-12-19');
  assert.equal(
    opt.bestDateOption.savingsInr,
    curBudget.totalGroupCostInr - opt.bestDateOption.totalGroupCostInr,
  );
  assert.ok(opt.bestDateOption.savingsInr > 0);
  assert.ok(opt.priceSuggestions.some((s) => s.kind === 'group_discount'));
  assert.ok(opt.priceSuggestions.some((s) => s.kind === 'accommodation_switch'));

  const recomputed = calculateTripBudget({
    routeDistanceKm: 600,
    days: 4,
    travellers: 5,
    style: 'balanced',
    accommodationType: 'resort',
    startDate: opt.bestDateOption.startDate,
    exploreData: { profile: { bestMonths: [10, 11, 12] } },
  });
  assert.equal(opt.bestDateOption.totalGroupCostInr, recomputed.totalGroupCostInr);
});

test('provider cache coalesces concurrent identical fetches into one upstream call', async () => {
  clearMemoryCache();
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 40));
    return { ok: true, value: 42 };
  };
  const [a, b, c] = await Promise.all([
    cachedFetch('test:coalesce', { provider: 'test', ttlMs: 60000, fetcher }),
    cachedFetch('test:coalesce', { provider: 'test', ttlMs: 60000, fetcher }),
    cachedFetch('test:coalesce', { provider: 'test', ttlMs: 60000, fetcher }),
  ]);
  assert.equal(calls, 1);
  assert.equal(a.data.value, 42);
  assert.equal(b.data.value, 42);
  assert.equal(c.data.value, 42);
});

test('planner, trips, bookings 409 alternatives, operator, and admin optimization endpoints work end-to-end', async () => {
  installMocks();
  const anon = makeClient();
  const user = makeClient();
  const org = makeClient();
  const admin = makeClient();

  await user.login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD);
  await org.login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD);
  await admin.login('admin-opt@travex.demo', 'AdminPass#2026');

  // 1. Public trip detail returns optimization + Cache-Control header
  const pubPkg = await TripPackage.findOne({ status: 'published' }).lean();
  assert.ok(pubPkg);
  const tripRes = await anon.get(`/api/trips/${pubPkg.slug}?travellers=2`);
  assert.equal(tripRes.status, 200);
  assert.ok(tripRes.data.optimization);
  assert.equal(tripRes.headers.get('cache-control'), 'public, max-age=30');

  const futureFriday = nextFutureFridayIso();

  // 2. Planner optimize + itinerary dedupe waypoints
  const optRes = await anon.post('/api/planner/optimize', {
    from: 'Indore',
    to: 'Manali',
    startDate: futureFriday,
    days: 4,
    travellers: 5,
    travellerAges: [28, 30, 32, 34, 36],
    style: 'balanced',
    accommodationType: 'resort',
  });
  assert.equal(optRes.status, 200);
  assert.ok(optRes.data.optimization?.bestDateOption);
  assert.ok(optRes.data.optimization.bestDateOption.savingsInr > 0);

  const itinRes = await anon.post('/api/planner/itinerary', {
    from: 'Indore',
    to: 'Manali',
    waypoints: ['Jaipur', 'jaipur', 'Indore'],
    startDate: futureFriday,
    days: 4,
    travellers: 2,
    travellerAges: [30, 30],
    style: 'balanced',
    accommodationType: 'hotel',
    selectedAddOnIds: ['x', 'x'],
  });
  assert.equal(itinRes.status, 200);
  assert.ok(itinRes.data.optimization);
  assert.ok(Array.isArray(itinRes.data.optimization.dataQualityNotices));
  assert.ok(itinRes.data.optimization.dataQualityNotices.some((n) => n.toLowerCase().includes('duplicate')));

  // 3. Operator package auto-deduplicates lists + returns optimization endpoint
  const sampleCat = TripPackage.CATEGORIES[0];
  const createdPkg = await org.post('/api/operator/packages', {
    title: 'Optimizer Test Package',
    destination: 'Manali',
    startLocation: 'Delhi',
    durationDays: 3,
    durationNights: 2,
    basePrice: 8000,
    categories: [sampleCat, sampleCat],
    highlights: ['Snow Point', 'snow point', 'Campfire'],
    inclusions: ['Breakfast', 'breakfast'],
    exclusions: ['Flights', 'flights'],
  });
  assert.equal(createdPkg.status, 201);
  assert.deepEqual(createdPkg.data.categories, [sampleCat]);
  assert.deepEqual(createdPkg.data.highlights, ['Snow Point', 'Campfire']);
  assert.deepEqual(createdPkg.data.inclusions, ['Breakfast']);
  assert.deepEqual(createdPkg.data.exclusions, ['Flights']);

  const opOpt = await org.get(`/api/operator/packages/${createdPkg.data._id}/optimization`);
  assert.equal(opOpt.status, 200);
  assert.equal(opOpt.data.packageId, createdPkg.data._id);
  assert.ok(Array.isArray(opOpt.data.insights));

  // 4. RBAC on admin optimization audit + read-only synthetic detection
  const deniedUser = await user.get('/api/admin/optimization-audit');
  assert.equal(deniedUser.status, 403);

  const syntheticDep = await TripDeparture.create({
    package: createdPkg.data._id,
    operator: createdPkg.data.operator,
    startDate: new Date('2025-01-10T00:00:00Z'),
    endDate: new Date('2025-01-12T00:00:00Z'),
    price: 7500,
    totalCapacity: 10,
    seatsAvailable: 9, // deliberate mismatch with 0 active bookings
    status: 'open',
  });
  const syntheticOpenAlt = await TripDeparture.create({
    package: createdPkg.data._id,
    operator: createdPkg.data.operator,
    startDate: new Date('2027-02-10T00:00:00Z'),
    endDate: new Date('2027-02-12T00:00:00Z'),
    price: 7900,
    totalCapacity: 10,
    seatsAvailable: 10,
    status: 'open',
  });

  try {
    const auditRes = await admin.get('/api/admin/optimization-audit');
    assert.equal(auditRes.status, 200);
    assert.equal(auditRes.data.available, true);
    assert.ok(auditRes.data.totals.staleOpenDepartures >= 1);
    assert.ok(auditRes.data.totals.inventoryMismatches >= 1);

    const directAudit = await runSystemDataHygieneAudit();
    assert.equal(directAudit.ok, true);

    // 5. Booking 409 conflict includes real alternative open departure
    const opDoc = await Operator.findById(createdPkg.data.operator).lean();
    const prevPkgStatus = createdPkg.data.status;
    await TripPackage.updateOne({ _id: createdPkg.data._id }, { $set: { status: 'published', approvalStatus: 'approved' } });
    const prevOpStatus = opDoc?.status;
    if (opDoc && opDoc.status !== 'approved') {
      await Operator.updateOne({ _id: opDoc._id }, { $set: { status: 'approved' } });
    }
    const alts = await findBookingAlternatives({ packageId: createdPkg.data._id, excludeDepartureId: syntheticDep._id, seats: 2 });
    assert.ok(alts.departures.some((d) => d._id === String(syntheticOpenAlt._id)));

    const conflictRes = await user.post('/api/bookings', {
      departureId: String(syntheticDep._id),
      seats: 1,
      travelers: [{ fullName: 'Test User', age: 29, gender: 'prefer_not' }],
      contact: { name: 'Test User', email: 'test@example.com', phone: '+919876543210' },
    });
    assert.equal(conflictRes.status, 409);
    assert.ok(conflictRes.body?.details?.alternatives?.departures?.some((d) => d._id === String(syntheticOpenAlt._id)));

    await TripPackage.updateOne({ _id: createdPkg.data._id }, { $set: { status: prevPkgStatus } });
    if (opDoc && prevOpStatus && prevOpStatus !== 'approved') {
      await Operator.updateOne({ _id: opDoc._id }, { $set: { status: prevOpStatus } });
    }
  } finally {
    await TripDeparture.deleteMany({ _id: { $in: [syntheticDep._id, syntheticOpenAlt._id] } });
    await TripPackage.deleteOne({ _id: createdPkg.data._id });
  }
});
