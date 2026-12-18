const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-i18n-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-i18n-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
delete process.env.AMADEUS_API_KEY;
delete process.env.AMADEUS_API_SECRET;
delete process.env.AVIATIONSTACK_API_KEY;

const { connectDB, disconnectDB } = require('../src/config/db');
const { seed, DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD } = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { clearMemoryCache } = require('../src/services/providers/cache');
const {
  SUPPORTED_LANGS,
  isSupportedLanguage,
  normalizeLanguage,
  getBcp47,
  extractExplicitRequestLang,
  getDefaultConfiguredLanguage,
} = require('../src/utils/locale');
const { MESSAGES, HTTP_MESSAGES, msg } = require('../src/locales/messages');
const { getVoiceProviderCapabilities, transcribeAudioBuffer } = require('../src/services/voice/speechProviders');
const { accountVerificationOtpTemplate, bookingNotificationTemplate, welcomeEmailTemplate } = require('../src/services/email.templates');
const { summarise } = require('../src/services/discovery/prefs');
const { normalise: normaliseAiPackage } = require('../src/services/ai');
const { buildPreDepartureChecklist } = require('../src/services/planner/checklistService');
const { buildTravellerProfile } = require('../src/services/planner/travellerProfile');
const app = require('../src/app');

let server;
let base;
const origFetch = global.fetch;
const csrfByCookie = new Map();

function flattenKeys(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flattenKeys(v, p));
    else out[p] = v;
  }
  return out;
}

function installMockProviders() {
  const COORDS = {
    indore: { lat: 22.7196, lng: 75.8577, state: 'Madhya Pradesh' },
    manali: { lat: 32.2432, lng: 77.1892, state: 'Himachal Pradesh' },
  };
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:')) return origFetch(url, opts);

    if (u.includes('nominatim.openstreetmap.org/search')) {
      const q = new URL(u).searchParams.get('q') || '';
      const key = q.toLowerCase();
      const hit = Object.entries(COORDS).find(([k]) => key.includes(k))?.[1] || COORDS.manali;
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
        routes: [{
          distance: 1120000,
          duration: 72000,
          legs: [{ summary: 'NH-44 / NH-3' }],
          geometry: { coordinates: [[75.8577, 22.7196], [77.1892, 32.2432]] },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('overpass-api.de')) {
      return new Response(JSON.stringify({
        elements: [
          {
            type: 'node',
            id: 101,
            lat: 32.248,
            lon: 77.181,
            tags: {
              name: 'Hadimba Devi Temple',
              'name:mr': 'हिडिंबा देवी मंदिर',
              'name:te': 'హిడింబా దేవి ఆలయం',
              'name:ml': 'ഹിഡിംബ ദേവി ക്ഷേത്രം',
              'name:gu': 'હિડિંબા દેવી મંદિર',
              amenity: 'place_of_worship',
            },
          },
          { type: 'node', id: 102, lat: 32.316, lon: 77.157, tags: { name: 'Solang Valley', tourism: 'viewpoint' } },
          { type: 'node', id: 103, lat: 32.241, lon: 77.190, tags: { name: 'Alpine Stay', tourism: 'hotel' } },
          { type: 'node', id: 104, lat: 32.246, lon: 77.187, tags: { name: 'Himalayan Cafe', amenity: 'restaurant' } },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('wikipedia.org/w/api.php')) {
      const sr = new URL(u).searchParams.get('srsearch') || 'Manali';
      return new Response(JSON.stringify({ query: { search: [{ title: sr.split(',')[0].trim() }] } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('wikipedia.org/api/rest_v1/page/summary')) {
      const langHost = new URL(u).hostname.split('.')[0];
      const title = decodeURIComponent(u.split('/').pop()).replace(/_/g, ' ');
      return new Response(JSON.stringify({
        title,
        extract: `${title} (${langHost}) mountain destination summary.`,
        content_urls: { desktop: { page: `https://${langHost}.wikipedia.org/wiki/${encodeURIComponent(title)}` } },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('api.open-meteo.com')) {
      return new Response(JSON.stringify({
        timezone: 'Asia/Kolkata',
        current: { temperature_2m: 12, relative_humidity_2m: 58, wind_speed_10m: 9, weather_code: 1 },
        daily: {
          time: ['2026-12-15', '2026-12-16'],
          weather_code: [1, 3],
          temperature_2m_max: [15, 13],
          temperature_2m_min: [4, 3],
          precipitation_probability_max: [10, 20],
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('api.frankfurter.app')) {
      return new Response(JSON.stringify({ amount: 1, base: 'INR', date: '2026-12-01', rates: { USD: 0.012 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('date.nager.at')) {
      return new Response(JSON.stringify([{ date: '2026-12-25', name: 'Christmas', localName: 'Christmas' }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    return new Response(JSON.stringify({}), { status: 404, headers: { 'content-type': 'application/json' } });
  };
}

async function call(method, url, body, { cookie = '', headers = {} } = {}) {
  const csrf = cookie ? (csrfByCookie.get(cookie) || '') : '';
  const res = await fetch(base + url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
      ...(method !== 'GET' && csrf ? { 'x-csrf-token': csrf } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setList = res.headers.getSetCookie?.() || [];
  let nextCookie = cookie;
  if (setList.length) {
    const jar = new Map(cookie.split(';').map((s) => s.trim()).filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; }));
    for (const raw of setList) {
      const pair = raw.split(';')[0]; const i = pair.indexOf('=');
      if (i > 0) {
        const k = pair.slice(0, i).trim(); const v = pair.slice(i + 1).trim();
        if (!v || /max-age=0/i.test(raw)) jar.delete(k); else jar.set(k, v);
      }
    }
    nextCookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  const nextCsrf = res.headers.get('x-csrf-token') || csrf;
  if (nextCookie && nextCsrf) csrfByCookie.set(nextCookie, nextCsrf);
  const json = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, body: json, data: json && json.data, cookie: nextCookie };
}

before(async () => {
  await connectDB();
  await runFoundation();
  await seed({ logger: () => { } });
  installMockProviders();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}/api`;
      resolve();
    });
  });
});

afterEach(() => {
  clearMemoryCache();
  delete process.env.DEFAULT_LOCALE;
});

after(async () => {
  global.fetch = origFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('locale utilities normalize 6 languages, BCP-47 tags, Accept-Language, and env default', () => {
  assert.deepEqual(SUPPORTED_LANGS, ['en', 'hi', 'mr', 'te', 'ml', 'gu']);
  assert.equal(isSupportedLanguage('hi-IN'), true);
  assert.equal(isSupportedLanguage('mr-IN'), true);
  assert.equal(normalizeLanguage('te-IN'), 'te');
  assert.equal(normalizeLanguage('fr-FR', 'gu'), 'gu');
  assert.equal(getBcp47('ml'), 'ml-IN');
  assert.equal(
    extractExplicitRequestLang({ get: (h) => (h.toLowerCase() === 'accept-language' ? 'fr-FR, ml-IN;q=0.9, en;q=0.8' : '') }),
    'ml',
  );
  process.env.DEFAULT_LOCALE = 'te-IN';
  assert.equal(getDefaultConfiguredLanguage(), 'te');
  delete process.env.DEFAULT_LOCALE;
  assert.equal(getDefaultConfiguredLanguage(), 'en');
});

test('backend MESSAGES share exact key parity across all 6 languages', () => {
  const enFlat = flattenKeys(MESSAGES.en);
  const enKeys = Object.keys(enFlat).sort();
  for (const lang of SUPPORTED_LANGS) {
    const flat = flattenKeys(MESSAGES[lang]);
    assert.deepEqual(Object.keys(flat).sort(), enKeys, `Key mismatch in backend messages for ${lang}`);
    for (const k of enKeys) {
      assert.ok(typeof flat[k] === 'string' && flat[k].trim().length > 0, `Empty message ${lang}.${k}`);
    }
  }
});

test('authenticated user preferredLanguage persists to MongoDB across login and profile updates', async () => {
  const csrfInit = await call('GET', '/auth/csrf');
  const loginRes = await call('POST', '/auth/login', {
    identifier: DEFAULT_DEMO_USER_EMAIL,
    password: DEFAULT_DEMO_USER_PASSWORD,
  }, {
    cookie: csrfInit.cookie,
    headers: { 'x-csrf-token': csrfInit.data.csrfToken },
  });
  assert.equal(loginRes.status, 200);
  let cookie = loginRes.cookie;

  const upd = await call('PUT', '/auth/me', { preferences: { preferredLanguage: 'mr' } }, { cookie });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.preferences.preferredLanguage, 'mr');
  assert.equal(upd.headers.get('content-language'), 'mr-IN');

  const meRes = await call('GET', '/auth/me', undefined, { cookie });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.data.preferences.preferredLanguage, 'mr');

  // Invalid language code should fail validation with localized Telugu error when requested
  const bad = await call('PUT', '/auth/me', { preferences: { preferredLanguage: 'xx' } }, {
    cookie,
    headers: { 'X-TraveX-Lang': 'te' },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get('content-language'), 'te-IN');
  assert.match(bad.body.message, /[\u0C00-\u0C7F]/);

  // Restore to English default for clean shared fixture state
  await call('PUT', '/auth/me', { preferences: { preferredLanguage: 'en' } }, { cookie });
});

test('planner APIs return localized content across en, hi, mr, te, ml, gu with valid finite metrics', async () => {
  const scriptRegex = {
    en: /[A-Za-z]/,
    hi: /[\u0900-\u097F]/,
    mr: /[\u0900-\u097F]/,
    te: /[\u0C00-\u0C7F]/,
    ml: /[\u0D00-\u0D7F]/,
    gu: /[\u0A80-\u0AFF]/,
  };

  for (const lang of SUPPORTED_LANGS) {
    const itRes = await call('POST', '/planner/itinerary', {
      from: 'Indore',
      to: 'Manali',
      days: 3,
      travellers: 2,
      style: 'balanced',
      interests: ['nature'],
      lang,
    });
    assert.equal(itRes.status, 200, `Itinerary failed for ${lang}`);
    assert.equal(itRes.headers.get('content-language'), `${lang}-IN`);

    const d = itRes.data;
    assert.equal(d.days, 3);
    assert.ok(d.itineraryDays.length === 3);
    assert.ok(scriptRegex[lang].test(d.itineraryDays[0].title), `Day 1 title not localized for ${lang}`);
    assert.ok(scriptRegex[lang].test(d.comparison.disclaimer), `Disclaimer not localized for ${lang}`);
    assert.ok(scriptRegex[lang].test(d.budgetSummary.breakdown[0].label), `Budget label not localized for ${lang}`);
    assert.ok(scriptRegex[lang].test(d.addOns.disclaimer), `Add-ons disclaimer not localized for ${lang}`);
    assert.ok(scriptRegex[lang].test(d.explore.tips[0]), `Explore tips not localized for ${lang}`);
    assert.ok(Number.isFinite(d.budgetSummary.totalGroupCostInr) && d.budgetSummary.totalGroupCostInr > 0);
    assert.ok(Number.isFinite(d.comparison.distanceKm) && d.comparison.distanceKm > 0);
    assert.ok(!JSON.stringify(d).includes('NaN'), `NaN appeared in ${lang} planner output`);
  }
});

test('discovery personal suggestions and trip Q&A adapt across Indic languages', async () => {
  const mlSuggest = await call('POST', '/discover/personal-suggestions', {
    likes: ['mountains', 'peaceful'],
    dislikes: ['crowded'],
    lang: 'ml',
  });
  assert.equal(mlSuggest.status, 200);
  assert.ok(Array.isArray(mlSuggest.data.suggestions) && mlSuggest.data.suggestions.length > 0);
  assert.match(mlSuggest.data.summary, /[\u0D00-\u0D7F]/);
  assert.match(mlSuggest.data.suggestions[0].reason, /[\u0D00-\u0D7F]/);

  const guAsk = await call('POST', '/discover/trips/rishikesh-adventure-weekend/ask', {
    question: 'What is included?',
    lang: 'gu',
  });
  assert.equal(guAsk.status, 200);
  assert.equal(guAsk.headers.get('content-language'), 'gu-IN');
  assert.ok(typeof guAsk.data.answer === 'string' && guAsk.data.answer.length > 5);
});

test('backend HTTP_MESSAGES share exact key parity across all 6 languages', () => {
  const enFlat = flattenKeys(HTTP_MESSAGES.en);
  const enKeys = Object.keys(enFlat).sort();
  for (const lang of SUPPORTED_LANGS) {
    const flat = flattenKeys(HTTP_MESSAGES[lang]);
    assert.deepEqual(Object.keys(flat).sort(), enKeys, `HTTP_MESSAGES key mismatch for ${lang}`);
    for (const k of enKeys) {
      assert.ok(typeof flat[k] === 'string' && flat[k].trim().length > 0, `Empty http message ${lang}.${k}`);
    }
  }
  assert.match(msg('hi', 'bookings.notFound'), /[\u0900-\u097F]/);
  assert.match(msg('mr', 'groups.onlyMembers'), /[\u0900-\u097F]/);
  assert.match(msg('te', 'shares.selectTrustedContact'), /[\u0C00-\u0C7F]/);
  assert.match(msg('ml', 'operator.packageNotFound'), /[\u0D00-\u0D7F]/);
  assert.match(msg('gu', 'admin.userNotFound'), /[\u0A80-\u0AFF]/);
});

test('emails, AI normalise, discovery summarise, planner checklist, and voice capabilities localize across all 6 languages', async () => {
  const scriptRegex = {
    en: /[A-Za-z]/,
    hi: /[\u0900-\u097F]/,
    mr: /[\u0900-\u097F]/,
    te: /[\u0C00-\u0C7F]/,
    ml: /[\u0D00-\u0D7F]/,
    gu: /[\u0A80-\u0AFF]/,
  };

  for (const lang of SUPPORTED_LANGS) {
    const rx = scriptRegex[lang];
    const otpMail = accountVerificationOtpTemplate({ name: 'Aarav', otp: '123456', ttlMinutes: 10, lang });
    assert.ok(otpMail.html.includes(`lang="${lang}"`), `OTP html lang attr for ${lang}`);
    assert.ok(rx.test(otpMail.subject), `OTP subject not localized for ${lang}`);

    const bkMail = bookingNotificationTemplate({
      kind: 'booking_confirmed',
      userName: 'Aarav',
      reference: 'TVX-101',
      tripTitle: 'Manali Trek',
      destination: 'Manali',
      totalAmount: 12000,
      lang,
    });
    assert.ok(bkMail.html.includes(`lang="${lang}"`));
    assert.ok(rx.test(bkMail.subject), `Booking email subject not localized for ${lang}`);

    const welMail = welcomeEmailTemplate({ name: 'Aarav', email: 'a@example.com', role: 'traveler', dashboardUrl: 'https://travex.app', lang });
    assert.ok(rx.test(welMail.subject), `Welcome subject not localized for ${lang}`);

    const normAi = normaliseAiPackage({ title: 'Manali Escape', destination: 'Manali' }, 'Manali Escape Trip', lang);
    assert.ok(normAi.missing.some((m) => rx.test(m)), `AI missing fields not localized for ${lang}`);

    const sumText = summarise({ moods: ['mountains'], budget: 'under_5k' }, new Date(), lang);
    assert.ok(rx.test(sumText), `Discovery summarise not localized for ${lang}`);

    const tp = buildTravellerProfile({ travellers: 2, travellerAges: [30, 8], lang });
    assert.ok(rx.test(tp.summaryLabel), `Traveller profile not localized for ${lang}`);

    const checklist = buildPreDepartureChecklist({ destinationName: 'Manali', days: 3, travellers: 2, travellerProfile: tp, lang });
    assert.ok(checklist.categories.length > 0 && rx.test(checklist.categories[0].label), `Checklist category not localized for ${lang}`);

    const voiceCap = getVoiceProviderCapabilities(lang);
    assert.deepEqual(voiceCap.supportedLanguages, ['en-IN', 'hi-IN', 'mr-IN', 'te-IN', 'ml-IN', 'gu-IN']);
    const prevSpeech = process.env.GOOGLE_CLOUD_SPEECH_API_KEY;
    const prevAiKey = process.env.AI_API_KEY;
    delete process.env.GOOGLE_CLOUD_SPEECH_API_KEY;
    delete process.env.AI_API_KEY;
    const sttRes = await transcribeAudioBuffer({ audioBase64: 'AA==', lang });
    if (prevSpeech !== undefined) process.env.GOOGLE_CLOUD_SPEECH_API_KEY = prevSpeech;
    if (prevAiKey !== undefined) process.env.AI_API_KEY = prevAiKey;
    assert.ok(rx.test(sttRes.message), `Voice fallback message not localized for ${lang}`);

    const chatRes = await call('POST', '/discover/assistant/chat', { text: 'Explore Jaipur', lang });
    assert.equal(chatRes.status, 200);
    assert.ok(rx.test(chatRes.data.replyText), `Voice assistant reply not localized for ${lang}`);
  }
});
