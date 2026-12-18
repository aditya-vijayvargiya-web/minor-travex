import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { getCities, getLandscapes } from '../lib/catalog';
import { DestinationCard } from '../design/Cards';
import { EmptyState, ErrorState, GridSkeleton } from '../design/Feedback';
import { PreferenceSelector } from '../design/Inputs';

/* Browsable index of the ten directory cities, filterable by name/state and landscape. */
export default function CityIndexPage() {
  const { t } = useTranslation(['explore', 'common']);
  usePageTitle(t('explore:citiesPage.pageTitle'));
  const { data, error, loading, reload } = useAsync(() => Promise.all([getCities(), getLandscapes()]), []);
  const [cities, landscapes] = data || [[], []];
  const [q, setQ] = useState('');
  const [land, setLand] = useState('');
  const shown = useMemo(() => cities.filter((c) => {
    const s = q.trim().toLowerCase();
    return (!s || c.name.toLowerCase().includes(s) || c.state.toLowerCase().includes(s)) && (!land || c.landscapes.includes(land));
  }), [cities, q, land]);

  return (
    <div className="mx-auto w-full px-4 pt-12 sm:px-6 lg:px-10 xl:px-14">
      <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('explore:citiesPage.eyebrow')}</p>
      <h1 className="mt-1 text-3xl font-extrabold leading-tight sm:text-5xl">{t('explore:citiesPage.title')}</h1>
      <p className="mt-2 max-w-2xl text-subtle">{t('explore:citiesPage.subtitle')}</p>

      <div className="mt-8 grid gap-5 rounded-[28px] bg-white p-4 ring-1 ring-line sm:p-5 lg:grid-cols-[320px_1fr] lg:items-start">
        <div className="min-w-0">
          <label htmlFor="city-q" className="text-sm font-extrabold">{t('common:search')}</label>
          <div className="mt-2 flex h-11 items-center gap-2 rounded-xl border border-line px-3 focus-within:border-brand focus-within:ring-4 focus-within:ring-brand/10">
            <Search className="size-4 shrink-0 text-brand" aria-hidden />
            <input id="city-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('explore:citiesPage.searchPlaceholder')} className="min-w-0 flex-1 bg-transparent text-base font-semibold focus:outline-none sm:text-sm" />
          </div>
        </div>
        <PreferenceSelector className="min-w-0" legend={t('explore:indiaPage.eyebrow')} options={landscapes.map((l) => ({ value: l.slug, label: t(`common:landscapes.${l.slug}`, { defaultValue: l.name }), swatch: l.palette.primary }))} value={land} onChange={setLand} />
      </div>

      {loading ? <div className="mt-6"><GridSkeleton count={10} kind="place" label={t('common:loading')} /></div> : error ? <ErrorState className="mt-6" error={error} onRetry={reload} /> : <>
      <p className="mt-6 text-sm font-bold text-subtle" aria-live="polite">{shown.length} / {cities.length} {t('explore:indiaPage.citiesEyebrow')}</p>
      {shown.length ? (
        <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
          {shown.map((c) => <li key={c.slug} className="min-w-0"><DestinationCard place={c} tripCount={c.tripCounts.to + c.tripCounts.from} /></li>)}
        </ul>
      ) : (
        <EmptyState className="mt-3" title={t('common:states.noData')} action={<button type="button" className="font-extrabold text-brand-ink underline" onClick={() => { setQ(''); setLand(''); }}>{t('common:reset')}</button>}>
          {t('explore:citiesPage.subtitle')}
        </EmptyState>
      )}
      </>}
    </div>
  );
}
