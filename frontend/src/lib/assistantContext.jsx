import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { clearAssistantSession, getAssistantStatus, sendAssistantChat } from './discover';
import { usePreferences } from './preferences';
import { createSpeechPlayer, getVoicesForLanguage, isTtsSupported } from './voice/synthesis';
import { createVoiceRecognizer, isBrowserSttSupported, isCloudRecorderSupported } from './voice/recognition';

const AssistantContext = createContext(null);
const AssistantMeterContext = createContext({ micLevel: 0, liveTranscript: '' });

const VOICE_PREFS_KEY = 'travex_voice_prefs';

function loadVoicePrefs() {
  try {
    const raw = localStorage.getItem(VOICE_PREFS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      autoSpeak: parsed.autoSpeak !== false,
      reviewBeforeSend: Boolean(parsed.reviewBeforeSend),
      rate: Number(parsed.rate) || 1,
      volume: parsed.volume ?? 1,
      voicesByLang: parsed.voicesByLang || {},
    };
  } catch {
    return { autoSpeak: true, reviewBeforeSend: false, rate: 1, volume: 1, voicesByLang: {} };
  }
}

export function AssistantProvider({ children }) {
  const { i18n } = useTranslation();
  const { lang } = usePreferences();
  const navigate = useNavigate();
  const location = useLocation();

  const [open, setOpen] = useState(false);
  const [sessionId, setSessionId] = useState('');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [listenState, setListenState] = useState('idle'); // 'idle' | 'listening' | 'transcribing' | 'error'
  const [speakState, setSpeakState] = useState('idle'); // 'idle' | 'speaking' | 'paused' | 'error'
  const [liveTranscript, setLiveTranscript] = useState('');
  const [playingPreview, setPlayingPreview] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [voiceError, setVoiceError] = useState('');
  const [capabilities, setCapabilities] = useState(null);
  const [voicePrefs, setVoicePrefs] = useState(loadVoicePrefs);
  const [voiceRevision, setVoiceRevision] = useState(0);

  const availableVoices = useMemo(() => {
    void voiceRevision;
    return getVoicesForLanguage(lang);
  }, [lang, voiceRevision]);

  const playerRef = useRef(null);
  const recognizerRef = useRef(null);
  const sendMessageRef = useRef(null);
  const voicePrefsRef = useRef(voicePrefs);
  const langRef = useRef(lang);
  const capabilitiesRef = useRef(capabilities);
  const openRef = useRef(open);
  const listenStateRef = useRef(listenState);
  const prevRouteRef = useRef(`${location.pathname}${location.search}`);
  const assistantNavRef = useRef('');

  useEffect(() => { voicePrefsRef.current = voicePrefs; }, [voicePrefs]);
  useEffect(() => { langRef.current = lang; }, [lang]);
  useEffect(() => { capabilitiesRef.current = capabilities; }, [capabilities]);
  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => { listenStateRef.current = listenState; }, [listenState]);

  // Smoothly minimize/dock Travion when switching Explore/routes externally unless assistant navigated or mic is active
  useEffect(() => {
    const nextRoute = `${location.pathname}${location.search}`;
    if (nextRoute === prevRouteRef.current) return;
    prevRouteRef.current = nextRoute;
    if (assistantNavRef.current && (nextRoute === assistantNavRef.current || location.pathname === assistantNavRef.current)) {
      assistantNavRef.current = '';
      return;
    }
    assistantNavRef.current = '';
    const micActive = listenStateRef.current === 'listening' || listenStateRef.current === 'transcribing';
    if (openRef.current && !micActive) {
      setOpen(false);
    }
  }, [location.pathname, location.search]);

  // Keep speech recognition synchronized seamlessly when switching language without restarting chat
  useEffect(() => {
    recognizerRef.current?.setLanguage(lang);
  }, [lang]);

  useEffect(() => {
    if (!isTtsSupported()) return undefined;
    const sync = () => setVoiceRevision((n) => n + 1);
    window.speechSynthesis.addEventListener?.('voiceschanged', sync);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', sync);
  }, []);

  const capsFetchedRef = useRef(false);
  useEffect(() => {
    if (capsFetchedRef.current) return undefined;
    if (open) {
      capsFetchedRef.current = true;
      getAssistantStatus().then(setCapabilities).catch(() => {});
      return undefined;
    }
    const timer = typeof window !== 'undefined' && 'requestIdleCallback' in window
      ? window.requestIdleCallback(() => {
        if (capsFetchedRef.current) return;
        capsFetchedRef.current = true;
        getAssistantStatus().then(setCapabilities).catch(() => {});
      }, { timeout: 2500 })
      : setTimeout(() => {
        if (capsFetchedRef.current) return;
        capsFetchedRef.current = true;
        getAssistantStatus().then(setCapabilities).catch(() => {});
      }, 1500);
    return () => {
      if (typeof window !== 'undefined' && 'cancelIdleCallback' in window && typeof timer === 'number') {
        window.cancelIdleCallback(timer);
      } else {
        clearTimeout(timer);
      }
    };
  }, [open]);

  // Initialize TTS player once
  useEffect(() => {
    playerRef.current = createSpeechPlayer({
      onStateChange: (next) => {
        setSpeakState(next);
        if (next === 'idle' || next === 'error') {
          setPlayingPreview(false);
        }
      },
      onError: (code) => setVoiceError(code),
    });
    return () => {
      playerRef.current?.stop();
      recognizerRef.current?.stop();
    };
  }, []);

  const updateVoicePrefs = useCallback((patch) => {
    setVoicePrefs((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify(next)); } catch { /* noop */ }
      return next;
    });
  }, []);

  const stopSpeaking = useCallback(() => {
    playerRef.current?.stop();
  }, []);

  const pauseSpeaking = useCallback(() => {
    playerRef.current?.pause();
  }, []);

  const resumeSpeaking = useCallback(() => {
    playerRef.current?.resume();
  }, []);

  const speakText = useCallback((text, voiceOverride) => {
    if (!text) return;
    const vp = voicePrefsRef.current;
    const curLang = langRef.current;
    const ttsCaps = capabilitiesRef.current?.voice?.tts;
    playerRef.current?.speak(text, {
      lang: curLang,
      rate: vp.rate,
      volume: vp.volume,
      voiceURI: voiceOverride !== undefined ? voiceOverride : vp.voicesByLang?.[curLang],
      defaultStudioVoice: ttsCaps?.defaultVoice || 'Zephyr',
      useCloud: Boolean(ttsCaps?.cloudConfigured),
    });
  }, []);

  const previewVoice = useCallback((voiceIdOverride, sampleTextOverride) => {
    if (playingPreview) {
      playerRef.current?.stop();
      setPlayingPreview(false);
      return;
    }
    const sample = String(sampleTextOverride || i18n.t('common:assistant.voiceSampleText') || '').trim();
    if (!sample) return;
    setVoiceError('');
    setPlayingPreview(true);
    speakText(sample, voiceIdOverride);
  }, [playingPreview, i18n, speakText]);

  const replayLastOrText = useCallback((textOverride) => {
    if (textOverride) {
      speakText(textOverride);
      return;
    }
    const vp = voicePrefsRef.current;
    const curLang = langRef.current;
    playerRef.current?.replay({
      lang: curLang,
      rate: vp.rate,
      volume: vp.volume,
      voiceURI: vp.voicesByLang?.[curLang],
      defaultStudioVoice: capabilitiesRef.current?.voice?.tts?.defaultVoice || 'Zephyr',
      useCloud: Boolean(capabilitiesRef.current?.voice?.tts?.cloudConfigured),
    });
  }, [speakText]);

  const sendMessage = useCallback(async (rawText, { confirmedAction = null } = {}) => {
    const clean = String(rawText || '').trim();
    if (!confirmedAction && !clean) return;
    setVoiceError('');
    playerRef.current?.stop();

    if (clean) {
      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}-${Math.random()}`, role: 'user', text: clean, createdAt: new Date().toISOString() },
      ]);
      setDraft('');
    }
    setSending(true);
    try {
      const res = await sendAssistantChat({
        text: clean,
        sessionId: sessionId || undefined,
        confirmedAction,
        lang: langRef.current,
        currentRoute: `${location.pathname}${location.search}`,
      });
      if (res.sessionId) setSessionId(res.sessionId);

      const botMsg = {
        id: `a-${Date.now()}-${Math.random()}`,
        role: 'assistant',
        text: res.replyText,
        spokenText: res.spokenText,
        intent: res.intent,
        cards: res.cards || null,
        links: res.links || [],
        requiresConfirmation: res.requiresConfirmation || null,
        clientAction: res.clientAction || null,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, botMsg]);

      if (res.clientAction?.type === 'navigate' && res.clientAction.to) {
        assistantNavRef.current = res.clientAction.to;
        navigate(res.clientAction.to);
      }
      if (voicePrefsRef.current.autoSpeak && res.spokenText) {
        speakText(res.spokenText);
      }
    } catch (err) {
      const msgText = err?.message || i18n.t('common:states.errorFallback');
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'assistant', text: msgText, isError: true, createdAt: new Date().toISOString() },
      ]);
    } finally {
      setSending(false);
    }
  }, [sessionId, location.pathname, location.search, navigate, speakText, i18n]);

  useEffect(() => { sendMessageRef.current = sendMessage; }, [sendMessage]);

  const startListening = useCallback(() => {
    setVoiceError('');
    setPlayingPreview(false);
    setLiveTranscript('');
    // Interrupt ongoing assistant voice immediately when user starts speaking (barge-in)
    playerRef.current?.stop();

    if (!recognizerRef.current) {
      recognizerRef.current = createVoiceRecognizer({
        lang: langRef.current,
        cloudSttEnabled: () => Boolean(capabilitiesRef.current?.voice?.stt?.cloudConfigured),
        onStateChange: (next) => {
          setListenState(next);
          if (next === 'idle' || next === 'error') {
            setLiveTranscript('');
          }
        },
        onLevel: setMicLevel,
        onError: (code) => setVoiceError(code),
        onInterim: (txt) => {
          setLiveTranscript(txt);
          setDraft(txt);
        },
        onFinal: (finalText) => {
          setLiveTranscript('');
          setDraft(finalText);
          if (!voicePrefsRef.current.reviewBeforeSend) {
            sendMessageRef.current?.(finalText);
          }
        },
      });
    }
    recognizerRef.current.setLanguage?.(langRef.current);
    recognizerRef.current.start(langRef.current);
  }, []);

  const stopListening = useCallback(() => {
    recognizerRef.current?.finish?.();
  }, []);

  const startQuickVoice = useCallback(() => {
    setOpen(true);
    startListening();
  }, [startListening]);

  const clearChat = useCallback(async () => {
    playerRef.current?.stop();
    recognizerRef.current?.stop();
    const curSession = sessionId;
    setMessages([]);
    setDraft('');
    setLiveTranscript('');
    setPlayingPreview(false);
    setSessionId('');
    setVoiceError('');
    if (curSession) {
      clearAssistantSession(curSession).catch(() => {});
    }
  }, [sessionId]);

  const sttSupported = isBrowserSttSupported() || (Boolean(capabilities?.voice?.stt?.cloudConfigured) && isCloudRecorderSupported());

  const meterValue = useMemo(() => ({ micLevel, liveTranscript }), [micLevel, liveTranscript]);

  const value = useMemo(() => ({
    open,
    setOpen,
    messages,
    draft,
    setDraft,
    sending,
    listenState,
    speakState,
    playingPreview,
    voiceError,
    clearVoiceError: () => setVoiceError(''),
    capabilities,
    studioVoices: capabilities?.voice?.tts?.studioVoices || [],
    ttsProvider: capabilities?.voice?.tts?.provider || 'browser_speech_synthesis',
    sttSupported,
    ttsSupported: isTtsSupported() || Boolean(capabilities?.voice?.tts?.cloudConfigured),
    availableVoices,
    voicePrefs,
    updateVoicePrefs,
    sendMessage,
    clearChat,
    startListening,
    stopListening,
    startQuickVoice,
    stopSpeaking,
    pauseSpeaking,
    resumeSpeaking,
    speakText,
    previewVoice,
    replayLastOrText,
    lang,
  }), [
    open, messages, draft, sending, listenState, speakState, playingPreview,
    voiceError, capabilities, sttSupported, availableVoices, voicePrefs, updateVoicePrefs,
    sendMessage, clearChat, startListening, stopListening, startQuickVoice, stopSpeaking,
    pauseSpeaking, resumeSpeaking, speakText, previewVoice, replayLastOrText, lang,
  ]);

  return (
    <AssistantContext.Provider value={value}>
      <AssistantMeterContext.Provider value={meterValue}>
        {children}
      </AssistantMeterContext.Provider>
    </AssistantContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAssistant() {
  return useContext(AssistantContext);
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAssistantMeter() {
  return useContext(AssistantMeterContext);
}
