import { getLanguageMeta } from '../../i18n/index.js';
import { transcribeVoiceAudio } from '../discover.js';

export function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isBrowserSttSupported() {
  return Boolean(getSpeechRecognitionCtor());
}

export function isCloudRecorderSupported() {
  return typeof window !== 'undefined'
    && Boolean(navigator?.mediaDevices?.getUserMedia)
    && typeof window.MediaRecorder !== 'undefined';
}

function mapRecognitionError(codeOrName) {
  const err = String(codeOrName || '').toLowerCase();
  if (err === 'not-allowed' || err === 'notallowederror' || err === 'permissiondeniederror' || err === 'service-not-allowed') {
    return 'permission-denied';
  }
  if (err === 'audio-capture') return 'audio-capture';
  if (err === 'notfounderror' || err === 'devicesnotfounderror') {
    return 'no-microphone';
  }
  if (err === 'no-speech') return 'no-speech';
  if (err === 'network') return 'network';
  if (err === 'language-not-supported') return 'language-unavailable';
  if (err === 'aborted') return 'aborted';
  return 'recognition-failed';
}

/* Modular Speech-to-Text controller:
   - Prefers native Browser Web Speech API for low-latency interim transcripts, started synchronously inside user clicks.
   - Falls back to server-side Google Cloud STT via MediaRecorder when cloudSttEnabled() is true and native STT is missing/offline.
   - Preserves captured speech when the user taps Stop to finish speaking, while discarding on cancel/clear. */
export function createVoiceRecognizer({
  lang = 'en',
  cloudSttEnabled = false,
  autoFinalize = true,
  finalSilenceMs = 950,
  interimSilenceMs = 1800,
  onInterim,
  onFinal,
  onLevel,
  onError,
  onStateChange,
}) {
  let recognition = null;
  let mediaStream = null;
  let mediaRecorder = null;
  let audioCtx = null;
  let analyser = null;
  let rafId = null;
  let meterTimer = null;
  let cloudVadTimer = null;
  let silenceTimer = null;
  let active = false;
  let cancelled = false;
  let finishRequested = false;
  let delivered = false;
  let hasErrored = false;
  let currentLang = lang;
  let chunks = [];
  let finalBuf = '';
  let latestInterim = '';
  let lastEmittedText = '';
  let retryCount = 0;

  const isCloudEnabled = () => (typeof cloudSttEnabled === 'function' ? Boolean(cloudSttEnabled()) : Boolean(cloudSttEnabled));

  const clearSilenceTimer = () => {
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
  };

  const clearMeterTimer = () => {
    if (meterTimer) {
      clearTimeout(meterTimer);
      meterTimer = null;
    }
  };

  const clearCloudVadTimer = () => {
    if (cloudVadTimer) {
      clearTimeout(cloudVadTimer);
      cloudVadTimer = null;
    }
  };

  const stopMeter = () => {
    clearMeterTimer();
    clearCloudVadTimer();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyser = null;
    onLevel?.(0);
  };

  const stopStream = () => {
    stopMeter();
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
      mediaStream = null;
    }
  };

  const deliverFinal = (raw) => {
    const clean = String(raw || '').trim();
    if (cancelled || delivered || !clean) return false;
    delivered = true;
    onFinal?.(clean);
    return true;
  };

  const startMeterFromStream = (stream, { onSampleLevel } = {}) => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = new Ctx();
      const src = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!active || !analyser) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / (data.length * 255);
        const level = Math.min(1, avg * 2.4);
        onLevel?.(level);
        onSampleLevel?.(level);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } catch {
      // Amplitude indicator stays idle cleanly if Web Audio fails
    }
  };

  const stop = () => {
    clearSilenceTimer();
    cancelled = true;
    active = false;
    finishRequested = false;
    finalBuf = '';
    latestInterim = '';
    lastEmittedText = '';
    onStateChange?.('idle');
    if (recognition) {
      try { recognition.abort(); } catch { /* noop */ }
      recognition = null;
    }
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      try { mediaRecorder.stop(); } catch { /* noop */ }
    }
    stopStream();
  };

  const startCloudRecorder = (stream) => {
    try {
      chunks = [];
      mediaRecorder = new window.MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      mediaRecorder.onstop = async () => {
        const mimeType = mediaRecorder?.mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type: mimeType });
        mediaRecorder = null;
        stopStream();
        if (cancelled || !blob.size) {
          onStateChange?.('idle');
          return;
        }
        try {
          onStateChange?.('transcribing');
          const reader = new FileReader();
          const b64 = await new Promise((resolve, reject) => {
            reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const res = await transcribeVoiceAudio({ audioBase64: b64, mimeType, lang: currentLang });
          onStateChange?.('idle');
          if (res?.transcript) deliverFinal(res.transcript);
          else if (!finishRequested) onError?.('no-speech');
        } catch {
          onStateChange?.('error');
          onError?.('network');
        }
      };
      mediaRecorder.start();
      if (autoFinalize) {
        let speechStartedAt = 0;
        let quietSince = 0;
        const startedAt = Date.now();
        clearCloudVadTimer();
        const checkSilence = () => {
          if (!active || cancelled || finishRequested || !mediaRecorder || mediaRecorder.state !== 'recording') return;
          if (Date.now() - startedAt > 25000) {
            finish();
            return;
          }
          cloudVadTimer = setTimeout(checkSilence, 200);
        };
        cloudVadTimer = setTimeout(checkSilence, 200);
        // Attach silence tracker to existing analyser stream when available
        if (mediaStream) {
          stopMeter();
          startMeterFromStream(mediaStream, {
            onSampleLevel: (lvl) => {
              const now = Date.now();
              if (lvl > 0.05) {
                if (!speechStartedAt) speechStartedAt = now;
                quietSince = 0;
              } else if (speechStartedAt && (now - speechStartedAt) >= 220) {
                if (!quietSince) quietSince = now;
                else if ((now - quietSince) >= 1600) finish();
              }
            },
          });
        }
      }
    } catch {
      stop();
      onError?.('unsupported-browser');
      onStateChange?.('error');
    }
  };

  const startNativeRecognition = (RecognitionCtor, { skipMeter = false } = {}) => {
    const bcp47 = getLanguageMeta(currentLang).bcp47;
    try {
      const rec = new RecognitionCtor();
      recognition = rec;
      rec.lang = bcp47;
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;

      finalBuf = '';
      latestInterim = '';
      lastEmittedText = '';
      hasErrored = false;
      delivered = false;

      const scheduleAutoFinalize = (hasFinalSegment) => {
        if (!autoFinalize || !active || cancelled || finishRequested || delivered) return;
        clearSilenceTimer();
        const delay = hasFinalSegment ? finalSilenceMs : interimSilenceMs;
        silenceTimer = setTimeout(() => {
          silenceTimer = null;
          if (!active || cancelled || finishRequested || delivered) return;
          const buffered = [finalBuf, latestInterim].filter(Boolean).join(' ').trim();
          if (buffered) finish();
        }, delay);
      };

      rec.onsoundstart = () => {
        if (active && !mediaStream) onLevel?.(0.32);
      };

      rec.onspeechstart = () => {
        if (active && !mediaStream) onLevel?.(0.58);
      };

      rec.onspeechend = () => {
        if (active && !mediaStream) onLevel?.(0.15);
        const buffered = [finalBuf, latestInterim].filter(Boolean).join(' ').trim();
        if (buffered) scheduleAutoFinalize(!latestInterim);
      };

      rec.onresult = (event) => {
        if (cancelled) return;
        const finals = [];
        const interims = [];
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const txt = String(res?.[0]?.transcript || '').trim();
          if (!txt) continue;
          if (res.isFinal) finals.push(txt);
          else interims.push(txt);
        }
        finalBuf = finals.join(' ').trim();
        latestInterim = interims.join(' ').trim();
        const combined = [finalBuf, latestInterim].filter(Boolean).join(' ').trim();
        if (combined && combined !== lastEmittedText) {
          lastEmittedText = combined;
          onInterim?.(combined);
        }
        if (combined) {
          scheduleAutoFinalize(finals.length > 0 && !latestInterim);
        }
        if (active && !mediaStream) onLevel?.(combined ? 0.68 : 0.25);
      };

      rec.onerror = (event) => {
        clearSilenceTimer();
        const mapped = mapRecognitionError(event?.error);
        if (cancelled) return;
        if (mapped === 'aborted' && (finishRequested || !active)) {
          if (!finishRequested) onStateChange?.('idle');
          return;
        }
        const buffered = [finalBuf, latestInterim].filter(Boolean).join(' ').trim();
        if (finishRequested && buffered) return;

        // If Windows audio driver / concurrent getUserMedia locked capture, retry native STT once cleanly without meter
        if (mapped === 'audio-capture' && retryCount < 1) {
          retryCount += 1;
          stopStream();
          try { rec.abort(); } catch { /* noop */ }
          recognition = null;
          setTimeout(() => {
            if (!cancelled && active) startNativeRecognition(RecognitionCtor, { skipMeter: true });
          }, 120);
          return;
        }

        // Fall back to Cloud STT when browser Web Speech hits network/language limits and Cloud STT is configured
        if ((mapped === 'network' || mapped === 'language-unavailable') && isCloudEnabled() && isCloudRecorderSupported()) {
          try { rec.abort(); } catch { /* noop */ }
          recognition = null;
          if (mediaStream) {
            startCloudRecorder(mediaStream);
            return;
          }
          if (navigator?.mediaDevices?.getUserMedia) {
            navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
              .then((stream) => {
                if (cancelled || !active) {
                  stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
                  return;
                }
                mediaStream = stream;
                startMeterFromStream(stream);
                startCloudRecorder(stream);
              })
              .catch(() => {
                hasErrored = true;
                active = false;
                stopStream();
                onError?.(mapped);
                onStateChange?.('error');
              });
            return;
          }
        }

        hasErrored = true;
        active = false;
        finishRequested = false;
        recognition = null;
        stopStream();
        onError?.(mapped);
        onStateChange?.('error');
      };

      rec.onend = () => {
        if (recognition && recognition !== rec) return;
        clearSilenceTimer();
        const textOut = [finalBuf, latestInterim].filter(Boolean).join(' ').trim();
        const wasActive = active;
        const wasFinished = finishRequested;
        active = false;
        finishRequested = false;
        recognition = null;
        stopStream();
        if (hasErrored && !wasFinished) return;
        onStateChange?.('idle');
        if (!cancelled && (wasActive || wasFinished) && textOut) {
          deliverFinal(textOut);
        } else if (wasActive && !wasFinished && !cancelled && !textOut && !hasErrored) {
          onError?.('no-speech');
        }
      };

      rec.start();

      // Defer mic visualizer & permission check to next tick so Web Speech acquires the mic first without skipping fast turns
      if (!skipMeter && navigator?.mediaDevices?.getUserMedia) {
        clearMeterTimer();
        meterTimer = setTimeout(() => {
          meterTimer = null;
          if (!active || cancelled || recognition !== rec) return;
          navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
            .then((stream) => {
              if (!active || cancelled || recognition !== rec) {
                stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
                return;
              }
              mediaStream = stream;
              startMeterFromStream(stream);
            })
            .catch((err) => {
              if (!active || cancelled || recognition !== rec) return;
              if (mapRecognitionError(err?.name) === 'permission-denied') {
                hasErrored = true;
                active = false;
                finishRequested = false;
                try { rec.abort(); } catch { /* noop */ }
                recognition = null;
                stopStream();
                onError?.('permission-denied');
                onStateChange?.('error');
              }
            });
        }, 0);
      }
    } catch (err) {
      stop();
      onError?.(mapRecognitionError(err?.name));
      onStateChange?.('error');
    }
  };

  const finish = () => {
    clearSilenceTimer();
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      active = false;
      finishRequested = true;
      cancelled = false;
      mediaRecorder.stop();
      return;
    }
    if (recognition) {
      finishRequested = true;
      cancelled = false;
      active = false;
      try {
        if (typeof recognition.stop === 'function') recognition.stop();
        else recognition.abort();
      } catch {
        try { recognition.abort(); } catch { /* noop */ }
      }
      return;
    }
    stop();
  };

  const start = async (langOverride) => {
    clearSilenceTimer();
    if (active) stop();
    currentLang = langOverride || currentLang || 'en';
    const RecognitionCtor = getSpeechRecognitionCtor();

    if (!RecognitionCtor && !(isCloudEnabled() && isCloudRecorderSupported())) {
      onError?.('unsupported-browser');
      onStateChange?.('error');
      return;
    }

    active = true;
    cancelled = false;
    finishRequested = false;
    delivered = false;
    hasErrored = false;
    retryCount = 0;
    onStateChange?.('listening');

    if (RecognitionCtor) {
      startNativeRecognition(RecognitionCtor);
      return;
    }

    // Cloud STT fallback via temporary MediaRecorder when native SpeechRecognition is unavailable
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!active || cancelled) {
        stopStream();
        return;
      }
      startMeterFromStream(mediaStream);
      startCloudRecorder(mediaStream);
    } catch (err) {
      active = false;
      onError?.(mapRecognitionError(err?.name));
      onStateChange?.('error');
    }
  };

  return {
    start,
    stop,
    finish,
    setLanguage(nextLang) { currentLang = nextLang; },
    finishCloudUtterance: finish,
  };
}
