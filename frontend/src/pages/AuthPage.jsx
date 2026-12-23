import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Mail, Lock, User, Phone, Compass, Briefcase, KeyRound, AtSign, Eye, EyeOff, Smartphone } from 'lucide-react';
import api from '../lib/api';
import { useAuth, homeFor } from '../lib/auth';
import { usePreferences } from '../lib/preferences';
import { getAuthCapabilities } from '../lib/catalog';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { Button, Input, Notice, cx } from '../components/ui';
import Logo from '../components/Logo';
import { LandscapeArt } from '../scenes';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';
import ForgotPasswordOtpModal from '../components/ForgotPasswordOtpModal';
import BrevoSmsStatusPanel from '../components/BrevoSmsStatusPanel';
import BrevoEmailStatusPanel from '../components/BrevoEmailStatusPanel';
import OrganizerRegistrationFlow from '../components/OrganizerRegistrationFlow';
import {
  emailDomainError,
  isPhone,
  loginIdentifierError,
  nameError,
  optionalPhoneError,
  passwordError,
  PHONE_MAX_LENGTH,
  usernameError,
} from '../lib/validation';

function GoogleGIcon() {
  return (
    <svg className="size-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62Z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z" />
    </svg>
  );
}

export default function AuthPage({ mode }) {
  const { t } = useTranslation(['auth', 'common']);
  const { lang } = usePreferences();
  const isLogin = mode === 'login';
  usePageTitle(isLogin ? t('common:nav.logIn') : t('common:nav.createAccount'));
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, login, loginWithGoogle } = useAuth();
  const caps = useAsync(getAuthCapabilities, []);

  const initialApprovalToken = params.get('approvalToken') || '';
  const initialApprovalEmail = params.get('email') || '';
  const [role, setRole] = useState((params.get('role') === 'operator' || Boolean(initialApprovalToken)) ? 'operator' : 'traveler');
  const [form, setForm] = useState({ name: '', username: '', identifier: '', email: '', password: '', phone: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailDomainStatus, setEmailDomainStatus] = useState({ state: 'idle', message: '' });

  // Registration email readiness state
  const [regNeedsEmailConfig, setRegNeedsEmailConfig] = useState(false);

  // Google Sign-In state
  const roleRef = useRef(role);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleNotice, setGoogleNotice] = useState('');

  useEffect(() => {
    roleRef.current = role;
  }, [role]);

  useEffect(() => {
    // Always start login/register clean without stale credentials or saved suggestions
    setForm({ name: '', username: '', identifier: '', email: '', password: '', phone: '' });
    setErrors({});
    setServerError('');
    setShowPassword(false);
    setGoogleNotice('');
    try {
      window.google?.accounts?.id?.disableAutoSelect?.();
      window.google?.accounts?.id?.cancel?.();
    } catch {
      // Ignore GIS cleanup error
    }
  }, [mode, user]);

  // Dual registration OTP state (Email OTP + optional/required Mobile OTP)
  const [regStep, setRegStep] = useState('form'); // 'form' | 'otp'
  const [regOtp, setRegOtp] = useState('');
  const [regCooldown, setRegCooldown] = useState(0);
  const [regEmailVerified, setRegEmailVerified] = useState(false);
  const [regPhone, setRegPhone] = useState({
    otp: '',
    otpSent: false,
    verified: false,
    required: false,
    verificationToken: '',
    cooldown: 0,
    needsSmsGrant: false,
  });

  // Forgot-password OTP modal trigger
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotInitEmail, setForgotInitEmail] = useState('');
  const [existingAccountPrompt, setExistingAccountPrompt] = useState(false);

  const googleClientId = caps.data?.google?.configured ? (caps.data.google.clientId || '') : '';
  const googleConfigured = Boolean(googleClientId);
  const safeNext = useMemo(() => {
    const nextUrl = params.get('next');
    return nextUrl && nextUrl.startsWith('/') && !nextUrl.startsWith('//') ? nextUrl : null;
  }, [params]);

  useEffect(() => {
    if (regCooldown <= 0) return undefined;
    const t = setInterval(() => setRegCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [regCooldown]);

  useEffect(() => {
    if (regPhone.cooldown <= 0) return undefined;
    const timer = setInterval(() => setRegPhone((p) => ({ ...p, cooldown: Math.max(0, p.cooldown - 1) })), 1000);
    return () => clearInterval(timer);
  }, [regPhone.cooldown]);

  useEffect(() => {
    if (user || !googleConfigured || !googleClientId || (!isLogin && regStep === 'otp')) return undefined;
    let cancelled = false;

    const markReady = () => {
      if (cancelled) return;
      try {
        window.google?.accounts?.id?.disableAutoSelect?.();
      } catch {
        // Ignore GIS cleanup error
      }
    };

    if (window.google?.accounts?.oauth2) {
      markReady();
      return () => { cancelled = true; };
    }

    let script = document.querySelector('script[data-travex-gsi="1"]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.travexGsi = '1';
      script.addEventListener('load', () => { script.dataset.loaded = '1'; });
      document.head.appendChild(script);
    }
    const onLoad = () => markReady();
    const onError = () => {
      if (!cancelled) {
        setGoogleNotice(t('auth:google.scriptLoadFailed'));
      }
    };
    script.addEventListener('load', onLoad);
    script.addEventListener('error', onError);
    if (script.dataset.loaded === '1' && window.google?.accounts?.oauth2) {
      markReady();
    }
    return () => {
      cancelled = true;
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
    };
  }, [user, googleConfigured, googleClientId, isLogin, regStep, t]);

  if (user) return <Navigate to={safeNext || homeFor(user)} replace />;

  const emailConfigured = caps.data
    ? Boolean(caps.data?.email?.configured && caps.data?.email?.provider === 'brevo')
    : undefined;
  const smsConfigured = Boolean(caps.data?.sms?.configured && caps.data?.sms?.provider === 'brevo');
  const otpLength = caps.data?.otp?.length || 6;

  const set = (k) => (e) => {
    const val = e.target.value;
    setForm((prev) => ({ ...prev, [k]: val }));
    if (k === 'phone') {
      setRegPhone({ otp: '', otpSent: false, verified: false, required: false, verificationToken: '', cooldown: 0, needsSmsGrant: false });
    }
    if (errors[k]) setErrors((prev) => ({ ...prev, [k]: undefined }));
    if (k === 'email') setEmailDomainStatus({ state: 'idle', message: '' });
    if (serverError) setServerError('');
  };

  const handleSignupEmailBlur = async () => {
    if (isLogin) return;
    const rawEmail = form.email.trim();
    if (!rawEmail) return;
    const syntaxErr = emailDomainError(rawEmail);
    if (syntaxErr) {
      setErrors((prev) => ({ ...prev, email: syntaxErr }));
      setEmailDomainStatus({ state: 'invalid', message: syntaxErr });
      return;
    }
    setEmailDomainStatus({ state: 'checking', message: t('auth:checkingDomain') });
    try {
      const res = await api.get(`/auth/check-email?email=${encodeURIComponent(rawEmail)}`);
      if (!res?.valid) {
        const msg = res?.message || t('auth:google.domainUnreachable');
        setErrors((prev) => ({ ...prev, email: msg }));
        setEmailDomainStatus({ state: 'invalid', message: msg });
      } else {
        setEmailDomainStatus({ state: 'valid', message: res?.domain ? t('auth:google.domainVerified', { domain: res.domain }) : '' });
      }
    } catch {
      setEmailDomainStatus({ state: 'idle', message: '' });
    }
  };

  const handleFallbackGoogleClick = () => {
    setGoogleNotice('');
    if (!caps.data && caps.loading) {
      setGoogleNotice(t('auth:google.loadingSettings'));
      return;
    }
    if (!googleConfigured || !googleClientId) {
      setGoogleNotice(t('auth:googleSignInUnavailable'));
      return;
    }
    if (window.google?.accounts?.oauth2?.initTokenClient) {
      const origin = window.location.origin;
      setGoogleBusy(true);
      try {
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: googleClientId,
          scope: 'openid email profile',
          prompt: 'select_account',
          error_callback: (err) => {
            setGoogleBusy(false);
            const type = String(err?.type || err?.message || '');
            if (/popup_closed/i.test(type)) {
              setGoogleNotice(t('auth:google.popupClosed'));
            } else if (/popup_failed_to_open/i.test(type)) {
              setGoogleNotice(t('auth:google.popupBlocked'));
            } else {
              setGoogleNotice(t('auth:google.originError', { origin }));
            }
          },
          callback: async (tokenResponse) => {
            if (tokenResponse?.error || !tokenResponse?.access_token) {
              setGoogleBusy(false);
              if (tokenResponse?.error && !/access_denied/i.test(tokenResponse.error)) {
                setServerError(tokenResponse.error_description || t('auth:google.didNotComplete'));
              }
              return;
            }
            setServerError('');
            try {
              const u = await loginWithGoogle({ accessToken: tokenResponse.access_token }, isLogin ? undefined : roleRef.current);
              toast.success(t('auth:welcomeToast', { name: u.name.split(' ')[0] }));
              navigate(safeNext && (u.role === 'traveler' || !safeNext.includes('/book')) ? safeNext : homeFor(u), { replace: true });
            } catch (err) {
              setServerError(err.message || t('auth:google.failed'));
            } finally {
              setGoogleBusy(false);
            }
          },
        });
        tokenClient.requestAccessToken({ prompt: 'select_account' });
      } catch (err) {
        setGoogleBusy(false);
        setGoogleNotice(err?.message || t('auth:google.originError', { origin }));
      }
    } else {
      setGoogleNotice(t('auth:google.scriptBlocked'));
    }
  };

  const submitAuth = async (e) => {
    e.preventDefault();
    const errs = {};
    if (isLogin) {
      const idErr = loginIdentifierError(form.identifier);
      if (idErr) errs.identifier = idErr;
      const pwErr = passwordError(form.password, { isLogin: true });
      if (pwErr) errs.password = pwErr;
    } else {
      const nmErr = nameError(form.name);
      if (nmErr) errs.name = nmErr;
      const unErr = usernameError(form.username);
      if (unErr) errs.username = unErr;
      const emErr = emailDomainError(form.email);
      if (emErr) errs.email = emErr;
      const phErr = optionalPhoneError(form.phone);
      if (phErr) errs.phone = phErr;
      const pwErr = passwordError(form.password);
      if (pwErr) errs.password = pwErr;
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setBusy(true);
    setServerError('');
    setExistingAccountPrompt(false);
    try {
      if (isLogin) {
        const u = await login(form.identifier.trim(), form.password);
        toast.success(t('auth:welcomeToast', { name: u.name.split(' ')[0] }));
        navigate(safeNext && (u.role === 'traveler' || !safeNext.includes('/book')) ? safeNext : homeFor(u), { replace: true });
      } else {
        const res = await api.post('/auth/register/request-otp', {
          name: form.name.trim(),
          username: form.username.trim() || undefined,
          email: form.email.trim(),
          password: form.password,
          phone: form.phone.trim(),
          phoneVerificationToken: regPhone.verificationToken || undefined,
          role,
          preferredLanguage: lang,
        });
        setRegStep('otp');
        setRegOtp('');
        setRegEmailVerified(false);
        setRegCooldown(res.resendCooldownSeconds ?? 60);
        const hasPhone = Boolean(form.phone.trim());
        const needPhone = Boolean(res.phoneVerificationRequired);
        const alreadyVerifiedPhone = Boolean(res.phoneVerified);
        setRegPhone((prev) => ({
          ...prev,
          otp: '',
          required: needPhone,
          verified: alreadyVerifiedPhone,
          otpSent: false,
          needsSmsGrant: Boolean(hasPhone && !alreadyVerifiedPhone && !res.smsConfigured),
        }));
        toast.success(t('auth:security.otpSentToast'));
        if (needPhone && res.smsConfigured && !alreadyVerifiedPhone) {
          try {
            const pRes = await api.post('/auth/register/phone/request-otp', {
              email: form.email.trim(),
              phone: form.phone.trim(),
              requireVerification: true,
            });
            setRegPhone((prev) => ({
              ...prev,
              otpSent: true,
              otp: '',
              required: true,
              needsSmsGrant: false,
              cooldown: pRes?.resendCooldownSeconds ?? 60,
            }));
          } catch (smsErr) {
            if (smsErr.code === 'SMS_NOT_CONFIGURED' || smsErr.status === 503 || smsErr.details?.needsPermission) {
              setRegPhone((prev) => ({ ...prev, needsSmsGrant: true }));
            } else {
              setServerError(smsErr.message);
            }
          }
        }
      }
    } catch (err) {
      setServerError(err.message);
      if (err.code === 'MAIL_NOT_CONFIGURED' || err.status === 503 || err.details?.needsPermission) {
        setRegNeedsEmailConfig(true);
        caps.reload({ silent: true });
      }
      setExistingAccountPrompt(!isLogin && err.status === 400 && (err.code === 'EMAIL_EXISTS' || /already exists|पहले से|आधीच|ఇప్పటికే|ഇതിനകം|પહેલેથી/i.test(err.message)));
    } finally {
      setBusy(false);
    }
  };

  const verifyRegistrationOtp = async (e) => {
    e.preventDefault();
    if (!regOtp.trim()) return setServerError(t('auth:security.enterOtp'));
    setBusy(true);
    setServerError('');
    setExistingAccountPrompt(false);
    try {
      const res = await api.post('/auth/register/verify-otp', { email: form.email.trim(), otp: regOtp.trim() });
      if (res?.accountCreated === false) {
        setRegEmailVerified(true);
        setRegOtp('');
        toast.success(res?.message || t('auth:mobileOtp.emailVerifiedVerifyMobileToast'));
      } else {
        toast.success(t('auth:security.emailVerifiedToast'));
        navigate(`/login${params.toString() ? `?${params}` : ''}`, { replace: true });
      }
    } catch (err) {
      setServerError(err.message);
      if (err.code === 'MAIL_NOT_CONFIGURED' || err.status === 503 || err.details?.needsPermission) {
        setRegNeedsEmailConfig(true);
        caps.reload({ silent: true });
      }
      setExistingAccountPrompt(!isLogin && err.status === 400 && (err.code === 'EMAIL_EXISTS' || /already exists|पहले से|आधीच|ఇప్పటికే|ഇതിനകം|પહેલેથી/i.test(err.message)));
    } finally {
      setBusy(false);
    }
    return null;
  };

  const resendRegistrationOtp = async () => {
    if (regCooldown > 0) return;
    setBusy(true);
    setServerError('');
    setExistingAccountPrompt(false);
    try {
      const res = await api.post('/auth/register/resend-otp', { email: form.email.trim() });
      setRegCooldown(res.resendCooldownSeconds ?? 60);
      toast.success(t('auth:security.otpSentToast'));
    } catch (err) {
      setServerError(err.message);
      if (err.details?.retryAfterSeconds) setRegCooldown(err.details.retryAfterSeconds);
    } finally {
      setBusy(false);
    }
  };

  const requestRegPhoneOtp = async () => {
    const ph = form.phone.trim();
    if (!ph || !isPhone(ph)) {
      setServerError(t('auth:mobileOtp.invalidPhone'));
      return;
    }
    setBusy(true);
    setServerError('');
    try {
      const res = await api.post('/auth/register/phone/request-otp', {
        email: form.email.trim() || undefined,
        phone: ph,
        requireVerification: true,
      });
      setRegPhone((prev) => ({
        ...prev,
        otpSent: true,
        otp: '',
        required: true,
        needsSmsGrant: false,
        cooldown: res?.resendCooldownSeconds ?? 60,
      }));
      toast.success(t('auth:mobileOtp.otpSentToast'));
    } catch (err) {
      if (err.code === 'SMS_NOT_CONFIGURED' || err.status === 503 || err.details?.needsPermission) {
        setRegPhone((prev) => ({ ...prev, needsSmsGrant: true }));
        caps.reload({ silent: true });
      }
      setServerError(err.message);
      if (err.details?.retryAfterSeconds) {
        setRegPhone((prev) => ({ ...prev, cooldown: err.details.retryAfterSeconds }));
      }
    } finally {
      setBusy(false);
    }
  };

  const verifyRegPhoneOtp = async () => {
    if (!regPhone.otp.trim()) {
      setServerError(t('auth:mobileOtp.regPhoneEnterOtp'));
      return;
    }
    setBusy(true);
    setServerError('');
    try {
      const res = await api.post('/auth/register/phone/verify-otp', {
        email: form.email.trim() || undefined,
        phone: form.phone.trim(),
        otp: regPhone.otp.trim(),
      });
      if (res?.accountCreated === true) {
        toast.success(t('auth:security.emailVerifiedToast'));
        navigate(`/login${params.toString() ? `?${params}` : ''}`, { replace: true });
        return;
      }
      setRegPhone((prev) => ({
        ...prev,
        otpSent: false,
        otp: '',
        verified: true,
        verificationToken: res?.phoneVerificationToken || prev.verificationToken,
      }));
      toast.success(res?.message || t('auth:mobileOtp.regPhoneVerifiedToast'));
    } catch (err) {
      setServerError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const clearOptionalRegPhone = async () => {
    setBusy(true);
    setServerError('');
    try {
      const res = await api.post('/auth/register/phone/clear', { email: form.email.trim() });
      setForm((prev) => ({ ...prev, phone: '' }));
      setRegPhone({ otp: '', otpSent: false, verified: false, required: false, verificationToken: '', cooldown: 0, needsSmsGrant: false });
      if (res?.accountCreated) {
        toast.success(t('auth:security.emailVerifiedToast'));
        navigate(`/login${params.toString() ? `?${params}` : ''}`, { replace: true });
      }
    } catch (err) {
      setServerError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const openForgotModal = () => {
    const candidate = (isLogin ? form.identifier : form.email).trim();
    setForgotInitEmail(candidate.includes('@') ? candidate : '');
    setForgotOpen(true);
  };

  return (
    <div className="mx-auto grid min-h-[calc(100dvh-4.5rem)] max-w-7xl lg:grid-cols-2">
      <div className="flex min-w-0 items-center px-4 py-8 sm:px-6 lg:px-12">
        <div className="mx-auto w-full max-w-md">
          <h1 className="text-3xl font-extrabold sm:text-4xl">
            {isLogin ? t('auth:welcomeBack') : regStep === 'otp' ? t('auth:verifyEmailHeading') : t('auth:createAccount')}
          </h1>
          <p className="mt-2 break-words text-[15px] text-subtle">
            {isLogin
              ? t('auth:loginSubtitle')
              : regStep === 'otp'
                ? t('auth:verifyOtpPrompt', { length: otpLength, email: form.email.trim() })
                : t('auth:registerSubtitle')}
          </p>

          {!isLogin && (emailConfigured === false || regNeedsEmailConfig) && (
            <div className="mt-4">
              <BrevoEmailStatusPanel
                compact
                emailStatus={caps.data?.email}
                onGranted={() => {
                  setRegNeedsEmailConfig(false);
                  setServerError('');
                  caps.reload({ silent: true });
                }}
                title={t('auth:account.emailNeededSignupOtp')}
              />
            </div>
          )}

          {!isLogin && regStep === 'form' && (
            <div className="mt-6 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2" role="radiogroup" aria-label={t('auth:roleQuestion')}>
              {[['traveler', Compass, t('auth:roleTraveler'), t('auth:roleQuestion')], ['operator', Briefcase, t('auth:roleOperator'), t('common:nav.forOrganizers')]].map(([v, Icon, titleLabel, descLabel]) => (
                <button key={v} type="button" role="radio" aria-checked={role === v} onClick={() => setRole(v)}
                  className={cx('rounded-2xl border p-3.5 text-left transition sm:p-4', role === v ? 'border-brand bg-peach/40 ring-2 ring-brand/20' : 'border-line bg-white hover:border-brand-soft')}>
                  <Icon className={cx('size-5', role === v ? 'text-brand-ink' : 'text-subtle')} />
                  <p className="mt-2 text-[15px] font-extrabold">{titleLabel}</p><p className="text-[13px] text-subtle">{descLabel}</p>
                </button>
              ))}
            </div>
          )}

          {((!isLogin && (regStep === 'otp' || role === 'operator'))) ? null : (
            <div className="mt-5">
              <button
                type="button"
                data-testid="google-signin-button"
                onClick={handleFallbackGoogleClick}
                disabled={googleBusy}
                className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-full border border-line bg-white px-4 py-2 text-sm font-bold text-ink shadow-xs transition hover:border-brand-soft hover:bg-sand/40 disabled:opacity-60"
              >
                <GoogleGIcon />
                <span>{isLogin ? t('common:nav.logIn') : t('common:nav.createAccount')} · Google</span>
              </button>
              {googleNotice && <Notice tone="warning" className="mt-3">{googleNotice}</Notice>}
              <div className="my-5 flex items-center gap-3 text-xs font-semibold uppercase tracking-wider text-subtle">
                <span className="h-px flex-1 bg-line" />
                <span>{t('auth:orDivider')}</span>
                <span className="h-px flex-1 bg-line" />
              </div>
            </div>
          )}

          {(!isLogin && role === 'operator') ? (
            <OrganizerRegistrationFlow
              initialApprovalToken={initialApprovalToken}
              initialEmail={initialApprovalEmail}
              caps={caps.data}
            />
          ) : (!isLogin && regStep === 'otp') ? (
            <div className="mt-6 space-y-4">
              {serverError && <Notice tone="danger">{serverError}</Notice>}

              {regEmailVerified ? (
                <div className="break-all rounded-2xl border border-line bg-success-bg/50 px-4 py-3 text-xs font-bold text-[#2a5a3d]" data-testid="reg-email-verified-badge">
                  {t('auth:mobileOtp.emailVerifiedWithAddress', { email: form.email.trim() })}
                </div>
              ) : (
                <form onSubmit={verifyRegistrationOtp} className="space-y-4" noValidate>
                  <Input
                    label={t('auth:otpLabel')}
                    icon={KeyRound}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={otpLength}
                    value={regOtp}
                    onChange={(e) => setRegOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder={t('auth:otpPlaceholder')}
                    data-testid="reg-email-otp-input"
                    required
                  />
                  <Button type="submit" size="lg" className="w-full" loading={busy} data-testid="reg-verify-email-btn">
                    {regPhone.required && !regPhone.verified ? t('auth:mobileOtp.verifyEmailOtpBtn') : t('auth:verifyAndCreate')}
                  </Button>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                    <button
                      type="button"
                      onClick={resendRegistrationOtp}
                      disabled={busy || regCooldown > 0}
                      className="min-h-10 py-2 text-brand-ink hover:underline disabled:cursor-not-allowed disabled:text-subtle sm:min-h-8 sm:py-1"
                    >
                      {regCooldown > 0 ? t('auth:resendWait', { sec: regCooldown }) : t('auth:resendOtp')}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setRegStep('form'); setServerError(''); }}
                      className="min-h-10 py-2 text-subtle hover:text-ink sm:min-h-8 sm:py-1"
                    >
                      {t('auth:changeEmail')}
                    </button>
                  </div>
                </form>
              )}

              {form.phone.trim() && (
                <div className="space-y-3 rounded-2xl border border-line bg-sand/50 p-4" data-testid="reg-step2-phone-section">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex min-w-0 items-center gap-1.5 text-xs font-extrabold text-ink">
                      <Smartphone className="size-3.5 shrink-0 text-brand" aria-hidden />
                      <span className="min-w-0 break-words">{t('auth:mobileOtp.mobileOtpHeading', { phone: form.phone.trim() })}</span>
                    </p>
                    {regPhone.verified ? (
                      <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-[11px] font-bold text-[#2a5a3d]" data-testid="reg-phone-verified-badge">
                        {t('common:verified')}
                      </span>
                    ) : (
                      <span className="rounded-full bg-ivory px-2.5 py-0.5 text-[11px] font-semibold text-subtle">
                        {regPhone.required ? t('common:required') : t('common:optional')}
                      </span>
                    )}
                  </div>

                  {!regPhone.verified && (
                    <>
                      {(!smsConfigured || regPhone.needsSmsGrant) ? (
                        <BrevoSmsStatusPanel
                          compact
                          smsStatus={caps.data?.sms}
                          onGranted={() => {
                            setRegPhone((prev) => ({ ...prev, needsSmsGrant: false }));
                            setServerError('');
                            caps.reload({ silent: true });
                          }}
                          title={t('auth:mobileOtp.regSmsTitleStep2')}
                        />
                      ) : !regPhone.otpSent ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={busy}
                          onClick={requestRegPhoneOtp}
                          data-testid="reg-step2-send-phone-otp-btn"
                        >
                          {t('auth:mobileOtp.sendMobileOtpBtn')}
                        </Button>
                      ) : (
                        <div className="space-y-2.5">
                          <Input
                            label={t('auth:mobileOtp.mobileOtpLabel')}
                            icon={KeyRound}
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={otpLength}
                            value={regPhone.otp}
                            onChange={(e) => setRegPhone((prev) => ({ ...prev, otp: e.target.value.replace(/\D/g, '') }))}
                            placeholder={t('auth:otpPlaceholder')}
                            data-testid="reg-step2-phone-otp-input"
                            required
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Button
                              type="button"
                              size="sm"
                              loading={busy}
                              onClick={verifyRegPhoneOtp}
                              data-testid="reg-step2-verify-phone-otp-btn"
                            >
                              {regEmailVerified ? t('auth:verifyAndCreate') : t('auth:mobileOtp.verifyMobileOtpBtn')}
                            </Button>
                            <button
                              type="button"
                              disabled={busy || regPhone.cooldown > 0}
                              onClick={requestRegPhoneOtp}
                              className="min-h-9 py-1.5 text-xs font-bold text-brand-ink hover:underline disabled:cursor-not-allowed disabled:text-subtle"
                            >
                              {regPhone.cooldown > 0 ? t('auth:resendWait', { sec: regPhone.cooldown }) : t('auth:resendOtp')}
                            </button>
                          </div>
                        </div>
                      )}

                      {regEmailVerified && regPhone.required && (
                        <button
                          type="button"
                          onClick={clearOptionalRegPhone}
                          className="min-h-9 py-1.5 text-left text-xs font-bold text-subtle underline hover:text-ink"
                        >
                          {t('auth:mobileOtp.skipOptionalPhoneBtn')}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={submitAuth} className="mt-2 space-y-4" autoComplete={isLogin ? 'off' : 'on'} noValidate>
              {serverError && (
                <Notice tone="danger">
                  <p>{serverError}</p>
                  {existingAccountPrompt && (
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs font-extrabold">
                      <Link
                        to={`/login${params.toString() ? `?${params}` : ''}`}
                        className="text-brand-ink underline"
                      >
                        {t('auth:signInBtn')}
                      </Link>
                      <button
                        type="button"
                        data-testid="signup-existing-update-password"
                        onClick={() => { setForgotInitEmail(form.email.trim()); setForgotOpen(true); }}
                        className="text-brand-ink underline"
                      >
                        {t('auth:security.updatePassword')} {t('auth:google.emailOtpSuffix')}
                      </button>
                    </div>
                  )}
                </Notice>
              )}
              {!isLogin && (
                <Input
                  label={role === 'operator' ? t('auth:yourName') : t('auth:fullName')}
                  icon={User}
                  value={form.name}
                  onChange={set('name')}
                  error={errors.name}
                  autoComplete="name"
                />
              )}
              {!isLogin && (
                <Input
                  label={t('auth:usernameOptional')}
                  icon={AtSign}
                  value={form.username}
                  onChange={set('username')}
                  error={errors.username}
                  autoComplete="username"
                  hint={t('auth:usernameHint')}
                />
              )}
              {isLogin ? (
                <Input
                  label={t('auth:identifier')}
                  type="text"
                  icon={User}
                  name="travex_login_identifier"
                  value={form.identifier}
                  onChange={set('identifier')}
                  error={errors.identifier}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={t('auth:identifierPlaceholder')}
                />
              ) : (
                <Input
                  label={t('auth:email')}
                  type="email"
                  icon={Mail}
                  value={form.email}
                  onChange={set('email')}
                  onBlur={handleSignupEmailBlur}
                  error={errors.email}
                  hint={emailDomainStatus.state === 'checking' || emailDomainStatus.state === 'valid' ? emailDomainStatus.message : undefined}
                  autoComplete="email"
                />
              )}
              {!isLogin && (
                <div className="space-y-2">
                  <Input
                    label={t('auth:phoneOptional')}
                    type="tel"
                    icon={Phone}
                    value={form.phone}
                    onChange={set('phone')}
                    error={errors.phone}
                    maxLength={PHONE_MAX_LENGTH}
                    hint={t('auth:phoneHint')}
                    autoComplete="tel"
                  />
                  {isPhone(form.phone.trim()) && (
                    <div className="space-y-2 rounded-2xl border border-line bg-sand/40 p-3">
                      {regPhone.verified ? (
                        <p className="text-xs font-bold text-[#2a5a3d]" data-testid="reg-phone-verified-inline">
                          {t('auth:mobileOtp.regPhoneVerifiedToast')}
                        </p>
                      ) : regPhone.otpSent ? (
                        <div className="space-y-2">
                          <Input
                            label={t('auth:mobileOtp.mobileOtpLabel')}
                            icon={KeyRound}
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={otpLength}
                            value={regPhone.otp}
                            onChange={(e) => setRegPhone((prev) => ({ ...prev, otp: e.target.value.replace(/\D/g, '') }))}
                            placeholder={t('auth:otpPlaceholder')}
                            data-testid="reg-phone-otp-input"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Button
                              type="button"
                              size="sm"
                              loading={busy}
                              onClick={verifyRegPhoneOtp}
                              data-testid="reg-phone-verify-btn"
                            >
                              {t('auth:mobileOtp.confirmMobileOtpBtn')}
                            </Button>
                            <button
                              type="button"
                              disabled={busy || regPhone.cooldown > 0}
                              onClick={requestRegPhoneOtp}
                              className="min-h-9 py-1.5 text-xs font-bold text-brand-ink hover:underline disabled:cursor-not-allowed disabled:text-subtle"
                            >
                              {regPhone.cooldown > 0 ? t('auth:resendWait', { sec: regPhone.cooldown }) : t('auth:resendOtp')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs text-subtle">{t('auth:mobileOtp.optionalPhoneHint')}</span>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              loading={busy}
                              onClick={requestRegPhoneOtp}
                              data-testid="reg-phone-send-otp-btn"
                            >
                              {t('auth:mobileOtp.verifyMobileOtpBtn')}
                            </Button>
                          </div>
                          {regPhone.needsSmsGrant && !smsConfigured && (
                            <BrevoSmsStatusPanel
                              compact
                              smsStatus={caps.data?.sms}
                              onGranted={() => {
                                setRegPhone((prev) => ({ ...prev, needsSmsGrant: false }));
                                setServerError('');
                                caps.reload({ silent: true });
                              }}
                              title={t('auth:mobileOtp.regSmsTitleInline')}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              <div>
                <Input
                  label={t('auth:password')}
                  type={showPassword ? 'text' : 'password'}
                  icon={Lock}
                  name={isLogin ? 'travex_login_secret' : undefined}
                  value={form.password}
                  onChange={set('password')}
                  error={errors.password}
                  autoComplete="new-password"
                  hint={!isLogin ? t('auth:passwordHint') : undefined}
                  rightElement={(
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? t('common:ui.hideSecret') : t('common:ui.showSecret')}
                      aria-pressed={showPassword}
                      className="inline-flex size-10 items-center justify-center rounded-lg text-subtle hover:bg-sand hover:text-ink sm:size-9"
                    >
                      {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                    </button>
                  )}
                />
                {!isLogin && <PasswordStrengthMeter value={form.password} />}
              </div>
              {isLogin && (
                <div className="flex items-center justify-end gap-2 text-xs">
                  <button type="button" onClick={openForgotModal} className="min-h-9 py-1.5 font-bold text-brand-ink hover:underline">
                    {t('auth:forgotPassword')}
                  </button>
                </div>
              )}
              <Button type="submit" size="lg" className="w-full" loading={busy}>
                {isLogin ? t('auth:signInBtn') : t('auth:sendOtp')}
              </Button>
            </form>
          )}

          <p className="mt-6 text-center text-[15px] text-subtle">
            {isLogin ? <>{t('auth:newToTraveX')} <Link to={`/register${params.toString() ? `?${params}` : ''}`} className="font-bold text-brand-ink hover:underline">{t('common:nav.createAccount')}</Link></> : <>{t('auth:alreadyAccount')} <Link to={`/login${params.toString() ? `?${params}` : ''}`} className="font-bold text-brand-ink hover:underline">{t('common:nav.logIn')}</Link></>}
          </p>
        </div>
      </div>
      <div className="relative hidden overflow-hidden p-6 lg:block">
        <div className="relative h-full overflow-hidden rounded-[32px]">
          <LandscapeArt slug="himalayas" className="absolute inset-0 [&>svg]:size-full" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
          <div className="absolute bottom-0 p-10 text-white">
            <Logo light to="/" />
            <p className="mt-4 max-w-sm text-2xl font-extrabold leading-snug">{t('common:tagline')}</p>
          </div>
        </div>
      </div>

      <ForgotPasswordOtpModal
        open={forgotOpen}
        onClose={() => setForgotOpen(false)}
        initialEmail={forgotInitEmail}
        otpLength={otpLength}
        doneButtonLabel={t('auth:backToLogin')}
      />
    </div>
  );
}
