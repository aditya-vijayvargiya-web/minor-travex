import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { CheckCircle2, Clock, KeyRound, Lock, LogOut, Mail, MailCheck } from 'lucide-react';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import { getAuthCapabilities } from '../lib/catalog';
import useAsync from '../lib/useAsync';
import { dateTime } from '../lib/format';
import { passwordError } from '../lib/validation';
import { Badge, Button, Input, Notice } from './ui';
import { PasswordInput, PasswordStrengthMeter } from './PasswordStrengthMeter';
import ForgotPasswordOtpModal from './ForgotPasswordOtpModal';
import PhoneOtpVerificationCard from './PhoneOtpVerificationCard';
import BrevoEmailStatusPanel from './BrevoEmailStatusPanel';

export default function AccountSecurityCard({ className = '' }) {
  const { t } = useTranslation(['auth', 'common']);
  const { user, refresh, logoutAll } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' });
  const [busy, setBusy] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [passwordFormOpen, setPasswordFormOpen] = useState(true);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);

  // Post-signup email verification & recent login activity
  const caps = useAsync(getAuthCapabilities, []);
  const loginActivity = useAsync(() => api.get('/auth/login-activity?limit=5'), [user?._id]);
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [needsEmailConfig, setNeedsEmailConfig] = useState(false);

  if (!user) return null;

  const updatePassword = async (e) => {
    e.preventDefault();
    const pwErr = passwordError(form.newPassword);
    if (pwErr) return toast.error(pwErr);
    setBusy(true);
    try {
      await api.post('/auth/change-password', form);
      await refresh();
      setForm({ currentPassword: '', newPassword: '' });
      setPasswordUpdated(true);
      setPasswordFormOpen(false);
      toast.success(t('auth:passwordUpdated'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
    return null;
  };

  const signOutEverywhere = async () => {
    setSigningOutAll(true);
    try {
      await logoutAll();
      toast.success(t('auth:security.signedOutAll'));
      navigate('/login', { replace: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSigningOutAll(false);
    }
  };

  const sendVerifyOtp = async () => {
    setVerifying(true);
    try {
      const res = await api.post('/auth/verify-email/request-otp');
      if (res.alreadyVerified) {
        await refresh();
        toast.success(t('auth:security.emailVerified'));
      } else {
        setOtpSent(true);
        toast.success(t('auth:security.otpSentToast'));
      }
    } catch (err) {
      if (err.code === 'MAIL_NOT_CONFIGURED' || err.status === 503 || err.details?.needsPermission) {
        setNeedsEmailConfig(true);
        caps.reload({ silent: true });
      }
      toast.error(err.message);
    } finally {
      setVerifying(false);
    }
  };

  const confirmVerifyOtp = async (e) => {
    e.preventDefault();
    if (!otp.trim()) return toast.error(t('auth:security.enterOtp'));
    setVerifying(true);
    try {
      await api.post('/auth/verify-email/confirm', { otp: otp.trim() });
      await refresh();
      setOtpSent(false);
      setOtp('');
      toast.success(t('auth:security.emailVerifiedToast'));
    } catch (err) {
      if (err.code === 'MAIL_NOT_CONFIGURED' || err.status === 503 || err.details?.needsPermission) {
        setNeedsEmailConfig(true);
        caps.reload({ silent: true });
      }
      toast.error(err.message);
    } finally {
      setVerifying(false);
    }
    return null;
  };

  return (
    <div className={`rounded-3xl border border-line bg-white p-5 sm:p-6 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-extrabold"><Lock className="size-4 shrink-0 text-brand" aria-hidden />{t('auth:security.title')}</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {user.emailVerified
            ? <Badge tone="success" icon={CheckCircle2}>{t('auth:security.emailVerified')}</Badge>
            : <Badge tone="warning">{t('auth:security.emailUnverified')}</Badge>}
          {user.phone && (
            user.phoneVerified
              ? <Badge tone="success" icon={CheckCircle2}>{t('auth:account.phoneVerifiedBadge')}</Badge>
              : <Badge tone="warning">{t('auth:account.phoneUnverifiedBadge')}</Badge>
          )}
        </div>
      </div>

      {user.mustChangePassword && (
        <Notice tone="warning" className="mt-3" title={t('auth:security.rotationTitle')}>
          {t('auth:security.rotationDesc')}
        </Notice>
      )}

      {!user.emailVerified && (
        <div className="mt-4 space-y-3 rounded-2xl border border-line bg-sand/60 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm font-bold"><MailCheck className="size-4 shrink-0 text-brand" aria-hidden /><span>{t('auth:security.verifyTitle')}</span></p>
              <p className="mt-0.5 break-words text-xs text-subtle [overflow-wrap:anywhere]">{t('auth:security.verifyDesc', { email: user.email })}</p>
            </div>
            {!otpSent && (
              <Button size="sm" variant="secondary" className="shrink-0" loading={verifying} onClick={sendVerifyOtp}>{t('auth:security.sendOtp')}</Button>
            )}
          </div>
          {(needsEmailConfig || (caps.data && !(caps.data?.email?.configured && caps.data?.email?.provider === 'brevo'))) && (
            <BrevoEmailStatusPanel
              compact
              emailStatus={caps.data?.email}
              onGranted={() => {
                setNeedsEmailConfig(false);
                caps.reload({ silent: true });
              }}
              title={t('auth:account.emailNeededEmailOtp')}
            />
          )}
          {otpSent && (
            <form onSubmit={confirmVerifyOtp} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Input
                className="min-w-0 flex-1"
                label={t('auth:otpLabel')}
                icon={KeyRound}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                placeholder={t('auth:otpPlaceholder')}
                required
              />
              <Button type="submit" size="sm" className="w-full shrink-0 sm:w-auto" loading={verifying}>{t('auth:security.verify')}</Button>
            </form>
          )}
        </div>
      )}

      {/* Mobile Number & SMS OTP Verification */}
      <PhoneOtpVerificationCard className="mt-4" />

      {passwordFormOpen || user.mustChangePassword ? (
        <form onSubmit={updatePassword} className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('auth:account.passwordManagement')}</p>
            <button
              type="button"
              onClick={() => setForgotOpen(true)}
              data-testid="security-forgot-password-btn"
              className="inline-flex min-h-9 items-center gap-1 py-1 text-xs font-bold text-brand-ink hover:underline"
            >
              <Mail className="size-3.5" aria-hidden />
              {t('auth:forgotPassword')}
            </button>
          </div>
          <PasswordInput
            label={t('auth:currentPassword')}
            value={form.currentPassword}
            onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
            autoComplete="current-password"
            required
          />
          <div>
            <PasswordInput
              label={t('auth:newPassword')}
              value={form.newPassword}
              onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
              hint={t('auth:passwordHint')}
              autoComplete="new-password"
              required
            />
            <PasswordStrengthMeter value={form.newPassword} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary" className="min-w-[140px] flex-1" loading={busy}>{t('auth:security.updatePassword')}</Button>
            {passwordUpdated && !user.mustChangePassword && (
              <Button variant="ghost" size="sm" onClick={() => { setForm({ currentPassword: '', newPassword: '' }); setPasswordFormOpen(false); }}>
                {t('common:cancel')}
              </Button>
            )}
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-sand/60 p-3.5">
          <p className="flex items-center gap-2 text-sm font-bold text-ink">
            <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
            {t('auth:security.passwordSavedNote')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setForgotOpen(true)}
              data-testid="security-forgot-password-btn"
            >
              <Mail className="size-3.5" aria-hidden />
              {t('auth:forgotPassword')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              data-testid="reopen-password-form"
              onClick={() => setPasswordFormOpen(true)}
            >
              <KeyRound className="size-3.5" aria-hidden />
              {t('auth:security.changePassword')}
            </Button>
          </div>
        </div>
      )}

      {Array.isArray(loginActivity.data?.items) && loginActivity.data.items.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-line pt-4" data-testid="login-activity-list">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-subtle">
              <Clock className="size-3.5 shrink-0 text-brand" aria-hidden />
              {t('auth:account.recentLoginActivity')}
            </p>
            <span className="text-[11px] text-subtle">{t('auth:account.autoLoginAlertsNote')}</span>
          </div>
          <div className="space-y-1.5">
            {loginActivity.data.items.slice(0, 5).map((item) => {
              const emailSent = item.emailStatus === 'SENT' || item.emailStatus === 'DELIVERED';
              const smsSent = item.smsStatus === 'SENT' || item.smsStatus === 'DELIVERED';
              const showEmailBadge = emailSent || item.emailStatus === 'FAILED' || (!smsSent && item.smsStatus !== 'FAILED');
              const showSmsBadge = smsSent || item.smsStatus === 'FAILED';
              const failureNote = [item.emailError, item.smsError].filter(Boolean).join(' · ');
              return (
                <div
                  key={item._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ivory px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-ink">{item.title || t('auth:account.signInMethod', { method: item.method || 'password' })}</p>
                    <p className="text-[11px] text-subtle [overflow-wrap:anywhere]">
                      {item.device || t('auth:account.browserSession')}{item.ip ? ` · ${item.ip}` : ''}
                    </p>
                    {failureNote && (
                      <p className="mt-0.5 text-[11px] font-semibold text-danger [overflow-wrap:anywhere]">{failureNote}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:text-right">
                    {showEmailBadge && (
                      <Badge tone={emailSent ? 'success' : item.emailStatus === 'FAILED' ? 'danger' : 'neutral'}>
                        {item.emailStatus === 'DELIVERED' ? t('auth:account.emailDelivered') : emailSent ? t('auth:account.alertEmailed') : item.emailStatus === 'FAILED' ? t('auth:account.emailFailed') : t('auth:account.recorded')}
                      </Badge>
                    )}
                    {showSmsBadge && (
                      <Badge tone={smsSent ? 'success' : 'danger'}>
                        {item.smsStatus === 'DELIVERED' ? t('auth:account.smsDelivered') : smsSent ? t('auth:account.smsSent') : t('auth:account.smsFailed')}
                      </Badge>
                    )}
                    <span className="text-[11px] text-subtle">{dateTime(item.loginAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-4 border-t border-line pt-4">
        <Button variant="ghost" size="sm" className="w-full text-danger hover:bg-danger-bg" loading={signingOutAll} onClick={signOutEverywhere}>
          <LogOut className="size-4" />{t('auth:security.signOutAll')}
        </Button>
      </div>

      <ForgotPasswordOtpModal
        open={forgotOpen}
        onClose={() => setForgotOpen(false)}
        initialEmail={user.email}
        keepCurrentSession
        doneButtonLabel={t('common:done')}
      />
    </div>
  );
}
