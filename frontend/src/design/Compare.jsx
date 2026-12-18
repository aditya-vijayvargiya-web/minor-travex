import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Scale, X } from 'lucide-react';
import toast from 'react-hot-toast';
import i18n from '../i18n';
import { cx } from '../components/ui';
import { usePaths } from './context';

const MAX = 3;
const KEY = 'travex.v1.compare';
const Ctx = createContext(null);

function read() {
  try { return JSON.parse(sessionStorage.getItem(KEY)) || []; } catch { return []; }
}

/* Compare selection: a per-tab convenience (sessionStorage); losing it is harmless. */
export function CompareProvider({ children }) {
  const [items, setItems] = useState(read);
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(items)); } catch { /* storage unavailable */ } }, [items]);

  const toggle = useCallback((trip) => {
    setItems((cur) => {
      if (cur.some((t) => t.slug === trip.slug)) return cur.filter((t) => t.slug !== trip.slug);
      if (cur.length >= MAX) { toast.error(i18n.t('common:ui.compareMax', { max: MAX })); return cur; }
      return [...cur, { slug: trip.slug, title: trip.title }];
    });
  }, []);
  const remove = useCallback((slug) => setItems((cur) => cur.filter((t) => t.slug !== slug)), []);
  const clear = useCallback(() => setItems([]), []);
  const value = useMemo(() => ({ items, toggle, remove, clear, has: (slug) => items.some((t) => t.slug === slug), max: MAX }), [items, toggle, remove, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useCompare = () => useContext(Ctx);

export function CompareToggle({ trip, className, onImage, plain }) {
  const { t } = useTranslation('trips');
  const { has, toggle } = useCompare();
  const on = has(trip.slug);
  return (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggle(trip); }}
      aria-pressed={on}
      className={cx(plain
        ? cx('-mr-2 inline-flex min-h-10 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-extrabold transition sm:min-h-9', on ? 'text-brand-ink' : 'text-subtle hover:text-ink')
        : 'inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-extrabold transition sm:min-h-9',
        plain ? '' : on ? 'bg-ink text-white' : onImage ? 'bg-white/90 text-ink hover:bg-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-soft', className)}
    >
      <Scale className="size-3.5 shrink-0" aria-hidden />{on ? t('catalog.compareAdded') : t('catalog.compareAdd')}
      <span className="sr-only"> {trip.title}</span>
    </button>
  );
}

/* Floating tray, shown once at least one trip is selected. */
export function CompareTray() {
  const { t } = useTranslation(['trips', 'common']);
  const { items, remove, clear } = useCompare();
  const paths = usePaths();
  useEffect(() => {
    const root = document.documentElement;
    if (items.length > 0) {
      root.style.setProperty('--travex-compare-tray', '68px');
      return () => root.style.removeProperty('--travex-compare-tray');
    }
    root.style.removeProperty('--travex-compare-tray');
    return undefined;
  }, [items.length]);
  if (!items.length) return null;
  const href = paths.compare(items.map((t) => t.slug));
  return (
    <div className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-3 sm:px-4" style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom) + var(--travex-bottom-bar, 0px))' }}>
      <div className="pointer-events-auto flex max-w-full items-center gap-1.5 rounded-full bg-ink py-1.5 pl-3 pr-1.5 text-white shadow-lift sm:gap-2 sm:py-2 sm:pl-4 sm:pr-2" role="region" aria-label={t('trips:compare.trayAria')}>
        <Scale className="size-4 shrink-0 text-brand-soft" aria-hidden />
        <ul className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto">
          {items.map((item) => (
            <li key={item.slug} className="flex shrink-0 items-center gap-1 rounded-full bg-white/12 py-1 pl-2.5 pr-1 text-xs font-bold sm:pl-3">
              <span className="max-w-[6.5rem] truncate sm:max-w-[9rem]">{item.title}</span>
              <button type="button" onClick={() => remove(item.slug)} className="grid size-7 place-items-center rounded-full hover:bg-white/20" aria-label={`${t('common:remove')} ${item.title}`}><X className="size-3.5" /></button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={clear} className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-2 text-xs font-bold text-white/75 hover:text-white sm:px-3">{t('common:reset')}</button>
        {items.length >= 2
          ? <Link to={href} className="shrink-0 whitespace-nowrap rounded-full bg-action px-3.5 py-2 text-xs font-extrabold text-white hover:bg-action-hover sm:px-4 sm:text-sm">{t('trips:compare.openCompare', { count: items.length })}</Link>
          : <span className="shrink-0 whitespace-nowrap rounded-full bg-white/10 px-3 py-2 text-xs font-bold text-white/80">+1</span>}
      </div>
    </div>
  );
}
