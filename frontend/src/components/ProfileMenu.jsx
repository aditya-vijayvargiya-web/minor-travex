import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  AtSign, Briefcase, CheckCircle2, ChevronDown, KeyRound, LayoutDashboard,
  LogOut, Mail, Phone, ShieldAlert, ShieldCheck, Smartphone, UserCheck, UserCog,
} from 'lucide-react';
import { homeFor, useAuth } from '../lib/auth';
import { disconnectRealtimeSocket } from '../lib/socket';
import { Badge, cx } from './ui';
import UpdatePasswordModal from './UpdatePasswordModal';
import ForgotPasswordOtpModal from './ForgotPasswordOtpModal';

function roleMeta(role, t) {
  if (role === 'operator') return { label: t('auth:roles.operator'), Icon: Briefcase };
  if (role === 'admin') return { label: t('auth:roles.admin'), Icon: ShieldCheck };
  return { label: t('auth:roles.traveler'), Icon: LayoutDashboard };
}

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function ProfileMenu({ className = '', align = 'bottom-right', compact = false }) {
  const { t } = useTranslation(['common', 'auth']);
  const { user, logout, logoutAll } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const [open, setOpen] = useState(false);
  const [updatePwOpen, setUpdatePwOpen] = useState(false);
  const [forgotPwOpen, setForgotPwOpen] = useState(false);
  const [seenPath, setSeenPath] = useState(pathname);
  const wrapRef = useRef(null);

  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!user) return null;

  const firstName = user.name?.trim().split(/\s+/)[0] || t('common:ui.account');
  const initials = initialsOf(user.name);
  const { label: roleLabel, Icon: RoleIcon } = roleMeta(user.role, t);
  const allVerified = Boolean(user.emailVerified && (!user.phone || user.phoneVerified));

  const handleSignOut = async () => {
    setOpen(false);
    disconnectRealtimeSocket();
    await logout();
    toast.success(t('auth:account.signedOutToast'));
    navigate('/');
  };

  const handleSignOutAll = async () => {
    setOpen(false);
    disconnectRealtimeSocket();
    await logoutAll();
    toast.success(t('auth:security.signedOutAll'));
    navigate('/login', { replace: true });
  };

  const panelPos = align === 'top-left'
    ? 'fixed inset-x-3 bottom-4 sm:inset-x-auto sm:bottom-full sm:left-0 sm:mb-2'
    : 'fixed inset-x-3 top-16 sm:inset-x-auto sm:absolute sm:right-0 sm:top-full sm:mt-2';

  return (
    <>
      <div ref={wrapRef} className={cx('relative', className)}>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
          aria-expanded={open}
          aria-haspopup="dialog"
          data-testid="profile-menu-trigger"
          className={cx(
            'inline-flex min-h-10 items-center gap-2 rounded-full bg-white text-ink ring-1 transition hover:ring-brand sm:h-9 sm:min-h-0',
            open ? 'ring-brand shadow-soft' : 'ring-line',
            compact ? 'px-2 pr-2.5' : 'pl-1.5 pr-3',
          )}
        >
          <span aria-hidden="true" className="relative grid size-7 shrink-0 place-items-center">
            <svg viewBox="0 0 28 28" className="size-7 rounded-full" aria-hidden="true">
              <circle cx="14" cy="14" r="14" fill="#F26A2E" />
              <text x="14" y="18" textAnchor="middle" fill="#FFFFFF" fontSize="10.5" fontWeight="800" fontFamily="Manrope, sans-serif">
                {initials}
              </text>
            </svg>
            <span
              className={cx(
                'absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-white',
                allVerified ? 'bg-success' : 'bg-warning',
              )}
            />
          </span>
          <span className="max-w-[110px] truncate text-xs font-extrabold">{firstName}</span>
          <span className="sr-only"> {t('auth:account.accountMenuSr', { name: user.name })}</span>
          <ChevronDown className={cx('size-3.5 text-subtle transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </button>

        {open && (
          <div
            role="dialog"
            aria-label={t('auth:account.accountMenuAria')}
            data-testid="profile-menu-dropdown"
            className={cx(
              'z-[65] max-h-[min(80dvh,580px)] overflow-y-auto rounded-3xl border border-line bg-white text-left shadow-lift animate-fade-up sm:w-[340px]',
              panelPos,
            )}
          >
            {/* Profile Info Header */}
            <div className="border-b border-line bg-gradient-to-br from-peach/70 via-ivory to-white p-4">
              <div className="flex items-start gap-3">
                <div
                  aria-hidden="true"
                  className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-brand to-[#d9531e] text-sm font-extrabold text-white shadow-soft"
                >
                  {initials}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate text-sm font-extrabold text-ink">{user.name}</p>
                    <Badge tone="brand">{roleLabel}</Badge>
                  </div>
                  {user.username && (
                    <p className="truncate text-xs font-semibold text-subtle">@{user.username}</p>
                  )}
                </div>
              </div>

              <div className="mt-3 space-y-1.5 rounded-2xl border border-line bg-white/90 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-semibold text-ink">
                    <Mail className="size-3.5 shrink-0 text-brand" aria-hidden />
                    <span className="truncate">{user.email}</span>
                  </span>
                  {user.emailVerified ? (
                    <span className="inline-flex shrink-0 items-center gap-1 font-bold text-success">
                      <CheckCircle2 className="size-3" aria-hidden />{t('common:verified')}
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 font-bold text-warning">
                      <ShieldAlert className="size-3" aria-hidden />{t('auth:account.verifyShort')}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-semibold text-ink">
                    <Phone className="size-3.5 shrink-0 text-[#0F766E]" aria-hidden />
                    <span className="truncate">{user.phone || t('auth:account.mobileNotAdded')}</span>
                  </span>
                  {user.phone ? (
                    user.phoneVerified ? (
                      <span className="inline-flex shrink-0 items-center gap-1 font-bold text-success">
                        <CheckCircle2 className="size-3" aria-hidden />{t('common:verified')}
                      </span>
                    ) : (
                      <Link
                        to="/account?focus=mobile"
                        onClick={() => setOpen(false)}
                        className="inline-flex min-h-8 shrink-0 items-center font-extrabold text-brand-ink hover:underline"
                      >
                        {t('auth:account.verifyOtpShort')}
                      </Link>
                    )
                  ) : (
                    <Link
                      to="/account?focus=mobile"
                      onClick={() => setOpen(false)}
                      className="inline-flex min-h-8 shrink-0 items-center font-extrabold text-brand-ink hover:underline"
                    >
                      {t('common:add')}
                    </Link>
                  )}
                </div>
              </div>
            </div>

            {/* Navigation & Account Actions */}
            <div className="divide-y divide-line">
              <div className="p-2">
                <Link
                  to="/account"
                  onClick={() => setOpen(false)}
                  data-testid="profile-menu-account-link"
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-extrabold text-ink transition hover:bg-sand"
                >
                  <UserCog className="size-4 text-brand" aria-hidden />
                  <span>{t('auth:account.profileSecurityMenu')}</span>
                </Link>
                <Link
                  to={homeFor(user)}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-ink transition hover:bg-sand"
                >
                  <RoleIcon className="size-4 text-brand" aria-hidden />
                  <span>{user.role === 'operator' ? t('common:nav.dashboard') : user.role === 'admin' ? t('common:nav.admin') : t('common:nav.myTrips')}</span>
                </Link>
              </div>

              <div className="p-2">
                <p className="px-3 pb-1 pt-0.5 text-[10px] font-extrabold uppercase tracking-wider text-subtle">
                  {t('auth:account.passwordMobileAuth')}
                </p>
                <button
                  type="button"
                  onClick={() => { setOpen(false); setUpdatePwOpen(true); }}
                  data-testid="profile-menu-update-password"
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-bold text-ink transition hover:bg-sand"
                >
                  <KeyRound className="size-4 text-brand" aria-hidden />
                  <span>{t('auth:account.updatePassword')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setOpen(false); setForgotPwOpen(true); }}
                  data-testid="profile-menu-forgot-password"
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-bold text-ink transition hover:bg-sand"
                >
                  <Mail className="size-4 text-brand" aria-hidden />
                  <span>{t('auth:account.forgotPasswordOtp')}</span>
                </button>
                <Link
                  to="/account?focus=mobile"
                  onClick={() => setOpen(false)}
                  data-testid="profile-menu-mobile-otp"
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-ink transition hover:bg-sand"
                >
                  <Smartphone className="size-4 text-[#0F766E]" aria-hidden />
                  <span>{user.phoneVerified ? t('auth:account.manageMobileAuth') : t('auth:account.verifyMobileSms')}</span>
                </Link>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 bg-ivory/60 p-2">
                <button
                  type="button"
                  onClick={handleSignOut}
                  data-testid="profile-menu-logout"
                  className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold text-ink transition hover:bg-white"
                >
                  <LogOut className="size-3.5 shrink-0 text-subtle" aria-hidden />
                  {t('common:nav.logOut')}
                </button>
                <button
                  type="button"
                  onClick={handleSignOutAll}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-2 text-[11px] font-bold text-danger transition hover:bg-danger-bg"
                >
                  <UserCheck className="size-3.5 shrink-0" aria-hidden />
                  {t('auth:account.allDevices')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <UpdatePasswordModal
        open={updatePwOpen}
        onClose={() => setUpdatePwOpen(false)}
        onOpenForgotPassword={() => setForgotPwOpen(true)}
      />
      <ForgotPasswordOtpModal
        open={forgotPwOpen}
        onClose={() => setForgotPwOpen(false)}
        initialEmail={user.email}
        keepCurrentSession
        doneButtonLabel={t('common:done')}
      />
    </>
  );
}
