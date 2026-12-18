const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-voice-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-voice-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.AI_RATE_LIMIT_PER_MIN = '200';
delete process.env.AMADEUS_API_KEY;
delete process.env.AMADEUS_API_SECRET;
delete process.env.AVIATIONSTACK_API_KEY;
delete process.env.GOOGLE_CLOUD_SPEECH_API_KEY;
delete process.env.GOOGLE_CLOUD_TTS_API_KEY;
delete process.env.AI_API_KEY;

const { connectDB, disconnectDB } = require('../src/config/db');
const { seed, DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD } = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const { clearMemoryCache } = require('../src/services/providers/cache');
const {
  normalizeDigits,
  extractDays,
  extractTravellers,
  extractBudget,
  extractRouteNames,
} = require('../src/services/consultant/assistantEngine');
const {
  STUDIO_VOICES,
  pcm16ToWavBuffer,
  getVoiceProviderCapabilities,
  transcribeAudioBuffer,
  synthesizeSpeech,
  setVoiceFetch,
} = require('../src/services/voice/speechProviders');
const { toSpokenText } = require('../src/services/consultant/i18n');
const app = require('../src/app');

let server;
let base;
const origFetch = global.fetch;

const CITY_COORDS = {
  indore: { lat: 22.7196, lng: 75.8577, state: 'Madhya Pradesh' },
  bhopal: { lat: 23.2599, lng: 77.4126, state: 'Madhya Pradesh' },
  manali: { lat: 32.2432, lng: 77.1892, state: 'Himachal Pradesh' },
  goa: { lat: 15.2993, lng: 74.1240, state: 'Goa' },
  jaipur: { lat: 26.9124, lng: 75.7873, state: 'Rajasthan' },
  delhi: { lat: 28.6139, lng: 77.2090, state: 'Delhi' },
  kerala: { lat: 9.9312, lng: 76.2673, state: 'Kerala' },
  kochi: { lat: 9.9312, lng: 76.2673, state: 'Kerala' },
  udaipur: { lat: 24.5854, lng: 73.7125, state: 'Rajasthan' },
};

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
  Kerala: [
    { type: 'node', id: 401, lat: 9.967, lon: 76.242, tags: { name: 'Fort Kochi Chinese Nets', tourism: 'attraction' } },
    { type: 'node', id: 402, lat: 9.957, lon: 76.259, tags: { name: 'Mattancherry Palace', historic: 'palace' } },
    { type: 'node', id: 403, lat: 9.966, lon: 76.244, tags: { name: 'Brunton Boatyard', tourism: 'hotel' } },
  ],
  Udaipur: [
    { type: 'node', id: 501, lat: 24.576, lon: 73.683, tags: { name: 'City Palace Udaipur', historic: 'palace' } },
    { type: 'node', id: 502, lat: 24.572, lon: 73.679, tags: { name: 'Lake Pichola', natural: 'lake' } },
    { type: 'node', id: 503, lat: 24.581, lon: 73.682, tags: { name: 'Mewar Haveli', tourism: 'hotel' } },
  ],
};

function installMockProviders() {
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:')) return origFetch(url, opts);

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

    if (u.includes('overpass-api.de')) {
      const decoded = decodeURIComponent(String(opts?.body || ''));
      let elements = SAMPLE_POIS.Manali;
      if (decoded.includes('15.')) elements = SAMPLE_POIS.Goa;
      else if (decoded.includes('26.')) elements = SAMPLE_POIS.Jaipur;
      else if (decoded.includes('9.9')) elements = SAMPLE_POIS.Kerala;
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
        extract: `${title} is a popular Indian destination with historic sites, food, and scenery.`,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (u.includes('api.open-meteo.com')) {
      return new Response(JSON.stringify({
        timezone: 'Asia/Kolkata',
        current: { temperature_2m: 21, relative_humidity_2m: 58, weather_code: 1, wind_speed_10m: 8 },
        daily: {
          time: ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'],
          weather_code: [0, 1, 2, 0],
          temperature_2m_max: [23, 22, 21, 24],
          temperature_2m_min: [10, 10, 11, 12],
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    return origFetch(url, opts);
  };
}

const csrfByCookie = new Map();

async function call(method, url, body, cookie = '', headers = {}) {
  const csrf = cookie ? (csrfByCookie.get(cookie) || '') : '';
  const res = await origFetch(base + url, {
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
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    nextCookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  const nextCsrf = res.headers.get('x-csrf-token') || csrf;
  if (nextCookie && nextCsrf) csrfByCookie.set(nextCookie, nextCsrf);
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('audio/')) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, contentType, buffer: buf, cookie: nextCookie };
  }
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
  setVoiceFetch(null);
  clearMemoryCache();
  delete process.env.GOOGLE_CLOUD_SPEECH_API_KEY;
  delete process.env.GOOGLE_CLOUD_TTS_API_KEY;
  delete process.env.AI_API_KEY;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('NLU extractors handle Indic numerals, number words, budgets, and mixed-language routes', () => {
  assert.equal(normalizeDigits('४ दिवस आणि ३ जण'), '4 दिवस आणि 3 जण');
  assert.equal(extractDays('पाच दिवस सहल'), 5);
  assert.equal(extractDays('Create a four-day itinerary for Kerala'), 4);
  assert.equal(extractTravellers('How much will this cost for three people?'), 3);
  assert.equal(extractBudget('Trip under 25k for 2 people'), 25000);
  assert.equal(extractBudget('Budget around ₹18,500'), 18500);

  const enRoute = extractRouteNames('I want to plan a five-day trip from Indore to Manali');
  assert.equal(enRoute.from, 'Indore');
  assert.equal(enRoute.to, 'Manali');

  const mrRoute = extractRouteNames('इंदूर ते मनाली ५ दिवस');
  assert.ok(mrRoute.from && mrRoute.to);
});

test('Voice assistant status reports honest capabilities and core travel intents work end-to-end', async () => {
  installMockProviders();

  const statusRes = await call('GET', '/api/discover/assistant/status');
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.data.voice.stt.cloudConfigured, false);
  assert.equal(statusRes.data.voice.tts.cloudConfigured, false);
  assert.deepEqual(statusRes.data.voice.supportedLanguages, ['en-IN', 'hi-IN', 'mr-IN', 'te-IN', 'ml-IN', 'gu-IN']);

  // 1. Plan 5-day trip Indore -> Manali
  const plan = await call('POST', '/api/discover/assistant/chat', {
    text: 'I want to plan a five-day trip from Indore to Manali',
  });
  assert.equal(plan.status, 200);
  assert.ok(plan.data.sessionId);
  assert.equal(plan.data.speechLang, 'en-IN');
  assert.ok(plan.data.cards?.itineraryDays?.length > 0);
  assert.ok(plan.data.cards?.budget?.totalGroupCostInr > 0);
  assert.ok(plan.data.spokenText && !plan.data.spokenText.includes('**'));

  // 2. Compare cheapest way Bhopal -> Goa + follow-up "second option"
  const compare = await call('POST', '/api/discover/assistant/chat', {
    text: 'Find the cheapest way to reach Goa from Bhopal',
  });
  assert.equal(compare.status, 200);
  assert.equal(compare.data.intent, 'compare_modes');
  assert.ok(compare.data.cards?.modes?.length >= 2);

  const secondOpt = await call('POST', '/api/discover/assistant/chat', {
    sessionId: compare.data.sessionId,
    text: 'Tell me about the second option',
  });
  assert.equal(secondOpt.status, 200);
  assert.equal(secondOpt.data.intent, 'follow_up_second_option');
  assert.ok(secondOpt.data.cards?.comparisonMode?.label);

  // 3. Explore Jaipur
  const explore = await call('POST', '/api/discover/assistant/chat', {
    text: 'What are some good places to explore near Jaipur?',
  });
  assert.equal(explore.status, 200);
  assert.equal(explore.data.intent, 'explore_places');
  assert.ok(explore.data.cards?.attractions?.some((a) => /Amber|Hawa/i.test(a.name)));

  // 4. Create 4-day Kerala itinerary
  const kerala = await call('POST', '/api/discover/assistant/chat', {
    text: 'Create a four-day itinerary for Kerala',
  });
  assert.equal(kerala.status, 200);
  assert.equal(kerala.data.intent, 'itinerary');
  assert.equal(kerala.data.cards?.itineraryDays?.length, 4);
});

test('Multi-turn conversation state preserves and updates budget, days, hotels, and destination safely', async () => {
  installMockProviders();

  // Turn 1: Budget for 3 days Delhi -> Udaipur for 3 people
  const t1 = await call('POST', '/api/discover/assistant/chat', {
    text: 'How much will a 3 day trip from Delhi to Udaipur cost for three people?',
  });
  assert.equal(t1.status, 200);
  assert.equal(t1.data.intent, 'budget_calculate');
  const sid = t1.data.sessionId;
  const origCost = t1.data.cards.budget.totalGroupCostInr;
  assert.ok(origCost > 0);

  // Turn 2: "Make it more affordable" -> drops cost
  const t2 = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    text: 'Make it more affordable',
  });
  assert.equal(t2.status, 200);
  assert.ok(t2.data.cards.budget.totalGroupCostInr <= origCost);

  // Turn 3: "Add one more day" -> extends duration (3 -> 4)
  const t3 = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    text: 'Add one more day',
  });
  assert.equal(t3.status, 200);
  assert.ok(t3.data.replyText.includes('4') || t3.data.cards.budget.totalGroupCostInr >= t2.data.cards.budget.totalGroupCostInr);

  // Turn 4: "Actually, change the destination to Manali"
  const t4 = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    text: 'Actually, change the destination to Manali',
  });
  assert.equal(t4.status, 200);
  assert.match(t4.data.replyText, /Manali/i);

  // Turn 5: Hotels at Manali + "Explain that hotel again"
  const t5 = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    text: 'Find some affordable hotels at Manali',
  });
  assert.equal(t5.status, 200);
  assert.equal(t5.data.intent, 'accommodation_addons');
  assert.ok(t5.data.cards?.addOns?.length > 0);

  const t6 = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    text: 'Explain that hotel again',
  });
  assert.equal(t6.status, 200);
  assert.equal(t6.data.intent, 'follow_up_hotel');
  assert.ok(t6.data.cards?.addOns?.length > 0);

  // Clear session
  const cleared = await call('POST', '/api/discover/assistant/clear', { sessionId: sid });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.cleared, true);
});

test('Confirmed itinerary saving, session isolation, payment guard, navigation, and all 5 languages work safely', async () => {
  installMockProviders();

  const auth = await call('POST', '/api/auth/login', {
    identifier: DEFAULT_DEMO_USER_EMAIL,
    password: DEFAULT_DEMO_USER_PASSWORD,
  });
  assert.equal(auth.status, 200);
  const cookie = auth.cookie;

  // Build an itinerary in user's session
  const itRes = await call('POST', '/api/discover/assistant/chat', {
    text: 'Plan a 3 day trip from Indore to Manali',
  }, cookie);
  assert.equal(itRes.status, 200);
  const sid = itRes.data.sessionId;

  // Request save -> requires confirmation instead of auto-saving silently
  const saveAsk = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    text: 'Save this itinerary',
  }, cookie);
  assert.equal(saveAsk.status, 200);
  assert.equal(saveAsk.data.requiresConfirmation?.action, 'save_itinerary');

  // Unauthenticated session cannot hijack user's session state
  const hijack = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    confirmedAction: 'save_itinerary',
  });
  assert.equal(hijack.status, 200);
  assert.equal(hijack.data.clientAction?.type, 'navigate');
  assert.match(hijack.data.clientAction.to, /^\/login/);

  // Confirmed save on authenticated session persists real SavedItinerary
  const saveOk = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    confirmedAction: 'save_itinerary',
  }, cookie);
  assert.equal(saveOk.status, 200);
  assert.ok(saveOk.data.savedItineraryId);

  // Payment / account deletion via voice must be refused
  const payGuard = await call('POST', '/api/discover/assistant/chat', {
    sessionId: sid,
    text: 'Pay now and charge my card',
  }, cookie);
  assert.equal(payGuard.status, 200);
  assert.equal(payGuard.data.intent, 'payment_blocked');

  // Navigation intent returns SPA route without reload
  const nav = await call('POST', '/api/discover/assistant/chat', {
    text: 'Open Explore Trips',
  });
  assert.equal(nav.status, 200);
  assert.equal(nav.data.intent, 'navigate');
  assert.equal(nav.data.clientAction?.to, '/india');

  // Check native responses across hi, mr, te, ml, gu mid-session
  const langChecks = [
    ['hi', 'hi-IN', /[\u0900-\u097F]/],
    ['mr', 'mr-IN', /[\u0900-\u097F]/],
    ['te', 'te-IN', /[\u0C00-\u0C7F]/],
    ['ml', 'ml-IN', /[\u0D00-\u0D7F]/],
    ['gu', 'gu-IN', /[\u0A80-\u0AFF]/],
  ];
  for (const [code, bcp47, regex] of langChecks) {
    const langRes = await call('POST', '/api/discover/assistant/chat', {
      sessionId: sid,
      text: 'Explore Manali',
    }, cookie, { 'X-TraveX-Lang': code });
    assert.equal(langRes.status, 200);
    assert.equal(langRes.data.speechLang, bcp47);
    assert.match(langRes.data.replyText, regex);
  }
});

test('Speech-to-text and Text-to-speech adapters handle unconfigured, invalid size, and mocked Google Cloud endpoints cleanly', async () => {
  // Unconfigured graceful fallbacks
  const unconfStt = await transcribeAudioBuffer({ audioBase64: Buffer.from('abc').toString('base64'), lang: 'mr' });
  assert.equal(unconfStt.configured, false);
  const unconfTts = await synthesizeSpeech({ text: 'Hello', lang: 'te' });
  assert.equal(unconfTts.configured, false);

  const httpUnconfSpeak = await call('POST', '/api/discover/assistant/speak', { text: 'Hello' });
  assert.equal(httpUnconfSpeak.status, 200);
  assert.equal(httpUnconfSpeak.data.configured, false);

  // Configured Google Cloud mocks
  process.env.GOOGLE_CLOUD_SPEECH_API_KEY = 'fake-speech-key';
  process.env.GOOGLE_CLOUD_TTS_API_KEY = 'fake-tts-key';

  const cap = getVoiceProviderCapabilities();
  assert.equal(cap.stt.cloudConfigured, true);
  assert.equal(cap.tts.cloudConfigured, true);

  let sttBodyCaptured = null;
  let ttsBodyCaptured = null;
  setVoiceFetch(async (url, opts) => {
    const u = String(url);
    if (u.startsWith('https://speech.googleapis.com/')) {
      sttBodyCaptured = JSON.parse(opts.body);
      return new Response(JSON.stringify({
        results: [{ alternatives: [{ transcript: 'इंदूर ते मनाली 5 days' }] }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.startsWith('https://texttospeech.googleapis.com/')) {
      ttsBodyCaptured = JSON.parse(opts.body);
      return new Response(JSON.stringify({
        audioContent: Buffer.from('ID3-FAKE-MP3').toString('base64'),
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  // Oversized audio (>4MB) rejected cleanly with 413
  const tooBigB64 = 'A'.repeat(6 * 1024 * 1024);
  const bigRes = await call('POST', '/api/discover/assistant/transcribe', {
    audioBase64: tooBigB64,
    mimeType: 'audio/webm',
  });
  assert.equal(bigRes.status, 413);

  // Mixed-language STT includes primary regional code + en-IN alternative
  const sttRes = await call('POST', '/api/discover/assistant/transcribe', {
    audioBase64: Buffer.from('fake-webm-opus').toString('base64'),
    mimeType: 'audio/webm',
    lang: 'mr',
  });
  assert.equal(sttRes.status, 200);
  assert.equal(sttRes.data.configured, true);
  assert.equal(sttRes.data.transcript, 'इंदूर ते मनाली 5 days');
  assert.equal(sttBodyCaptured.config.languageCode, 'mr-IN');
  assert.deepEqual(sttBodyCaptured.config.alternativeLanguageCodes, ['en-IN']);

  // Cloud TTS returns audio/mpeg buffer directly
  const ttsRes = await call('POST', '/api/discover/assistant/speak', {
    text: 'నమస్కారం, మీ ప్రయాణం సిద్ధంగా ఉంది',
    speakingRate: 1.15,
    lang: 'te',
  });
  assert.equal(ttsRes.status, 200);
  assert.match(ttsRes.contentType, /audio\/mpeg/);
  assert.equal(ttsRes.buffer.toString(), 'ID3-FAKE-MP3');
  assert.equal(ttsBodyCaptured.voice.languageCode, 'te-IN');
  assert.equal(ttsBodyCaptured.audioConfig.speakingRate, 1.15);
});

test('Gemini Neural TTS converts 24kHz PCM to valid WAV, caches studio voices, and expands spoken text naturally', async () => {
  // WAV container header verification
  const rawPcm = Buffer.alloc(480, 1);
  const wav = pcm16ToWavBuffer(rawPcm, 24000, 1, 16);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(40), 480);
  assert.equal(wav.length, 44 + 480);

  // Natural spoken formatting check
  const spoken = toSpokenText('**Manali** ~₹14,500 · 420 km → **Jaipur**', 'en');
  assert.ok(!spoken.includes('**'));
  assert.match(spoken, /about 14500 rupees/i);
  assert.match(spoken, /420 kilometers to Jaipur/i);

  // Gemini Neural TTS activation via AI_API_KEY when Google Cloud TTS key is unset
  const prevBaseUrl = process.env.AI_BASE_URL;
  process.env.AI_API_KEY = 'fake-gemini-key';
  process.env.AI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
  let geminiCalls = 0;

  try {
    const cap = getVoiceProviderCapabilities();
    assert.equal(cap.tts.cloudConfigured, true);
    assert.equal(cap.tts.provider, 'gemini_neural_tts');
    assert.equal(cap.stt.supportsInterimStreaming, true);
    assert.ok(STUDIO_VOICES.some((v) => v.id === 'Zephyr'));

    setVoiceFetch(async (url, opts) => {
      assert.match(String(url), /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-(?:3\.8-flash|2\.5-flash-preview)-tts:generateContent/);
      geminiCalls += 1;
      const body = JSON.parse(opts.body);
      assert.equal(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Aoede');
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              inlineData: {
                mimeType: 'audio/L16;codec=pcm;rate=24000',
                data: rawPcm.toString('base64'),
              },
            }],
          },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    });

    const first = await call('POST', '/api/discover/assistant/speak', {
      text: 'Hi! I am Travion.',
      voiceName: 'Aoede',
      lang: 'en',
    });
    assert.equal(first.status, 200);
    assert.match(first.contentType, /audio\/wav/);
    assert.equal(first.buffer.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(geminiCalls, 1);

    // Second identical request hits in-memory TTS cache without extra API call
    const cached = await call('POST', '/api/discover/assistant/speak', {
      text: 'Hi! I am Travion.',
      voiceName: 'Aoede',
      lang: 'en',
    });
    assert.equal(cached.status, 200);
    assert.equal(geminiCalls, 1);

    // Gemini Audio STT fallback works via AI_API_KEY when GOOGLE_CLOUD_SPEECH_API_KEY is unset
    assert.equal(cap.stt.cloudConfigured, true);
    assert.equal(cap.stt.provider, 'gemini_audio_stt');
    setVoiceFetch(async (url) => {
      assert.match(String(url), /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent/);
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify({ transcript: 'Show me desert trips in Rajasthan' }) }],
          },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const sttGemini = await call('POST', '/api/discover/assistant/transcribe', {
      audioBase64: rawPcm.toString('base64'),
      mimeType: 'audio/webm;codecs=opus',
      lang: 'en',
    });
    assert.equal(sttGemini.status, 200);
    assert.equal(sttGemini.data.provider, 'gemini_audio_stt');
    assert.equal(sttGemini.data.transcript, 'Show me desert trips in Rajasthan');
  } finally {
    if (prevBaseUrl === undefined) delete process.env.AI_BASE_URL;
    else process.env.AI_BASE_URL = prevBaseUrl;
  }
});

test('Travion identity, natural voice greetings, bare follow-ups, and trip discovery phrasings work cleanly', async () => {
  installMockProviders();

  // 1. Greeting & Travion introduction
  const greet = await call('POST', '/api/discover/assistant/chat', { text: 'Hey Travion' });
  assert.equal(greet.status, 200);
  assert.equal(greet.data.intent, 'greeting');
  assert.match(greet.data.replyText, /Travion/i);

  // 2. Destination-only plan -> asks days -> bare number reply "5" finishes itinerary
  const askDays = await call('POST', '/api/discover/assistant/chat', {
    sessionId: greet.data.sessionId,
    text: 'I want to plan a trip to Goa',
  });
  assert.equal(askDays.status, 200);
  assert.equal(askDays.data.followUpQuestion, true);

  const followDays = await call('POST', '/api/discover/assistant/chat', {
    sessionId: greet.data.sessionId,
    text: '5',
  });
  assert.equal(followDays.status, 200);
  assert.match(followDays.data.replyText, /\b5-day\b/i);
  assert.ok(followDays.data.cards?.itineraryDays?.length >= 4);
  assert.match(followDays.data.replyText, /Goa/i);

  // 3. Natural phrasing: "Hey Travion show me Goa trips under 25000" searches live trips instead of navigating
  const findTrips = await call('POST', '/api/discover/assistant/chat', {
    text: 'Hey Travion show me Goa trips under 25000',
  });
  assert.equal(findTrips.status, 200);
  assert.equal(findTrips.data.intent, 'discover_group_trips');
  assert.ok(!findTrips.data.clientAction, 'Filtered trip discovery query should search trips, not just redirect');

  // 4. "Tell me about Jaipur" maps to explore_places cleanly
  const tellMe = await call('POST', '/api/discover/assistant/chat', {
    text: 'Tell me about Jaipur',
  });
  assert.equal(tellMe.status, 200);
  assert.equal(tellMe.data.intent, 'explore_places');
  assert.ok(tellMe.data.cards?.attractions?.length > 0);
});
