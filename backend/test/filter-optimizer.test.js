/* Unit & API integration tests for TraveX Smart Filter Optimization Engine:
   budget optimization (too low / too high / flexible), date optimization (unavailable
   window, cheaper future departure, monthly trends), filter relaxation suggestions across
   city/duration/category/destination/seats/sort, zero unavailable suggestions, and API wiring. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-filter-opt-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-filter-opt-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');

const { connectDB, disconnectDB } = require('../src/config/db');
const { seed } = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { optimizeFilterResults, mapDiscoveryPrefsToFilters } = require('../src/services/optimizer/filterOptimizer');
const { isBookable } = require('../src/services/trips');
const app = require('../src/app');

let server;
let base;
const origFetch = global.fetch;

before(async () => {
  await connectDB();
  await runFoundation();
  await seed();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeSyntheticRows() {
  const mkDep = (id, startIso, endIso, price, seatsAvailable, status = 'open') => ({
    _id: id,
    startDate: new Date(`${startIso}T00:00:00Z`),
    endDate: new Date(`${endIso}T00:00:00Z`),
    price,
    seatsAvailable,
    totalCapacity: 12,
    status,
    bookingDeadline: null,
  });

  const makeRow = (id, slug, title, dest, city, cat, days, deps) => ({
    pkg: {
      _id: id,
      slug,
      title,
      destination: dest,
      region: dest,
      country: 'India',
      startLocation: city,
      categories: [cat],
      durationDays: days,
      durationNights: days - 1,
      summary: `${title} summary`,
      highlights: [],
      activities: [],
      inclusions: [],
      overview: '',
      basePrice: deps[0]?.price || 10000,
    },
    card: {
      _id: id,
      slug,
      title,
      destination: dest,
      startLocation: city,
      categories: [cat],
      durationDays: days,
      durationNights: days - 1,
      currency: 'INR',
      places: {
        destinations: [{ slug: dest.toLowerCase(), name: dest }],
        departureCities: [{ slug: city.toLowerCase(), name: city }],
      },
      landscapes: ['himalayas'],
      rating: { average: 4.5, count: 4 },
    },
    deps,
  });

  return [
    makeRow('p1', 'manali-wknd', 'Manali Weekend Escape', 'Manali', 'Delhi', 'mountains', 4, [
      // Weekend pricey departure
      mkDep('d1', '2026-12-26', '2026-12-29', 14000, 6),
      // Weekday cheaper departure next month
      mkDep('d2', '2027-01-12', '2027-01-15', 9000, 8),
      // Sold-out cheap departure (must NEVER be recommended!)
      mkDep('d3', '2027-01-05', '2027-01-08', 4000, 0),
    ]),
    makeRow('p2', 'manali-indore', 'Manali Trail from Indore', 'Manali', 'Indore', 'mountains', 6, [
      mkDep('d4', '2027-01-18', '2027-01-23', 11000, 2),
    ]),
    makeRow('p3', 'goa-beach', 'Goa Coastal Retreat', 'Goa', 'Mumbai', 'beach', 3, [
      mkDep('d5', '2027-02-08', '2027-02-10', 7500, 10),
    ]),
  ];
}

test('filter optimizer optimizes budget (too low and too high), dates, and never picks sold-out departures', async () => {
  const now = new Date('2026-12-19T06:00:00Z');
  const rows = makeSyntheticRows();

  // Case A: Budget too low for Manali
  const low = await optimizeFilterResults({
    mode: 'catalog',
    filters: { place: 'manali', maxPrice: 6000, travellers: 2 },
    rows,
    now,
  });
  assert.equal(low.budgetOptimization.status, 'budget_too_low');
  assert.equal(low.budgetOptimization.recommendedBudget, 9000);
  assert.equal(low.bestOption.departureId, 'd2');
  assert.notEqual(low.bestOption.departureId, 'd3'); // sold-out ₹4,000 excluded
  assert.equal(low.bestOption.totalGroupPrice, 18000);
  assert.ok(low.suggestions.some((s) => s.category === 'budget' && s.applyPatch?.maxPrice === '9000'));

  // Case B: Budget higher than needed + weekend date selected -> recommends cheaper weekday date & lower cap
  const highWeekend = await optimizeFilterResults({
    mode: 'catalog',
    filters: { place: 'manali', maxPrice: 15000, from: '2026-12-25', to: '2026-12-30', travellers: 2 },
    rows,
    now,
  });
  assert.equal(highWeekend.budgetOptimization.status, 'within_budget_optimized');
  assert.equal(highWeekend.budgetOptimization.savingsVsBudgetInr, 6000);
  assert.equal(highWeekend.budgetOptimization.savingsVsBudgetTotalInr, 12000);
  assert.equal(highWeekend.dateOptimization.cheaperDateAlternative.departureId, 'd2');
  assert.equal(highWeekend.dateOptimization.dateSavingsInr, 5000);
  assert.equal(highWeekend.dateOptimization.dateSavingsTotalInr, 10000);
  assert.equal(highWeekend.dateOptimization.cheapestMonth.month, '2027-01');
  assert.equal(highWeekend.dateOptimization.monthlyTrends.length, 2);
  assert.ok(highWeekend.suggestions.some((s) => s.category === 'dates' && s.applyPatch?.startDate === '2027-01-12'));

  // Case C: Blocking departure city, duration, and seat count suggest real relaxations
  const blockedSeats = await optimizeFilterResults({
    mode: 'catalog',
    filters: { place: 'manali', departureCity: 'indore', travellers: 5 },
    rows,
    now,
  });
  assert.equal(blockedSeats.summary.exactMatches, 0);
  assert.ok(blockedSeats.suggestions.some((s) => s.category === 'travellers' && s.applyPatch?.travellers === '2'));
  assert.ok(blockedSeats.suggestions.some((s) => s.category === 'city' && s.applyPatch?.from === ''));

  // Case D: Discovery mode emits prefs-compatible apply patches
  const discFilters = mapDiscoveryPrefsToFilters(
    { destination: { slug: 'manali', name: 'Manali' }, maxPrice: 15000, dates: { mode: 'range', from: '2026-12-25', to: '2026-12-30' } },
    { maxPrice: 15000, dateWindow: { from: '2026-12-25', to: '2026-12-30' }, travellers: 1 },
  );
  const disc = await optimizeFilterResults({ mode: 'discovery', filters: discFilters, rows, now });
  const dateSug = disc.suggestions.find((s) => s.category === 'dates');
  assert.equal(dateSug?.applyPatch?.dates?.mode, 'range');
  assert.equal(dateSug?.applyPatch?.dates?.from, '2027-01-12');
});

test('GET /api/trips and POST /api/discover/search return live real-data optimization objects', async () => {
  const tripsRes = await origFetch(`${base}/api/trips?maxPrice=50000&travellers=2`);
  assert.equal(tripsRes.status, 200);
  const tripsJson = await tripsRes.json();
  assert.ok(tripsJson.data.optimization, 'GET /api/trips must include optimization');
  assert.equal(tripsJson.data.optimization.mode, 'catalog');
  assert.equal(tripsJson.data.optimization.travellers, 2);
  const best = tripsJson.data.optimization.bestOption;
  if (best) {
    assert.equal(best.totalGroupPrice, Math.round(best.price * 2 * 100) / 100);
    assert.ok(best.seatsAvailable >= 2);
    assert.equal(isBookable({ startDate: best.startDate, status: 'open', seatsAvailable: best.seatsAvailable, bookingDeadline: null }), true);
  }

  // optimize=false cleanly omits optimization payload
  const skipRes = await origFetch(`${base}/api/trips?optimize=false`);
  assert.equal(skipRes.status, 200);
  const skipJson = await skipRes.json();
  assert.equal(skipJson.data.optimization, undefined);

  // POST /api/discover/search returns optimization with discovery mode patches
  const discRes = await origFetch(`${base}/api/discover/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prefs: { budget: 'under_5k', travellers: 2 } }),
  });
  assert.equal(discRes.status, 200);
  const discJson = await discRes.json();
  assert.ok(discJson.data.optimization, 'POST /api/discover/search must include optimization');
  assert.equal(discJson.data.optimization.mode, 'discovery');
  assert.equal(discJson.data.optimization.travellers, 2);
  assert.ok(discJson.data.optimization.budgetOptimization);
  assert.ok(discJson.data.optimization.dateOptimization);
});
