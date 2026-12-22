import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  AtSign, Briefcase, CheckCircle2, KeyRound, LayoutDashboard,
  Mail, Phone, ShieldAlert, ShieldCheck, Smartphone, User,
} from 'lucide-react';
import api from '../lib/api';
import { homeFor, useAuth } from '../lib/auth';
import { usePreferences } from '../lib/preferences';
import usePageTitle from '../lib/usePageTitle';
import { LANGUAGES } from '../i18n';
import { date, money } from '../lib/format';
import {
  BUDGET_MAX_INR, nameError, optionalPhoneError, PHONE_MAX_LENGTH, positivePriceError, usernameError,
} from '../lib/validation';
import { Badge, Button, Input, Select } from '../components/ui';
import AccountSecurityCard from '../components/AccountSecurityCard';
import ServicePermissionsCard from '../components/ServicePermissionsCard';
import UpdatePasswordModal from '../components/UpdatePasswordModal';
import ForgotPasswordOtpModal from '../components/ForgotPasswordOtpModal';

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function AccountPage() {
  const { t } = useTranslation(['dashboard', 'auth', 'common']);
  usePageTitle(t('auth:account.pageTitle'));
  const { user, refresh, updateUser } = useAuth();
  const { lang, setLang } = usePreferences();
  const [params, setParams] = useSearchParams();

  const actionParam = params.get('action') || '';
  const focusMobile = params.get('focus') === 'mobile';

  const [seenAction, setSeenAction] = useState(actionParam);
  const [updatePwOpen, setUpdatePwOpen] = useState(actionParam === 'password');
  const [forgotPwOpen, setForgotPwOpen] = useState(actionParam === 'forgot-password');
  if (seenAction !== actionParam) {
    setSeenAction(actionParam);
    if (actionParam === 'password') setUpdatePwOpen(true);
    if (actionParam === 'forgot-password') setForgotPwOpen(true);
  }

  const [draft, setDraft] = useState({});
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  if (!user) return null;

  const name = draft.name ?? (user.name || '');
  const username = draft.username ?? (user.username || '');
  const phone = draft.phone ?? (user.phone || '');
  const depCity = draft.depCity ?? (user.preferences?.departureCity || '');
  const maxBudget = draft.maxBudget ?? (user.preferences?.maxBudget ?? '');
  const setField = (key) => (val) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const liveProfileErrs = {
    name: nameError(name),
    username: usernameError(username),
    phone: optionalPhoneError(phone),
    maxBudget: user.role === 'traveler' ? positivePriceError(maxBudget, { label: 'Maximum budget', allowZero: true, max: BUDGET_MAX_INR }) : undefined,
  };
  const profileValid = !liveProfileErrs.name && !liveProfileErrs.username && !liveProfileErrs.phone && !liveProfileErrs.maxBudget;

  const RoleIcon = user.role === 'operator' ? Briefcase : user.role === 'admin' ? ShieldCheck : LayoutDashboard;
  const roleLabel = user.role === 'operator' ? t('auth:roles.operator') : user.role === 'admin' ? t('auth:roles.admin') : t('auth:roles.traveler');

  const saveProfile = async (e) => {
    e.preventDefault();
    const errs = Object.fromEntries(Object.entries(liveProfileErrs).filter(([, v]) => Boolean(v)));
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    try {
      const updated = await api.put('/auth/me', {
        name: name.trim(),
        username: username.trim(),
        phone: phone.trim(),
        preferences: {
          departureCity: depCity.trim(),
          maxBudget: maxBudget === '' ? null : Number(maxBudget),
          preferredLanguage: lang,
        },
      });
      if (updated?._id) updateUser(updated);
      else await refresh();
      setDraft({});
      toast.success(t('common:notifications.saved'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const clearActionParam = () => {
    if (params.has('action')) {
      const next = new URLSearchParams(params);
      next.delete('action');
      setParams(next, { replace: true });
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Profile Identity Summary Banner */}
      <section
        aria-label={t('auth:account.summaryAria')}
        className="overflow-hidden rounded-[28px] border border-line bg-gradient-to-br from-peach/70 via-ivory to-white p-4 shadow-soft sm:p-8"
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
            <div
              aria-hidden="true"
              className="grid size-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-brand to-[#d9531e] text-lg font-extrabold text-white shadow-soft sm:size-16 sm:rounded-3xl sm:text-xl"
            >
              {initialsOf(user.name)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="break-words text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">{user.name}</h1>
                <Badge tone="brand">{roleLabel}</Badge>
                {user.emailVerified
                  ? <Badge tone="success" icon={CheckCircle2}>{t('auth:security.emailVerified')}</Badge>
                  : <Badge tone="warning" icon={ShieldAlert}>{t('auth:security.emailUnverified')}</Badge>}
                {user.phone && (
                  user.phoneVerified
                    ? <Badge tone="success" icon={CheckCircle2}>{t('auth:account.mobileVerified')}</Badge>
                    : <Badge tone="warning" icon={Smartphone}>{t('auth:account.mobileUnverified')}</Badge>
                )}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-subtle">
                {user.username && (
                  <span className="inline-flex min-w-0 items-center gap-1 break-all text-ink">
                    <AtSign className="size-3.5 shrink-0 text-brand" aria-hidden />@{user.username}
                  </span>
                )}
                <span className="inline-flex min-w-0 items-center gap-1 break-all">
                  <Mail className="size-3.5 shrink-0 text-brand" aria-hidden />{user.email}
                </span>
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Phone className="size-3.5 shrink-0 text-[#0F766E]" aria-hidden />{user.phone || t('auth:account.mobileNotLinked')}
                </span>
                {user.createdAt && (
                  <span>{t('auth:account.memberSince', { date: date(user.createdAt) })}</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setUpdatePwOpen(true)}
              data-testid="account-open-update-password"
            >
              <KeyRound className="size-3.5" aria-hidden />
              {t('auth:account.updatePassword')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setForgotPwOpen(true)}
              data-testid="account-open-forgot-password"
            >
              <Mail className="size-3.5" aria-hidden />
              {t('auth:account.forgotPasswordOtp')}
            </Button>
            <Button size="sm" variant="soft" to={homeFor(user)}>
              <RoleIcon className="size-3.5" aria-hidden />
              {user.role === 'operator' ? t('common:nav.dashboard') : user.role === 'admin' ? t('common:nav.admin') : t('common:nav.myTrips')}
            </Button>
          </div>
        </div>
      </section>

      {/* Main Two-Column Grid */}
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-start">
        <div className="min-w-0 space-y-6">
          {/* Edit Personal Details & Preferences */}
          <form onSubmit={saveProfile} className="rounded-3xl border border-line bg-white p-5 shadow-soft sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
                <User className="size-4 text-brand" aria-hidden />
                {t('auth:account.personalInfoTitle')}
              </h2>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Input
                label={t('auth:fullName')}
                icon={User}
                value={name}
                onChange={(e) => setField('name')(e.target.value)}
                error={errors.name}
                required
              />
              <Input
                label={t('auth:usernameOptional')}
                icon={AtSign}
                value={username}
                onChange={(e) => setField('username')(e.target.value.toLowerCase())}
                error={errors.username}
                hint={t('auth:usernameHint')}
                placeholder={t('auth:account.handlePlaceholder')}
              />
              <Input
                label={t('auth:email')}
                icon={Mail}
                value={user.email}
                disabled
                hint={user.emailVerified ? t('auth:account.verifiedPrimaryEmailHint') : t('auth:account.verifyEmailSecurityHint')}
              />
              <Input
                label={t('auth:phone')}
                type="tel"
                icon={Phone}
                value={phone}
                onChange={(e) => setField('phone')(e.target.value)}
                error={errors.phone}
                maxLength={PHONE_MAX_LENGTH}
                hint={t('auth:phoneHint')}
                placeholder="+91 98765 43210"
              />
              <Select
                label={t('dashboard:myTrips.settings.preferredLanguage')}
                value={lang}
                onChange={(e) => setLang(e.target.value)}
                data-testid="profile-language-select"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>{l.nativeName} ({l.englishName || l.code.toUpperCase()})</option>
                ))}
              </Select>
              {user.role === 'traveler' && (
                <Input
                  label={t('dashboard:myTrips.settings.defaultDepartureCity')}
                  value={depCity}
                  onChange={(e) => setField('depCity')(e.target.value)}
                  placeholder={t('auth:account.cityPlaceholder')}
                />
              )}
              {user.role === 'traveler' && (
                <Input
                  className="sm:col-span-2"
                  label={t('dashboard:myTrips.settings.defaultMaxBudget')}
                  type="number"
                  min="0"
                  max={BUDGET_MAX_INR}
                  value={maxBudget}
                  error={errors.maxBudget || (maxBudget !== '' ? liveProfileErrs.maxBudget : undefined)}
                  onChange={(e) => setField('maxBudget')(e.target.value)}
                  hint={maxBudget !== '' && !liveProfileErrs.maxBudget ? t('auth:account.formattedBudgetHint', { amount: money(Number(maxBudget), 'INR') }) : t('auth:account.optionalBudgetHint')}
                />
              )}
            </div>

            <div className="mt-5 flex justify-end">
              <Button type="submit" loading={saving} disabled={!profileValid} data-testid="save-account-profile-btn">
                {t('dashboard:myTrips.settings.saveProfile')}
              </Button>
            </div>
          </form>

          {/* Service & Device Permissions */}
          <ServicePermissionsCard />
        </div>

        {/* Security, Mobile OTP Verification, Password Management */}
        <div className={focusMobile ? 'min-w-0 ring-2 ring-brand/40 rounded-3xl' : 'min-w-0'}>
          <AccountSecurityCard />
        </div>
      </div>

      <UpdatePasswordModal
        open={updatePwOpen}
        onClose={() => { setUpdatePwOpen(false); clearActionParam(); }}
        onOpenForgotPassword={() => setForgotPwOpen(true)}
      />
      <ForgotPasswordOtpModal
        open={forgotPwOpen}
        onClose={() => { setForgotPwOpen(false); clearActionParam(); }}
        initialEmail={user.email}
        keepCurrentSession
        doneButtonLabel={t('common:done')}
      />
    </div>
  );
}
