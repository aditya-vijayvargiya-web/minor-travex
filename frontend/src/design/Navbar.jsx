import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Briefcase, Compass, KeyRound, LayoutDashboard, Mail, Menu, Search, Sparkles, UserCog } from 'lucide-react';
import Logo from '../components/Logo';
import NotificationBell from '../components/NotificationBell';
import PreferenceToggles from '../components/PreferenceToggles';
import ProfileMenu from '../components/ProfileMenu';
import { Button, cx } from '../components/ui';
import { useAuth, homeFor } from '../lib/auth';
import { Dialog, Drawer } from './Dialog';
import SearchBox from './SearchBox';
import { usePaths } from './context';
import { getMyGroups } from '../lib/groups';
import { getRealtimeSocket, disconnectRealtimeSocket } from '../lib/socket';
import { prefetchExploreBundle, prefetchTripMeta } from '../lib/catalog';

/* Navbar: sticky and always usable, with search one tap away. `showAuth` adds sign-in and
   account links (live app); the prototype leaves them out. */
export default function Navbar({ showAuth = false }) {
  const { t } = useTranslation(['common', 'auth']);
  const paths = usePaths();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const { pathname } = useLocation();
  const nav = [
    { to: paths.india(), label: t('nav.exploreIndia') },
    { to: '/plan', label: t('nav.planYourTrip'), matchPaths: ['/plan', '/trips'] },
    { to: paths.decide, label: t('nav.helpMeDecide'), icon: Sparkles },
    { to: '/about', label: t('nav.about') },
  ];

  // Close overlays when the route changes (state adjusted during render, no effect needed).
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) { setSeenPath(pathname); setMenu(false); setSearch(false); }
  // Unread trip-group messages for travellers (muted groups excluded), pushed live via Socket.IO.
  const [unread, setUnread] = useState(0);
  const traveller = showAuth && user?.role === 'traveler';
  useEffect(() => {
    if (!traveller) return undefined;
    let live = true;
    const load = () => getMyGroups().then((d) => { if (live) setUnread(d.unreadTotal); }).catch(() => { });
    load();
    const socket = getRealtimeSocket();
    const onUnread = () => load();
    socket?.on('group:unread', onUnread);
    socket?.on('group:revoked', onUnread);
    window.addEventListener('travex:groups-read', load);
    window.addEventListener('travex:server-recovered', load);
    return () => {
      live = false;
      socket?.off('group:unread', onUnread);
      socket?.off('group:revoked', onUnread);
      window.removeEventListener('travex:groups-read', load);
      window.removeEventListener('travex:server-recovered', load);
    };
  }, [traveller]);
  const badge = traveller && unread > 0 ? <span className="ml-1 rounded-full bg-action px-1.5 py-0.5 text-[11px] font-extrabold text-white" aria-label={t('nav.unreadBadge', { count: unread })}>{unread}</span> : null;

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  const account = showAuth && user;
  const accountLabel = user?.role === 'operator' ? t('nav.dashboard') : user?.role === 'admin' ? t('nav.admin') : t('nav.myTrips');
  const AccountIcon = user?.role === 'operator' ? Briefcase : LayoutDashboard;
  const signOut = async () => { disconnectRealtimeSocket(); await logout(); navigate(paths.home); };

  return (
    <header className={cx('sticky top-0 z-50 transition-colors duration-300', scrolled ? 'glass !border-x-0 !border-t-0 border-b !border-b-line/70' : 'bg-ivory')}>
      <div className="mx-auto flex h-16 w-full items-center gap-1.5 px-3 sm:px-6 lg:gap-1.5 lg:px-4 xl:gap-2.5 xl:px-8 2xl:gap-4 2xl:px-14">
        <span className="shrink-0"><Logo to={paths.home} /></span>
        <nav aria-label={t('nav.mainLabel')} className="ml-1 hidden min-w-0 items-center gap-0.5 lg:flex xl:ml-3 xl:gap-1">
          {nav.map((n) => {
            const warmNav = n.to === paths.india() ? prefetchExploreBundle : n.to === '/plan' ? prefetchTripMeta : undefined;
            return (
              <NavLink
                key={n.to}
                to={n.to}
                onMouseEnter={warmNav}
                onFocus={warmNav}
                className={({ isActive }) => cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1.5 text-[12.5px] font-bold transition xl:px-2.5 xl:text-[13.5px] 2xl:px-3.5 2xl:text-[15px]', (isActive || n.matchPaths?.includes(pathname)) ? 'bg-peach text-brand-ink' : 'text-ink/80 hover:bg-sand hover:text-ink')}
              >
                {n.icon && <n.icon className="size-3.5 shrink-0 text-brand xl:size-4" aria-hidden />}{n.label}
              </NavLink>
            );
          })}
        </nav>
        <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5 xl:gap-2">
          <a
            href="/personal-suggestions"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('nav.personalSuggestion')}
            title={t('nav.personalSuggestion')}
            className="hidden min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-peach px-2.5 py-1.5 text-[12.5px] font-extrabold leading-normal text-action-hover transition hover:bg-brand hover:text-white sm:inline-flex sm:min-h-9 2xl:px-3 2xl:text-[13px]"
          >
            <Compass className="size-4 shrink-0" aria-hidden />
            <span className="hidden md:inline lg:hidden 2xl:inline">{t('nav.personalSuggestion')}</span>
          </a>
          <button type="button" onClick={() => setSearch(true)} className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-2.5 py-1.5 text-sm font-bold leading-normal text-subtle ring-1 ring-line transition hover:ring-brand-soft sm:min-h-9 2xl:px-3.5" aria-label={t('nav.searchAria')}>
            <Search className="size-4 shrink-0 text-brand" aria-hidden /><span className="hidden 2xl:inline">{t('nav.search')}</span>
          </button>
          <PreferenceToggles className="hidden shrink-0 sm:inline-flex" />
          {showAuth && (
            <span className="hidden shrink-0 items-center gap-1.5 lg:flex">
              {account ? (
                <>
                  <NotificationBell />
                  <Button size="sm" variant="soft" to={homeFor(user)} className="whitespace-nowrap"><AccountIcon className="size-4" />{accountLabel}{badge}</Button>
                  <ProfileMenu />
                </>
              ) : (
                <>
                  <Link to="/login" className="whitespace-nowrap rounded-full px-2 py-1.5 text-[13px] font-bold text-ink hover:bg-sand xl:px-2.5 xl:text-[14px]">{t('nav.logIn')}</Link>
                  <Button size="sm" variant="dark" to="/partners" className="whitespace-nowrap">{t('nav.forOrganizers')}</Button>
                </>
              )}
            </span>
          )}
          {!showAuth && <span className="hidden shrink-0 lg:block"><Button size="sm" variant="dark" to="/partners" className="whitespace-nowrap">{t('nav.forOrganizers')}</Button></span>}
          {account && <NotificationBell className="lg:hidden" />}
          <button type="button" onClick={() => setMenu(true)} className="relative grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand sm:size-10 lg:hidden" aria-label={unread && traveller ? t('nav.openMenuUnread', { count: unread }) : t('nav.openMenu')} aria-expanded={menu}>
            <Menu className="size-6" />
            {badge && <span className="absolute right-1.5 top-1.5 size-2.5 rounded-full bg-brand" aria-hidden />}
          </button>
        </div>
      </div>

      <Dialog open={search} onClose={() => setSearch(false)} title={t('nav.searchTitle')} description={t('nav.searchDescription')}>
        <SearchBox size="md" autoFocus onDone={() => setSearch(false)} />
        <p className="mt-4 text-xs text-subtle">{t('nav.searchTip')}</p>
      </Dialog>

      <Drawer open={menu} onClose={() => setMenu(false)} title={t('menu')}>
        <nav aria-label={t('nav.mobileLabel')} className="flex flex-col gap-1">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} className={({ isActive }) => cx('flex items-center gap-2 rounded-2xl px-4 py-3.5 text-[17px] font-extrabold', (isActive || n.matchPaths?.includes(pathname)) ? 'bg-peach text-brand-ink' : 'hover:bg-sand')}>
              {n.icon && <n.icon className="size-5 shrink-0 text-brand" aria-hidden />}{n.label}
            </NavLink>
          ))}
          <NavLink to={paths.cities} className="rounded-2xl px-4 py-3.5 text-[17px] font-extrabold hover:bg-sand">{t('nav.cities')}</NavLink>
          <a
            href="/personal-suggestions"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setMenu(false)}
            className="flex items-center gap-2 rounded-2xl bg-peach px-4 py-3.5 text-[17px] font-extrabold text-brand-ink"
          >
            <Compass className="size-5 shrink-0 text-brand" aria-hidden />{t('nav.personalSuggestion')}
          </a>
          {account && (
            <div className="mt-2 rounded-2xl border border-line bg-ivory/80 p-3">
              <p className="truncate text-sm font-extrabold text-ink">{user.name}</p>
              <p className="truncate text-xs text-subtle">{user.email}</p>
              {user.phone && <p className="truncate text-xs text-subtle">{user.phone}</p>}
              <div className="mt-2.5 grid gap-1.5">
                <NavLink to="/account" onClick={() => setMenu(false)} className="flex min-h-10 items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-extrabold text-ink ring-1 ring-line">
                  <UserCog className="size-4 shrink-0 text-brand" aria-hidden /><span className="min-w-0">{t('auth:account.profileSecurityMenu')}</span>
                </NavLink>
                <NavLink to="/account?action=password" onClick={() => setMenu(false)} className="flex min-h-10 items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-bold text-ink ring-1 ring-line">
                  <KeyRound className="size-4 shrink-0 text-brand" aria-hidden /><span className="min-w-0">{t('auth:account.updatePassword')}</span>
                </NavLink>
                <NavLink to="/account?action=forgot-password" onClick={() => setMenu(false)} className="flex min-h-10 items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-bold text-ink ring-1 ring-line">
                  <Mail className="size-4 shrink-0 text-brand" aria-hidden /><span className="min-w-0">{t('auth:account.forgotPasswordOtp')}</span>
                </NavLink>
              </div>
            </div>
          )}
          {account && <NavLink to={homeFor(user)} className="flex items-center gap-2 rounded-2xl px-4 py-3.5 text-[17px] font-extrabold hover:bg-sand">{accountLabel}{badge}</NavLink>}
        </nav>
        <div className="mt-4 sm:hidden">
          <PreferenceToggles fullWidth />
        </div>
        <div className="mt-6 grid gap-2 border-t border-line pt-6 pb-[env(safe-area-inset-bottom)]">
          {showAuth && !user && <Button to="/login">{t('nav.logIn')}</Button>}
          {showAuth && !user && <Button variant="secondary" to="/register">{t('nav.createAccount')}</Button>}
          {account && <Button variant="secondary" onClick={signOut}>{t('nav.logOut')}</Button>}
          <Button variant="dark" to="/partners">{t('nav.forOrganizers')}</Button>
        </div>
      </Drawer>
    </header>
  );
}
