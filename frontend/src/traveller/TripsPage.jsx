import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, SearchX, SlidersHorizontal, Sparkles } from 'lucide-react';
import { Button, cx } from '../components/ui';
import TravelModeSwitcher from '../components/TravelModeSwitcher';
import TravellerAgesField from '../components/TravellerAgesField';
import { interestFromCategory, readTravelDraft, writeTravelDraft } from '../lib/travelDraft';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { CATEGORY_LABELS, getFormatLocale, money } from '../lib/format';
import { listTrips, getTripMeta, getLandscapes, SORTS } from '../lib/catalog';
import { TripCard } from '../design/Cards';
import { GridSkeleton, ErrorState, EmptyState } from '../design/Feedback';
import { Drawer } from '../design/Dialog';
import { FilterSelect, ActiveFilters, PreferenceSelector } from '../design/Inputs';
import { usePaths } from '../design/context';
import SearchBox from '../design/SearchBox';
import {
  TRIP_DAYS_MAX, parseAgesList, resizeTravellerAges, summarizeTravellerAges, travellerAgeError, tripDaysError,
} from '../lib/validation';

const KEYS = ['q', 'destination', 'place', 'from', 'city', 'landscape', 'category', 'minPrice', 'maxPrice', 'minDays', 'maxDays', 'travellers', 'ages', 'startDate', 'returnDate', 'month', 'available', 'sort', 'page'];
const BUDGET_CAPS = ['5000', '10000', '15000', '20000', '50000'];
const monthLabel = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString(getFormatLocale(), { month: 'long', year: 'numeric' });
const PAGE_LIMIT = 12;

function TripLengthControl({ minDays, maxDays, onChange }) {
  const { t } = useTranslation(['trips', 'common']);
  const inputId = useId();
  const [matchExact, setMatchExact] = useState(Boolean(minDays && maxDays && minDays === maxDays));
  const [draft, setDraft] = useState(null);
  const isExact = (minDays && maxDays) ? minDays === maxDays : matchExact;
  const externalValue = isExact ? (minDays || maxDays || '') : (maxDays || minDays || '');
  const displayValue = draft ?? externalValue;
  const daysErr = draft !== null ? tripDaysError(draft) : undefined;

  const lengths = [
    ['3', t('trips:catalog.upTo3Days')],
    ['5', t('trips:catalog.fourToSevenDays')],
    ['8', t('trips:catalog.eightPlusDays')],
  ];

  const applyDays = (raw, exact = isExact) => {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) {
      setDraft(null);
      onChange({ minDays: '', maxDays: '', page: '' });
      return;
    }
    if (tripDaysError(trimmed)) {
      setDraft(raw);
      return;
    }
    const clean = String(Number(trimmed));
    setDraft(null);
    onChange(exact ? { minDays: clean, maxDays: clean, page: '' } : { minDays: '', maxDays: clean, page: '' });
  };

  return (
    <div className="space-y-3">
      <PreferenceSelector
        size="sm"
        legend={t('trips:catalog.tripLength')}
        options={lengths.map(([value, label]) => ({ value, label }))}
        value={minDays ? '' : maxDays}
        onChange={(v) => {
          setMatchExact(false);
          setDraft(null);
          onChange({ minDays: '', maxDays: v, page: '' });
        }}
      />
      <div>
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={inputId} className="text-xs font-extrabold text-subtle">
            {t('itinerary:form.daysLabel', { ns: 'itinerary' })}
          </label>
          <div className="inline-flex rounded-full border border-line bg-ivory p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => { setMatchExact(false); if (!daysErr && displayValue) applyDays(displayValue, false); }}
              aria-pressed={!isExact}
              className={cx('min-h-8 min-w-8 rounded-full px-2.5 py-1 transition sm:min-h-0 sm:min-w-0 sm:px-2 sm:py-0.5', !isExact ? 'bg-ink text-white' : 'text-subtle hover:text-ink')}
            >
              ≤
            </button>
            <button
              type="button"
              onClick={() => { setMatchExact(true); if (!daysErr && displayValue) applyDays(displayValue, true); }}
              aria-pressed={isExact}
              className={cx('min-h-8 min-w-8 rounded-full px-2.5 py-1 transition sm:min-h-0 sm:min-w-0 sm:px-2 sm:py-0.5', isExact ? 'bg-ink text-white' : 'text-subtle hover:text-ink')}
            >
              =
            </button>
          </div>
        </div>
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          maxLength={6}
          aria-invalid={daysErr ? true : undefined}
          value={displayValue}
          onChange={(e) => applyDays(e.target.value)}
          placeholder={`1–${TRIP_DAYS_MAX}`}
          className={cx(
            'mt-1.5 h-11 w-full rounded-xl border bg-white px-3 text-base font-semibold text-ink focus:outline-none sm:h-10 sm:text-sm',
            daysErr ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
          )}
        />
        {daysErr && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{t('common:validation.tripDaysRange', { max: TRIP_DAYS_MAX })}</p>}
      </div>
    </div>
  );
}

function TravellersFilterControl({ travellers, ages, agesDraft, onChangeTravellers, onChangeAges, idPrefix = 'trips-filter-age' }) {
  const { t } = useTranslation(['trips', 'common']);
  const selectId = useId();
  const [touched, setTouched] = useState({});
  const nTrav = travellers ? Math.max(1, Math.min(20, Number(travellers) || 1)) : 0;
  const activeAges = nTrav > 0
    ? (agesDraft && agesDraft.length === nTrav ? agesDraft : parseAgesList(ages, nTrav))
    : [];

  return (
    <div className="space-y-3">
      <FilterSelect label={t('trips:catalog.travellersCount')} value={travellers || ''} onChange={(v) => {
        if (!v) {
          onChangeTravellers('', []);
          return;
        }
        const n = Math.max(1, Math.min(20, Number(v) || 1));
        const nextAges = resizeTravellerAges(activeAges, n);
        onChangeTravellers(String(n), nextAges);
      }}>
        <option value="">{t('common:all')}</option>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20].map((n) => (
          <option key={n} value={n}>{t('trips:home.fields.personCount', { count: n })}</option>
        ))}
      </FilterSelect>
      {nTrav > 0 && (
        <TravellerAgesField
          narrow
          compact
          count={nTrav}
          ages={activeAges}
          onChange={(nextList) => onChangeAges(nTrav, nextList)}
          touched={touched}
          onTouch={(idx) => setTouched((p) => ({ ...p, [idx]: true }))}
          idPrefix={`${idPrefix}-${selectId}`}
          testId="trips-filter-ages"
        />
      )}
    </div>
  );
}

function Filters({ f, set, facets, agesDraft, onChangeTravellers, onChangeAges, priceStats }) {
  const { t } = useTranslation(['trips', 'common']);
  const { meta } = facets;
  const dynamicCaps = useMemo(() => {
    const minP = priceStats?.minAvailablePrice;
    const maxP = priceStats?.maxAvailablePrice;
    if (minP == null || maxP == null) return BUDGET_CAPS;
    const base = BUDGET_CAPS.map(Number).filter((v) => v >= minP && v <= maxP);
    return [...new Set([minP, ...base, maxP].filter((v) => v >= minP && v <= maxP))]
      .sort((a, b) => a - b)
      .map(String);
  }, [priceStats]);
  return (
    <div className="space-y-6">
      <FilterSelect label={t('trips:home.fields.destination')} value={f.place} onChange={(v) => set({ place: v, page: '' })}>
        <option value="">{t('common:all')}</option>
        {meta.places.destinations.map((p) => <option key={p.slug} value={p.slug}>{p.name} ({p.tripCount})</option>)}
      </FilterSelect>
      <FilterSelect label={t('trips:catalog.pickupCity')} value={f.from || ''} onChange={(v) => set({ from: v, city: '', page: '' })}>
        <option value="">{t('trips:catalog.anyCity')}</option>
        {meta.places.departureCities.map((p) => <option key={p.slug} value={p.slug}>{p.name} ({p.tripCount})</option>)}
      </FilterSelect>
      <TravellersFilterControl
        travellers={f.travellers}
        ages={f.ages}
        agesDraft={agesDraft}
        onChangeTravellers={onChangeTravellers}
        onChangeAges={onChangeAges}
      />
      <PreferenceSelector size="sm" legend={t('trips:home.fields.preference')} options={meta.categories.map((c) => ({ value: c.name, label: t(`common:categories.${c.name}`, { defaultValue: CATEGORY_LABELS[c.name] || c.name }) }))} value={f.category} onChange={(v) => set({ category: v, page: '' })} />
      <PreferenceSelector size="sm" legend={t('trips:catalog.perPerson')} options={dynamicCaps.map((v) => ({ value: v, label: `≤ ${money(Number(v), 'INR')}` }))} value={f.maxPrice} onChange={(v) => set({ maxPrice: v, page: '' })} />
      <TripLengthControl minDays={f.minDays} maxDays={f.maxDays} onChange={set} />
    </div>
  );
}

export default function TripsPage({ embedded = false, onDraftChange } = {}) {
  const { t } = useTranslation(['trips', 'common', 'itinerary']);
  usePageTitle(embedded ? null : t('trips:catalog.pageTitle'));
  const paths = usePaths();
  const [params, setParams] = useSearchParams();
  const [drawer, setDrawer] = useState(false);
  const [agesDraft, setAgesDraft] = useState(null);
  const [bannerAgesActive, setBannerAgesActive] = useState(false);
  const filterCardRef = useRef(null);
  const filterScrollRef = useRef(null);
  const mainPanelRef = useRef(null);

  useEffect(() => {
    const attachIsolatedWheel = (containerEl, getScrollEl) => {
      if (!containerEl) return () => { };
      const onWheel = (e) => {
        const scrollEl = getScrollEl();
        if (!scrollEl || scrollEl.scrollHeight <= scrollEl.clientHeight + 1) return;
        if (Math.abs(e.deltaY) === 0) return;
        const atTop = scrollEl.scrollTop <= 0 && e.deltaY < 0;
        const atBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 1 && e.deltaY > 0;
        if (atTop || atBottom) return;
        e.preventDefault();
        e.stopPropagation();
        const unitScale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scrollEl.clientHeight : 1;
        scrollEl.scrollTop += e.deltaY * unitScale;
      };
      containerEl.addEventListener('wheel', onWheel, { passive: false });
      return () => containerEl.removeEventListener('wheel', onWheel);
    };

    const detachFilter = attachIsolatedWheel(filterCardRef.current, () => filterScrollRef.current);
    const detachMain = attachIsolatedWheel(mainPanelRef.current, () => mainPanelRef.current);
    return () => {
      detachFilter();
      detachMain();
    };
  }, []);
  const f = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, params.get(k) || ''])), [params]);
  const set = (patch) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
      return next;
    }, { replace: true });
  };
  useEffect(() => {
    const onPopState = () => {
      setAgesDraft(null);
      setBannerAgesActive(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const handleChangeTravellers = (travStr, nextAges) => {
    if (!travStr) {
      setAgesDraft(null);
      setBannerAgesActive(false);
      set({ travellers: '', ages: '', page: '' });
      return;
    }
    const allValid = nextAges.length > 0 && nextAges.every((a) => !travellerAgeError(a));
    setAgesDraft(nextAges);
    set({ travellers: travStr, ages: allValid ? nextAges.map((a) => String(Number(a))).join(',') : '', page: '' });
  };
  const handleChangeAges = (nTrav, nextList) => {
    const sliced = resizeTravellerAges(nextList, nTrav);
    const allValid = sliced.every((a) => !travellerAgeError(a));
    setAgesDraft(sliced);
    set({ travellers: String(nTrav), ages: allValid ? sliced.map((a) => String(Number(a))).join(',') : '', page: '' });
  };
  const clear = () => {
    setAgesDraft(null);
    setBannerAgesActive(false);
    writeTravelDraft({ from: '', to: '', startDate: '', days: '4', travellers: '2', travellerAges: ['30', '30'], budget: '', interests: [] });
    const modeParam = params.get('mode');
    setParams(embedded && modeParam ? { mode: modeParam } : {}, { replace: true });
  };
  const facets = useAsync(async () => { const [meta, landscapes] = await Promise.all([getTripMeta(), getLandscapes()]); return { meta, landscapes }; }, []);
  const { data, error, loading, reload } = useAsync(
    () => listTrips({ ...f, available: f.available === '1', limit: PAGE_LIMIT }),
    [params.toString()]
  );

  const nameOf = (list, slug) => list?.find((x) => x.slug === slug)?.name || slug;
  const meta = facets.data?.meta;
  const parsedAgesSummary = useMemo(() => {
    if (!f.travellers) return null;
    const count = Math.max(1, Math.min(20, Number(f.travellers) || 1));
    const list = agesDraft && agesDraft.length === count ? agesDraft : parseAgesList(f.ages, count);
    return summarizeTravellerAges(list);
  }, [f.travellers, f.ages, agesDraft]);
  const active = [
    f.q && { key: 'q', label: `“${f.q}”` },
    f.destination && { key: 'destination', label: f.destination },
    f.city && { key: 'city', label: `${t('common:from')} ${f.city}` },
    f.place && { key: 'place', label: nameOf(meta?.places.destinations.concat(meta.places.departureCities), f.place) },
    f.category && { key: 'category', label: t(`common:categories.${f.category}`, { defaultValue: CATEGORY_LABELS[f.category] || f.category }) },
    f.minPrice && { key: 'minPrice', label: `${t('trips:catalog.minBudget')} ${money(Number(f.minPrice), 'INR')}` },
    f.maxPrice && { key: 'maxPrice', label: `${t('trips:catalog.maxBudget')} ${money(Number(f.maxPrice), 'INR')}` },
    ...(f.minDays && f.maxDays && f.minDays === f.maxDays
      ? [{ key: 'exactDays', label: `${f.minDays} ${t('trips:home.route.days')}`, onRemove: () => set({ minDays: '', maxDays: '', page: '' }) }]
      : [
        f.minDays && { key: 'minDays', label: `≥ ${f.minDays} ${t('trips:home.route.days')}` },
        f.maxDays && { key: 'maxDays', label: `≤ ${f.maxDays} ${t('trips:home.route.days')}` },
      ]),
    f.travellers && {
      key: 'travellers',
      label: `${f.travellers} ${t('trips:catalog.travellersCount')}${parsedAgesSummary?.allValid && parsedAgesSummary.summaryLabel ? ` (${parsedAgesSummary.summaryLabel})` : ''}`,
      onRemove: () => { setAgesDraft(null); setBannerAgesActive(false); set({ travellers: '', ages: '', page: '' }); },
    },
    f.from && { key: 'from', label: `${t('common:from')} ${nameOf(meta?.places.departureCities, f.from)}` },
    f.startDate && { key: 'startDate', label: `${t('trips:catalog.startDate')}: ${f.startDate}` },
    f.returnDate && { key: 'returnDate', label: `${t('trips:catalog.returnBy')}: ${f.returnDate}` },
    f.month && { key: 'month', label: monthLabel(f.month) },
    f.landscape && { key: 'landscape', label: t(`common:landscapes.${f.landscape}`, { defaultValue: nameOf(facets.data?.landscapes, f.landscape) }) },
    f.available && { key: 'available', label: t('trips:catalog.openSeatsOnly') },
  ].filter(Boolean).map((a) => ({ ...a, onRemove: a.onRemove || (() => set({ [a.key]: '', page: '' })) }));
  const hasDemo = data?.items.some((tr) => tr.isDemo);
  const groupDraftSnapshot = useMemo(() => {
    const prev = readTravelDraft();
    const inferredInt = interestFromCategory(f.category);
    const effTrav = f.travellers || prev.travellers;
    const effAges = f.ages
      ? parseAgesList(f.ages, Number(effTrav) || 2)
      : (agesDraft && agesDraft.every((a) => !travellerAgeError(a)) ? agesDraft : undefined);
    return {
      ...prev,
      ...(f.city || f.from ? { from: f.city || nameOf(meta?.places.departureCities, f.from) } : {}),
      ...(f.q || f.destination || f.place ? { to: f.q || f.destination || nameOf(meta?.places.destinations, f.place) } : {}),
      ...(f.startDate ? { startDate: f.startDate } : {}),
      ...(f.maxDays || f.minDays ? { days: f.maxDays || f.minDays } : {}),
      ...(f.travellers ? { travellers: f.travellers } : {}),
      ...(effAges ? { travellerAges: effAges } : {}),
      ...(f.maxPrice ? { budget: f.maxPrice } : {}),
      ...(inferredInt ? { interests: [inferredInt] } : {}),
    };
  }, [f, meta, agesDraft]);

  useEffect(() => {
    onDraftChange?.(groupDraftSnapshot);
    if (f.city || f.from || f.q || f.destination || f.place || f.startDate || f.maxDays || f.minDays || f.travellers || f.ages || f.maxPrice || f.category) {
      writeTravelDraft(groupDraftSnapshot);
    }
  }, [f, groupDraftSnapshot, onDraftChange]);

  const filterPanel = facets.loading ? <GridSkeleton count={1} kind="place" label={t('common:loading')} />
    : facets.error ? <ErrorState error={facets.error} onRetry={facets.reload} />
      : <Filters f={f} set={set} facets={facets.data} agesDraft={agesDraft} onChangeTravellers={handleChangeTravellers} onChangeAges={handleChangeAges} priceStats={data?.priceStats} />;

  return (
    <div className={embedded ? 'mt-6' : 'mx-auto w-full px-4 pt-6 sm:px-6 sm:pt-10 lg:px-10 xl:px-14'}>
      {!embedded && (
        <>
          <h1 className="text-[30px] font-extrabold leading-tight sm:text-5xl">{t('trips:catalog.browseTrips')}</h1>
          <p className="mt-1 text-subtle">{t('trips:home.featured.subtitle')}</p>
          <TravelModeSwitcher active="group" draftSnapshot={groupDraftSnapshot} className="mt-4" />
        </>
      )}
      <SearchBox size="md" className={cx('max-w-xl', embedded ? 'mt-0' : 'mt-4 sm:mt-5')} />

      <div className="mt-5 grid gap-8 sm:mt-8 lg:grid-cols-[300px_1fr] lg:items-start">
        <aside className="hidden lg:block" aria-label={t('trips:catalog.filters')}>
          <div
            ref={filterCardRef}
            data-testid="trips-filters-panel"
            className="sticky top-24 flex max-h-[min(580px,calc(100dvh-8rem))] flex-col rounded-[24px] bg-white p-5 ring-1 ring-line"
          >
            <h2 className="mb-4 shrink-0 text-lg font-extrabold">{t('trips:catalog.filters')}</h2>
            <div
              ref={filterScrollRef}
              data-testid="trips-filters-scroll"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1"
            >
              {filterPanel}
            </div>
          </div>
        </aside>

        <div
          ref={mainPanelRef}
          data-testid="trips-main-panel"
          className="min-w-0 lg:max-h-[min(680px,calc(100dvh-8rem))] lg:overflow-y-auto lg:overscroll-contain lg:pr-1"
        >
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" size="sm" className="lg:hidden" onClick={() => setDrawer(true)}><SlidersHorizontal className="size-4" />{t('trips:catalog.filters')}{active.length ? ` (${active.length})` : ''}</Button>
            <p className="text-sm font-bold text-subtle" aria-live="polite">{loading ? t('common:loading') : data ? t('trips:catalog.showingCount', { shown: data.items.length, total: data.total }) : ''}</p>
            <div className="w-full sm:ml-auto sm:w-52">
              <label htmlFor="sort" className="sr-only">{t('trips:catalog.sortBy')}</label>
              <select id="sort" value={f.sort || 'departure'} onChange={(e) => set({ sort: e.target.value === 'departure' ? '' : e.target.value, page: '' })} className="h-10 w-full rounded-full border border-line bg-white px-3 text-base font-bold focus:border-brand focus:outline-none sm:text-sm">
                {SORTS.map((s) => <option key={s.value} value={s.value}>{t(`trips:catalog.sortOptions.${s.value}`, { defaultValue: s.label })}</option>)}
              </select>
            </div>
          </div>
          <div className="mt-3"><ActiveFilters items={active} onClear={clear} /></div>
          {f.travellers && (!parsedAgesSummary || !parsedAgesSummary.allValid || bannerAgesActive) && (
            <div className="mt-4">
              <TravellerAgesField
                compact
                count={Math.max(1, Math.min(20, Number(f.travellers) || 1))}
                ages={agesDraft && agesDraft.length === Math.max(1, Math.min(20, Number(f.travellers) || 1))
                  ? agesDraft
                  : parseAgesList(f.ages, Number(f.travellers) || 1)}
                onTouch={() => setBannerAgesActive(true)}
                onChange={(nextList) => {
                  setBannerAgesActive(true);
                  handleChangeAges(Math.max(1, Math.min(20, Number(f.travellers) || 1)), nextList);
                }}
                showAllErrors
                idPrefix="trips-banner-age"
                testId="trips-banner-ages"
                title={t('trips:decideExtra.enterAgesTitle', { count: Number(f.travellers) || 1 })}
                subtitle={t('trips:catalog.bannerAgesSubtitle')}
              />
            </div>
          )}
          {hasDemo && <p className="mt-3 hidden text-xs font-semibold text-subtle sm:block">{t('trips:home.featured.demoSuffix')}</p>}

          {data?.priceStats?.minAvailablePrice != null && (
            <div data-testid="trips-pricing-summary" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-success/30 bg-success-bg/40 px-4 py-2.5 text-xs">
              <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-bold text-ink">
                <span className="shrink-0 rounded-full bg-success px-2 py-0.5 text-[10px] font-extrabold text-white">{t('common:ui.lowestPriceAvailable')}</span>
                <span>
                  {data.priceStats.cheapestPackageTitle ? `${data.priceStats.cheapestPackageTitle} · ` : ''}
                  {money(data.priceStats.minAvailablePrice, 'INR')}{t('itinerary:pricing.perPersonSuffix')}
                </span>
              </span>
              <span className="num font-semibold text-subtle">
                {t('trips:catalog.availableRange', { min: money(data.priceStats.minAvailablePrice, 'INR'), max: money(data.priceStats.maxAvailablePrice, 'INR') })}
              </span>
            </div>
          )}

          <div className="mt-5">
            {loading ? <GridSkeleton count={6} label={t('common:states.loadingTrips')} />
              : error ? <ErrorState error={error} onRetry={reload} />
                : data.items.length === 0 ? (
                  <EmptyState icon={SearchX} title={t('trips:catalog.emptyTitle')} action={<div className="flex flex-wrap justify-center gap-2"><Button variant="secondary" onClick={clear}>{t('trips:catalog.clearAll')}</Button><Button to={paths.decide}><Sparkles className="size-4" />{t('trips:decide.pageTitle')}</Button></div>}>
                    {data?.priceStats?.minAvailablePrice != null && f.maxPrice && Number(f.maxPrice) < data.priceStats.minAvailablePrice
                      ? t('trips:catalog.noMatchUnderBudget', { max: money(Number(f.maxPrice), 'INR'), min: money(data.priceStats.minAvailablePrice, 'INR') })
                      : t('trips:catalog.emptyCopy')}
                  </EmptyState>
                ) : (
                  <>
                    <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                      {data.items.map((tr) => (
                        <TripCard
                          key={tr._id}
                          trip={tr}
                          lowestPriceLabel={Boolean(data?.priceStats?.cheapestPackageSlug && tr.slug === data.priceStats.cheapestPackageSlug)}
                        />
                      ))}
                    </div>
                    {data.totalPages > 1 && (
                      <nav aria-label={t('common:ui.paginationAria')} className="mt-8 flex items-center justify-between border-t border-line pt-6">
                        <Button size="sm" variant="secondary" disabled={data.page <= 1} onClick={() => set({ page: data.page > 2 ? String(data.page - 1) : '' })}>
                          <ChevronLeft className="size-4" />{t('common:back')}
                        </Button>
                        <p className="text-sm font-bold text-subtle">{data.page} / {data.totalPages}</p>
                        <Button size="sm" variant="secondary" disabled={!data.hasMore} onClick={() => set({ page: String(data.page + 1) })}>
                          {t('common:next')}<ChevronRight className="size-4" />
                        </Button>
                      </nav>
                    )}
                  </>
                )}
          </div>
        </div>
      </div>

      <Drawer open={drawer} onClose={() => setDrawer(false)} title={t('trips:catalog.filters')} footer={<><Button variant="secondary" className="min-w-0 flex-1" onClick={clear}>{t('common:reset')}</Button><Button className="min-w-0 flex-1" onClick={() => setDrawer(false)}>{t('trips:catalog.showTripsCount', { count: data?.total ?? 0 })}</Button></>}>
        {filterPanel}
      </Drawer>
    </div>
  );
}
