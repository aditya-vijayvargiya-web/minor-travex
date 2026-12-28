import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, X } from 'lucide-react';
import {
  dismissServerWakeError,
  getServerWakeState,
  retryBackendConnection,
  subscribeServerWake,
} from '../lib/api';

export default function ServerWakeupBanner() {
  const { t } = useTranslation('common');
  const wake = useSyncExternalStore(subscribeServerWake, getServerWakeState, getServerWakeState);

  if (!wake.visible || wake.phase === 'idle') return null;

  const isError = wake.phase === 'error';
  const isReady = wake.phase === 'ready';
  const isConnecting = wake.phase === 'connecting';

  let title = t('states.serverWake.wakingTitle');
  let subtitle = t('states.serverWake.wakingDesc');

  if (isConnecting) {
    title = t('states.serverWake.connectingTitle');
    subtitle = t('states.serverWake.connectingDesc');
  } else if (isReady) {
    title = t('states.serverWake.readyTitle');
    subtitle = '';
  } else if (isError) {
    title = t('states.serverWake.errorTitle');
    subtitle = wake.reason === 'offline'
      ? t('states.serverWake.offlineErrorDesc')
      : t('states.serverWake.errorDesc');
  } else if (wake.reason === 'offline') {
    subtitle = t('states.serverWake.offlineDesc');
  } else if (wake.reason === 'db_starting') {
    subtitle = t('states.serverWake.dbStartingDesc');
  }

  const progressPct = wake.maxAttempts > 0
    ? Math.min(92, Math.max(12, Math.round((wake.attempt / wake.maxAttempts) * 100)))
    : 20;

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      data-testid="server-wakeup-banner"
      data-phase={wake.phase}
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[65] flex justify-center px-4"
    >
      <div className="pointer-events-auto w-full max-w-md overflow-hidden rounded-2xl bg-ink/95 text-white shadow-lift ring-1 ring-white/15 backdrop-blur">
        <div className="flex items-start gap-3 px-4 py-3">
          {isError ? (
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-brand-soft" aria-hidden />
          ) : isReady ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-300" aria-hidden />
          ) : (
            <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-brand-soft motion-reduce:animate-none" aria-hidden />
          )}

          <div className="min-w-0 flex-1">
            <p className="text-xs font-extrabold leading-snug text-white">{title}</p>
            {subtitle && (
              <p className="mt-0.5 text-[11px] font-medium leading-relaxed text-white/80">{subtitle}</p>
            )}
          </div>

          {isError && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => retryBackendConnection()}
                data-testid="server-wakeup-retry"
                className="inline-flex min-h-8 items-center gap-1 rounded-full bg-action px-3 py-1 text-[11px] font-extrabold text-white transition hover:bg-action-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-soft"
              >
                <RefreshCw className="size-3" aria-hidden />
                {t('retry')}
              </button>
              <button
                type="button"
                onClick={() => dismissServerWakeError()}
                aria-label={t('states.serverWake.dismiss')}
                className="grid size-8 place-items-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </div>
          )}
        </div>

        {(isConnecting || wake.phase === 'waking') && (
          <div className="h-0.5 w-full bg-white/10" aria-hidden>
            <div
              className="h-full bg-brand-soft transition-[width] duration-500 ease-out"
              style={{ width: `${isConnecting ? 15 : progressPct}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
