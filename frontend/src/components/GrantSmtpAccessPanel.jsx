import { useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Mail, Send, ShieldAlert } from 'lucide-react';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import { Badge, Button, Input, Notice } from './ui';

/**
 * Displays read-only SMTP status derived from backend/.env, plus connection
 * verification and live delivery tests for admins without exposing or accepting
 * SMTP credentials in browser UI.
 */
export default function GrantSmtpAccessPanel({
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

  const isRealSmtp = Boolean(
    emailStatus?.configured
    && emailStatus?.provider === 'smtp'
    && !emailStatus?.simulated
  );
  const canVerifyOrTest = emailStatus?.canConfigure !== undefined
    ? Boolean(emailStatus.canConfigure)
    : user?.role === 'admin';

  const verifyConnection = async () => {
    setVerifyBusy(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      const res = await api.post('/auth/integrations/smtp/verify', {});
      const msg = res?.message || t('permissions.smtpVerifySuccess', { host: emailStatus?.host || t('permissions.smtpRelayFallback') });
      setStatusMsg(msg);
      toast.success(msg);
    } catch (err) {
      setErrMsg(err.message || t('permissions.smtpVerifyFailed'));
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
      const res = await api.post('/auth/integrations/smtp/test', { to: target });
      const msg = res?.message || t('permissions.smtpTestSent', { email: target });
      setStatusMsg(msg);
      toast.success(msg);
    } catch (err) {
      setErrMsg(err.message || t('permissions.smtpTestFailed'));
    } finally {
      setTestBusy(false);
    }
  };

  if (isRealSmtp && !allowReconfigure) {
    return (
      <div
        data-testid="smtp-permission-panel"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-success-bg/50 px-4 py-3 text-xs"
      >
        <span className="inline-flex min-w-0 items-center gap-2 font-bold text-[#2a5a3d]">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {t('permissions.smtpHostFrom', {
              host: emailStatus.host || t('permissions.smtpRelayFallback'),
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
      data-testid="smtp-permission-panel"
      className={`space-y-3 rounded-2xl border text-left ${compact ? 'p-3.5' : 'p-4'} ${isRealSmtp ? 'border-line bg-success-bg/35' : 'border-[#f1dcae] bg-warning-bg/70'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className={`flex items-center gap-1.5 text-sm font-extrabold ${isRealSmtp ? 'text-[#2a5a3d]' : 'text-[#5a3b06]'}`}>
            {isRealSmtp
              ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
              : <ShieldAlert className="size-4 shrink-0 text-warning" aria-hidden />}
            {isRealSmtp ? t('permissions.smtpFromEnv') : (title || t('permissions.smtpTitle'))}
          </p>
          <p className={`mt-1 text-xs leading-relaxed [overflow-wrap:anywhere] ${isRealSmtp ? 'text-[#2a5a3d]/90' : 'text-[#6b4a0c]'}`}>
            {isRealSmtp
              ? t('permissions.smtpPortFrom', {
                host: emailStatus.host || t('permissions.smtpRelayFallback'),
                port: emailStatus.port || 587,
                from: emailStatus.fromAddress ? ` · ${emailStatus.fromAddress}` : '',
              })
              : t('permissions.smtpUnavailableDesc')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isRealSmtp && <Badge tone="success">{t('status.active')}</Badge>}
          {canVerifyOrTest && isRealSmtp && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              loading={verifyBusy}
              onClick={verifyConnection}
              data-testid="verify-smtp-connection-btn"
            >
              {t('permissions.verifyConnection')}
            </Button>
          )}
        </div>
      </div>

      {isRealSmtp && canVerifyOrTest && (
        <div className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-3 sm:flex-row sm:items-end">
          <Input
            className="min-w-0 flex-1"
            label={t('permissions.testEmailRecipient')}
            type="email"
            icon={Mail}
            value={testRecipient}
            onChange={(e) => setTestRecipient(e.target.value)}
            placeholder={user?.email || t('permissions.testEmailPlaceholder')}
            data-testid="smtp-test-recipient-input"
          />
          <Button
            type="button"
            size="sm"
            className="w-full shrink-0 sm:w-auto"
            loading={testBusy}
            onClick={sendLiveTest}
            data-testid="send-smtp-test-btn"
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
