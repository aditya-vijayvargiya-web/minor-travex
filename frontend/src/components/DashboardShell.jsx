import { NavLink, Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LogOut, ExternalLink, UserCog } from 'lucide-react';
import Logo from './Logo';
import LanguageSwitcher from './PreferenceToggles';
import ProfileMenu from './ProfileMenu';
import { cx } from './ui';
import { useAuth } from '../lib/auth';

// Shared layout for operator and admin areas. `nav` = [{ to, label, icon, end }]
export default function DashboardShell({ nav, title, children, banner }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const { logout } = useAuth();
  const navigate = useNavigate();
  const onLogout = async () => { await logout(); navigate('/'); };
  const link = ({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-semibold transition', isActive ? 'bg-white text-ink shadow-soft ring-1 ring-line' : 'text-subtle hover:bg-white/70 hover:text-ink');

  return (
    <div className="min-h-dvh bg-ivory lg:grid lg:grid-cols-[260px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-r border-line bg-sand/70 px-4 py-6 lg:flex">
        <div className="px-2"><Logo /></div>
        <p className="mt-6 px-3 text-[11px] font-extrabold uppercase tracking-widest text-subtle">{title}</p>
        <nav className="mt-2 flex flex-col gap-1" aria-label={title}>
          {nav.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={link}><n.icon className="size-[18px] shrink-0" aria-hidden /><span className="min-w-0 leading-snug">{n.label}</span></NavLink>)}
        </nav>
        <div className="mt-auto space-y-2 border-t border-line pt-4">
          <div className="px-2"><LanguageSwitcher fullWidth /></div>
          <Link to="/" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-subtle hover:bg-white/70 hover:text-ink"><ExternalLink className="size-4 shrink-0" />{t('dashboard:operator.viewMarketplace')}</Link>
          <div className="px-1 pt-1">
            <ProfileMenu align="top-left" />
          </div>
        </div>
      </aside>

      {/* Mobile top bar + scrollable tab nav */}
      <div className="sticky top-0 z-40 border-b border-line bg-ivory/95 backdrop-blur lg:hidden">
        <div className="flex min-h-14 items-center justify-between gap-2 px-3 py-1.5 sm:px-4">
          <span className="shrink-0"><Logo /></span>
          <div className="flex min-w-0 shrink-0 items-center gap-1 sm:gap-2">
            <Link to="/account" aria-label={t('common:ui.account')} className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-full bg-white px-2.5 py-1.5 text-xs font-bold text-ink ring-1 ring-line">
              <UserCog className="size-3.5 shrink-0 text-brand" aria-hidden /><span className="hidden sm:inline">{t('common:ui.account')}</span>
            </Link>
            <LanguageSwitcher className="max-w-[140px] sm:max-w-[170px]" />
            <button type="button" onClick={onLogout} aria-label={t('common:nav.logOut')} className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-2 py-1.5 text-sm font-semibold text-subtle hover:bg-sand sm:px-3">
              <LogOut className="size-4 shrink-0" aria-hidden /><span className="hidden sm:inline">{t('common:nav.logOut')}</span>
            </button>
          </div>
        </div>
        <nav className="no-scrollbar flex gap-1.5 overflow-x-auto px-3 pb-2.5" aria-label={title}>
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-bold', isActive ? 'bg-ink text-white' : 'bg-white text-subtle ring-1 ring-line')}>
              <n.icon className="size-4 shrink-0" aria-hidden />{n.label}
            </NavLink>
          ))}
        </nav>
      </div>

      <main className="min-w-0 pb-[env(safe-area-inset-bottom)]">
        {banner}
        <div className="mx-auto w-full px-4 py-6 sm:px-6 lg:px-10 lg:py-10 xl:px-12">{children}</div>
      </main>
    </div>
  );
}
