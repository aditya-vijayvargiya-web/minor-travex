const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-datasets-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-datasets-secret-0123456789abcdef';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.AI_RATE_LIMIT_PER_MIN = '200';
delete process.env.GOOGLE_MAPS_API_KEY;
delete process.env.MAPBOX_ACCESS_TOKEN;
delete process.env.OPEN_METEO_API_KEY;
delete process.env.OPENTRIPMAP_API_KEY;

const { connectDB, disconnectDB } = require('../src/config/db');
const { seed, DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD } = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { ingestAllDatasets } = require('../src/datasets/ingestDatasets');
const {
  DatasetSource, GeoLocation, AttractionPoi, TravelDestination, PreferenceSignal, TourismStatistic,
  TravelActivity, ItineraryTemplate,
} = require('../src/models');
const { clearMemoryCache } = require('../src/services/providers/cache');
const { fetchWikidataAttractionsNear } = require('../src/services/providers/wikidata');
const { buildDayList } = require('../src/services/planner/itineraryService');
const app = require('../src/app');

let server;
let base;
const origFetch = global.fetch;

const SAMPLE_POIS = {
  Manali: [
    { type: 'node', id: 101, lat: 32.248, lon: 77.181, tags: { name: 'Hadimba Devi Temple', amenity: 'place_of_worship' } },
    { type: 'node', id: 102, lat: 32.316, lon: 77.157, tags: { name: 'Solang Valley', tourism: 'viewpoint' } },
    { type: 'node', id: 103, lat: 32.241, lon: 77.190, tags: { name: 'Snow Valley Resorts', tourism: 'hotel' } },
  ],
  Goa: [
    { type: 'node', id: 201, lat: 15.492, lon: 73.773, tags: { name: 'Fort Aguada', historic: 'fort' } },
    { type: 'node', id: 202, lat: 15.555, lon: 73.751, tags: { name: 'Baga Beach', natural: 'beach' } },
    { type: 'node', id: 203, lat: 15.512, lon: 73.765, tags: { name: 'Coastal Palms Resort', tourism: 'resort' } },
  ],
  Jaipur: [
    { type: 'node', id: 301, lat: 26.985, lon: 75.851, tags: { name: 'Amber Fort', historic: 'fort' } },
    { type: 'node', id: 302, lat: 26.924, lon: 75.826, tags: { name: 'Hawa Mahal', historic: 'monument' } },
    { type: 'node', id: 303, lat: 26.915, lon: 75.810, tags: { name: 'Rajputana Haveli', tourism: 'hotel' } },
  ],
  Varanasi: [
    { type: 'node', id: 401, lat: 25.307, lon: 83.010, tags: { name: 'Dashashwamedh Ghat', amenity: 'place_of_worship' } },
    { type: 'node', id: 402, lat: 25.371, lon: 83.022, tags: { name: 'Sarnath Museum', tourism: 'museum' } },
    { type: 'node', id: 403, lat: 25.302, lon: 83.005, tags: { name: 'Ganga View Stay', tourism: 'guest_house' } },
  ],
  Udaipur: [
    { type: 'node', id: 501, lat: 24.576, lon: 73.683, tags: { name: 'City Palace Udaipur', historic: 'palace' } },
    { type: 'node', id: 502, lat: 24.572, lon: 73.679, tags: { name: 'Lake Pichola', natural: 'lake' } },
    { type: 'node', id: 503, lat: 24.581, lon: 73.682, tags: { name: 'Mewar Haveli', tourism: 'hotel' } },
  ],
};

function installMockExternal() {
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:')) return origFetch(url, opts);

    if (u.includes('router.project-osrm.org/route')) {
      const coordMatch = u.match(/driving\/([^?]+)/)?.[1] || '';
      const pts = coordMatch.split(';').map((s) => s.split(',').map(Number));
      const distKm = Math.round(Math.hypot((pts[1]?.[1] || 0) - (pts[0]?.[1] || 0), (pts[1]?.[0] || 0) - (pts[0]?.[0] || 0)) * 111 * 1.25);
      const safeDist = Math.max(120, distKm);
      return new Response(JSON.stringify({
        code: 'Ok',
        routes: [{
          distance: safeDist * 1000,
          duration: Math.round((safeDist / 52) * 3600),
          legs: [{ summary: 'National Highway' }],
          geometry: { coordinates: [[pts[0][0], pts[0][1]], [pts[1][0], pts[1][1]]] },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('overpass')) {
      const decoded = decodeURIComponent(String(opts?.body || ''));
      let elements = SAMPLE_POIS.Manali;
      if (decoded.includes('15.')) elements = SAMPLE_POIS.Goa;
      else if (decoded.includes('26.')) elements = SAMPLE_POIS.Jaipur;
      else if (decoded.includes('25.')) elements = SAMPLE_POIS.Varanasi;
      else if (decoded.includes('24.')) elements = SAMPLE_POIS.Udaipur;
      return new Response(JSON.stringify({ elements }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('query.wikidata.org/sparql')) {
      return new Response(JSON.stringify({
        results: {
          bindings: [
            {
              item: { value: 'http://www.wikidata.org/entity/Q123456' },
              itemLabel: { value: 'Historic Landmark Fort' },
              itemDescription: { value: 'heritage fort and monument in India' },
              coord: { value: 'Point(75.851 26.985)' },
              article: { value: 'https://en.wikipedia.org/wiki/Historic_Fort' },
            },
          ],
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('en.wikipedia.org/w/api.php')) {
      const sr = new URL(u).searchParams.get('srsearch') || 'India';
      return new Response(JSON.stringify({ query: { search: [{ title: sr.split(',')[0].trim() }] } }), { status: 200 });
    }
    if (u.includes('en.wikipedia.org/api/rest_v1/page/summary')) {
      const title = decodeURIComponent(u.split('/').pop()).replace(/_/g, ' ');
      return new Response(JSON.stringify({ title, extract: `${title} overview in India.` }), { status: 200 });
    }
    if (u.includes('api.open-meteo.com')) {
      return new Response(JSON.stringify({
        timezone: 'Asia/Kolkata',
        current: { temperature_2m: 20, relative_humidity_2m: 55, weather_code: 1, wind_speed_10m: 8 },
        daily: {
          time: ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'],
          weather_code: [0, 63, 1, 0],
          temperature_2m_max: [24, 18, 22, 24],
          temperature_2m_min: [12, 10, 11, 12],
          precipitation_probability_max: [10, 75, 15, 5],
        },
      }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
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
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Datasets ingest idempotently with valid Indian coordinates and strict separation of synthetic Wanderlust records', async () => {
  const [srcCnt, geoCnt, destCnt, sigCnt, starterPrefCnt, statCnt, verifiedPoiCnt, starterPoiCnt, actCnt, tplCnt, syntheticPoiCnt] = await Promise.all([
    DatasetSource.countDocuments(),
    GeoLocation.countDocuments(),
    TravelDestination.countDocuments(),
    PreferenceSignal.countDocuments(),
    PreferenceSignal.countDocuments({ sourceId: 'starter_preferences' }),
    TourismStatistic.countDocuments(),
    AttractionPoi.countDocuments({ verificationStatus: { $in: ['verified_factual', 'official_monument'] } }),
    AttractionPoi.countDocuments({ source: 'starter_curated', verificationStatus: 'verify_before_display' }),
    TravelActivity.countDocuments(),
    ItineraryTemplate.countDocuments({ isConfirmedSchedule: false }),
    AttractionPoi.countDocuments({ verificationStatus: 'unverified_synthetic' }),
  ]);

  assert.ok(srcCnt >= 10);
  assert.ok(geoCnt >= 1000, `Expected GeoNames India records >= 1000, got ${geoCnt}`);
  assert.ok(destCnt >= 45, `Expected combined curated + starter destinations >= 45, got ${destCnt}`);
  assert.ok(sigCnt >= 45);
  assert.equal(starterPrefCnt, 15, `Expected 15 starter preference rules, got ${starterPrefCnt}`);
  assert.ok(statCnt >= 100);
  assert.ok(verifiedPoiCnt >= 150);
  assert.equal(starterPoiCnt, 68, `Expected 68 starter curated verify_before_display attractions, got ${starterPoiCnt}`);
  assert.equal(actCnt, 15, `Expected 15 travel activities, got ${actCnt}`);
  assert.equal(tplCnt, 12, `Expected 12 itinerary templates with isConfirmedSchedule=false, got ${tplCnt}`);
  assert.ok(syntheticPoiCnt >= 100);

  // Ensure every GeoLocation has valid India coordinates and no synthetic POI leaks coordsVerified=true
  const badCoords = await GeoLocation.countDocuments({ $or: [{ lat: { $lt: 6 } }, { lat: { $gt: 38 } }, { lng: { $lt: 67 } }, { lng: { $gt: 98 } }] });
  assert.equal(badCoords, 0);
  const fakeVerified = await AttractionPoi.countDocuments({ source: 'wanderlust', verificationStatus: { $ne: 'unverified_synthetic' } });
  assert.equal(fakeVerified, 0);

  // Re-running ingestAllDatasets must stay idempotent without inflating counts
  await ingestAllDatasets();
  const [afterGeoCnt, afterDestCnt, afterStarterPoiCnt, afterActCnt, afterTplCnt] = await Promise.all([
    GeoLocation.countDocuments(),
    TravelDestination.countDocuments(),
    AttractionPoi.countDocuments({ source: 'starter_curated' }),
    TravelActivity.countDocuments(),
    ItineraryTemplate.countDocuments(),
  ]);
  assert.equal(afterGeoCnt, geoCnt);
  assert.equal(afterDestCnt, destCnt);
  assert.equal(afterStarterPoiCnt, 68);
  assert.equal(afterActCnt, 15);
  assert.equal(afterTplCnt, 12);
});

test('GeoNames India autocomplete resolves regional destinations, alternate spellings, and tourist hubs dynamically', async () => {
  for (const q of ['Pachmarhi', 'Gokarna', 'Varkala', 'Bombay', 'Khajuraho']) {
    const res = await call('GET', `/api/locations/autocomplete?q=${encodeURIComponent(q)}&external=0`);
    assert.equal(res.status, 200);
    assert.ok(res.data.items.length >= 1, `Autocomplete failed for ${q}`);
    const first = res.data.items[0];
    assert.ok(Number.isFinite(first.lat) && Number.isFinite(first.lng));
    assert.ok(first.state);
  }
});

test('Stravl preference recommender adapts dynamically to budget, season, dislikes, and saves authenticated recommendations', async () => {
  // Profile 1: Offbeat summer mountains under budget, avoiding crowds
  const mountainReq = await call('POST', '/api/discover/recommend', {
    interests: ['mountains', 'adventure', 'nature'],
    dislikes: ['crowded cities'],
    budget: 'budget',
    season: 'summer',
    activityLevel: 'active',
    popularity: 'offbeat',
    limit: 6,
  });
  assert.equal(mountainReq.status, 200);
  assert.match(mountainReq.data.calibratedBy, /Stravl-Data/);
  const mountainTop = mountainReq.data.recommendations.slice(0, 3).map((r) => r.name.toLowerCase());
  assert.ok(mountainTop.some((n) => /(spiti|manali|pachmarhi|leh|darjeeling)/.test(n)), `Got: ${mountainTop}`);

  // Profile 2: Winter coastal beaches, mid-range budget, avoiding extreme cold
  const beachReq = await call('POST', '/api/discover/recommend', {
    interests: ['beaches', 'coastal'],
    dislikes: ['extreme cold'],
    budget: 'mid-range',
    season: 'winter',
    activityLevel: 'relaxed',
    limit: 6,
  });
  assert.equal(beachReq.status, 200);
  const beachTop = beachReq.data.recommendations.slice(0, 3).map((r) => r.name.toLowerCase());
  assert.ok(beachTop.some((n) => /(goa|varkala|gokarna|kochi|alleppey|puducherry)/.test(n)), `Got: ${beachTop}`);
  assert.notDeepEqual(mountainTop, beachTop);

  // Personal Suggestions endpoint includes Stravl-calibrated pan-India datasetRecommendations
  const ps = await call('POST', '/api/discover/personal-suggestions', {
    likes: ['Lakes & Waterfalls'],
    dislikes: ['Crowded Cities'],
    budget: 'mid-range',
    season: 'winter',
  });
  assert.equal(ps.status, 200);
  assert.ok(ps.data.datasetRecommendations?.length >= 4);

  // Save recommendation on authenticated traveller account
  const login = await call('POST', '/api/auth/login', { identifier: DEFAULT_DEMO_USER_EMAIL, password: DEFAULT_DEMO_USER_PASSWORD });
  assert.equal(login.status, 200);
  const topRec = mountainReq.data.recommendations[0];
  const saved = await call('POST', '/api/discover/recommendations/save', {
    destinationSlug: topRec.slug,
    destinationName: topRec.name,
    state: topRec.state,
    matchScore: topRec.matchScore,
    reasons: topRec.reasons,
  }, login.cookie);
  assert.equal(saved.status, 201);

  const listed = await call('GET', '/api/discover/recommendations/saved', undefined, login.cookie);
  assert.equal(listed.status, 200);
  assert.ok(listed.data.some((s) => s.destinationSlug === topRec.slug));
});

test('Explore Trips dynamic catalog, official 2026 India Tourism stats dashboard, Wikidata CC0, and rainy-day itinerary logic work cleanly', async () => {
  installMockExternal();

  const mtExplore = await call('GET', '/api/discover/destinations?type=mountain&budget=budget');
  assert.equal(mtExplore.status, 200);
  assert.ok(mtExplore.data.length >= 2);
  assert.ok(mtExplore.data.every((d) => d.budgetTier === 'budget'));

  const statsRes = await call('GET', '/api/discover/tourism-stats');
  assert.equal(statsRes.status, 200);
  assert.equal(statsRes.data.available, true);
  assert.match(statsRes.data.disclaimer, /not real-time footfall|never interpret/i);
  assert.ok(statsRes.data.topStates2025.length >= 25);
  assert.ok(statsRes.data.topMonuments.some((m) => /Taj Mahal/i.test(m.name)));

  // Wikidata geo-bounded parser returns CC0 verified attractions
  const wd = await fetchWikidataAttractionsNear(26.9124, 75.7873);
  assert.equal(wd.ok, true);
  assert.equal(wd.data[0].license, 'CC0 1.0');
  assert.equal(wd.data[0].verificationStatus, 'verified_factual');

  // Weather-aware itinerary generator prioritizes indoor/heritage options on rainy day (75% rain)
  const rainyDays = buildDayList({
    origin: { name: 'Mumbai', lat: 19.076, lng: 72.8777 },
    destination: { name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
    route: { distanceKm: 1140, durationMinutes: 1100, intermediateStops: [] },
    exploreData: {
      profile: { terrainTags: ['heritage'], estimatedDailyBudgetInr: { budgetInr: 1800, standardInr: 4200, premiumInr: 9500 } },
      attractions: [
        { id: 'out1', name: 'Outer Trek Ridge', bucket: 'nature', lat: 26.92, lng: 75.79, distanceKm: 1.0 },
        { id: 'in1', name: 'City Palace Museum', bucket: 'heritage', lat: 26.925, lng: 75.823, distanceKm: 2.0 },
        { id: 'in2', name: 'Albert Hall Museum', bucket: 'heritage', lat: 26.895, lng: 75.819, distanceKm: 2.2 },
        { id: 'in3', name: 'Hawa Mahal Heritage', bucket: 'heritage', lat: 26.924, lng: 75.826, distanceKm: 2.5 },
      ],
      weather: {
        forecast: [
          { condition: 'Clear', minC: 12, maxC: 24, rainChancePct: 10, weatherCode: 0 },
          { condition: 'Moderate rain', minC: 11, maxC: 19, rainChancePct: 75, weatherCode: 63 },
          { condition: 'Clear', minC: 12, maxC: 23, rainChancePct: 10, weatherCode: 0 },
        ],
      },
      restaurants: [], stays: [], shopping: [],
    },
    days: 3,
    travellers: 2,
  });
  assert.match(rainyDays[1].weatherNote, /indoor\/covered heritage stops prioritized/i);
  assert.ok(rainyDays[1].stops.some((s) => /Museum|Hawa Mahal/i.test(s.name)));
});

test('Target routes (Indore->Manali, Bhopal->Goa, Mumbai->Jaipur, Delhi->Varanasi, Jabalpur->Udaipur) integrate datasets, attribution, and quarantine synthetic POIs', async () => {
  installMockExternal();

  const targetRoutes = [
    ['Indore', 'Manali'],
    ['Bhopal', 'Goa'],
    ['Mumbai', 'Jaipur'],
    ['Delhi', 'Varanasi'],
    ['Jabalpur', 'Udaipur'],
  ];

  const fingerprints = new Set();
  for (const [from, to] of targetRoutes) {
    const res = await call('POST', '/api/planner/itinerary', {
      from,
      to,
      days: 4,
      travellers: 2,
      style: 'balanced',
      interests: ['heritage', 'nature'],
    });
    assert.equal(res.status, 200, `${from}->${to} failed: ${JSON.stringify(res.body)}`);
    assert.ok(res.data.route.distanceKm > 0);
    assert.equal(res.data.itineraryDays.length, 4);
    assert.ok(res.data.explore.officialStateTourism, `${to} should include official state tourism stats context`);
    assert.ok(res.data.explore.weather?.attribution?.provider === 'Open-Meteo');
    // Crucial safety guard: no unverified_synthetic Wanderlust POI leaks into verified explore attractions
    const leaked = (res.data.explore.attractions || []).filter((a) => a.verificationStatus === 'unverified_synthetic' || a.source === 'wanderlust');
    assert.equal(leaked.length, 0, `${to} leaked unverified synthetic POI into factual attractions`);

    fingerprints.add(`${res.data.route.distanceKm}:${res.data.itineraryDays[1].stops.map((s) => s.name).join('|')}`);
  }
  assert.equal(fingerprints.size, 5, 'All 5 target routes must yield distinct distances and attraction itineraries');

  // Voice AI Consultant answers preference queries using Stravl recommender cleanly
  const aiRec = await call('POST', '/api/discover/assistant/chat', {
    text: 'Suggest an offbeat summer mountain destination for us',
  });
  assert.equal(aiRec.status, 200);
  assert.ok(aiRec.data.cards?.recommendations?.length >= 2);
});

test('Starter pack destinations, verify_before_display attractions, activities, preferences, and itinerary templates integrate end-to-end', async () => {
  installMockExternal();

  // 1. Starter pack cities not in original story list work in autocomplete and Explore catalog
  for (const city of ['Ujjain', 'Mandu', 'Madurai', 'Ooty', 'Visakhapatnam']) {
    const auto = await call('GET', `/api/locations/autocomplete?q=${encodeURIComponent(city)}&external=0`);
    assert.equal(auto.status, 200);
    assert.ok(auto.data.items.length >= 1, `Autocomplete failed for ${city}`);
    const exp = await call('GET', `/api/discover/destinations?q=${encodeURIComponent(city)}`);
    assert.equal(exp.status, 200);
    assert.ok(exp.data.some((d) => d.name.toLowerCase() === city.toLowerCase()), `Explore catalog missing ${city}`);
  }

  // 2. Recommender uses starter travellerType + TravelActivity categories alongside Stravl empirical weights
  const famRec = await call('POST', '/api/discover/recommend', {
    interests: ['heritage', 'spiritual', 'culture'],
    travellerType: 'family',
    budget: 'budget',
    season: 'winter',
    limit: 6,
  });
  assert.equal(famRec.status, 200);
  assert.ok(famRec.data.preferenceModelsUsed.includes('starter_synthetic_taxonomy'));
  assert.ok(famRec.data.recommendations.some((r) => Array.isArray(r.recommendedActivities) && r.recommendedActivities.length >= 1));

  // 3. Dynamic itinerary attaches non-confirmed ItineraryTemplate + validation_note + TravelActivity matches
  const jprPlan = await call('POST', '/api/planner/itinerary', {
    from: 'Mumbai',
    to: 'Jaipur',
    days: 3,
    travellers: 2,
    interests: ['heritage', 'culture'],
  });
  assert.equal(jprPlan.status, 200);
  assert.ok(jprPlan.data.itineraryTemplate, 'Expected Jaipur itinerary template');
  assert.equal(jprPlan.data.itineraryTemplate.templateId, 'TPL001');
  assert.equal(jprPlan.data.itineraryTemplate.isConfirmedSchedule, false);
  assert.ok(jprPlan.data.itineraryTemplate.validationNote.length > 10);
  assert.ok(jprPlan.data.itineraryDays[0].templateGuidance);
  assert.ok(Array.isArray(jprPlan.data.itineraryDays[0].suggestedActivities));

  // 4. Starter POIs preserve verify_before_display while staying integrated into Explore & Itinerary
  const ujjainPlan = await call('POST', '/api/planner/itinerary', {
    from: 'Indore',
    to: 'Ujjain',
    days: 2,
    travellers: 2,
    interests: ['spiritual', 'heritage'],
  });
  assert.equal(ujjainPlan.status, 200);
  const starterPois = (ujjainPlan.data.explore.attractions || []).filter((a) => a.source === 'starter_curated');
  assert.ok(starterPois.length >= 1, 'Expected starter_curated POIs for Ujjain');
  assert.ok(starterPois.every((a) => a.verifyBeforeDisplay === true && a.verificationStatus === 'verify_before_display'));
});
