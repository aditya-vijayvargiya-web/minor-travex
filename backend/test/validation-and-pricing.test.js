/* Unit and API integration tests for strict validation, leap/IST date handling,
   server-authoritative dynamic date-based pricing, and manipulation resistance. */
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-val-price-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-val-price-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');

const { connectDB, disconnectDB } = require('../src/config/db');
const { seed, DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD, DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD } = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { Booking, TripDeparture, TripPackage } = require('../src/models');
const { isPhone } = require('../src/utils/text');
const {
  isLeapYear,
  isValidIsoDate,
  addDaysIso,
  dayOfWeekIso,
  diffDaysIso,
  todayIsoInTz,
  parseStrictDateInput,
  validateDateRange,
} = require('../src/utils/dateValidation');

function nextFutureFridayIso() {
  const today = todayIsoInTz();
  const delta = (5 - dayOfWeekIso(today) + 7) % 7 || 7;
  return addDaysIso(today, delta);
}
const { calculateTripBudget } = require('../src/services/planner/budgetService');
const { computeDatePricingProfile } = require('../src/services/planner/datePricing');
const { clearMemoryCache } = require('../src/services/providers/cache');
const app = require('../src/app');

let server;
let base;
const origFetch = global.fetch;

function makeClient() {
  const cookies = new Map();
  let csrf = '';
  const call = async (method, url, body, rawBody = null) => {
    const cookieStr = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await origFetch(base + url, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(cookieStr ? { cookie: cookieStr } : {}),
        ...(method !== 'GET' && csrf ? { 'x-csrf-token': csrf } : {}),
      },
      body: rawBody !== null ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined),
    });
    for (const raw of res.headers.getSetCookie?.() || []) {
      const [pair] = raw.split(';');
      const i = pair.indexOf('=');
      if (i > 0) cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    const hdr = res.headers.get('x-csrf-token');
    if (hdr) csrf = hdr;
    const json = await res.json().catch(() => null);
    return { status: res.status, body: json, data: json?.data };
  };
  return {
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b),
    put: (u, b) => call('PUT', u, b),
    rawPost: (u, r) => call('POST', u, undefined, r),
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

test('date validation rejects impossible calendar dates, handles leap years, year changes, and IST timezone', () => {
  assert.equal(isLeapYear(2028), true);
  assert.equal(isLeapYear(2026), false);
  assert.equal(isValidIsoDate('2028-02-29'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false);
  assert.equal(isValidIsoDate('2026-02-31'), false);
  assert.equal(parseStrictDateInput('2026-02-29'), null);
  assert.ok(parseStrictDateInput('2028-02-29') instanceof Date);
  assert.equal(addDaysIso('2026-12-30', 4), '2027-01-03');
  assert.equal(diffDaysIso('2028-02-28', '2028-03-01'), 2);

  // 2026-12-19 20:00 UTC is already 2026-12-20 01:30 IST
  assert.equal(todayIsoInTz('Asia/Kolkata', new Date('2026-12-19T20:00:00Z')), '2026-12-20');
  assert.equal(validateDateRange({ startDate: '2026-12-25', endDate: '2026-12-20' }).ok, false);
  assert.equal(validateDateRange({ startDate: '2026-02-29' }).ok, false);
  assert.equal(validateDateRange({ startDate: '2028-02-28', endDate: '2028-03-01' }).days, 3);
  assert.equal(isPhone('1-------'), false);
  assert.equal(isPhone('--------'), false);
  assert.equal(isPhone('++919876543210'), false);
});

test('dynamic date-based pricing computes weekday/weekend rates, seasonal blend, holidays, discounts, taxes, and exact member sum', () => {
  // 2026-12-21 (Mon) -> 3 nights (Mon, Tue, Wed): 0 weekend nights
  const weekdayTrip = calculateTripBudget({
    routeDistanceKm: 500,
    days: 4,
    travellers: 2,
    travellerAges: [30, 30],
    style: 'balanced',
    accommodationType: 'hotel',
    startDate: '2026-12-21',
    exploreData: { profile: { bestMonths: [10, 11, 12] } },
  });
  // 2026-12-25 (Fri) -> 3 nights (Fri, Sat, Sun): 2 weekend nights + Christmas holiday!
  const weekendHolidayTrip = calculateTripBudget({
    routeDistanceKm: 500,
    days: 4,
    travellers: 2,
    travellerAges: [30, 30],
    style: 'balanced',
    accommodationType: 'hotel',
    startDate: '2026-12-25',
    exploreData: { profile: { bestMonths: [10, 11, 12] } },
  });

  assert.equal(weekdayTrip.pricingBreakdown.weekendNights, 0);
  assert.equal(weekendHolidayTrip.pricingBreakdown.weekendNights, 2);
  assert.ok(weekendHolidayTrip.pricingBreakdown.weekendSurchargeInr > 0);
  assert.ok(weekendHolidayTrip.pricingBreakdown.holidaySurchargeInr > 0);
  assert.ok(weekendHolidayTrip.totalGroupCostInr > weekdayTrip.totalGroupCostInr);
  assert.equal(
    weekendHolidayTrip.perMemberBreakdown.reduce((s, m) => s + m.totalInr, 0),
    weekendHolidayTrip.totalGroupCostInr,
  );
  assert.ok(weekendHolidayTrip.breakdown.some((b) => b.key === 'gstTaxes'));
  assert.ok(weekendHolidayTrip.breakdown.some((b) => b.key === 'serviceBuffer'));

  // Off-peak month savings (July not in [10, 11, 12])
  const offPeak = calculateTripBudget({
    routeDistanceKm: 500,
    days: 4,
    travellers: 2,
    travellerAges: [30, 30],
    style: 'balanced',
    accommodationType: 'hotel',
    startDate: '2027-07-05',
    exploreData: { profile: { bestMonths: [10, 11, 12] } },
  });
  assert.ok(offPeak.pricingBreakdown.offPeakDiscountInr > 0);
  assert.ok(offPeak.totalGroupCostInr < weekdayTrip.totalGroupCostInr);
  assert.equal(
    offPeak.perMemberBreakdown.reduce((s, m) => s + m.totalInr, 0),
    offPeak.totalGroupCostInr,
  );

  // Cross-year & leap-day profiles
  const crossYear = computeDatePricingProfile({ startDate: '2026-12-29', days: 5, exploreData: { profile: { bestMonths: [12] } } });
  assert.equal(crossYear.spansYearBoundary, true);
  assert.equal(crossYear.endDate, '2027-01-02');
  assert.equal(crossYear.monthsCovered.length, 2);

  const leapProfile = computeDatePricingProfile({ startDate: '2028-02-28', days: 3 });
  assert.equal(leapProfile.includesLeapDay, true);
  assert.equal(leapProfile.endDate, '2028-03-01');

  // Group discount for 6+ travellers
  const groupTrip = calculateTripBudget({
    routeDistanceKm: 400,
    days: 3,
    travellers: 6,
    travellerAges: [30, 30, 30, 30, 30, 30],
    style: 'balanced',
    accommodationType: 'hotel',
    startDate: '2027-02-08',
  });
  assert.ok(groupTrip.pricingBreakdown.groupDiscountInr > 0);
  assert.equal(
    groupTrip.perMemberBreakdown.reduce((s, m) => s + m.totalInr, 0),
    groupTrip.totalGroupCostInr,
  );
});

test('API rejects malformed JSON, invalid dates, tampered pricing payloads, and prevents manipulation/duplicates', async () => {
  installMocks();
  const c = makeClient();

  // Malformed JSON returns clean 400 with no stack trace
  const badJson = await c.rawPost('/api/planner/budget', '{bad json');
  assert.equal(badJson.status, 400);
  assert.match(badJson.body.message, /Invalid JSON/i);

  // Planner date & range guards
  assert.equal((await c.post('/api/planner/itinerary', { from: 'Indore', to: 'Manali', startDate: '2026-02-29', days: 3 })).status, 400);
  assert.equal((await c.post('/api/planner/itinerary', { from: 'Indore', to: 'Manali', startDate: '2020-01-01', days: 3 })).status, 400);
  assert.equal((await c.post('/api/planner/itinerary', { from: 'Indore', to: 'Manali', startDate: '2027-01-10', endDate: '2027-01-05' })).status, 400);
  assert.equal((await c.post('/api/planner/itinerary', { from: 'Indore', to: 'Manali', startDate: '2027-01-10', endDate: '2027-01-15', days: 3 })).status, 400);

  // Currency negative amount rejected
  assert.equal((await c.get('/api/planner/currency?amount=-100&from=INR&to=USD')).status, 400);

  // Trips filter date/price/traveller guards
  assert.equal((await c.get('/api/trips?from=2026-02-29')).status, 400);
  assert.equal((await c.get('/api/trips?from=2026-12-25&to=2026-12-20')).status, 400);
  assert.equal((await c.get('/api/trips?minPrice=-10')).status, 400);
  assert.equal((await c.get('/api/trips?minPrice=5000&maxPrice=1000')).status, 400);
  assert.equal((await c.get('/api/trips?travellers=0')).status, 400);
  assert.equal((await c.get('/api/trips?travellers=25')).status, 400);

  // Tampered client fares & add-on prices are rejected/ignored server-side
  assert.equal((await c.post('/api/planner/budget', { routeDistanceKm: -50, days: 3, travellers: 2 })).status, 400);
  assert.equal((await c.post('/api/planner/budget', {
    routeDistanceKm: 500, days: 3, travellers: 2, selectedAddOns: [{ id: 'x', priceInr: -500 }],
  })).status, 400);

  const tamperedBudget = await c.post('/api/planner/budget', {
    routeDistanceKm: 500,
    days: 3,
    travellers: 2,
    style: 'balanced',
    accommodationType: 'hotel',
    transportModeData: { mode: 'flight', typicalCostPerPerson: 1, adultTypicalOneWay: 1, groupTotalTypical: 2 },
  });
  assert.equal(tamperedBudget.status, 200);
  assert.ok(tamperedBudget.data.totalGroupCostInr > 10000, 'server must ignore tampered client airfare of ₹1');

  const futureStart = nextFutureFridayIso();

  const tamperedPkg = await c.post('/api/planner/package-pricing', {
    origin: { name: 'Indore' },
    destination: { name: 'Manali' },
    route: { distanceKm: 1 },
    explore: { profile: { estimatedDailyBudgetInr: { budgetInr: 1, standardInr: 1, premiumInr: 1 } } },
    addOns: { items: [{ id: 'bad', priceInr: -10 }] },
    days: 4,
    travellers: 2,
    startDate: futureStart,
  });
  assert.equal(tamperedPkg.status, 400);

  const serverPkg = await c.post('/api/planner/package-pricing', {
    origin: { name: 'Indore' },
    destination: { name: 'Manali' },
    route: { distanceKm: 1 },
    days: 4,
    travellers: 2,
    startDate: futureStart,
  });
  assert.equal(serverPkg.status, 200);
  assert.ok(serverPkg.data.packagePricing.minGroupPriceInr > 10000, 'server must recompute route distance and prices');

  // Booking manipulation resistance & idempotency
  const traveler = makeClient();
  await traveler.login(DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD);
  const detail = (await traveler.get('/api/trips/nainital-lakes-weekend')).data;
  const dep = detail.departures.find((d) => d.availability === 'available');
  assert.ok(dep && dep.price > 0);

  assert.equal((await traveler.post('/api/bookings', {
    departureId: dep._id,
    seats: 1,
    travelers: [{ fullName: 'Asha Rao', age: 29 }],
    contact: { name: 'Asha Rao', email: 'asha@example.com', phone: '1-------' },
  })).status, 400);

  const idemKey = `test-idem-${Date.now()}`;
  const b1 = await traveler.post('/api/bookings', {
    departureId: dep._id,
    seats: 1,
    pricePerSeat: 1,
    totalAmount: 1,
    idempotencyKey: idemKey,
    travelers: [{ fullName: 'Asha Rao', age: 29 }],
    contact: { name: 'Asha Rao', email: 'asha@example.com', phone: '+91 98765 43210' },
  });
  assert.equal(b1.status, 201);
  assert.equal(b1.data.totalAmount, dep.price, 'server must ignore tampered client totalAmount');

  const b2 = await traveler.post('/api/bookings', {
    departureId: dep._id,
    seats: 1,
    idempotencyKey: idemKey,
    travelers: [{ fullName: 'Asha Rao', age: 29 }],
    contact: { name: 'Asha Rao', email: 'asha@example.com', phone: '+91 98765 43210' },
  });
  assert.equal(b2.status, 200);
  assert.equal(String(b2.data._id), String(b1.data._id));

  // Saved itinerary server recomputation & negative budget rejection
  assert.equal((await traveler.post('/api/planner/itineraries', {
    origin: { name: 'Indore' }, destination: { name: 'Manali' }, days: 3, travellers: 2, totalBudgetInr: -500,
  })).status, 400);
  assert.equal((await traveler.post('/api/planner/itineraries', {
    origin: { name: 'Indore' }, destination: { name: 'Manali' }, days: 3, travellers: 2, startDate: '2026-02-29',
  })).status, 400);
  const saved = await traveler.post('/api/planner/itineraries', {
    origin: { name: 'Indore', lat: 22.72, lng: 75.86 },
    destination: { name: 'Manali', lat: 32.24, lng: 77.19 },
    days: 3,
    travellers: 2,
    budgetSummary: { totalGroupCostInr: 1 },
  });
  assert.equal(saved.status, 201);
  assert.ok(saved.data.budgetSummary.totalGroupCostInr > 5000, 'saved budgetSummary must be recomputed server-side');

  assert.equal((await traveler.post('/api/planner/favourites', { name: 'Goa', lat: 99, lng: 74 })).status, 400);

  // Operator strict date/leap/duplicate/price/duration validations
  const op = makeClient();
  const opLogin = await op.login(DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD);
  assert.equal(opLogin.status, 200);
  assert.equal((await op.put('/api/operator/profile', { foundedYear: 0 })).status, 400);
  assert.equal((await op.post('/api/operator/verification', { registrationType: 'invalid', registrationNumber: '12' })).status, 400);
  assert.equal((await op.post('/api/operator/verification', { registrationType: 'gst', registrationNumber: '12' })).status, 400);
  const pkgBad = await op.post('/api/operator/packages', { title: 'Bad Package', durationDays: 0 });
  assert.equal(pkgBad.status, 400);
  assert.equal((await op.post('/api/operator/packages', { title: 'Bad Nights', durationDays: 2, durationNights: 5 })).status, 400);
  assert.equal((await op.post('/api/operator/packages', { title: 'Bad Currency', currency: 'INVALID' })).status, 400);

  const pkgOk = await op.post('/api/operator/packages', { title: 'Validation Test Trip', destination: 'Jaipur', durationDays: 3, durationNights: 2, basePrice: 4999 });
  assert.equal(pkgOk.status, 201);
  const pkgId = pkgOk.data._id;

  // Reject impossible Feb 29 in non-leap year 2026 (no rollover!)
  assert.equal((await op.post(`/api/operator/packages/${pkgId}/departures`, {
    startDate: '2026-02-29', endDate: '2026-03-02', totalCapacity: 10, price: 4999,
  })).status, 400);
  // Reject blank price string (must not coerce to 0!)
  assert.equal((await op.post(`/api/operator/packages/${pkgId}/departures`, {
    startDate: '2027-06-10', endDate: '2027-06-12', totalCapacity: 10, price: '',
  })).status, 400);
  // Reject bad driver phone
  assert.equal((await op.post(`/api/operator/packages/${pkgId}/departures`, {
    startDate: '2027-06-10', endDate: '2027-06-12', totalCapacity: 10, price: 4999, driverPhone: '1-------',
  })).status, 400);
  // Reject duplicate exact active departure dates
  const d1 = await op.post(`/api/operator/packages/${pkgId}/departures`, {
    startDate: '2027-06-10', endDate: '2027-06-12', totalCapacity: 10, price: 4999,
  });
  assert.equal(d1.status, 201);
  const dDup = await op.post(`/api/operator/packages/${pkgId}/departures`, {
    startDate: '2027-06-10', endDate: '2027-06-12', totalCapacity: 12, price: 5499,
  });
  assert.equal(dDup.status, 409);

  // Clean up test booking/departure/package
  await Booking.deleteOne({ _id: b1.data._id });
  await TripDeparture.deleteOne({ _id: d1.data._id });
  await TripPackage.deleteOne({ _id: pkgId });
});
