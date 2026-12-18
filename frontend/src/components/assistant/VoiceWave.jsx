import { cx } from '../ui';

const BARS = [0.45, 0.8, 1.0, 0.72, 0.42];

export default function VoiceWave({ mode = 'idle', level = 0, className = '' }) {
  const isListening = mode === 'listening';
  const isSpeaking = mode === 'speaking';
  const isThinking = mode === 'thinking' || mode === 'transcribing';

  if (mode === 'idle') return null;

  return (
    <div
      className={cx('inline-flex h-6 items-center gap-1', className)}
      aria-hidden="true"
    >
      {BARS.map((weight, idx) => {
        const dynamicHeight = isListening
          ? Math.max(22, Math.min(100, Math.round((0.25 + level * weight * 1.1) * 100)))
          : isSpeaking
            ? 35 + ((idx % 3) * 24)
            : 40;
        return (
          <span
            key={idx}
            className={cx(
              'w-1 rounded-full transition-all duration-150',
              isListening ? 'bg-action' : isSpeaking ? 'bg-brand animate-pulse' : isThinking ? 'bg-ink/40 animate-bounce' : 'bg-ink/25',
            )}
            style={{
              height: `${dynamicHeight}%`,
              animationDelay: `${idx * 90}ms`,
            }}
          />
        );
      })}
    </div>
  );
}
