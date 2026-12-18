import i18n, { getLanguageMeta } from '../../i18n/index.js';
import api from '../api.js';

export const STUDIO_VOICE_OPTIONS = [
  { id: 'studio:Zephyr', voiceName: 'Zephyr', label: 'Zephyr — Clear & Calm (Recommended)', tone: 'Warm · Balanced', labelKey: 'zephyrLabel', toneKey: 'zephyrTone' },
  { id: 'studio:Aoede', voiceName: 'Aoede', label: 'Aoede — Expressive & Warm', tone: 'Expressive · Friendly', labelKey: 'aoedeLabel', toneKey: 'aoedeTone' },
  { id: 'studio:Kore', voiceName: 'Kore', label: 'Kore — Crisp & Articulate', tone: 'Crisp · Guide', labelKey: 'koreLabel', toneKey: 'koreTone' },
  { id: 'studio:Puck', voiceName: 'Puck', label: 'Puck — Friendly & Upbeat', tone: 'Upbeat · Energetic', labelKey: 'puckLabel', toneKey: 'puckTone' },
];

export function getStudioVoiceOptions(langOverride) {
  return STUDIO_VOICE_OPTIONS.map((v) => ({
    ...v,
    label: i18n.t(`common:voice.${v.labelKey}`, { ...(langOverride ? { lng: langOverride } : {}), defaultValue: v.label }),
    tone: i18n.t(`common:voice.${v.toneKey}`, { ...(langOverride ? { lng: langOverride } : {}), defaultValue: v.tone }),
  }));
}

export const BROWSER_AUTO_VOICE = 'browser:auto';

const CLIENT_TTS_CACHE = new Map();
const MAX_CLIENT_TTS_CACHE = 35;

export function parseStudioVoiceId(voiceURI = '') {
  const val = String(voiceURI || '').trim();
  if (!val.startsWith('studio:')) return '';
  return val.slice('studio:'.length).trim();
}

function scoreBrowserVoice(voice, bcp47, short) {
  const vLang = String(voice?.lang || '').toLowerCase();
  const name = String(voice?.name || '').toLowerCase();
  let score = 0;

  if (vLang === bcp47.toLowerCase()) score += 50;
  else if (vLang.startsWith(short)) score += 30;

  if (vLang === 'en-in' || name.includes('india')) score += 16;
  if (/natural|neural|online|wavenet|studio|google/.test(name)) score += 45;
  if (/(aria|jenny|neerja|prabha|aditi|raveena|sangeeta|swara|heera|kalpana|veena|rishi|natasha|samantha|libby|sonia|ava|andrew|emma)/.test(name)) {
    score += 20;
  }
  if (voice?.localService === false) score += 12;
  if (/\b(david|mark|zira|george|hazel|richard|susan|espeak)\b/.test(name) && !/natural|neural|online/.test(name)) {
    score -= 25;
  }

  return score;
}

export function rankBrowserVoices(voices = [], lang = 'en') {
  const bcp47 = getLanguageMeta(lang).bcp47;
  const short = bcp47.split('-')[0].toLowerCase();
  return [...voices].sort((a, b) => scoreBrowserVoice(b, bcp47, short) - scoreBrowserVoice(a, bcp47, short));
}

export function isTtsSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance !== 'undefined';
}

export function getAllBrowserVoices() {
  if (!isTtsSupported()) return [];
  try {
    return window.speechSynthesis.getVoices() || [];
  } catch {
    return [];
  }
}

export function getVoicesForLanguage(lang = 'en') {
  const bcp47 = getLanguageMeta(lang).bcp47;
  const short = bcp47.split('-')[0].toLowerCase();
  const all = getAllBrowserVoices();

  const exact = all.filter((v) => String(v.lang || '').toLowerCase() === bcp47.toLowerCase());
  const regional = all.filter((v) => String(v.lang || '').toLowerCase().startsWith(short));
  const merged = exact.length ? exact : regional;
  const pool = merged.length ? merged : all.filter((v) => String(v.lang || '').toLowerCase().startsWith('en'));

  return {
    bcp47,
    hasExactOrRegionalVoice: merged.length > 0,
    voices: rankBrowserVoices(pool, lang),
    totalBrowserVoices: all.length,
  };
}

function splitSpeechChunks(text, maxLen = 155) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?।॥\n])\s+/);
  const chunks = [];
  let buf = '';
  for (const s of sentences) {
    if (!s.trim()) continue;
    if (buf && (buf.length + s.length + 1) > maxLen) {
      chunks.push(buf.trim());
      buf = s;
    } else {
      buf = buf ? `${buf} ${s}` : s;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks.length ? chunks : [clean];
}

function splitCloudPipelinedChunks(text) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= 280) return [clean];
  const sentences = clean.split(/(?<=[.!?।॥\n])\s+/).filter(Boolean);
  if (sentences.length <= 1) return [clean];
  const first = sentences[0].trim();
  const rest = sentences.slice(1).join(' ').trim();
  if (!first || !rest || first.length < 18) return [clean];
  return [first, rest];
}

async function fetchCloudSpeechBlob(text, { lang = 'en', speakingRate = 1, voiceName = '', timeoutMs = 8000 } = {}) {
  const cacheKey = `${lang}|${voiceName || 'default'}|${text}`;
  if (CLIENT_TTS_CACHE.has(cacheKey)) {
    const cached = CLIENT_TTS_CACHE.get(cacheKey);
    CLIENT_TTS_CACHE.delete(cacheKey);
    CLIENT_TTS_CACHE.set(cacheKey, cached);
    return cached;
  }

  const res = await api.post(
    '/discover/assistant/speak',
    {
      text,
      lang,
      speakingRate,
      ...(voiceName ? { voiceName } : {}),
    },
    { responseType: 'blob', timeout: timeoutMs, headers: { 'X-TraveX-Lang': lang } },
  );
  // api.js unwraps AxiosResponse to res.data (the Blob directly); handle both unwrapped Blob and raw response.
  const blob = res instanceof Blob ? res : (res?.data instanceof Blob ? res.data : null);
  const ctype = String(res?.headers?.['content-type'] || blob?.type || '').toLowerCase();
  if (blob && blob.size > 0 && ctype.includes('audio')) {
    if (CLIENT_TTS_CACHE.size >= MAX_CLIENT_TTS_CACHE) {
      const oldest = CLIENT_TTS_CACHE.keys().next().value;
      CLIENT_TTS_CACHE.delete(oldest);
    }
    CLIENT_TTS_CACHE.set(cacheKey, blob);
    return blob;
  }
  return null;
}

/* Modular Text-to-Speech controller:
   - Supports browser SpeechSynthesis (with honest voice availability reporting + sentence chunking).
   - Supports optional backend Google Cloud TTS / Gemini Neural TTS when cloudConfigured=true.
   - Exposes play/speak, pause, resume, stop, replay, speed, volume, and voice selection. */
export function createSpeechPlayer({ onStateChange, onError } = {}) {
  let state = 'idle'; // 'idle' | 'speaking' | 'paused' | 'error'
  let lastRequest = null;
  let cancelled = false;
  let audioEl = null;
  let activeObjectUrl = null;
  let activeUtterance = null;
  let speakDelayTimer = null;
  let utteranceQueue = [];
  let chunkIndex = 0;

  const setState = (next) => {
    state = next;
    onStateChange?.(next);
  };

  const cleanupAudio = () => {
    if (audioEl) {
      try { audioEl.pause(); audioEl.src = ''; } catch { /* noop */ }
      audioEl = null;
    }
    if (activeObjectUrl) {
      try { URL.revokeObjectURL(activeObjectUrl); } catch { /* noop */ }
      activeObjectUrl = null;
    }
  };

  const clearSpeakResources = () => {
    if (speakDelayTimer) {
      clearTimeout(speakDelayTimer);
      speakDelayTimer = null;
    }
    utteranceQueue = [];
    chunkIndex = 0;
    activeUtterance = null;
    cleanupAudio();
    let hadActiveSynth = false;
    if (isTtsSupported()) {
      try {
        hadActiveSynth = Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending || window.speechSynthesis.paused);
        if (hadActiveSynth) window.speechSynthesis.cancel();
      } catch { /* noop */ }
    }
    return hadActiveSynth;
  };

  const stop = () => {
    cancelled = true;
    clearSpeakResources();
    setState('idle');
  };

  const speakNextChunk = (opts) => {
    if (cancelled || chunkIndex >= utteranceQueue.length) {
      activeUtterance = null;
      setState('idle');
      return;
    }
    const chunkText = utteranceQueue[chunkIndex];
    const utt = new window.SpeechSynthesisUtterance(chunkText);
    activeUtterance = utt;
    const voiceInfo = getVoicesForLanguage(opts.lang);
    const chosen = voiceInfo.voices.find((v) => v.voiceURI === opts.voiceURI) || voiceInfo.voices[0] || null;
    if (chosen) {
      utt.voice = chosen;
      utt.lang = chosen.lang;
    } else {
      utt.lang = voiceInfo.bcp47;
    }
    utt.rate = Math.min(2, Math.max(0.5, Number(opts.rate) || 1));
    utt.pitch = 1.02;
    utt.volume = Math.min(1, Math.max(0, opts.volume ?? 1));

    utt.onstart = () => {
      if (!cancelled) setState('speaking');
    };
    utt.onpause = () => {
      if (!cancelled) setState('paused');
    };
    utt.onresume = () => {
      if (!cancelled) setState('speaking');
    };
    utt.onend = () => {
      if (activeUtterance === utt) activeUtterance = null;
      if (cancelled) return;
      chunkIndex += 1;
      speakNextChunk(opts);
    };
    utt.onerror = (ev) => {
      if (activeUtterance === utt) activeUtterance = null;
      if (cancelled || ev?.error === 'interrupted' || ev?.error === 'canceled') return;
      onError?.('tts-playback-failed');
      setState('error');
    };

    try {
      if (chunkIndex === 0 && window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utt);
    } catch {
      activeUtterance = null;
      onError?.('tts-playback-failed');
      setState('error');
    }
  };

  const speakWithBrowser = (clean, opts, delayAfterCancel = false) => {
    if (!isTtsSupported()) {
      onError?.('tts-unsupported');
      setState('error');
      return;
    }
    utteranceQueue = splitSpeechChunks(clean);
    chunkIndex = 0;
    setState('speaking');
    if (delayAfterCancel) {
      speakDelayTimer = setTimeout(() => {
        speakDelayTimer = null;
        if (!cancelled) speakNextChunk(opts);
      }, 25);
      return;
    }
    speakNextChunk(opts);
  };

  const playBlobSegment = (blob, opts, onSegmentEnded, onSegmentFailed) => {
    if (cancelled || !blob) return;
    cleanupAudio();
    activeObjectUrl = URL.createObjectURL(blob);
    audioEl = new Audio(activeObjectUrl);
    audioEl.volume = Math.min(1, Math.max(0, opts.volume ?? 1));
    audioEl.playbackRate = Math.min(1.5, Math.max(0.7, Number(opts.rate) || 1));
    audioEl.onended = () => {
      cleanupAudio();
      if (cancelled) return;
      onSegmentEnded?.();
    };
    audioEl.onerror = () => {
      cleanupAudio();
      if (cancelled) return;
      if (onSegmentFailed) {
        onSegmentFailed();
        return;
      }
      onError?.('tts-playback-failed');
      setState('error');
    };
    audioEl.play().catch(() => {
      cleanupAudio();
      if (cancelled) return;
      if (onSegmentFailed) {
        onSegmentFailed();
        return;
      }
      onError?.('tts-playback-failed');
      setState('error');
    });
  };

  const speak = async (text, opts = {}) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    cancelled = true;
    const hadActiveSynth = clearSpeakResources();
    cancelled = false;
    lastRequest = { text: clean, opts: { ...opts } };

    const studioVoice = parseStudioVoiceId(opts.voiceURI);
    const explicitBrowser = opts.voiceURI === BROWSER_AUTO_VOICE || (Boolean(opts.voiceURI) && !studioVoice);
    const shouldUseCloud = Boolean(opts.useCloud) && !explicitBrowser;

    // Studio Neural TTS (Gemini Neural / Google Cloud) with pipelined sentence prefetch + client blob cache
    if (shouldUseCloud) {
      const voiceName = studioVoice || opts.defaultStudioVoice || '';
      const cloudChunks = splitCloudPipelinedChunks(clean);
      const timeoutMs = studioVoice ? 18000 : 8000;
      try {
        setState('speaking');
        const pendingBlobs = cloudChunks.map((part) => fetchCloudSpeechBlob(part, {
          lang: opts.lang || 'en',
          speakingRate: opts.rate || 1,
          voiceName,
          timeoutMs,
        }));

        const firstBlob = await pendingBlobs[0];
        if (cancelled) return;

        if (firstBlob) {
          const playFromIndex = async (idx) => {
            if (cancelled || idx >= pendingBlobs.length) {
              if (!cancelled) setState('idle');
              return;
            }
            let blob = idx === 0 ? firstBlob : null;
            if (idx > 0) {
              try {
                blob = await pendingBlobs[idx];
              } catch {
                blob = null;
              }
            }
            if (cancelled) return;
            if (!blob) {
              playFromIndex(idx + 1);
              return;
            }
            playBlobSegment(
              blob,
              opts,
              () => { playFromIndex(idx + 1); },
              idx === 0 && isTtsSupported()
                ? () => { speakWithBrowser(clean, opts, false); }
                : null,
            );
          };
          await playFromIndex(0);
          return;
        }
      } catch {
        if (cancelled) return;
        // Fall through cleanly to ranked natural browser synthesis if cloud TTS fails
      }
    }

    speakWithBrowser(clean, opts, hadActiveSynth);
  };

  const pause = () => {
    if (audioEl && !audioEl.paused) {
      audioEl.pause();
      setState('paused');
      return;
    }
    if (isTtsSupported() && state === 'speaking') {
      try {
        window.speechSynthesis.pause();
        setState('paused');
      } catch { /* noop */ }
    }
  };

  const resume = () => {
    if (audioEl && audioEl.paused) {
      audioEl.play().catch(() => { });
      setState('speaking');
      return;
    }
    if (isTtsSupported() && state === 'paused') {
      try {
        window.speechSynthesis.resume();
        setState('speaking');
      } catch { /* noop */ }
    }
  };

  const replay = (overrideOpts = {}) => {
    if (!lastRequest) return;
    speak(lastRequest.text, { ...lastRequest.opts, ...overrideOpts });
  };

  return {
    speak,
    pause,
    resume,
    stop,
    replay,
    getState: () => state,
  };
}
