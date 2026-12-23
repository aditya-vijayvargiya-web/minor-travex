import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AudioLines, Check, Compass, ExternalLink, MapPin, Mic, MicOff, Minimize2, Pause, Play,
  RotateCcw, Send, SlidersHorizontal, Sparkles, Square, Trash2, Volume2, VolumeX, X,
} from 'lucide-react';
import { useAssistant, useAssistantMeter } from '../../lib/assistantContext';
import { BROWSER_AUTO_VOICE, getStudioVoiceOptions } from '../../lib/voice/synthesis';
import { LANGUAGES, getLanguageMeta } from '../../i18n';
import { usePreferences } from '../../lib/preferences';
import { money } from '../../lib/format';
import { Button, cx } from '../ui';
import VoiceWave from './VoiceWave';

const STARTER_KEYS = ['planTrip', 'compare', 'explore', 'budget', 'hotels'];

function CardAttachments({ msg, onConfirmSave, onClosePanel, t }) {
  const cards = msg.cards;
  return (
    <div className="mt-2.5 space-y-2">
      {cards?.modes?.length > 0 && (
        <div className="space-y-1.5">
          {cards.modes.slice(0, 3).map((m) => (
            <div key={m.mode} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-ivory/70 px-3 py-2 text-xs">
              <div className="min-w-0">
                <p className="truncate font-extrabold text-ink">{m.label}</p>
                <p className="text-[11px] text-subtle">{m.duration}</p>
              </div>
              <span className="num shrink-0 font-extrabold text-brand-ink">
                {money(m.minCostPerPerson, 'INR')}–{money(m.maxCostPerPerson, 'INR')}
              </span>
            </div>
          ))}
        </div>
      )}

      {cards?.itineraryDays?.length > 0 && (
        <div className="space-y-1">
          {cards.itineraryDays.slice(0, 3).map((d) => (
            <div key={d.day} className="rounded-xl border border-line bg-ivory/70 px-3 py-1.5 text-xs">
              <p className="font-extrabold text-ink">{d.day}. {d.title}</p>
              <p className="truncate text-[11px] text-subtle">{(d.stops || []).slice(0, 3).map((s) => s.name).join(' · ')}</p>
            </div>
          ))}
        </div>
      )}

      {cards?.attractions?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {cards.attractions.slice(0, 4).map((a) => (
            <span key={a.id || a.name} className="inline-flex items-center gap-1 rounded-full bg-sand px-2.5 py-1 text-[11px] font-bold text-ink">
              <MapPin className="size-3 text-brand" aria-hidden />{a.name}
            </span>
          ))}
        </div>
      )}

      {cards?.addOns?.length > 0 && (
        <div className="space-y-1.5">
          {cards.addOns.slice(0, 3).map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-ivory/70 px-3 py-2 text-xs">
              <div className="min-w-0">
                <p className="truncate font-extrabold text-ink">{a.name}</p>
                <p className="text-[11px] text-subtle">{a.category}</p>
              </div>
              <span className="num shrink-0 font-extrabold text-ink">{money(a.estimatedTotalInr, 'INR')}</span>
            </div>
          ))}
        </div>
      )}

      {cards?.groupTrips?.length > 0 && (
        <div className="space-y-1.5">
          {cards.groupTrips.map((tr) => (
            <Link
              key={tr._id || tr.slug}
              to={`/trips/${tr.slug}`}
              onClick={onClosePanel}
              className="flex items-center justify-between gap-2 rounded-xl border border-line bg-ivory/80 px-3 py-2 text-xs transition hover:border-brand"
            >
              <span className="min-w-0 truncate font-extrabold text-ink">{tr.title}</span>
              <span className="num shrink-0 font-extrabold text-brand-ink">{money(tr.priceFrom, tr.currency || 'INR')}</span>
            </Link>
          ))}
        </div>
      )}

      {cards?.savedItineraries?.length > 0 && (
        <div className="space-y-1.5">
          {cards.savedItineraries.map((it) => (
            <Link
              key={it.id}
              to={it.to}
              onClick={onClosePanel}
              className="flex items-center justify-between gap-2 rounded-xl border border-line bg-ivory/80 px-3 py-2 text-xs font-bold text-ink hover:border-brand"
            >
              <span className="truncate">{it.title}</span>
              <ExternalLink className="size-3.5 shrink-0 text-brand" aria-hidden />
            </Link>
          ))}
        </div>
      )}

      {msg.requiresConfirmation?.action === 'save_itinerary' && (
        <Button size="sm" onClick={() => onConfirmSave('save_itinerary')}>
          <Check className="size-3.5" />{t('assistant.confirmSave')}
        </Button>
      )}

      {msg.links?.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {msg.links.map((lk) => (
            <Link
              key={lk.to}
              to={lk.navTo || lk.to}
              onClick={onClosePanel}
              className="inline-flex items-center gap-1 rounded-full bg-peach px-3 py-1 text-[11px] font-extrabold text-brand-ink hover:bg-brand hover:text-white"
            >
              <Compass className="size-3" aria-hidden />{lk.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export default function VoiceAssistantWidget() {
  const { t } = useTranslation('common');
  const { setLang } = usePreferences();
  const {
    open, setOpen, messages, draft, setDraft, sending,
    listenState, speakState, playingPreview, voiceError, clearVoiceError,
    capabilities, studioVoices, sttSupported, ttsSupported, availableVoices,
    voicePrefs, updateVoicePrefs, sendMessage, clearChat,
    startListening, stopListening, startQuickVoice, stopSpeaking, pauseSpeaking,
    resumeSpeaking, previewVoice, replayLastOrText, lang,
  } = useAssistant();
  const { micLevel, liveTranscript } = useAssistantMeter();

  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const chatScrollRef = useRef(null);
  const panelRef = useRef(null);
  const openedAtRef = useRef(0);

  const activeMeta = getLanguageMeta(lang);
  const isListening = listenState === 'listening';
  const isTranscribing = listenState === 'transcribing';
  const isSpeaking = speakState === 'speaking';
  const isPaused = speakState === 'paused';

  const studioOptions = (studioVoices?.length ? studioVoices : getStudioVoiceOptions(lang)).map((sv) => {
    const voiceName = sv.voiceName || sv.name || String(sv.id || '').replace(/^studio:/, '');
    const id = String(sv.id || '').startsWith('studio:') ? sv.id : `studio:${voiceName}`;
    const localized = getStudioVoiceOptions(lang).find((o) => o.voiceName.toLowerCase() === voiceName.toLowerCase());
    const label = localized?.label || sv.label || `${voiceName} — ${sv.tone}`;
    return { id, voiceName, label, tone: localized?.tone || sv.tone };
  });
  const cloudTtsReady = Boolean(capabilities?.voice?.tts?.cloudConfigured);
  const defaultStudioId = `studio:${capabilities?.voice?.tts?.defaultVoice || 'Zephyr'}`;
  const selectedVoiceValue = voicePrefs.voicesByLang?.[lang] || (cloudTtsReady ? defaultStudioId : BROWSER_AUTO_VOICE);

  useEffect(() => {
    if (open) openedAtRef.current = Date.now();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const el = chatScrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages.length, sending, open, liveTranscript]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !isListening && !isTranscribing) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isListening, isTranscribing, setOpen]);

  // Minimize smoothly into the side pill when clicking or scrolling elsewhere on the page
  useEffect(() => {
    if (!open) return undefined;
    let lastResizeAt = 0;
    const onResize = () => {
      lastResizeAt = Date.now();
    };
    const minimizeIfOutside = (target) => {
      if (isTranscribing) return;
      if (target && panelRef.current?.contains(target)) return;
      if (Date.now() - openedAtRef.current < 180) return;
      setOpen(false);
    };
    const onPointerDown = (e) => {
      if (isListening || isTranscribing) return;
      minimizeIfOutside(e.target);
    };
    const onWheelOrTouch = (e) => minimizeIfOutside(e.target);
    const onPageScroll = (e) => {
      if (Date.now() - lastResizeAt < 350) return;
      const tNode = e.target;
      if (tNode !== document && tNode !== document.documentElement) return;
      minimizeIfOutside(null);
    };
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('wheel', onWheelOrTouch, { passive: true, capture: true });
    window.addEventListener('touchmove', onWheelOrTouch, { passive: true, capture: true });
    window.addEventListener('scroll', onPageScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('wheel', onWheelOrTouch, { capture: true });
      window.removeEventListener('touchmove', onWheelOrTouch, { capture: true });
      window.removeEventListener('scroll', onPageScroll, { capture: true });
    };
  }, [open, isListening, isTranscribing, setOpen]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!draft.trim() || sending) return;
    sendMessage(draft);
  };

  return (
    <>
      {/* Compact Floating Minimized Voice Widget (quick-mic + open + background playback controls) */}
      <div
        className={cx(
          'fixed right-3 z-40 flex items-center gap-1.5 rounded-full bg-ink p-1.5 text-sm font-extrabold text-white shadow-lift ring-2 ring-white/85 transition-all duration-300 ease-out sm:right-6',
          open ? 'pointer-events-none translate-y-4 scale-95 opacity-0' : 'pointer-events-auto translate-y-0 scale-100 opacity-100',
        )}
        style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom) + var(--travex-bottom-bar, 0px) + var(--travex-compare-tray, 0px))' }}
        aria-hidden={open || undefined}
      >
        <button
          type="button"
          onClick={isListening ? stopListening : startQuickVoice}
          aria-label={isListening ? t('assistant.stopListening') : t('assistant.startListening')}
          title={isListening ? t('assistant.stopListening') : t('assistant.startListening')}
          className={cx(
            'grid size-10 shrink-0 place-items-center rounded-full text-white transition sm:size-9',
            isListening ? 'bg-danger ring-2 ring-danger/40 animate-pulse' : 'bg-brand hover:bg-action',
          )}
        >
          {isListening ? <MicOff className="size-4" aria-hidden /> : <Mic className="size-4" aria-hidden />}
        </button>
        <button
          type="button"
          data-testid="voice-assistant-launcher"
          onClick={() => setOpen(true)}
          aria-label={t('assistant.launcherLabel')}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full pr-2.5 pl-1 text-xs font-extrabold text-white transition hover:text-peach sm:h-9 sm:gap-2 sm:pr-3 sm:text-sm"
        >
          <Sparkles className="size-3.5 shrink-0 text-peach sm:hidden" aria-hidden />
          <span>{t('assistant.launcherShort')}</span>
          {(isListening || isSpeaking || isPaused) && (
            <VoiceWave mode={isListening ? 'listening' : (isSpeaking ? 'speaking' : 'idle')} level={micLevel} />
          )}
        </button>
        {(isSpeaking || isPaused) && (
          <div className="flex items-center gap-1 border-l border-white/20 pl-1.5 pr-1">
            <button
              type="button"
              onClick={isPaused ? resumeSpeaking : pauseSpeaking}
              aria-label={isPaused ? t('assistant.resume') : t('assistant.pause')}
              className="grid size-9 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25 sm:size-7"
            >
              {isPaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            </button>
            <button
              type="button"
              onClick={stopSpeaking}
              aria-label={t('assistant.stop')}
              className="grid size-9 place-items-center rounded-full bg-white/15 text-white hover:bg-danger sm:size-7"
            >
              <Square className="size-3" />
            </button>
          </div>
        )}
      </div>

      {/* Smooth Slide-Over Travion AI Travel Consultant Panel */}
      <div
        ref={panelRef}
        className={cx(
          'fixed inset-y-0 right-0 z-[55] flex h-dvh w-full max-w-[430px] flex-col border-l border-line bg-ivory shadow-2xl transition-[transform,opacity,visibility] duration-300 ease-out will-change-transform',
          open ? 'visible translate-x-0 opacity-100 pointer-events-auto' : 'invisible translate-x-full opacity-0 pointer-events-none',
        )}
        role="complementary"
        aria-hidden={!open || undefined}
        aria-label={t('assistant.title')}
        data-testid="voice-assistant-panel"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-white px-3.5 py-3 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className={cx(
              'grid size-9 shrink-0 place-items-center rounded-2xl text-white transition',
              isListening ? 'bg-action ring-4 ring-action/25' : isSpeaking ? 'bg-brand' : 'bg-ink',
            )}>
              {isListening ? <Mic className="size-4 animate-pulse" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-extrabold text-ink">{t('assistant.title')}</h2>
              <p className="truncate text-[11px] font-semibold text-subtle">
                {isListening
                  ? t('assistant.statusListening', { language: activeMeta.nativeName })
                  : isTranscribing
                    ? t('assistant.statusTranscribing')
                    : sending
                      ? t('assistant.statusThinking')
                      : isSpeaking
                        ? t('assistant.statusSpeaking')
                        : t('assistant.statusReady', { language: activeMeta.nativeName })}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <select
              data-testid="assistant-lang-select"
              aria-label={t('languages.switchLanguage')}
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              className="h-9 max-w-[90px] rounded-full border border-line bg-ivory px-2 text-base font-bold text-ink focus:border-brand focus:outline-none sm:h-8 sm:max-w-[110px] sm:text-xs"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.nativeName}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => updateVoicePrefs({ autoSpeak: !voicePrefs.autoSpeak })}
              aria-label={voicePrefs.autoSpeak ? t('assistant.muteVoice') : t('assistant.enableVoice')}
              title={voicePrefs.autoSpeak ? t('assistant.muteVoice') : t('assistant.enableVoice')}
              className="grid size-9 place-items-center rounded-full text-subtle hover:bg-sand hover:text-ink sm:size-8"
            >
              {voicePrefs.autoSpeak ? <Volume2 className="size-4 text-brand-ink" /> : <VolumeX className="size-4" />}
            </button>
            <button
              type="button"
              onClick={() => setShowVoiceSettings((v) => !v)}
              aria-label={t('assistant.voiceSettings')}
              aria-expanded={showVoiceSettings}
              className={cx('grid size-9 place-items-center rounded-full hover:bg-sand sm:size-8', showVoiceSettings ? 'bg-peach text-brand-ink' : 'text-subtle')}
            >
              <SlidersHorizontal className="size-4" />
            </button>
            <button
              type="button"
              onClick={clearChat}
              aria-label={t('assistant.clearChat')}
              title={t('assistant.clearChat')}
              className="grid size-9 place-items-center rounded-full text-subtle hover:bg-sand hover:text-danger sm:size-8"
            >
              <Trash2 className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('assistant.minimizePanel')}
              title={t('assistant.minimizePanel')}
              className="grid size-9 place-items-center rounded-full text-subtle hover:bg-sand hover:text-ink sm:size-8"
            >
              <Minimize2 className="size-4" />
            </button>
          </div>
        </div>

        {/* Collapsible Voice Settings Drawer */}
        {showVoiceSettings && (
          <div className="space-y-3 border-b border-line bg-sand/60 px-4 py-3 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block font-bold text-subtle">
                {t('assistant.speechRate')} ({voicePrefs.rate}x)
                <input
                  type="range"
                  min="0.7"
                  max="1.5"
                  step="0.05"
                  value={voicePrefs.rate}
                  onChange={(e) => updateVoicePrefs({ rate: Number(e.target.value) })}
                  className="mt-1.5 h-6 w-full accent-[#CC430B]"
                />
              </label>
              <label className="block font-bold text-subtle">
                {t('assistant.volume')} ({Math.round(voicePrefs.volume * 100)}%)
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.1"
                  value={voicePrefs.volume}
                  onChange={(e) => updateVoicePrefs({ volume: Number(e.target.value) })}
                  className="mt-1.5 h-6 w-full accent-[#CC430B]"
                />
              </label>
            </div>
            {ttsSupported && (
              <div className="space-y-1.5">
                <label htmlFor="assistant-voice-select-id" className="block font-bold text-subtle">
                  {t('assistant.voiceSelect')}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    id="assistant-voice-select-id"
                    data-testid="assistant-voice-select"
                    value={selectedVoiceValue}
                    onChange={(e) => updateVoicePrefs({ voicesByLang: { ...voicePrefs.voicesByLang, [lang]: e.target.value } })}
                    className="min-h-10 min-w-[160px] flex-1 rounded-xl border border-line bg-white px-2.5 text-base font-semibold text-ink sm:min-h-8 sm:text-xs"
                  >
                    {cloudTtsReady && (
                      <optgroup label={t('assistant.studioVoicesGroup')}>
                        {studioOptions.map((sv) => (
                          <option key={sv.id} value={sv.id}>{sv.label}</option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label={t('assistant.browserVoicesGroup')}>
                      <option value={BROWSER_AUTO_VOICE}>{t('assistant.autoVoice')}</option>
                      {availableVoices.voices.map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>
                      ))}
                    </optgroup>
                  </select>
                  <button
                    type="button"
                    data-testid="voice-preview-button"
                    onClick={() => previewVoice(selectedVoiceValue)}
                    className={cx(
                      'inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl px-3 text-[11px] font-extrabold transition sm:min-h-8 sm:px-2.5',
                      playingPreview
                        ? 'bg-danger text-white'
                        : 'bg-ink text-white hover:bg-action',
                    )}
                  >
                    {playingPreview ? <Square className="size-3" /> : <Play className="size-3" />}
                    {playingPreview ? t('assistant.stopPreview') : t('assistant.previewVoice')}
                  </button>
                </div>
              </div>
            )}
            {!capabilities?.voice?.tts?.cloudConfigured && !availableVoices.hasExactOrRegionalVoice && (
              <p className="rounded-xl bg-warning-bg px-2.5 py-1.5 text-[11px] font-semibold text-warning">
                {t('assistant.noLocalVoiceWarning', { language: activeMeta.nativeName })}
              </p>
            )}
            <label className="flex cursor-pointer items-center gap-2 font-bold text-ink">
              <input
                type="checkbox"
                checked={voicePrefs.reviewBeforeSend}
                onChange={(e) => updateVoicePrefs({ reviewBeforeSend: e.target.checked })}
                className="size-4 accent-[#CC430B]"
              />
              {t('assistant.reviewBeforeSend')}
            </label>
          </div>
        )}

        {/* Active Speech Playback Control Bar */}
        {(isSpeaking || isPaused) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-peach/55 px-4 py-2 text-xs font-bold text-brand-ink">
            <div className="flex min-w-0 items-center gap-2">
              <VoiceWave mode={isSpeaking ? 'speaking' : 'idle'} />
              <span>{isPaused ? t('assistant.playbackPaused') : t('assistant.speakingNow')}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {isPaused ? (
                <button type="button" onClick={resumeSpeaking} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-ink shadow-xs hover:bg-sand" aria-label={t('assistant.resume')}>
                  <Play className="size-3" />{t('assistant.resume')}
                </button>
              ) : (
                <button type="button" onClick={pauseSpeaking} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-ink shadow-xs hover:bg-sand" aria-label={t('assistant.pause')}>
                  <Pause className="size-3" />{t('assistant.pause')}
                </button>
              )}
              <button type="button" onClick={stopSpeaking} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-ink px-2.5 py-1 text-white hover:bg-danger" aria-label={t('assistant.stop')}>
                <Square className="size-3" />{t('assistant.stop')}
              </button>
            </div>
          </div>
        )}

        {/* Chat Conversation List */}
        <div ref={chatScrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {messages.length === 0 ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-line bg-white p-4">
                <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-brand-ink">
                  <AudioLines className="size-4" aria-hidden />{t('assistant.welcomeBadge')}
                </p>
                <p className="mt-1.5 text-sm font-semibold leading-relaxed text-ink">
                  {t('assistant.welcomeText')}
                </p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-subtle">{t('assistant.trySaying')}</p>
                <div className="flex flex-col gap-1.5">
                  {STARTER_KEYS.map((k) => {
                    const prompt = t(`assistant.starters.${k}`);
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => sendMessage(prompt)}
                        className="rounded-2xl border border-line bg-white px-3.5 py-2.5 text-left text-xs font-bold text-ink transition hover:border-brand hover:bg-peach/30"
                      >
                        “{prompt}”
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={cx('flex flex-col', m.role === 'user' ? 'items-end' : 'items-start')}
              >
                <div
                  className={cx(
                    'min-w-0 max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed [overflow-wrap:anywhere]',
                    m.role === 'user'
                      ? 'rounded-br-md bg-action text-white'
                      : m.isError
                        ? 'rounded-bl-md bg-danger-bg text-danger'
                        : 'rounded-bl-md border border-line bg-white text-ink',
                  )}
                >
                  <p className="whitespace-pre-line">{m.text}</p>
                  {m.role === 'assistant' && !m.isError && (
                    <>
                      <CardAttachments
                        msg={m}
                        onConfirmSave={(act) => sendMessage('', { confirmedAction: act })}
                        onClosePanel={() => setOpen(false)}
                        t={t}
                      />
                      {m.spokenText && (
                        <div className="mt-2 flex items-center justify-end border-t border-line/60 pt-1.5">
                          <button
                            type="button"
                            onClick={() => replayLastOrText(m.spokenText)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-brand-ink hover:underline"
                          >
                            <RotateCcw className="size-3" aria-hidden />{t('assistant.replay')}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))
          )}
          {(isListening || isTranscribing) && (
            <div className="flex flex-col items-end" data-testid="live-voice-bubble">
              <div className="min-w-0 max-w-[90%] rounded-2xl rounded-br-md border-2 border-dashed border-brand/60 bg-peach/45 px-3.5 py-2.5 text-sm leading-relaxed text-ink [overflow-wrap:anywhere]">
                <div className="mb-1 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-brand-ink">
                  <VoiceWave mode="listening" level={micLevel} />
                  <span>{isTranscribing ? t('assistant.statusTranscribing') : t('assistant.statusListening', { language: activeMeta.nativeName })}</span>
                </div>
                <p className="whitespace-pre-line font-semibold">
                  {liveTranscript || draft || t('assistant.liveTranscriptPlaceholder')}
                  {isListening && <span className="ml-0.5 inline-block h-3.5 w-0.5 animate-pulse bg-brand align-middle" aria-hidden />}
                </p>
              </div>
            </div>
          )}
          {sending && (
            <div className="flex items-center gap-2 rounded-2xl border border-line bg-white px-3.5 py-2.5 text-xs font-bold text-subtle">
              <VoiceWave mode="thinking" />
              <span>{t('assistant.statusThinking')}</span>
            </div>
          )}
        </div>

        {/* Visible Listening Indicator + Errors */}
        {isListening && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-peach/65 px-4 py-2 text-xs font-extrabold text-brand-ink" role="status">
            <div className="flex min-w-0 items-center gap-2">
              <VoiceWave mode="listening" level={micLevel} />
              <span className="min-w-0">{t('assistant.listeningIndicator', { language: activeMeta.nativeName })}</span>
            </div>
            <button type="button" onClick={stopListening} className="min-h-8 shrink-0 rounded-full bg-white px-3 py-1 text-ink hover:bg-sand">
              {t('assistant.stop')}
            </button>
          </div>
        )}

        {voiceError && (
          <div className="flex items-center justify-between gap-2 border-t border-line bg-danger-bg px-4 py-2 text-xs font-semibold text-danger" role="alert">
            <span className="min-w-0 [overflow-wrap:anywhere]">{t(`assistant.errors.${voiceError}`, { defaultValue: t('assistant.errors.recognition-failed') })}</span>
            <button type="button" onClick={clearVoiceError} aria-label={t('close')} className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-white/60"><X className="size-4" /></button>
          </div>
        )}

        {/* Voice Mic + Editable Speech / Text Composer */}
        <form onSubmit={handleSubmit} className="border-t border-line bg-white p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <div className="flex items-end gap-2">
            <button
              type="button"
              data-testid="voice-mic-button"
              onClick={isListening ? stopListening : startListening}
              disabled={sending || isTranscribing}
              aria-label={isListening ? t('assistant.stopListening') : t('assistant.startListening')}
              aria-pressed={isListening}
              title={sttSupported ? (isListening ? t('assistant.stopListening') : t('assistant.startListening')) : t('assistant.errors.unsupported-browser')}
              className={cx(
                'grid size-11 shrink-0 place-items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-brand',
                isListening
                  ? 'bg-danger text-white ring-4 ring-danger/25'
                  : sttSupported
                    ? 'bg-peach text-brand-ink hover:bg-brand hover:text-white'
                    : 'bg-sand text-subtle opacity-75',
              )}
            >
              {isListening ? <MicOff className="size-5" /> : <Mic className="size-5" />}
            </button>
            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              placeholder={t('assistant.inputPlaceholder')}
              aria-label={t('assistant.inputPlaceholder')}
              data-testid="assistant-text-input"
              className="max-h-28 min-h-[56px] min-w-0 flex-1 resize-none overflow-y-auto rounded-2xl border border-line bg-ivory px-3.5 py-2 text-base font-semibold leading-snug text-ink placeholder:text-subtle focus:border-brand focus:outline-none sm:text-sm"
            />
            <button
              type="submit"
              disabled={!draft.trim() || sending}
              data-testid="assistant-send-button"
              aria-label={t('assistant.send')}
              className="grid size-11 shrink-0 place-items-center rounded-full bg-action text-white transition hover:bg-action-hover disabled:opacity-45"
            >
              <Send className="size-4" />
            </button>
          </div>
          <p className="mt-1.5 text-[10px] font-semibold text-subtle">
            {t('assistant.privacyNote')}
          </p>
        </form>
      </div>
    </>
  );
}
