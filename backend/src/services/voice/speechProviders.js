const { cleanEnv, isSet } = require('../../config/sentinel');
const { getBcp47, normalizeLanguage } = require('../../utils/locale');

let fetchImpl = (...args) => fetch(...args);
function setVoiceFetch(fn) {
  fetchImpl = fn || ((...args) => fetch(...args));
}

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const MAX_TTS_CHARS = 1200;
const TTS_CACHE = new Map();
const MAX_TTS_CACHE = 60;
const TTS_CACHE_TTL_MS = 60 * 60 * 1000;

const STUDIO_VOICES = Object.freeze([
  { id: 'Zephyr', name: 'Zephyr', tone: 'Clear, calm & natural (Recommended)', gender: 'neutral', recommended: true },
  { id: 'Aoede', name: 'Aoede', tone: 'Warm, expressive & conversational', gender: 'female', recommended: false },
  { id: 'Kore', name: 'Kore', tone: 'Crisp & articulate travel guide', gender: 'female', recommended: false },
  { id: 'Puck', name: 'Puck', tone: 'Friendly, lively & upbeat', gender: 'male', recommended: false },
]);
const STUDIO_VOICE_IDS = new Set(STUDIO_VOICES.map((v) => v.id));

const GOOGLE_TTS_VOICES = Object.freeze({
  en: { languageCode: 'en-IN', name: 'en-IN-Neural2-A' },
  hi: { languageCode: 'hi-IN', name: 'hi-IN-Neural2-A' },
  mr: { languageCode: 'mr-IN', name: 'mr-IN-Wavenet-A' },
  te: { languageCode: 'te-IN', name: 'te-IN-Standard-A' },
  ml: { languageCode: 'ml-IN', name: 'ml-IN-Wavenet-A' },
  gu: { languageCode: 'gu-IN', name: 'gu-IN-Wavenet-A' },
});

function pcm16ToWavBuffer(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // PCM linear quantization
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function getGeminiVoiceKey() {
  const aiKey = cleanEnv(process.env.AI_API_KEY);
  if (!isSet(aiKey)) return '';
  const baseUrl = cleanEnv(process.env.AI_BASE_URL, '');
  const provider = String(process.env.AI_PROVIDER || '').toLowerCase().trim();
  if (provider === 'local' || provider === 'anthropic' || (isSet(baseUrl) && !/generativelanguage\.googleapis\.com/i.test(baseUrl))) {
    return '';
  }
  return aiKey;
}

const VOICE_TONES = {
  en: { Zephyr: 'Clear, calm & natural (Recommended)', Aoede: 'Warm, expressive & conversational', Kore: 'Crisp & articulate travel guide', Puck: 'Friendly, lively & upbeat' },
  hi: { Zephyr: 'स्पष्ट, शांत और स्वाभाविक (अनुशंसित)', Aoede: 'मधुर, संवादात्मक और सहज', Kore: 'स्पष्ट और सटीक यात्रा मार्गदर्शक', Puck: 'मैत्रीपूर्ण, जीवंत और उत्साही' },
  mr: { Zephyr: 'स्पष्ट, शांत आणि नैसर्गिक (शिफारस)', Aoede: 'उबदार, भावपूर्ण आणि संवादात्मक', Kore: 'स्पष्ट व नेटके प्रवास मार्गदर्शक', Puck: 'मैत्रीपूर्ण आणि उत्साही' },
  te: { Zephyr: 'స్పష్టమైన, ప్రశాంతమైన మరియు సహజమైన (సిఫార్సు)', Aoede: 'ఆప్యాయమైన మరియు సంభాషణాత్మకమైన', Kore: 'స్పష్టమైన ట్రావెల్ గైడ్ స్వరం', Puck: 'స్నేహపూర్వక మరియు ఉల్లాసవంతమైన' },
  ml: { Zephyr: 'വ്യക്തവും ശാന്തവും സ്വാഭാവികവും (ശുപാർശ)', Aoede: 'സൗഹൃദപരവും സംഭാഷണപരവുമായ ശബ്ദം', Kore: 'വ്യക്തതയുള്ള യാത്രാ ഗൈഡ് ശബ്ദം', Puck: 'സൗഹൃദപരവും ഉന്മേഷഭരിതവും' },
  gu: { Zephyr: 'સ્પષ્ટ, શાંત અને કુદરતી (ભલામણ)', Aoede: 'હૂંફાળું અને સંવાદાત્મક', Kore: 'સ્પષ્ટ અને સચોટ પ્રવાસ માર્ગદર્શક', Puck: 'મૈત્રીપૂર્ણ અને જીવંત' },
};

const STT_FALLBACK_MSG = {
  en: 'Cloud Speech-to-Text API key is not configured; using browser speech recognition.',
  hi: 'क्लाउड स्पीच-टू-टेक्स्ट API कुंजी कॉन्फ़िगर नहीं है; ब्राउज़र की वाणी पहचान का उपयोग किया जा रहा है।',
  mr: 'क्लाउड स्पीच-टू-टेक्स्ट API की सेट नाही; ब्राउझर स्पीच ओळख वापरली जात आहे.',
  te: 'క్లౌడ్ స్పీచ్-टू-టెక్స్ట్ API కీ కాన్ఫిగర్ కాలేదు; బ్రౌజర్ వాయిస్ గుర్తింపు ఉపయోగించబడుతోంది.',
  ml: 'ക്ലൗഡ് സ്പീച്ച്-ടു-ടെക്സ്റ്റ് API കീ സജ്ജമാക്കിയിട്ടില്ല; ബ്രൗസർ സ്പീച്ച് ഉപയോഗിക്കുന്നു.',
  gu: 'ક્લાઉડ સ્પીચ-ટુ-ટેક્સ્ટ API કી સેટ નથી; બ્રાઉઝર વૉઇસ ઓળખનો ઉપયોગ થઈ રહ્યો છે.',
};

function getVoiceProviderCapabilities(lang = 'en') {
  const code = normalizeLanguage(lang);
  const tones = VOICE_TONES[code] || VOICE_TONES.en;
  const speechKey = cleanEnv(process.env.GOOGLE_CLOUD_SPEECH_API_KEY);
  const ttsKey = cleanEnv(process.env.GOOGLE_CLOUD_TTS_API_KEY);
  const geminiVoiceKey = getGeminiVoiceKey();
  const cloudSttConfigured = isSet(speechKey) || isSet(geminiVoiceKey);
  const cloudTtsConfigured = isSet(ttsKey) || isSet(geminiVoiceKey);

  return {
    stt: {
      provider: isSet(speechKey) ? 'google_cloud_speech' : (isSet(geminiVoiceKey) ? 'gemini_audio_stt' : 'browser_web_speech'),
      cloudConfigured: cloudSttConfigured,
      supportsMixedLanguage: true,
      supportsInterimStreaming: true,
    },
    tts: {
      provider: isSet(ttsKey) ? 'google_cloud_tts' : (isSet(geminiVoiceKey) ? 'gemini_neural_tts' : 'browser_speech_synthesis'),
      cloudConfigured: cloudTtsConfigured,
      defaultVoice: isSet(geminiVoiceKey) ? 'Zephyr' : '',
      studioVoices: isSet(geminiVoiceKey) ? STUDIO_VOICES.map((v) => ({ ...v, tone: tones[v.id] || v.tone })) : [],
    },
    supportedLanguages: ['en-IN', 'hi-IN', 'mr-IN', 'te-IN', 'ml-IN', 'gu-IN'],
  };
}

function normalizeEncoding(mimeType = '') {
  const m = String(mimeType || '').toLowerCase();
  if (m.includes('ogg') || m.includes('opus')) return 'OGG_OPUS';
  if (m.includes('flac')) return 'FLAC';
  if (m.includes('wav') || m.includes('pcm') || m.includes('l16')) return 'LINEAR16';
  return 'WEBM_OPUS';
}

async function transcribeAudioBuffer({ audioBase64, mimeType = 'audio/webm', lang = 'en' }) {
  const speechKey = cleanEnv(process.env.GOOGLE_CLOUD_SPEECH_API_KEY);
  const geminiVoiceKey = getGeminiVoiceKey();
  if (!isSet(speechKey) && !isSet(geminiVoiceKey)) {
    return {
      configured: false,
      provider: 'browser_web_speech',
      transcript: '',
      message: STT_FALLBACK_MSG[normalizeLanguage(lang)] || STT_FALLBACK_MSG.en,
    };
  }

  const cleanB64 = String(audioBase64 || '').replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '').trim();
  if (!cleanB64) {
    const err = new Error('Audio payload is empty');
    err.statusCode = 400;
    throw err;
  }
  const approxBytes = Math.ceil((cleanB64.length * 3) / 4);
  if (approxBytes > MAX_AUDIO_BYTES) {
    const err = new Error('Audio recording exceeds the 4 MB single-utterance limit');
    err.statusCode = 413;
    throw err;
  }

  const code = normalizeLanguage(lang);
  const primaryLang = getBcp47(code);
  const alternativeLanguageCodes = code === 'en' ? [] : ['en-IN'];

  if (isSet(speechKey)) {
    const endpoint = `https://speech.googleapis.com/v1/speech:recognize?key=${encodeURIComponent(speechKey)}`;
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        config: {
          encoding: normalizeEncoding(mimeType),
          languageCode: primaryLang,
          ...(alternativeLanguageCodes.length ? { alternativeLanguageCodes } : {}),
          enableAutomaticPunctuation: true,
          model: 'default',
        },
        audio: { content: cleanB64 },
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err = new Error(body?.error?.message || `Speech recognition provider failed (${res.status})`);
      err.statusCode = 502;
      throw err;
    }

    const json = await res.json();
    const transcript = (json.results || [])
      .map((r) => r.alternatives?.[0]?.transcript || '')
      .join(' ')
      .trim();

    return {
      configured: true,
      provider: 'google_cloud_speech',
      transcript,
      lang: primaryLang,
    };
  }

  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim().toLowerCase() || 'audio/webm';
  const sttModel = 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(sttModel)}:generateContent`;
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': geminiVoiceKey,
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      contents: [{
        parts: [
          {
            text: `Transcribe the spoken audio verbatim in ${primaryLang} (or English if mixed). If silent or unintelligible, return empty string. Return JSON {"transcript":""}.`,
          },
          { inlineData: { mimeType: cleanMime, data: cleanB64 } },
        ],
      }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body?.error?.message || `Speech recognition provider failed (${res.status})`);
    err.statusCode = 502;
    throw err;
  }

  const json = await res.json().catch(() => ({}));
  const rawText = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  let transcript = '';
  try {
    transcript = String(JSON.parse(rawText)?.transcript || '').trim();
  } catch {
    transcript = rawText;
  }

  return {
    configured: true,
    provider: 'gemini_audio_stt',
    transcript,
    lang: primaryLang,
  };
}

function cacheGetTts(key) {
  const hit = TTS_CACHE.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    TTS_CACHE.delete(key);
    return null;
  }
  TTS_CACHE.delete(key);
  TTS_CACHE.set(key, hit);
  return hit;
}

function cacheSetTts(key, value) {
  if (TTS_CACHE.size >= MAX_TTS_CACHE) {
    const oldest = TTS_CACHE.keys().next().value;
    if (oldest) TTS_CACHE.delete(oldest);
  }
  TTS_CACHE.set(key, { ...value, expiresAt: Date.now() + TTS_CACHE_TTL_MS });
}

async function synthesizeSpeech({ text, lang = 'en', speakingRate = 1.0, voiceName = '' }) {
  const cleanText = String(text || '').trim().slice(0, MAX_TTS_CHARS);
  const ttsKey = cleanEnv(process.env.GOOGLE_CLOUD_TTS_API_KEY);
  const geminiKey = getGeminiVoiceKey();

  if (!isSet(ttsKey) && !isSet(geminiKey)) {
    return {
      configured: false,
      provider: 'browser_speech_synthesis',
      audioBuffer: null,
    };
  }

  if (!cleanText) {
    const err = new Error('Speech text is required');
    err.statusCode = 400;
    throw err;
  }

  const code = normalizeLanguage(lang);
  const safeRate = Math.min(2.0, Math.max(0.5, Number(speakingRate) || 1.0));

  if (isSet(ttsKey)) {
    const voice = GOOGLE_TTS_VOICES[code] || GOOGLE_TTS_VOICES.en;
    const cacheKey = `gtts:${voice.name}:${safeRate}:${cleanText}`;
    const hit = cacheGetTts(cacheKey);
    if (hit) return { configured: true, provider: 'google_cloud_tts', mimeType: hit.mimeType, audioBuffer: hit.audioBuffer };

    const endpoint = `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(ttsKey)}`;
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        input: { text: cleanText },
        voice,
        audioConfig: {
          audioEncoding: 'MP3',
          speakingRate: safeRate,
        },
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err = new Error(body?.error?.message || `Text-to-speech provider failed (${res.status})`);
      err.statusCode = 502;
      throw err;
    }

    const json = await res.json();
    if (!json?.audioContent) {
      const err = new Error('TTS provider returned empty audio');
      err.statusCode = 502;
      throw err;
    }

    const audioBuffer = Buffer.from(json.audioContent, 'base64');
    cacheSetTts(cacheKey, { mimeType: 'audio/mpeg', audioBuffer });
    return {
      configured: true,
      provider: 'google_cloud_tts',
      mimeType: 'audio/mpeg',
      audioBuffer,
    };
  }

  const pickedVoice = STUDIO_VOICE_IDS.has(voiceName) ? voiceName : 'Zephyr';
  const cacheKey = `gemini:${pickedVoice}:${code}:${cleanText}`;
  const hit = cacheGetTts(cacheKey);
  if (hit) {
    return {
      configured: true,
      provider: 'gemini_neural_tts',
      voiceName: pickedVoice,
      mimeType: hit.mimeType,
      audioBuffer: hit.audioBuffer,
    };
  }

  const geminiModels = [
    'gemini-3.8-flash-tts',
    'gemini-2.5-flash-preview-tts',
  ];

  for (const ttsModel of geminiModels) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ttsModel)}:generateContent`;
      // eslint-disable-next-line no-await-in-loop -- fallback model tried only when primary TTS model fails
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': geminiKey,
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: cleanText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: pickedVoice },
              },
            },
          },
        }),
      });
      if (!res.ok) continue;
      // eslint-disable-next-line no-await-in-loop -- parse response inside model fallback loop
      const json = await res.json().catch(() => ({}));
      const part = json?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!part?.data) continue;
      const rawPcm = Buffer.from(part.data, 'base64');
      const mime = String(part.mimeType || '').toLowerCase();
      const rateMatch = mime.match(/rate=(\d+)/);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      const isWavOrCompressed = /audio\/(wav|mpeg|mp3|ogg)/.test(mime);
      const outBuffer = isWavOrCompressed ? rawPcm : pcm16ToWavBuffer(rawPcm, sampleRate, 1, 16);
      const outMime = isWavOrCompressed ? mime.split(';')[0] : 'audio/wav';
      cacheSetTts(cacheKey, { mimeType: outMime, audioBuffer: outBuffer });
      return {
        configured: true,
        provider: 'gemini_neural_tts',
        voiceName: pickedVoice,
        mimeType: outMime,
        audioBuffer: outBuffer,
      };
    } catch {
      // Try next fallback TTS model cleanly
    }
  }
  return { configured: false, provider: 'browser_speech_synthesis', audioBuffer: null };
}

module.exports = {
  STUDIO_VOICES,
  pcm16ToWavBuffer,
  getVoiceProviderCapabilities,
  transcribeAudioBuffer,
  synthesizeSpeech,
  setVoiceFetch,
};
