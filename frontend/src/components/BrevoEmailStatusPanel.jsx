import { useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Mail, Send, ShieldAlert } from 'lucide-react';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import { Badge, Button, Input, Notice } from './ui';

/**
 * Displays read-only Brevo email configuration status derived from backend/.env,
 * plus API verification and live delivery tests for admins without exposing
 * or accepting Brevo credentials in browser UI.
 */
export default function BrevoEmailStatusPanel({
  emailStatus,
  compact = false,
  allowReconfigure = false,
  title,
}) {
  const { t } = useTranslation('common');
  const { user } = useAuth();
  const [testRecipient, setTestRecipient] = useState(() => user?.email || emailStatus?.fromAddress || '');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const isBrevoReady = Boolean(
    emailStatus?.configured
    && emailStatus?.provider === 'brevo'
  );
  const canVerifyOrTest = emailStatus?.canConfigure !== undefined
    ? Boolean(emailStatus.canConfigure)
    : user?.role === 'admin';

  const verifyConnection = async () => {
    setVerifyBusy(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      const res = await api.post('/auth/integrations/email/verify', {});
      const msg = res?.message || t('permissions.emailVerifySuccess', { host: emailStatus?.host || t('permissions.emailRelayFallback') });
      setStatusMsg(msg);
      toast.success(msg);
    } catch (err) {
      setErrMsg(err.message || t('permissions.emailVerifyFailed'));
    } finally {
      setVerifyBusy(false);
    }
  };

  const sendLiveTest = async () => {
    const target = testRecipient.trim() || user?.email || emailStatus?.fromAddress || '';
    if (!target) {
      setErrMsg(t('permissions.enterTestEmail'));
      return;
    }
    setTestBusy(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      const res = await api.post('/auth/integrations/email/test', { to: target });
      const msg = res?.message || t('permissions.emailTestSent', { email: target });
      setStatusMsg(msg);
      toast.success(msg);
    } catch (err) {
      setErrMsg(err.message || t('permissions.emailTestFailed'));
    } finally {
      setTestBusy(false);
    }
  };

  if (isBrevoReady && !allowReconfigure) {
    return (
      <div
        data-testid="brevo-email-panel"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-success-bg/50 px-4 py-3 text-xs"
      >
        <span className="inline-flex min-w-0 items-center gap-2 font-bold text-[#2a5a3d]">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {t('permissions.emailHostFrom', {
              host: emailStatus.host || t('permissions.emailRelayFallback'),
              from: emailStatus.fromAddress ? ` · ${emailStatus.fromAddress}` : '',
            })}
          </span>
        </span>
        <Badge tone="success">{t('status.active')}</Badge>
      </div>
    );
  }

  return (
    <div
      data-testid="brevo-email-panel"
      className={`space-y-3 rounded-2xl border text-left ${compact ? 'p-3.5' : 'p-4'} ${isBrevoReady ? 'border-line bg-success-bg/35' : 'border-[#f1dcae] bg-warning-bg/70'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className={`flex items-center gap-1.5 text-sm font-extrabold ${isBrevoReady ? 'text-[#2a5a3d]' : 'text-[#5a3b06]'}`}>
            {isBrevoReady
              ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
              : <ShieldAlert className="size-4 shrink-0 text-warning" aria-hidden />}
            {isBrevoReady ? t('permissions.emailFromEnv') : (title || t('permissions.emailTitle'))}
          </p>
          <p className={`mt-1 text-xs leading-relaxed [overflow-wrap:anywhere] ${isBrevoReady ? 'text-[#2a5a3d]/90' : 'text-[#6b4a0c]'}`}>
            {isBrevoReady
              ? t('permissions.emailEndpointFrom', {
                host: emailStatus.host || t('permissions.emailRelayFallback'),
                from: emailStatus.fromAddress ? ` · ${emailStatus.fromAddress}` : '',
              })
              : (emailStatus?.reason || t('permissions.emailUnavailableDesc'))}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isBrevoReady && <Badge tone="success">{t('status.active')}</Badge>}
          {canVerifyOrTest && isBrevoReady && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              loading={verifyBusy}
              onClick={verifyConnection}
              data-testid="verify-brevo-email-btn"
            >
              {t('permissions.verifyConnection')}
            </Button>
          )}
        </div>
      </div>

      {isBrevoReady && canVerifyOrTest && (
        <div className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-3 sm:flex-row sm:items-end">
          <Input
            className="min-w-0 flex-1"
            label={t('permissions.testEmailRecipient')}
            type="email"
            icon={Mail}
            value={testRecipient}
            onChange={(e) => setTestRecipient(e.target.value)}
            placeholder={user?.email || t('permissions.testEmailPlaceholder')}
            data-testid="brevo-test-recipient-input"
          />
          <Button
            type="button"
            size="sm"
            className="w-full shrink-0 sm:w-auto"
            loading={testBusy}
            onClick={sendLiveTest}
            data-testid="send-brevo-test-btn"
          >
            <Send className="size-3.5" aria-hidden />
            {t('permissions.sendTestEmail')}
          </Button>
        </div>
      )}

      {statusMsg && <Notice tone="success">{statusMsg}</Notice>}
      {errMsg && <Notice tone="danger">{errMsg}</Notice>}
    </div>
  );
}
