import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Mic, MicOff, Send, Sparkles, Volume2 } from 'lucide-react';
import { modifyRoadmap } from '../../lib/planner';
import { useAssistant } from '../../lib/assistantContext';
import { usePreferences } from '../../lib/preferences';
import { createVoiceRecognizer, isBrowserSttSupported } from '../../lib/voice/recognition';
import { aiInstructionError } from '../../lib/validation';
import { Button, cx } from '../ui';

const QUICK_COMMAND_FALLBACKS = [
  'Reduce costs',
  'Change hotel to homestay',
  'Add 1 day',
  'Add local food on Day 1',
  'Compare alternative routes',
];

export default function PlannerAiModifier({
  planState,
  onApplyModification,
  lastReply = '',
  onChangeLastReply,
}) {
  const { t } = useTranslation('itinerary');
  const { lang } = usePreferences();
  const { speakText } = useAssistant();
  const translatedQuickCommands = t('copilot.quickCommands', { returnObjects: true, defaultValue: QUICK_COMMAND_FALLBACKS });
  const quickCommands = Array.isArray(translatedQuickCommands) ? translatedQuickCommands : QUICK_COMMAND_FALLBACKS;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [voiceSpeakReply, setVoiceSpeakReply] = useState(true);
  const [localReply, setLocalReply] = useState('');
  const [inputErr, setInputErr] = useState('');
  const recognizerRef = useRef(null);
  const replyText = onChangeLastReply ? lastReply : localReply;
  const setReplyText = onChangeLastReply || setLocalReply;

  useEffect(() => () => {
    try { recognizerRef.current?.stop(); } catch { /* ignore */ }
  }, []);

  const submitCommand = async (rawCommand) => {
    const cmd = String(rawCommand ?? text ?? '').trim();
    const err = aiInstructionError(cmd);
    if (err) {
      setInputErr(err);
      return;
    }
    setInputErr('');
    setBusy(true);
    try {
      const res = await modifyRoadmap({
        instruction: cmd,
        state: planState,
      });
      setReplyText(res.reply || '');
      if (res.ok) {
        setText('');
        await onApplyModification?.(res);
        toast.success(res.reply || t('copilot.updatedToast'));
        if (voiceSpeakReply && res.reply) {
          speakText(res.reply);
        }
      } else {
        toast(res.reply || t('copilot.specifyToast'));
      }
    } catch (err) {
      toast.error(err?.message || t('copilot.failedToast'));
    } finally {
      setBusy(false);
    }
  };

  const toggleMic = () => {
    if (listening) {
      try { recognizerRef.current?.stop(); } catch { /* ignore */ }
      setListening(false);
      setInterim('');
      return;
    }
    if (!isBrowserSttSupported()) {
      toast.error(t('copilot.sttUnavailable'));
      return;
    }
    setInterim('');
    const rec = createVoiceRecognizer({
      lang,
      onInterim: (chunk) => setInterim(chunk),
      onFinal: (finalText) => {
        setListening(false);
        setInterim('');
        if (finalText && finalText.trim().length >= 2) {
          setText(finalText.trim());
          submitCommand(finalText.trim());
        }
      },
      onError: () => {
        setListening(false);
        setInterim('');
        toast.error(t('copilot.micUnavailable'));
      },
    });
    recognizerRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <section
      data-testid="roadmap-ai-copilot"
      aria-label={t('copilot.aria')}
      className="mb-6 rounded-[24px] border border-brand/25 bg-gradient-to-br from-peach/35 via-ivory to-white p-4 shadow-soft sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-brand text-white">
            <Sparkles className="size-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-sm font-extrabold text-ink sm:text-base">
              {t('copilot.title')}
            </h2>
            <p className="text-[11px] font-semibold text-subtle">
              {t('copilot.subtitle')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setVoiceSpeakReply((v) => !v)}
          aria-pressed={voiceSpeakReply}
          className={cx(
            'inline-flex min-h-8 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold ring-1 transition',
            voiceSpeakReply ? 'bg-white text-ink ring-line hover:ring-brand' : 'bg-sand text-subtle ring-line',
          )}
        >
          <Volume2 className="size-3.5 text-brand" aria-hidden />
          <span>{voiceSpeakReply ? t('copilot.voiceOn') : t('copilot.voiceMuted')}</span>
        </button>
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); submitCommand(text); }}
        className="mt-3 flex flex-wrap items-center gap-2"
      >
        <input
          type="text"
          maxLength={300}
          value={listening && interim ? interim : text}
          onChange={(e) => {
            setText(e.target.value);
            if (inputErr) setInputErr('');
          }}
          aria-invalid={inputErr ? true : undefined}
          placeholder={t('copilot.placeholder')}
          aria-label={t('copilot.inputAria')}
          data-testid="ai-copilot-input"
          className={cx(
            'h-11 min-w-0 basis-full sm:basis-auto sm:min-w-[220px] flex-1 rounded-full border bg-white px-4 text-base sm:text-sm font-semibold text-ink placeholder:text-subtle/75 focus:outline-none',
            inputErr ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
          )}
        />
        <button
          type="button"
          onClick={toggleMic}
          aria-label={listening ? t('copilot.stopVoiceAria') : t('copilot.speakAria')}
          data-testid="ai-copilot-mic-btn"
          className={cx(
            'grid size-11 shrink-0 place-items-center rounded-full ring-1 transition',
            listening ? 'bg-action text-white ring-action animate-pulse' : 'bg-white text-ink ring-line hover:ring-brand',
          )}
        >
          {listening ? <MicOff className="size-4" aria-hidden /> : <Mic className="size-4 text-brand" aria-hidden />}
        </button>
        <Button type="submit" size="sm" loading={busy} data-testid="ai-copilot-submit-btn">
          <Send className="size-3.5" aria-hidden />
          <span>{t('copilot.submitBtn')}</span>
        </Button>
      </form>

      {inputErr && (
        <p role="alert" className="mt-1.5 text-xs font-semibold text-danger">{inputErr}</p>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {quickCommands.map((cmd) => (
          <button
            key={cmd}
            type="button"
            disabled={busy}
            onClick={() => submitCommand(cmd)}
            className="min-h-8 rounded-full bg-white px-3 py-1.5 sm:py-1 text-[11px] font-bold text-ink ring-1 ring-line transition hover:border-brand hover:bg-peach/40 hover:text-brand-ink disabled:opacity-55"
          >
            {cmd}
          </button>
        ))}
      </div>

      {replyText && (
        <p data-testid="ai-copilot-reply" className="mt-2.5 rounded-xl bg-white/90 px-3 py-2 text-xs font-semibold text-ink ring-1 ring-line">
          <strong className="text-brand-ink">{t('copilot.badgePrefix')}</strong> {replyText}
        </p>
      )}
    </section>
  );
}
