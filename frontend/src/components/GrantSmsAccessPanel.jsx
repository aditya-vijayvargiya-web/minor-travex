import { useTranslation } from 'react-i18next';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { Badge } from './ui';

/**
 * Displays read-only SMS gateway status derived from backend/.env.
 * Never prompts for or accepts Twilio secrets in the browser UI.
 */
export default function GrantSmsAccessPanel({
  smsStatus,
  compact = false,
  title,
}) {
  const { t } = useTranslation('common');
  const isTwilioLive = Boolean(smsStatus?.configured && !smsStatus?.simulated);
  const isDevSandbox = Boolean(smsStatus?.configured && smsStatus?.simulated);

  if (isTwilioLive) {
    return (
      <div
        data-testid="sms-permission-panel"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-success-bg/50 px-4 py-3 text-xs"
      >
        <span className="inline-flex min-w-0 items-center gap-2 font-bold text-[#2a5a3d]">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{t('permissions.smsActive')}</span>
        </span>
        <Badge tone="success">{t('status.active')}</Badge>
      </div>
    );
  }

  if (isDevSandbox) {
    return (
      <div
        data-testid="sms-permission-panel"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-sand/60 px-4 py-3 text-xs"
      >
        <span className="inline-flex min-w-0 items-center gap-2 font-bold text-ink">
          <CheckCircle2 className="size-4 shrink-0 text-[#0F766E]" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">{t('permissions.smsSandbox')}</span>
        </span>
        <Badge tone="neutral">{t('permissions.localDev')}</Badge>
      </div>
    );
  }

  return (
    <div
      data-testid="sms-permission-panel"
      className={`space-y-1.5 rounded-2xl border border-[#f1dcae] bg-warning-bg/70 text-left ${compact ? 'p-3.5' : 'p-4'}`}
    >
      <p className="flex items-center gap-1.5 text-sm font-extrabold text-[#5a3b06]">
        <ShieldAlert className="size-4 shrink-0 text-warning" aria-hidden />
        {title || t('permissions.smsTitle')}
      </p>
      <p className="text-xs leading-relaxed text-[#6b4a0c] [overflow-wrap:anywhere]">
        {t('permissions.smsUnavailableDesc')}
      </p>
    </div>
  );
}
