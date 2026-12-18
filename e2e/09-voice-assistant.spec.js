// Personal Voice AI Travel Consultant E2E verification across STT/TTS lifecycle, multi-turn planning,
// multilingual continuity, voice navigation, Decide CTA, permission-denied fallback, and mobile layout.
const { test, expect } = require('@playwright/test');
const { horizontalOverflow } = require('./helpers');

function installVoiceMocksScript() {
  window.__mockRecCalls = [];
  window.__micTracksStopped = 0;
  window.__spokenUtterances = [];
  window.__holdSpeechMs = 4000;

  // Override getUserMedia cleanly on existing navigator.mediaDevices / MediaDevices.prototype
  const mockGetUserMedia = async () => {
    if (window.__forceMicDenied) {
      const err = new Error('Permission denied');
      err.name = 'NotAllowedError';
      throw err;
    }
    return {
      getTracks: () => [{
        stop: () => { window.__micTracksStopped += 1; },
      }],
    };
  };
  if (window.MediaDevices?.prototype) {
    try {
      window.MediaDevices.prototype.getUserMedia = mockGetUserMedia;
    } catch {
      // Fallback below
    }
  }
  if (navigator.mediaDevices) {
    try {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: mockGetUserMedia, configurable: true });
    } catch {
      // Fallback
    }
  }

  // Mock Web Speech Recognition
  class MockSpeechRecognition {
    constructor() {
      this.lang = 'en-IN';
      this.interimResults = true;
      this.continuous = false;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
    }

    start() {
      window.__activeRec = this;
      window.__mockRecCalls.push({ lang: this.lang });
    }

    abort() {
      if (window.__activeRec === this) window.__activeRec = null;
      this.onend?.();
    }

    stop() {
      this.abort();
    }
  }

  window.SpeechRecognition = MockSpeechRecognition;
  window.webkitSpeechRecognition = MockSpeechRecognition;

  window.__fireSpeechTranscript = (text) => {
    const rec = window.__activeRec;
    if (!rec) throw new Error('No active MockSpeechRecognition instance');
    rec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: text } }],
    });
    window.__activeRec = null;
    rec.onend?.();
  };

  // Mock Web Speech Synthesis
  class MockUtterance {
    constructor(text) {
      this.text = text;
      this.lang = 'en-IN';
      this.rate = 1;
      this.volume = 1;
      this.voice = null;
      this.onstart = null;
      this.onend = null;
      this.onerror = null;
      this.onpause = null;
      this.onresume = null;
    }
  }
  window.SpeechSynthesisUtterance = MockUtterance;

  let currentUtt = null;
  let endTimer = null;
  const voices = [
    { name: 'TraveX English India', lang: 'en-IN', voiceURI: 'mock-en-in', default: true, localService: true },
    { name: 'TraveX Marathi India', lang: 'mr-IN', voiceURI: 'mock-mr-in', default: false, localService: true },
    { name: 'TraveX Telugu India', lang: 'te-IN', voiceURI: 'mock-te-in', default: false, localService: true },
    { name: 'TraveX Malayalam India', lang: 'ml-IN', voiceURI: 'mock-ml-in', default: false, localService: true },
    { name: 'TraveX Gujarati India', lang: 'gu-IN', voiceURI: 'mock-gu-in', default: false, localService: true },
  ];

  const synth = {
    speaking: false,
    paused: false,
    pending: false,
    getVoices: () => voices,
    addEventListener: () => {},
    removeEventListener: () => {},
    cancel: () => {
      clearTimeout(endTimer);
      synth.speaking = false;
      synth.paused = false;
      currentUtt = null;
    },
    pause: () => {
      if (currentUtt) {
        synth.paused = true;
        currentUtt.onpause?.();
      }
    },
    resume: () => {
      if (currentUtt) {
        synth.paused = false;
        currentUtt.onresume?.();
      }
    },
    speak: (utt) => {
      clearTimeout(endTimer);
      currentUtt = utt;
      synth.speaking = true;
      synth.paused = false;
      window.__spokenUtterances.push({ text: utt.text, lang: utt.lang, rate: utt.rate });
      utt.onstart?.();
      endTimer = setTimeout(() => {
        synth.speaking = false;
        const done = currentUtt;
        currentUtt = null;
        done?.onend?.();
      }, window.__holdSpeechMs);
    },
  };

  try {
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  } catch {
    // Fallback
  }
}

test('Voice AI Consultant works end-to-end: mic STT, TTS playback controls, language switch, navigation, Decide CTA, and mobile layout', async ({ page }) => {
  test.setTimeout(90000);
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await page.addInitScript(installVoiceMocksScript);
  await page.goto('/');

  // 1. Open floating consultant launcher
  const launcher = page.getByTestId('voice-assistant-launcher');
  await expect(launcher).toBeVisible();
  await launcher.click();

  const panel = page.getByTestId('voice-assistant-panel');
  await expect(panel).toBeVisible();

  // 2. Voice STT turn: start listening -> inspect active status -> speak query
  await page.getByTestId('voice-mic-button').click();
  await expect(panel.getByRole('status')).toContainText('English');
  const firstRecCall = await page.evaluate(() => window.__mockRecCalls[0]);
  expect(firstRecCall.lang).toBe('en-IN');

  await page.evaluate(() => window.__fireSpeechTranscript('What are some good places to explore near Jaipur?'));

  // Wait for assistant reply + spoken TTS bar + Pause/Resume/Stop/Replay controls
  const pauseBtn = panel.getByRole('button', { name: 'Pause' });
  await expect(panel.getByRole('button', { name: /Replay voice/i }).first()).toBeVisible({ timeout: 30000 });
  await expect(pauseBtn).toBeVisible({ timeout: 5000 });
  await pauseBtn.click();
  await expect(panel.getByRole('button', { name: 'Resume' })).toBeVisible();
  await panel.getByRole('button', { name: 'Stop' }).first().click();

  const spokenCount = await page.evaluate(() => window.__spokenUtterances.length);
  expect(spokenCount).toBeGreaterThanOrEqual(1);
  const stoppedTracks = await page.evaluate(() => window.__micTracksStopped);
  expect(stoppedTracks).toBeGreaterThanOrEqual(1);

  // Replay last response triggers another TTS utterance cleanly
  await panel.getByRole('button', { name: /Replay voice/i }).first().click();
  await expect(panel.getByRole('button', { name: 'Stop' }).first()).toBeVisible();
  expect(await page.evaluate(() => window.__spokenUtterances.length)).toBeGreaterThan(spokenCount);
  await panel.getByRole('button', { name: 'Stop' }).first().click();

  // 3. Switch language to Marathi inside panel without losing history & speak mixed query
  await page.getByTestId('assistant-lang-select').selectOption('mr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'mr-IN');
  await expect(panel).toContainText('Jaipur'); // Conversation preserved!

  await page.getByTestId('voice-mic-button').click();
  const mrRecCall = await page.evaluate(() => window.__mockRecCalls[window.__mockRecCalls.length - 1]);
  expect(mrRecCall.lang).toBe('mr-IN');
  await page.evaluate(() => window.__fireSpeechTranscript('मनाली बद्दल सांगा'));
  await expect(panel.getByRole('button', { name: /पुन्हा ऐका/i })).toHaveCount(2, { timeout: 30000 });

  // Switch back to English cleanly
  await page.getByTestId('assistant-lang-select').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-IN');

  // 4. Multi-turn typing + SPA navigation command
  const input = page.getByTestId('assistant-text-input');
  await input.fill('Plan a 4 day trip from Indore to Manali');
  await page.getByTestId('assistant-send-button').click();
  await expect(panel.getByRole('button', { name: /Replay voice/i })).toHaveCount(3, { timeout: 30000 });
  await expect(panel.getByRole('link', { name: /Itinerary/i }).first()).toBeVisible({ timeout: 10000 });

  await input.fill('Open Explore Trips');
  await page.getByTestId('assistant-send-button').click();
  await expect(page).toHaveURL(/\/india$/, { timeout: 10000 });
  await expect(panel).toBeVisible(); // No page reload wiped the consultant!

  // 5. Mobile viewport check (390px) — zero horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

  // 6. Close panel and check Decide page integration button
  await page.setViewportSize({ width: 1280, height: 800 });
  await panel.getByRole('button', { name: /Minimize assistant|Close/i }).click();
  await page.goto('/decide');
  const decideBtn = page.getByTestId('decide-voice-open');
  await expect(decideBtn).toBeVisible();
  await decideBtn.click();
  await expect(page.getByTestId('voice-assistant-panel')).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test('Voice AI Consultant handles denied microphone permissions gracefully while keeping text chat functional', async ({ page }) => {
  await page.addInitScript(() => {
    const deny = async () => {
      const err = new Error('Permission denied');
      err.name = 'NotAllowedError';
      throw err;
    };
    if (window.MediaDevices?.prototype) {
      try {
        window.MediaDevices.prototype.getUserMedia = deny;
      } catch {
        // Fallback below
      }
    }
    if (navigator.mediaDevices) {
      try {
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: deny, configurable: true });
      } catch {
        // Fallback
      }
    }
  });

  await page.goto('/');
  await page.getByTestId('voice-assistant-launcher').click();
  const panel = page.getByTestId('voice-assistant-panel');

  await page.getByTestId('voice-mic-button').click();
  await expect(panel.getByRole('alert')).toContainText(/permission was denied/i);

  // Typing still works seamlessly even when mic is blocked
  await page.getByTestId('assistant-text-input').fill('Find the cheapest way to reach Goa from Bhopal');
  await page.getByTestId('assistant-send-button').click();
  await expect(panel.getByRole('button', { name: /Replay voice/i }).first()).toBeVisible({ timeout: 45000 });
});
