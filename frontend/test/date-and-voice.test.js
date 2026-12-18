import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clampFutureDate, todayInputDate, toInputDate } from '../src/lib/format.js';
import { createVoiceRecognizer } from '../src/lib/voice/recognition.js';
import { STUDIO_VOICE_OPTIONS, parseStudioVoiceId, rankBrowserVoices } from '../src/lib/voice/synthesis.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const feSrcRoot = path.resolve(__dirname, '../src');

function walkFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else if (/\.(js|jsx)$/.test(ent.name)) out.push(p);
  }
  return out;
}

test('todayInputDate formats local YYYY-MM-DD and clampFutureDate disables past dates', () => {
  const today = todayInputDate();
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(today, toInputDate(new Date()));

  const past = '2020-01-01';
  const future = '2099-12-31';
  assert.equal(clampFutureDate(past, today), today);
  assert.equal(clampFutureDate(today, today), today);
  assert.equal(clampFutureDate(future, today), future);
  assert.equal(clampFutureDate('', today), '');
});

test('every HTML date input in frontend enforces a min date constraint', () => {
  const offenders = [];
  for (const filePath of walkFiles(feSrcRoot)) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const tags = raw.match(/<(?:input|Input)\b[^>]*type=["']date["'][^>]*>/gs) || [];
    for (const tag of tags) {
      if (!/\bmin=/.test(tag)) {
        offenders.push(`${path.relative(feSrcRoot, filePath)}: ${tag}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `Found date inputs missing min constraint:\n${offenders.join('\n')}`);
});

test('createVoiceRecognizer delivers captured speech on finish() and discards on stop()', () => {
  const prevWindow = globalThis.window;
  const instances = [];

  class FakeSpeechRecognition {
    constructor() {
      this.lang = 'en-IN';
      this.interimResults = true;
      this.continuous = false;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
      instances.push(this);
    }

    start() {}

    stop() {
      this.onend?.();
    }

    abort() {
      this.onend?.();
    }
  }

  globalThis.window = {
    SpeechRecognition: FakeSpeechRecognition,
  };

  try {
    const finals = [];
    const interims = [];
    const states = [];
    const errors = [];
    let cloudFlag = false;

    const recCtrl = createVoiceRecognizer({
      lang: 'en',
      cloudSttEnabled: () => cloudFlag,
      onInterim: (t) => interims.push(t),
      onFinal: (t) => finals.push(t),
      onError: (e) => errors.push(e),
      onStateChange: (s) => states.push(s),
    });

    // 1. Speaking then clicking Stop (finish) delivers captured transcript instead of discarding it
    recCtrl.start('en');
    const inst1 = instances[instances.length - 1];
    assert.equal(inst1.lang, 'en-IN');
    inst1.onresult({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: 'Plan a trip to Manali' } }],
    });
    assert.deepEqual(interims, ['Plan a trip to Manali']);

    recCtrl.finish();
    assert.deepEqual(finals, ['Plan a trip to Manali']);
    assert.deepEqual(errors, []);

    // 2. Cancelling via stop() discards pending interim text
    recCtrl.start('mr');
    const inst2 = instances[instances.length - 1];
    assert.equal(inst2.lang, 'mr-IN');
    inst2.onresult({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'Discard me' } }],
    });
    recCtrl.stop();
    assert.deepEqual(finals, ['Plan a trip to Manali']);

    // 3. Language updates dynamically via setLanguage and capability check stays fresh
    cloudFlag = true;
    recCtrl.setLanguage('gu');
    recCtrl.start();
    const inst3 = instances[instances.length - 1];
    assert.equal(inst3.lang, 'gu-IN');
    recCtrl.stop();
  } finally {
    globalThis.window = prevWindow;
  }
});

test('createVoiceRecognizer streams word-by-word interims continuously and auto-finalizes after silence', async () => {
  const prevWindow = globalThis.window;
  const instances = [];

  class FakeContinuousSpeech {
    constructor() {
      this.lang = 'en-IN';
      this.interimResults = false;
      this.continuous = false;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
      instances.push(this);
    }

    start() {}

    stop() { this.onend?.(); }

    abort() { this.onend?.(); }
  }

  globalThis.window = { SpeechRecognition: FakeContinuousSpeech };

  try {
    const interims = [];
    const finals = [];
    const rec = createVoiceRecognizer({
      lang: 'en',
      autoFinalize: true,
      finalSilenceMs: 25,
      interimSilenceMs: 45,
      onInterim: (t) => interims.push(t),
      onFinal: (t) => finals.push(t),
    });

    rec.start('en');
    const inst = instances[0];
    assert.equal(inst.continuous, true);
    assert.equal(inst.interimResults, true);

    inst.onresult({ results: [{ isFinal: false, 0: { transcript: 'Plan' } }] });
    inst.onresult({ results: [{ isFinal: false, 0: { transcript: 'Plan' } }] });
    inst.onresult({ results: [{ isFinal: false, 0: { transcript: 'Plan a trip' } }] });
    inst.onresult({ results: [{ isFinal: true, 0: { transcript: 'Plan a trip to Goa' } }] });

    assert.deepEqual(interims, ['Plan', 'Plan a trip', 'Plan a trip to Goa']);
    assert.deepEqual(finals, []);

    await new Promise((resolve) => setTimeout(resolve, 65));
    assert.deepEqual(finals, ['Plan a trip to Goa']);
  } finally {
    globalThis.window = prevWindow;
  }
});

test('rankBrowserVoices prioritizes natural neural voices and studio voice IDs parse cleanly', () => {
  const mockVoices = [
    { name: 'Microsoft David Desktop', lang: 'en-US', localService: true, voiceURI: 'david' },
    { name: 'Google हिन्दी', lang: 'hi-IN', localService: false, voiceURI: 'g-hi' },
    { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', localService: false, voiceURI: 'neerja' },
  ];
  const rankedEn = rankBrowserVoices(mockVoices, 'en');
  assert.equal(rankedEn[0].voiceURI, 'neerja');
  assert.equal(rankedEn[rankedEn.length - 1].voiceURI, 'david');

  assert.ok(STUDIO_VOICE_OPTIONS.some((v) => v.voiceName === 'Zephyr'));
  assert.equal(parseStudioVoiceId('studio:Aoede'), 'Aoede');
  assert.equal(parseStudioVoiceId('browser:auto'), '');
});

test('VoiceAssistantWidget supports smooth non-blocking minimize, outside-scroll auto-dock, live transcript bubble, and voice preview', () => {
  const widgetSrc = fs.readFileSync(path.join(feSrcRoot, 'components/assistant/VoiceAssistantWidget.jsx'), 'utf8');
  const ctxSrc = fs.readFileSync(path.join(feSrcRoot, 'lib/assistantContext.jsx'), 'utf8');
  const synthSrc = fs.readFileSync(path.join(feSrcRoot, 'lib/voice/synthesis.js'), 'utf8');

  assert.match(widgetSrc, /data-testid="live-voice-bubble"/);
  assert.match(widgetSrc, /data-testid="voice-preview-button"/);
  assert.match(widgetSrc, /translate-x-full/);
  assert.doesNotMatch(widgetSrc, /aria-modal="true"/);
  assert.match(widgetSrc, /addEventListener\('wheel'/);
  assert.match(widgetSrc, /addEventListener\('scroll'/);
  assert.match(widgetSrc, /chatScrollRef/);
  assert.doesNotMatch(widgetSrc, /scrollIntoView/);
  assert.match(synthSrc, /res instanceof Blob/);
  assert.match(ctxSrc, /location\.pathname/);
  assert.match(ctxSrc, /liveTranscript/);
});

test('Leaflet map components clamp fitBounds zoom and render route stops', () => {
  for (const rel of ['components/TripMap.jsx', 'components/DynamicRouteMap.jsx']) {
    const raw = fs.readFileSync(path.join(feSrcRoot, rel), 'utf8');
    assert.match(raw, /fitBounds\([^\n]*maxZoom:/, `${rel} must specify maxZoom on fitBounds`);
  }
  const tripMap = fs.readFileSync(path.join(feSrcRoot, 'components/TripMap.jsx'), 'utf8');
  assert.match(tripMap, /\bstops\b/, 'TripMap must accept route stops prop');
});
