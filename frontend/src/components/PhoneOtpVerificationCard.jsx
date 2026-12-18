import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { CheckCircle2, Edit3, KeyRound, Phone, ShieldCheck, Smartphone } from 'lucide-react';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import { isPhone, PHONE_MAX_LENGTH } from '../lib/validation';
import { Badge, Button, Input, Notice } from './ui';

/**
 * Interactive Mobile Number & SMS OTP Verification flow.
 * Allows adding/updating phone number, requesting SMS OTP, approving SMS access when needed, and verifying OTP.
 */
export default function PhoneOtpVerificationCard({ className = '' }) {
  const { t } = useTranslation(['auth', 'common']);
  const { user, refresh } = useAuth();

  const [editingPhone, setEditingPhone] = useState(!user?.phone);
  const [phoneInput, setPhoneInput] = useState(user?.phone || '');
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  if (!user) return null;

  const effectivePhone = editingPhone ? phoneInput.trim() : (user.phone || phoneInput.trim());

  const requestSmsOtp = async (e) => {
    e?.preventDefault?.();
    setErrMsg('');
    if (!effectivePhone || !isPhone(effectivePhone)) {
      setErrMsg(t('auth:mobileOtp.invalidPhone'));
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/auth/verify-phone/request-otp', { phone: effectivePhone });
      await refresh();
      setEditingPhone(false);
      setOtpSent(true);
      setOtp('');
      setCooldown(res?.resendCooldownSeconds ?? 30);
      toast.success(res?.message || t('auth:mobileOtp.otpSentToast'));
    } catch (err) {
      setErrMsg(err.message);
      if (err.details?.retryAfterSeconds) setCooldown(err.details.retryAfterSeconds);
    } finally {
      setBusy(false);
    }
  };

  const confirmSmsOtp = async (e) => {
    e.preventDefault();
    setErrMsg('');
    if (!otp.trim()) {
      setErrMsg(t('auth:security.enterOtp'));
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/verify-phone/confirm', { otp: otp.trim() });
      await refresh();
      setOtpSent(false);
      setOtp('');
      setEditingPhone(false);
      toast.success(t('auth:mobileOtp.verifiedToast'));
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="phone-verification-card" className={`space-y-3 rounded-2xl border border-line bg-sand/60 p-4 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <Smartphone className="size-4 shrink-0 text-brand" aria-hidden />
            <span>{t('auth:mobileOtp.title')}</span>
          </p>
          <p className="mt-0.5 break-words text-xs text-subtle">
            {user.phoneVerified && user.phone
              ? t('auth:mobileOtp.verifiedDesc', { phone: user.phone })
              : t('auth:mobileOtp.unverifiedDesc')}
          </p>
        </div>
        {user.phone && (
          user.phoneVerified
            ? <Badge tone="success" icon={CheckCircle2}>{t('auth:account.phoneVerifiedBadge')}</Badge>
            : <Badge tone="warning">{t('auth:account.phoneUnverifiedBadge')}</Badge>
        )}
      </div>

      {errMsg && <Notice tone="danger">{errMsg}</Notice>}

      {user.phone && user.phoneVerified && !editingPhone && !otpSent && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3.5 py-2.5 text-xs ring-1 ring-line">
          <span className="flex min-w-0 items-center gap-2 font-bold text-ink">
            <ShieldCheck className="size-4 shrink-0 text-success" aria-hidden />
            <span className="min-w-0 break-all">{t('auth:mobileOtp.verifiedTag', { phone: user.phone })}</span>
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setPhoneInput(user.phone || '');
              setEditingPhone(true);
              setOtpSent(false);
            }}
          >
            <Edit3 className="size-3.5" aria-hidden />
            {t('auth:mobileOtp.changeMobile')}
          </Button>
        </div>
      )}

      {(!user.phone || !user.phoneVerified || editingPhone) && !otpSent && (
        <form onSubmit={requestSmsOtp} className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Input
              className="min-w-0 flex-1"
              label={user.phone && !editingPhone ? t('auth:mobileOtp.registeredMobileLabel') : t('auth:mobileOtp.mobileLabel')}
              type="tel"
              icon={Phone}
              value={editingPhone ? phoneInput : (user.phone || phoneInput)}
              onChange={(e) => {
                setEditingPhone(true);
                setPhoneInput(e.target.value);
              }}
              maxLength={PHONE_MAX_LENGTH}
              placeholder="+91 98765 43210"
              required
            />
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                className="flex-1 sm:flex-initial"
                loading={busy}
                data-testid="send-phone-otp-btn"
              >
                {t('auth:security.sendOtp')}
              </Button>
              {editingPhone && user.phone && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditingPhone(false)}>
                  {t('common:cancel')}
                </Button>
              )}
            </div>
          </div>
        </form>
      )}

      {otpSent && (
        <form onSubmit={confirmSmsOtp} className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Input
              className="min-w-0 flex-1"
              label={t('auth:mobileOtp.smsOtpLabel')}
              icon={KeyRound}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              placeholder={t('auth:otpPlaceholder')}
              required
            />
            <Button type="submit" size="sm" className="w-full shrink-0 sm:w-auto" loading={busy} data-testid="verify-phone-otp-btn">
              {t('auth:security.verify')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <button
              type="button"
              disabled={busy || cooldown > 0}
              onClick={requestSmsOtp}
              className="min-h-9 py-1.5 text-brand-ink hover:underline disabled:cursor-not-allowed disabled:text-subtle"
            >
              {cooldown > 0 ? t('auth:resendWait', { sec: cooldown }) : t('auth:resendOtp')}
            </button>
            <button
              type="button"
              onClick={() => { setOtpSent(false); setEditingPhone(true); }}
              className="min-h-9 py-1.5 text-subtle hover:text-ink"
            >
              {t('auth:mobileOtp.changePhoneNumber')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
