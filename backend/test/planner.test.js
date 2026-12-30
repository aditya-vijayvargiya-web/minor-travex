const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-planner-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-planner-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
delete process.env.AMADEUS_API_KEY;
delete process.env.AMADEUS_API_SECRET;
delete process.env.AVIATIONSTACK_API_KEY;

const { connectDB, disconnectDB } = require('../src/config/db');
const { seed, DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD } = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { ExternalCache } = require('../src/models');
const { clearMemoryCache } = require('../src/services/providers/cache');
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

const CITY_COORDS = {
  indore: { lat: 22.7196, lng: 75.8577, state: 'Madhya Pradesh' },
  bhopal: { lat: 23.2599, lng: 77.4126, state: 'Madhya Pradesh' },
  jabalpur: { lat: 23.1815, lng: 79.9864, state: 'Madhya Pradesh' },
  manali: { lat: 32.2432, lng: 77.1892, state: 'Himachal Pradesh' },
  goa: { lat: 15.2993, lng: 74.1240, state: 'Goa' },
  mumbai: { lat: 19.0760, lng: 72.8777, state: 'Maharashtra' },
  jaipur: { lat: 26.9124, lng: 75.7873, state: 'Rajasthan' },
  delhi: { lat: 28.6139, lng: 77.2090, state: 'Delhi' },
  varanasi: { lat: 25.3176, lng: 82.9739, state: 'Uttar Pradesh' },
  pune: { lat: 18.5204, lng: 73.8567, state: 'Maharashtra' },
  kochi: { lat: 9.9312, lng: 76.2673, state: 'Kerala' },
  udaipur: { lat: 24.5854, lng: 73.7125, state: 'Rajasthan' },
  kota: { lat: 25.2138, lng: 75.8648, state: 'Rajasthan' },
};

const SAMPLE_POIS = {
  Manali: [
    { type: 'node', id: 101, lat: 32.248, lon: 77.181, tags: { name: 'Hadimba Devi Temple', amenity: 'place_of_worship', religion: 'hindu' } },
    { type: 'node', id: 102, lat: 32.316, lon: 77.157, tags: { name: 'Solang Valley', natural: 'valley', tourism: 'viewpoint' } },
    { type: 'node', id: 103, lat: 32.256, lon: 77.188, tags: { name: 'Johnson Lodge Cafe', amenity: 'restaurant', cuisine: 'himachali' } },
    { type: 'node', id: 104, lat: 32.241, lon: 77.190, tags: { name: 'Snow Valley Resorts', tourism: 'hotel' } },
    { type: 'node', id: 105, lat: 32.244, lon: 77.189, tags: { name: 'Mall Road Market', amenity: 'marketplace' } },
  ],
  Goa: [
    { type: 'node', id: 201, lat: 15.492, lon: 73.773, tags: { name: 'Fort Aguada', historic: 'fort' } },
    { type: 'node', id: 202, lat: 15.555, lon: 73.751, tags: { name: 'Baga Beach', natural: 'beach' } },
    { type: 'node', id: 203, lat: 15.543, lon: 73.760, tags: { name: 'Britto Beach Shack', amenity: 'restaurant', cuisine: 'seafood' } },
    { type: 'node', id: 204, lat: 15.512, lon: 73.765, tags: { name: 'Coastal Palms Resort', tourism: 'resort' } },
  ],
  Jaipur: [
    { type: 'node', id: 301, lat: 26.985, lon: 75.851, tags: { name: 'Amber Fort', historic: 'fort' } },
    { type: 'node', id: 302, lat: 26.924, lon: 75.826, tags: { name: 'Hawa Mahal', historic: 'monument' } },
    { type: 'node', id: 303, lat: 26.920, lon: 75.823, tags: { name: 'LMB Heritage Restaurant', amenity: 'restaurant', cuisine: 'rajasthani' } },
    { type: 'node', id: 304, lat: 26.915, lon: 75.810, tags: { name: 'Rajputana Haveli', tourism: 'hotel' } },
  ],
  Varanasi: [
    { type: 'node', id: 401, lat: 25.307, lon: 83.010, tags: { name: 'Dashashwamedh Ghat', amenity: 'place_of_worship' } },
    { type: 'node', id: 402, lat: 25.371, lon: 83.022, tags: { name: 'Sarnath Museum', tourism: 'museum' } },
    { type: 'node', id: 403, lat: 25.309, lon: 83.008, tags: { name: 'Kashi Chaat Bhandar', amenity: 'restaurant', cuisine: 'indian' } },
    { type: 'node', id: 404, lat: 25.302, lon: 83.005, tags: { name: 'Ganga View Heritage Stay', tourism: 'guest_house' } },
  ],
  Kochi: [
    { type: 'node', id: 501, lat: 9.967, lon: 76.242, tags: { name: 'Fort Kochi Chinese Nets', tourism: 'attraction' } },
    { type: 'node', id: 502, lat: 9.957, lon: 76.259, tags: { name: 'Mattancherry Palace', historic: 'palace' } },
    { type: 'node', id: 503, lat: 9.965, lon: 76.243, tags: { name: 'Malabar Spice Kitchen', amenity: 'restaurant', cuisine: 'kerala' } },
    { type: 'node', id: 504, lat: 9.966, lon: 76.244, tags: { name: 'Brunton Boatyard', tourism: 'hotel' } },
  ],
  Udaipur: [
    { type: 'node', id: 601, lat: 24.576, lon: 73.683, tags: { name: 'City Palace Udaipur', historic: 'palace' } },
    { type: 'node', id: 602, lat: 24.572, lon: 73.679, tags: { name: 'Lake Pichola', natural: 'lake' } },
    { type: 'node', id: 603, lat: 24.579, lon: 73.681, tags: { name: 'Ambrai Lakeside', amenity: 'restaurant', cuisine: 'mewari' } },
    { type: 'node', id: 604, lat: 24.581, lon: 73.682, tags: { name: 'Mewar Haveli', tourism: 'hotel' } },
  ],
};

function installMockProviders() {
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:')) return origFetch(url, opts);

    if (u.includes('nominatim.openstreetmap.org/reverse')) {
      return new Response(JSON.stringify({
        name: 'Kota',
        address: { city: 'Kota', state: 'Rajasthan', country: 'India', country_code: 'in' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('nominatim.openstreetmap.org/search')) {
      const q = new URL(u).searchParams.get('q') || '';
      const key = q.toLowerCase().trim();
      const matched = Object.entries(CITY_COORDS).find(([k]) => key.includes(k))?.[1] || { lat: 22.7196, lng: 75.8577, state: 'India' };
      return new Response(JSON.stringify([{
        name: q,
        display_name: `${q}, ${matched.state}, India`,
        lat: String(matched.lat),
        lon: String(matched.lng),
        type: 'city',
        address: { city: q, state: matched.state, country: 'India', country_code: 'in' },
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('router.project-osrm.org/route')) {
      const coordMatch = u.match(/driving\/([^?]+)/)?.[1] || '';
      const pts = coordMatch.split(';').map((s) => s.split(',').map(Number));
      const distKm = Math.round(Math.hypot((pts[1]?.[1] || 0) - (pts[0]?.[1] || 0), (pts[1]?.[0] || 0) - (pts[0]?.[0] || 0)) * 111 * 1.25);
      const safeDist = distKm < 5 ? distKm : Math.max(80, distKm);
      return new Response(JSON.stringify({
        code: 'Ok',
        routes: [{
          distance: safeDist * 1000,
          duration: Math.round((safeDist / 52) * 3600),
          legs: [{ summary: 'National Highway' }],
          geometry: { coordinates: [[pts[0][0], pts[0][1]], [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2], [pts[1][0], pts[1][1]]] },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('overpass-api.de')) {
      const bodyStr = String(opts?.body || '');
      const decoded = decodeURIComponent(bodyStr);
      let elements = SAMPLE_POIS.Manali;
      if (decoded.includes('15.')) elements = SAMPLE_POIS.Goa;
      else if (decoded.includes('26.')) elements = SAMPLE_POIS.Jaipur;
      else if (decoded.includes('25.')) elements = SAMPLE_POIS.Varanasi;
      else if (decoded.includes('9.9')) elements = SAMPLE_POIS.Kochi;
      else if (decoded.includes('24.')) elements = SAMPLE_POIS.Udaipur;
      return new Response(JSON.stringify({ elements }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('en.wikipedia.org/w/api.php')) {
      const sr = new URL(u).searchParams.get('srsearch') || 'India';
      return new Response(JSON.stringify({ query: { search: [{ title: sr.split(',')[0].trim() }] } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('en.wikipedia.org/api/rest_v1/page/summary')) {
      const title = decodeURIComponent(u.split('/').pop()).replace(/_/g, ' ');
      return new Response(JSON.stringify({
        title,
        description: `Destination overview for ${title}`,
        extract: `${title} is a distinct travel destination known for local attractions, regional cuisine, and culture.`,
        thumbnail: { source: `https://upload.wikimedia.org/wikipedia/commons/${encodeURIComponent(title)}.jpg` },
        content_urls: { desktop: { page: `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}` } },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('api.open-meteo.com')) {
      return new Response(JSON.stringify({
        timezone: 'Asia/Kolkata',
        current: { temperature_2m: 22, relative_humidity_2m: 55, weather_code: 1, wind_speed_10m: 9 },
        daily: {
          time: ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15'],
          weather_code: [0, 1, 2, 0],
          temperature_2m_max: [24, 23, 22, 25],
          temperature_2m_min: [12, 11, 12, 13],
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('api.frankfurter.dev')) {
      return new Response(JSON.stringify({
        base: 'INR',
        date: '2026-12-11',
        rates: { USD: 0.0118, EUR: 0.011, GBP: 0.0093, AED: 0.043, THB: 0.4, SGD: 0.0158 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    return origFetch(url, opts);
  };
}

const csrfByCookie = new Map();

async function call(method, url, body, cookie = '') {
  const csrf = cookie ? (csrfByCookie.get(cookie) || '') : '';
  const res = await origFetch(base + url, {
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
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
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
  await seed();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => {
  global.fetch = origFetch;
  clearMemoryCache();
  delete process.env.AVIATIONSTACK_API_KEY;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('providers status honestly reports free public providers and missing optional keys', async () => {
  const res = await call('GET', '/api/planner/providers');
  assert.equal(res.status, 200);
  assert.equal(res.data.routing.configured, true);
  assert.equal(res.data.weather.configured, true);
  assert.equal(res.data.liveFlightsAndHotels.configured, false);
  assert.ok(res.data.liveFlightsAndHotels.missingCredentials.includes('AMADEUS_API_KEY'));

  process.env.AVIATIONSTACK_API_KEY = 'demo-aviation-key';
  installMockProviders();
  const baseFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes('api.aviationstack.com')) {
      return new Response(JSON.stringify({
        data: [{
          airline: { name: 'IndiGo', iata: '6E' },
          flight: { iata: '6E-204' },
          departure: { iata: 'BOM', scheduled: '2026-12-15T09:15:00+00:00' },
          arrival: { iata: 'JAI', scheduled: '2026-12-15T11:00:00+00:00' },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return baseFetch(url, opts);
  };

  const withKeyStatus = await call('GET', '/api/planner/providers');
  assert.equal(withKeyStatus.data.liveFlightsAndHotels.configured, true);

  const cmp = await call('POST', '/api/planner/compare', { from: 'Mumbai', to: 'Jaipur', travellers: 2 });
  const flight = cmp.data.comparison.modes.find((m) => m.mode === 'flight');
  assert.equal(flight.available, true);
  assert.match(flight.sublabel, /IndiGo.*6E-204/);
  assert.equal(flight.pricingType, 'estimate');
  assert.ok(Number.isFinite(flight.typicalCostPerPerson) && flight.typicalCostPerPerson > 0);
});

test('dynamic routes (Indore->Manali, Bhopal->Goa, Mumbai->Jaipur, Delhi->Varanasi, Pune->Kochi, Jabalpur->Udaipur) generate distinct comparisons, itineraries, add-ons, and budgets', async () => {
  installMockProviders();

  const routes = [
    ['Indore', 'Manali'],
    ['Bhopal', 'Goa'],
    ['Mumbai', 'Jaipur'],
    ['Delhi', 'Varanasi'],
    ['Pune', 'Kochi'],
    ['Jabalpur', 'Udaipur'],
  ];

  const fingerprints = new Set();
  for (const [from, to] of routes) {
    const res = await call('POST', '/api/planner/itinerary', {
      from,
      to,
      days: 4,
      travellers: 2,
      budget: 25000,
      style: 'balanced',
      interests: ['nature', 'heritage'],
    });
    assert.equal(res.status, 200, `${from}->${to} failed: ${JSON.stringify(res.body)}`);
    assert.ok(res.data.route.distanceKm > 0);
    assert.ok(res.data.comparison.modes.length >= 4);
    assert.equal(res.data.itineraryDays.length, 4);
    assert.ok(res.data.explore.overview.includes(to));
    assert.ok(res.data.budgetSummary.perPersonCostInr > 0);
    assert.ok(res.data.addOns.items.length >= 4);

    // Ensure flights/trains/etc. stay honestly marked as estimates when Amadeus is unconfigured
    const flight = res.data.comparison.modes.find((m) => m.mode === 'flight');
    if (flight?.available) assert.equal(flight.pricingType, 'estimate');

    const fp = `${res.data.route.distanceKm}:${res.data.itineraryDays[1].stops.map((s) => s.name).join(',')}`;
    fingerprints.add(fp);
  }
  assert.equal(fingerprints.size, 6, 'all 6 destinations/routes must produce unique distances & itineraries');
});

test('location autocomplete, reverse geocode, comparison sorting/filters, single-day regeneration, and graceful offline fallback work', async () => {
  installMockProviders();

  const auto = await call('GET', '/api/locations/autocomplete?q=Indore');
  assert.equal(auto.status, 200);
  assert.ok(auto.data.items.length >= 1);

  const rev = await call('GET', '/api/locations/reverse?lat=25.18&lng=75.83');
  assert.equal(rev.status, 200);
  assert.equal(rev.data.name, 'Kota');

  const cmp = await call('POST', '/api/planner/compare', {
    from: 'Bhopal',
    to: 'Goa',
    travellers: 4,
    sortBy: 'cheapest',
    filters: { directOnly: true },
  });
  assert.equal(cmp.status, 200);
  assert.ok(cmp.data.comparison.recommendations.cheapest);
  assert.ok(cmp.data.comparison.recommendations.fastest);

  const sameCity = await call('POST', '/api/planner/compare', { from: 'Jaipur', to: 'Jaipur', travellers: 2 });
  assert.equal(sameCity.status, 200);
  assert.equal(sameCity.data.comparison.sameCity, true);

  const regen = await call('POST', '/api/planner/itinerary', {
    from: 'Indore',
    to: 'Manali',
    days: 4,
    travellers: 2,
    regenerateDay: 2,
  });
  assert.equal(regen.status, 200);
  assert.equal(regen.data.itineraryDays.length, 4);

  // Validation guards
  const badDays = await call('POST', '/api/planner/itinerary', { from: 'Indore', to: 'Manali', days: 40 });
  assert.equal(badDays.status, 400);

  // Offline simulation #1: L2 MongoDB ExternalCache serves previously fetched live route as 'cached'
  clearMemoryCache();
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('http://127.0.0.1:')) return origFetch(url, opts);
    throw new Error('Network disabled');
  };
  const cachedOfflinePlan = await call('POST', '/api/planner/itinerary', { from: 'Indore', to: 'Manali', days: 3, travellers: 2 });
  assert.equal(cachedOfflinePlan.status, 200);
  assert.equal(cachedOfflinePlan.data.route.dataStatus, 'cached');

  // Offline simulation #2: Cold cache + network down falls back cleanly to geodesic estimates and unavailable weather
  clearMemoryCache();
  await ExternalCache.deleteMany({});
  const offlinePlan = await call('POST', '/api/planner/itinerary', { from: 'Indore', to: 'Manali', days: 3, travellers: 2 });
  assert.equal(offlinePlan.status, 200);
  assert.equal(offlinePlan.data.route.dataStatus, 'estimated');
  assert.equal(offlinePlan.data.explore.dataStatuses.weather, 'unavailable');
});

test('authenticated user can save, edit, share, favourite destinations, and isolate plans from other accounts', async () => {
  installMockProviders();
  const u1 = await call('POST', '/api/auth/login', { identifier: DEFAULT_DEMO_USER_EMAIL, password: DEFAULT_DEMO_USER_PASSWORD });
  assert.equal(u1.status, 200);

  const u2 = await call('POST', '/api/auth/register', {
    name: 'Other Planner',
    email: 'other.planner@example.com',
    password: 'StrongPass123',
  });
  assert.equal(u2.status, 201);

  const plan = await call('POST', '/api/planner/itinerary', { from: 'Mumbai', to: 'Jaipur', days: 3, travellers: 2 });
  assert.equal(plan.status, 200);

  const saved = await call('POST', '/api/planner/itineraries', {
    origin: plan.data.origin,
    destination: plan.data.destination,
    days: 3,
    travellers: 2,
    itineraryDays: plan.data.itineraryDays,
    budgetSummary: plan.data.budgetSummary,
  }, u1.cookie);
  assert.equal(saved.status, 201);
  const id = saved.data._id;

  // User 2 cannot mutate or delete User 1's plan
  const forbidEdit = await call('PUT', `/api/planner/itineraries/${id}`, { title: 'Hacked' }, u2.cookie);
  assert.equal(forbidEdit.status, 404);
  const forbidDel = await call('DELETE', `/api/planner/itineraries/${id}`, undefined, u2.cookie);
  assert.equal(forbidDel.status, 404);

  const share = await call('POST', `/api/planner/itineraries/${id}/share`, {}, u1.cookie);
  assert.equal(share.status, 200);
  assert.ok(share.data.shareToken);

  const sharedView = await call('GET', `/api/planner/itineraries/shared/${share.data.shareToken}`);
  assert.equal(sharedView.status, 200);
  assert.equal(sharedView.data.destination.name, 'Jaipur');

  const favAdd = await call('POST', '/api/planner/favourites', { name: 'Udaipur', state: 'Rajasthan' }, u1.cookie);
  assert.equal(favAdd.status, 200);
  assert.ok(favAdd.data.some((f) => f.name === 'Udaipur'));

  const listSaved = await call('GET', '/api/planner/saved', undefined, u1.cookie);
  assert.equal(listSaved.status, 200);
  assert.equal(listSaved.data.itineraries.length, 1);

  const delOk = await call('DELETE', `/api/planner/itineraries/${id}`, undefined, u1.cookie);
  assert.equal(delOk.status, 200);
});

test('GET /api/planner/season and itinerary explore profile return season, months, and upcoming travel dates', async () => {
  installMockProviders();
  const shortQ = await call('GET', '/api/planner/season?q=a');
  assert.equal(shortQ.status, 400);

  const manali = await call('GET', '/api/planner/season?q=Manali&days=4');
  assert.equal(manali.status, 200);
  assert.ok(manali.data.seasonLabel);
  assert.ok(manali.data.monthsLabel);
  assert.ok(Array.isArray(manali.data.bestMonths) && manali.data.bestMonths.length >= 4);
  assert.match(manali.data.windowStartDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(manali.data.windowEndDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(manali.data.suggestedStartDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(manali.data.suggestedEndDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(manali.data.suggestedEndDate <= manali.data.windowEndDate);

  const leh = await call('GET', '/api/planner/season?q=Leh%20Ladakh&days=5&lang=hi');
  assert.equal(leh.status, 200);
  assert.deepEqual(leh.data.bestMonths, [5, 6, 7, 8, 9]);
  assert.match(leh.data.seasonLabel, /[\u0900-\u097F]/);

  const plan = await call('POST', '/api/planner/itinerary', { from: 'Indore', to: 'Jaipur', days: 4, travellers: 2 });
  assert.equal(plan.status, 200);
  assert.ok(plan.data.explore?.profile?.seasonDetails?.monthsLabel);
  assert.ok(plan.data.explore?.profile?.seasonDetails?.windowDatesLabel);
});

test('Pre-departure checklist covers all 7 India travel categories and POST /api/planner/modify supports roadmap mutations', async () => {
  installMockProviders();
  const plan = await call('POST', '/api/planner/itinerary', {
    from: 'Indore',
    to: 'Manali',
    days: 4,
    travellers: 2,
    style: 'comfort',
    accommodationType: 'hotel',
    budget: 28000,
  });
  assert.equal(plan.status, 200);
  const cl = plan.data.preDepartureChecklist;
  assert.ok(cl && Array.isArray(cl.items) && cl.items.length >= 10);
  for (const cat of ['documents', 'bookings', 'packing', 'permits', 'safety', 'offlineMaps', 'connectivity']) {
    assert.ok(cl.items.some((i) => i.category === cat), `Expected checklist category ${cat}`);
  }

  const lehCl = await call('POST', '/api/planner/checklist', {
    origin: { name: 'Delhi' },
    destination: { name: 'Leh', state: 'Ladakh' },
    days: 6,
    travellers: 2,
    selectedTransportMode: 'flight',
  });
  assert.equal(lehCl.status, 200);
  assert.ok(lehCl.data.items.some((i) => i.id === 'permit-ilp'));
  assert.ok(lehCl.data.items.some((i) => i.id === 'conn-sim-network' && /postpaid/i.test(i.title)));

  const cheaper = await call('POST', '/api/planner/modify', {
    instruction: 'reduce costs and switch to train',
    state: { from: 'Indore', to: 'Manali', days: 4, style: 'comfort', budget: 28000, accommodationType: 'hotel' },
  });
  assert.equal(cheaper.status, 200);
  assert.equal(cheaper.data.ok, true);
  assert.equal(cheaper.data.nextParams.style, 'balanced');
  assert.equal(cheaper.data.nextParams.preferredTransport, 'train');
  assert.equal(cheaper.data.nextParams.budget, 24000);

  const extendAndStay = await call('POST', '/api/planner/modify', {
    instruction: 'add 2 days and change hotel to homestay',
    state: { from: 'Indore', to: 'Manali', days: 4, style: 'balanced', accommodationType: 'hotel' },
  });
  assert.equal(extendAndStay.status, 200);
  assert.equal(extendAndStay.data.nextParams.days, 6);
  assert.equal(extendAndStay.data.nextParams.accommodationType, 'homestay');

  const altRoutes = await call('POST', '/api/planner/modify', {
    instruction: 'compare alternative routes',
    state: { from: 'Indore', to: 'Manali', days: 4, route: plan.data.route },
  });
  assert.equal(altRoutes.status, 200);
  assert.ok(altRoutes.data.operations.includes('compare_alternative_routes'));
  assert.equal(altRoutes.data.nextParams.focusTab, 'compare');

  // Verify accommodationType drives real stay sorting, pricing & live budget calculation
  const [hostelPlan, resortPlan] = await Promise.all([
    call('POST', '/api/planner/itinerary', {
      from: 'Indore',
      to: 'Manali',
      days: 4,
      travellers: 2,
      style: 'balanced',
      accommodationType: 'hostel',
    }),
    call('POST', '/api/planner/itinerary', {
      from: 'Indore',
      to: 'Manali',
      days: 4,
      travellers: 2,
      style: 'balanced',
      accommodationType: 'resort',
    }),
  ]);
  assert.equal(hostelPlan.status, 200);
  assert.equal(resortPlan.status, 200);
  assert.equal(hostelPlan.data.accommodationType, 'hostel');
  assert.equal(resortPlan.data.accommodationType, 'resort');
  assert.ok(hostelPlan.data.budgetSummary.totalGroupCostInr < resortPlan.data.budgetSummary.totalGroupCostInr, 'Resort stay must cost more than hostel stay');
  assert.ok(hostelPlan.data.addOns.categories.accommodation[0].unitPriceInr < resortPlan.data.addOns.categories.accommodation[0].unitPriceInr);

  // Verify backend validations reject out-of-range travellers, tiny/negative budgets, invalid dates, and identical endpoints
  const badTrav = await call('POST', '/api/planner/itinerary', { from: 'Indore', to: 'Manali', days: 4, travellers: 25 });
  assert.equal(badTrav.status, 400);
  const badBudget = await call('POST', '/api/planner/itinerary', { from: 'Indore', to: 'Manali', days: 4, budget: 100 });
  assert.equal(badBudget.status, 400);
  const sameCity = await call('POST', '/api/planner/itinerary', { from: 'Indore', to: 'Indore', days: 4, travellers: 2 });
  assert.equal(sameCity.status, 400);

  // Verify individual travellerAges validation & mixed-age pricing/stay/eligibility/checklist intelligence
  const missingAge = await call('POST', '/api/planner/itinerary', {
    from: 'Indore',
    to: 'Manali',
    days: 4,
    travellers: 3,
    travellerAges: [34, 8],
  });
  assert.equal(missingAge.status, 400);

  const [mixedGroup, allAdults] = await Promise.all([
    call('POST', '/api/planner/itinerary', {
      from: 'Indore',
      to: 'Manali',
      days: 4,
      travellers: 3,
      travellerAges: [34, 8, 66],
      accommodationType: 'hotel',
    }),
    call('POST', '/api/planner/itinerary', {
      from: 'Indore',
      to: 'Manali',
      days: 4,
      travellers: 3,
      travellerAges: [34, 34, 34],
      accommodationType: 'hotel',
    }),
  ]);
  assert.equal(mixedGroup.status, 200);
  assert.equal(allAdults.status, 200);
  assert.equal(mixedGroup.data.travellerProfile.counts.adults, 1);
  assert.equal(mixedGroup.data.travellerProfile.counts.children, 1);
  assert.equal(mixedGroup.data.travellerProfile.counts.seniors, 1);
  assert.equal(mixedGroup.data.travellerProfile.accommodation.roomsNeeded, 1);
  assert.equal(mixedGroup.data.travellerProfile.accommodation.childExtraBeds, 1);
  assert.equal(allAdults.data.travellerProfile.accommodation.roomsNeeded, 2);

  const mixedTrain = mixedGroup.data.comparison.modes.find((m) => m.mode === 'train');
  const adultTrain = allAdults.data.comparison.modes.find((m) => m.mode === 'train');
  assert.ok(mixedTrain.groupTotalTypical < adultTrain.groupTotalTypical, 'Child & senior rail concessions should reduce train fare');
  assert.ok(Array.isArray(mixedTrain.categoryFares) && mixedTrain.categoryFares.length === 3);
  const adultTrainCat = mixedTrain.categoryFares.find((c) => c.category === 'adult');
  const childTrainCat = mixedTrain.categoryFares.find((c) => c.category === 'child');
  const seniorTrainCat = mixedTrain.categoryFares.find((c) => c.category === 'senior');
  assert.ok(childTrainCat.typicalPerPersonInr < adultTrainCat.typicalPerPersonInr);
  assert.ok(seniorTrainCat.typicalPerPersonInr < adultTrainCat.typicalPerPersonInr);

  assert.ok(mixedGroup.data.budgetSummary.totalGroupCostInr < allAdults.data.budgetSummary.totalGroupCostInr, 'Family room + concessions should reduce total trip cost vs 3 adults');
  assert.equal(mixedGroup.data.budgetSummary.perMemberBreakdown.length, 3);
  const memberTotalSum = mixedGroup.data.budgetSummary.perMemberBreakdown.reduce((s, m) => s + m.totalInr, 0);
  assert.equal(memberTotalSum, mixedGroup.data.budgetSummary.totalGroupCostInr);
  assert.equal(mixedGroup.data.budgetSummary.perCategoryBreakdown.length, 3);
  assert.ok(mixedGroup.data.explore.travellerAccommodation);
  assert.ok(mixedGroup.data.itineraryDays.every((d) => typeof d.pacingNote === 'string' && d.pacingNote.length > 0));
  assert.ok(mixedGroup.data.preDepartureChecklist.items.some((i) => i.id === 'doc-child-id'));
  assert.ok(mixedGroup.data.preDepartureChecklist.items.some((i) => i.id === 'safety-senior-meds'));
  assert.ok(mixedGroup.data.preDepartureChecklist.items.some((i) => i.id === 'book-senior-assist'));

  // Verify hostel warning + live budget recalculation scaling when ages change
  const hostelWarningPlan = await call('POST', '/api/planner/itinerary', {
    from: 'Indore',
    to: 'Manali',
    days: 4,
    travellers: 3,
    travellerAges: [34, 4, 66],
    accommodationType: 'hostel',
  });
  assert.equal(hostelWarningPlan.status, 200);
  assert.match(hostelWarningPlan.data.budgetSummary.stayRecommendation.mismatchWarning, /Hostel dorms/i);

  const liveRescaled = await call('POST', '/api/planner/budget', {
    routeDistanceKm: mixedGroup.data.route.distanceKm,
    days: 4,
    travellers: 3,
    travellerAges: [34, 2, 66],
    style: 'balanced',
    accommodationType: 'hotel',
    transportModeData: mixedTrain,
  });
  assert.equal(liveRescaled.status, 200);
  assert.ok(liveRescaled.data.totalGroupCostInr < mixedGroup.data.budgetSummary.totalGroupCostInr, 'Infant (<5) free rail fare & crib should lower live budget vs 8yo child');

  const { evaluateActivityEligibility, buildTravellerProfile } = require('../src/services/planner/travellerProfile');
  const teenProfile = buildTravellerProfile({ travellers: 2, travellerAges: [38, 15] });
  const clubElig = evaluateActivityEligibility({ name: 'Rooftop Nightlife Pub', category: 'nightlife' }, teenProfile);
  assert.equal(clubElig.suitableForGroup, false);
  assert.match(clubElig.badge, /18\+/);

  // Unrealistic budgets (below dynamic floor or above realistic cap) are rejected cleanly with guidance
  const unrealisticLow = await call('POST', '/api/planner/itinerary', {
    from: 'Indore',
    to: 'Manali',
    days: 4,
    travellers: 2,
    travellerAges: [30, 30],
    style: 'balanced',
    accommodationType: 'hotel',
    budget: 5000,
  });
  assert.equal(unrealisticLow.status, 400);
  assert.match(unrealisticLow.body?.message || unrealisticLow.body?.error || '', /Minimum realistic budget/i);

  // Verify Automatic Lowest Price Selection System & dynamic budgetBounds (packagePricing + /api/planner/package-pricing + /api/trips priceStats)
  const indoreBaseline = await call('POST', '/api/planner/itinerary', {
    from: 'Indore',
    to: 'Manali',
    days: 4,
    travellers: 2,
    travellerAges: [30, 30],
    style: 'balanced',
    accommodationType: 'hotel',
  });
  assert.equal(indoreBaseline.status, 200);
  assert.ok(indoreBaseline.data.budgetBounds?.minInr > 5000, 'Dynamic budget floor must exceed legacy ₹500 cap');

  const indoreManaliPlan = await call('POST', '/api/planner/itinerary', {
    from: 'Indore',
    to: 'Manali',
    days: 4,
    travellers: 2,
    travellerAges: [30, 30],
    style: 'balanced',
    accommodationType: 'hotel',
    budget: indoreBaseline.data.budgetBounds.minInr,
  });
  assert.equal(indoreManaliPlan.status, 200);
  const pp = indoreManaliPlan.data.packagePricing;
  assert.ok(pp && Array.isArray(pp.packages) && pp.packages.length >= 2);
  assert.equal(pp.selectedPackageId, pp.lowestPackageId, 'Lowest-priced package must be defaulted automatically');
  assert.equal(pp.selectedPackage.isLowestPrice, true);
  assert.equal(pp.selectedPackage.badge, 'Lowest Price Available');
  assert.equal(pp.selectedPackage.totalGroupPriceInr, pp.minGroupPriceInr);
  if (indoreBaseline.data.budgetBounds.minInr < pp.minGroupPriceInr) {
    assert.equal(pp.budgetCapBelowMinimum, true);
  }
  assert.ok(
    pp.packages.every((p) => p.available === true && p.totalGroupPriceInr >= pp.minGroupPriceInr && p.totalGroupPriceInr <= pp.maxGroupPriceInr),
    'All displayed packages must fall within dynamically computed min-max range with none below minimum',
  );

  // Switching style preference to luxury & accommodation to resort dynamically raises floor and excludes bus/budget tiers
  const luxuryPricing = await call('POST', '/api/planner/package-pricing', {
    origin: indoreManaliPlan.data.origin,
    destination: indoreManaliPlan.data.destination,
    route: indoreManaliPlan.data.route,
    explore: indoreManaliPlan.data.explore,
    days: 4,
    travellers: 3,
    travellerAges: [35, 9, 68],
    style: 'luxury',
    accommodationType: 'resort',
    startDate: nextFutureFridayIso(),
  });
  assert.equal(luxuryPricing.status, 200);
  const lp = luxuryPricing.data.packagePricing;
  assert.ok(lp.minGroupPriceInr > pp.minGroupPriceInr, 'Luxury resort for 3 travellers must raise dynamic min price');
  assert.equal(lp.selectedPackageId, lp.lowestPackageId);
  assert.equal(lp.packages.some((p) => p.transportMode === 'bus'), false, 'Budget bus must not appear in luxury preference');
  assert.ok(lp.packages.every((p) => p.totalGroupPriceInr >= lp.minGroupPriceInr && p.totalGroupPriceInr <= lp.maxGroupPriceInr));

  // Verify /api/trips priceStats dynamically calculates route min-max from live bookable departures
  const tripsRoute = await call('GET', '/api/trips?city=Indore&q=Manali&travellers=2');
  assert.equal(tripsRoute.status, 200);
  assert.ok(tripsRoute.data.priceStats);
  assert.equal(tripsRoute.data.priceStats.minAvailablePrice, 13499);
  assert.equal(tripsRoute.data.priceStats.cheapestPackageSlug, 'manali-adventure-trail-from-indore');
});
