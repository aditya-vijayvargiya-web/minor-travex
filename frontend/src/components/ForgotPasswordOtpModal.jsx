import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { KeyRound, Mail, ShieldCheck } from 'lucide-react';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import { getAuthCapabilities } from '../lib/catalog';
import useAsync from '../lib/useAsync';
import { emailDomainError, passwordError } from '../lib/validation';
import { Button, Input, Modal, Notice } from './ui';
import { PasswordInput, PasswordStrengthMeter } from './PasswordStrengthMeter';
import BrevoEmailStatusPanel from './BrevoEmailStatusPanel';

/**
 * Three-step email OTP password reset flow:
 * 1) Request 6-digit OTP to registered email (never sends existing password)
 * 2) Verify OTP
 * 3) Set new password
 */
export function ForgotPasswordOtpFlow({
  initialEmail = '',
  otpLength = 6,
  keepCurrentSession = false,
  onDone,
  onCancel,
  doneButtonLabel,
}) {
  const { t } = useTranslation(['auth', 'common']);
  const { refresh } = useAuth();
  const caps = useAsync(getAuthCapabilities, []);

  const [step, setStep] = useState('email'); // 'email' | 'otp' | 'password' | 'done'
  const [email, setEmail] = useState(initialEmail || '');
  const [otp, setOtp] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msgText, setMsgText] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [needsEmailConfig, setNeedsEmailConfig] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const requestOtp = async (e) => {
    e?.preventDefault?.();
    const cleanEmail = email.trim();
    const emErr = emailDomainError(cleanEmail);
    if (emErr && !/^[^\s@]+@travex$/i.test(cleanEmail)) {
      setErrMsg(emErr);
      return;
    }
    setBusy(true);
    setErrMsg('');
    try {
      const res = await api.post('/auth/forgot-password/request-otp', { email: cleanEmail, channel: 'email' });
      setMsgText(res?.message || t('auth:security.otpSentToast'));
      setNeedsEmailConfig(false);
      setStep('otp');
      setOtp('');
      setCooldown(60);
    } catch (err) {
      if (err.code === 'MAIL_NOT_CONFIGURED' || err.status === 503 || err.details?.needsPermission) {
        setNeedsEmailConfig(true);
        caps.reload({ silent: true });
      }
      setErrMsg(err.message);
      if (err.details?.retryAfterSeconds) setCooldown(err.details.retryAfterSeconds);
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async (e) => {
    e.preventDefault();
    if (!otp.trim()) {
      setErrMsg(t('auth:security.enterOtp'));
      return;
    }
    setBusy(true);
    setErrMsg('');
    try {
      const res = await api.post('/auth/forgot-password/verify-otp', {
        email: email.trim(),
        otp: otp.trim(),
      });
      setResetToken(res.resetToken);
      setMsgText(res.message || t('auth:modals.otpVerifiedHint'));
      setNewPassword('');
      setStep('password');
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const completeReset = async (e) => {
    e.preventDefault();
    const pwErr = passwordError(newPassword);
    if (pwErr) {
      setErrMsg(pwErr);
      return;
    }
    setBusy(true);
    setErrMsg('');
    try {
      const res = await api.post('/auth/reset-password', {
        token: resetToken,
        newPassword,
        keepCurrentSession: Boolean(keepCurrentSession),
      });
      if (res?.sessionPreserved) {
        await refresh();
      }
      setMsgText(res?.message || t('auth:passwordUpdated'));
      setStep('done');
      toast.success(t('auth:passwordUpdated'));
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (step === 'done') {
    return (
      <div className="space-y-4">
        <Notice tone="success" title={t('auth:modals.resetCompleteTitle')}>
          {msgText || t('auth:passwordUpdated')}
        </Notice>
        <div className="flex justify-end">
          <Button type="button" onClick={() => onDone?.()}>
            {doneButtonLabel || t('auth:backToLogin')}
          </Button>
        </div>
      </div>
    );
  }

  if (step === 'otp') {
    return (
      <form onSubmit={verifyOtp} className="space-y-4">
        {msgText && <Notice tone="brand">{msgText}</Notice>}
        {errMsg && <Notice tone="danger">{errMsg}</Notice>}
        <Input
          label={t('auth:otpLabel')}
          icon={KeyRound}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={otpLength}
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
          placeholder={t('auth:otpPlaceholder')}
          required
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
          <button
            type="button"
            onClick={requestOtp}
            disabled={busy || cooldown > 0}
            className="min-h-9 py-1.5 text-brand-ink hover:underline disabled:cursor-not-allowed disabled:text-subtle"
          >
            {cooldown > 0 ? t('auth:resendWait', { sec: cooldown }) : t('auth:resendOtp')}
          </button>
          <button type="button" onClick={() => setStep('email')} className="min-h-9 py-1.5 text-subtle hover:text-ink">
            {t('auth:changeEmail')}
          </button>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>{t('common:cancel')}</Button>}
          <Button type="submit" loading={busy}>{t('auth:verifyResetOtp')}</Button>
        </div>
      </form>
    );
  }

  if (step === 'password') {
    return (
      <form onSubmit={completeReset} className="space-y-4">
        {msgText && <Notice tone="brand">{msgText}</Notice>}
        {errMsg && <Notice tone="danger">{errMsg}</Notice>}
        <div>
          <PasswordInput
            label={t('auth:newPassword')}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            hint={t('auth:passwordHint')}
            autoComplete="new-password"
            required
          />
          <PasswordStrengthMeter value={newPassword} />
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>{t('common:cancel')}</Button>}
          <Button type="submit" loading={busy}>{t('auth:updatePassword')}</Button>
        </div>
      </form>
    );
  }

  const emailMissing = Boolean((caps.data && !(caps.data?.email?.configured && caps.data?.email?.provider === 'brevo')) || needsEmailConfig);

  return (
    <div className="space-y-4">
      {emailMissing && (
        <BrevoEmailStatusPanel
          compact
          emailStatus={caps.data?.email}
          onGranted={() => {
            setNeedsEmailConfig(false);
            setErrMsg('');
            caps.reload({ silent: true });
          }}
          title={t('auth:account.emailNeededResetOtp')}
        />
      )}
      <form onSubmit={requestOtp} className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-2xl border border-line bg-ivory/70 p-3 text-xs text-subtle">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
          <span>
            {t('auth:modals.forgotEmailInstruction', { length: otpLength })}
          </span>
        </div>
        <Input
          label={t('auth:accountEmail')}
          type="email"
          icon={Mail}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t('auth:emailPlaceholder')}
          required
        />
        {errMsg && <Notice tone="danger">{errMsg}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>{t('common:close')}</Button>}
          <Button type="submit" loading={busy}>{t('auth:sendResetOtp')}</Button>
        </div>
      </form>
    </div>
  );
}

export default function ForgotPasswordOtpModal({
  open,
  onClose,
  initialEmail = '',
  otpLength = 6,
  keepCurrentSession = false,
  doneButtonLabel,
}) {
  const { t } = useTranslation(['auth']);
  return (
    <Modal open={open} onClose={onClose} title={t('auth:resetModalTitle')}>
      {open && (
        <ForgotPasswordOtpFlow
          key={initialEmail || 'blank'}
          initialEmail={initialEmail}
          otpLength={otpLength}
          keepCurrentSession={keepCurrentSession}
          onDone={onClose}
          onCancel={onClose}
          doneButtonLabel={doneButtonLabel || t('common:done')}
        />
      )}
    </Modal>
  );
}
