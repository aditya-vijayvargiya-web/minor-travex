import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeftRight, ArrowRight, BadgeCheck, Briefcase, CalendarDays, Compass, MapPin, MapPinned,
  Route, Scale, Search, ShieldCheck, Sparkles, Users, HeartHandshake, Quote,
} from 'lucide-react';
import { Badge, Button, SafeImage } from '../components/ui';
import LocationAutocomplete from '../components/LocationAutocomplete';
import TravellerAgesField from '../components/TravellerAgesField';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { clampFutureDate, todayInputDate } from '../lib/format';
import { listTrips, getLandscapes, getCities, getOrganisers } from '../lib/catalog';
import { TripCard, DestinationCard, LandscapeTile } from '../design/Cards';
import { GridSkeleton, ErrorState, EmptyState, Bone, DemoBadge } from '../design/Feedback';
import { usePaths } from '../design/context';
import { writeTravelDraft } from '../lib/travelDraft';
import {
  endDateError, resizeTravellerAges, routePlaceError, sameRouteError, startDateError,
  travellerAgeError, travellersCountError, tripDaysError,
} from '../lib/validation';
import { Himalayas } from '../scenes/landscapes';
import { useSceneMotion } from '../motion/useSceneMotion';

const DEMO_TESTIMONIALS = [
  {
    name: 'Riya Kapoor',
    route: 'Indore → Manali (Demo Story)',
    quote: 'Comparing two Manali itineraries side by side showed me exact inclusions and pickup timings before I committed. Sharing my trip briefing with my parents took two taps.',
  },
  {
    name: 'Siddharth Nair',
    route: 'Delhi → Rishikesh (Demo Story)',
    quote: 'The natural-language finder turned my weekend budget and rafting preference into real departures with seats available—no endless scrolling through social DMs.',
  },
  {
    name: 'Ananya Deshmukh',
    route: 'Jaipur Heritage Group (Demo Story)',
    quote: 'Having transparent cancellation policies and organizer contacts upfront made booking my first solo-in-a-group trip much calmer.',
  },
];

function SectionHead({ eyebrow, id, title, children, action }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl">
        {eyebrow && <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{eyebrow}</p>}
        <h2 id={id} className="mt-1 text-[28px] font-extrabold leading-tight sm:text-4xl">{title}</h2>
        {children && <p className="mt-2 text-[16px] text-subtle">{children}</p>}
      </div>
      {action}
    </div>
  );
}

function HeroSearch() {
  const { t } = useTranslation(['trips', 'common']);
  const navigate = useNavigate();
  const [mode, setMode] = useState('filters'); // 'filters' | 'route' | 'ai'
  const [form, setForm] = useState({ city: '', q: '', startDate: '', returnDate: '', travellers: '1' });
  const [filterAges, setFilterAges] = useState(['']);
  const [filterAgesTouched, setFilterAgesTouched] = useState({});
  const [filterAgesSubmitted, setFilterAgesSubmitted] = useState(false);

  const [routeForm, setRouteForm] = useState({ from: 'Indore', to: 'Manali', days: '4', travellers: '2' });
  const [routeAges, setRouteAges] = useState(['', '']);
  const [routeAgesTouched, setRouteAgesTouched] = useState({});
  const [routeAgesSubmitted, setRouteAgesSubmitted] = useState(false);

  const [aiQuery, setAiQuery] = useState('');
  const [searchError, setSearchError] = useState('');

  const today = todayInputDate();
  const minEndDate = form.startDate && form.startDate >= today ? form.startDate : today;

  const submitFilters = (e) => {
    e.preventDefault();
    const startErr = startDateError(form.startDate, today);
    if (startErr) { setSearchError(startErr); return; }
    const endErr = endDateError(form.returnDate, form.startDate, today);
    if (endErr) { setSearchError(endErr); return; }
    const nTrav = Math.max(1, Math.min(20, Number(form.travellers) || 1));
    const activeFilterAges = resizeTravellerAges(filterAges, nTrav);
    for (let i = 0; i < nTrav; i += 1) {
      const aErr = travellerAgeError(activeFilterAges[i], i + 1);
      if (aErr) {
        setFilterAgesSubmitted(true);
        setSearchError(`${aErr}. Please enter every member's age individually.`);
        return;
      }
    }
    setSearchError('');
    const p = new URLSearchParams();
    const safeStartDate = form.startDate ? clampFutureDate(form.startDate, today) : '';
    const safeReturnDate = form.returnDate ? clampFutureDate(form.returnDate, safeStartDate || today) : '';
    const computedDays = safeStartDate && safeReturnDate
      ? Math.max(1, Math.min(30, Math.round((new Date(`${safeReturnDate}T00:00:00`) - new Date(`${safeStartDate}T00:00:00`)) / 86400000) + 1))
      : null;
    const cleanAges = activeFilterAges.map((a) => String(Number(a)));
    writeTravelDraft({
      from: form.city.trim(),
      to: form.q.trim(),
      startDate: safeStartDate,
      ...(computedDays ? { days: String(computedDays) } : {}),
      travellers: form.travellers || '1',
      travellerAges: cleanAges,
    });
    if (form.city.trim()) p.set('city', form.city.trim());
    if (form.q.trim()) p.set('q', form.q.trim());
    if (safeStartDate) p.set('startDate', safeStartDate);
    if (safeReturnDate) p.set('returnDate', safeReturnDate);
    p.set('travellers', form.travellers || '1');
    p.set('ages', cleanAges.join(','));
    navigate(`/trips${p.toString() ? `?${p}` : ''}`);
  };

  const submitRoute = (e) => {
    e.preventDefault();
    const fromErr = routePlaceError(routeForm.from, t('trips:home.route.from'), { required: true });
    const toErr = routePlaceError(routeForm.to, t('trips:home.route.to'), { required: true });
    const dupErr = !fromErr && !toErr ? sameRouteError(routeForm.from, routeForm.to) : undefined;
    const dErr = tripDaysError(routeForm.days) || (!String(routeForm.days || '').trim() ? 'Enter whole days between 1 and 30' : undefined);
    const tErr = travellersCountError(routeForm.travellers);
    const firstErr = fromErr || toErr || dupErr || dErr || tErr;
    if (firstErr) { setSearchError(firstErr); return; }

    const nTrav = Math.max(1, Math.min(20, Number(routeForm.travellers) || 2));
    const activeRouteAges = resizeTravellerAges(routeAges, nTrav);
    for (let i = 0; i < nTrav; i += 1) {
      const aErr = travellerAgeError(activeRouteAges[i], i + 1);
      if (aErr) {
        setRouteAgesSubmitted(true);
        setSearchError(`${aErr}. All ${nTrav} member ages are required for accurate pricing and planning.`);
        return;
      }
    }

    setSearchError('');
    const cleanAges = activeRouteAges.map((a) => String(Number(a)));
    const p = new URLSearchParams();
    writeTravelDraft({
      from: routeForm.from.trim(),
      to: routeForm.to.trim(),
      days: routeForm.days || '4',
      travellers: routeForm.travellers || '2',
      travellerAges: cleanAges,
    });
    if (routeForm.from.trim()) p.set('from', routeForm.from.trim());
    if (routeForm.to.trim()) p.set('to', routeForm.to.trim());
    if (routeForm.days) p.set('days', routeForm.days);
    if (routeForm.travellers) p.set('travellers', routeForm.travellers);
    p.set('ages', cleanAges.join(','));
    navigate(`/plan?${p.toString()}`);
  };

  const submitAi = (e) => {
    e.preventDefault();
    const q = aiQuery.trim();
    if (q && q.length < 2) {
      setSearchError('Describe your trip in at least 2 characters');
      return null;
    }
    setSearchError('');
    if (!q) return navigate('/decide');
    return navigate(`/decide?q=${encodeURIComponent(q)}`);
  };

  return (
    <div className="mt-7 min-w-0 rounded-[28px] bg-white/95 p-4 shadow-lift ring-1 ring-white backdrop-blur sm:p-5">
      <div role="tablist" aria-label={t('trips:home.searchModeLabel')} className="mb-4 inline-flex max-w-full flex-wrap gap-1 rounded-2xl bg-sand p-1 sm:rounded-full">
        <button type="button" role="tab" aria-selected={mode === 'filters'} onClick={() => { setMode('filters'); setSearchError(''); }}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-extrabold transition sm:px-4 sm:text-sm ${mode === 'filters' ? 'bg-white text-ink shadow-soft' : 'text-subtle hover:text-ink'}`}>
          <Search className="size-3.5 shrink-0 text-brand" aria-hidden />{t('trips:home.tabs.filters')}
        </button>
        <button type="button" role="tab" aria-selected={mode === 'route'} onClick={() => { setMode('route'); setSearchError(''); }}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-extrabold transition sm:px-4 sm:text-sm ${mode === 'route' ? 'bg-white text-ink shadow-soft' : 'text-subtle hover:text-ink'}`}>
          <Route className="size-3.5 shrink-0 text-brand" aria-hidden />{t('trips:home.tabs.route')}
        </button>
        <button type="button" role="tab" aria-selected={mode === 'ai'} onClick={() => { setMode('ai'); setSearchError(''); }}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-extrabold transition sm:px-4 sm:text-sm ${mode === 'ai' ? 'bg-ink text-white shadow-soft' : 'text-subtle hover:text-ink'}`}>
          <Sparkles className="size-3.5 shrink-0 text-brand-soft" aria-hidden />{t('trips:home.tabs.ai')}
        </button>
      </div>

      {mode === 'filters' ? (
        <form noValidate onSubmit={submitFilters} className="space-y-3">
          {/* Row 1: Pickup Location, Destination, Start Date, End Date */}
          <div data-testid="hero-search-row-1" className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block min-w-0">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-subtle">
                <MapPin className="size-3 text-brand" aria-hidden />{t('trips:home.fields.pickupLocation')}
              </span>
              <input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                placeholder={t('trips:home.fields.pickupPlaceholder')}
                className="h-11 w-full min-w-0 rounded-xl border border-line bg-ivory/60 px-3 text-base font-semibold text-ink focus:border-brand focus:bg-white focus:outline-none sm:text-sm"
              />
            </label>
            <label className="block min-w-0">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-subtle">
                <Compass className="size-3 text-brand" aria-hidden />{t('trips:home.fields.destination')}
              </span>
              <input
                value={form.q}
                onChange={(e) => setForm({ ...form, q: e.target.value })}
                placeholder={t('trips:home.fields.destinationPlaceholder')}
                className="h-11 w-full min-w-0 rounded-xl border border-line bg-ivory/60 px-3 text-base font-semibold text-ink focus:border-brand focus:bg-white focus:outline-none sm:text-sm"
              />
            </label>
            <label className="block min-w-0">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-subtle">
                <CalendarDays className="size-3 text-brand" aria-hidden />{t('trips:home.fields.startDate')}
              </span>
              <input
                type="date"
                min={today}
                value={form.startDate}
                onChange={(e) => {
                  const v = e.target.value;
                  const next = v && Number(v.slice(0, 4)) >= 1900 ? clampFutureDate(v, today) : v;
                  setForm((prev) => ({
                    ...prev,
                    startDate: next,
                    returnDate: prev.returnDate && next && prev.returnDate < next ? next : prev.returnDate,
                  }));
                  setSearchError('');
                }}
                onBlur={(e) => {
                  if (e.target.value && e.target.value < today) {
                    setForm((prev) => ({
                      ...prev,
                      startDate: today,
                      returnDate: prev.returnDate && prev.returnDate < today ? today : prev.returnDate,
                    }));
                  }
                }}
                className="h-11 w-full min-w-0 rounded-xl border border-line bg-ivory/60 px-3 text-base font-semibold text-ink focus:border-brand focus:bg-white focus:outline-none sm:text-sm"
              />
            </label>
            <label className="block min-w-0">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-subtle">
                <CalendarDays className="size-3 text-brand" aria-hidden />{t('trips:home.fields.endDate')}
              </span>
              <input
                type="date"
                min={minEndDate}
                value={form.returnDate}
                onChange={(e) => {
                  const v = e.target.value;
                  const next = v && Number(v.slice(0, 4)) >= 1900 ? clampFutureDate(v, minEndDate) : v;
                  setForm((prev) => ({ ...prev, returnDate: next }));
                  setSearchError('');
                }}
                onBlur={(e) => {
                  if (e.target.value && e.target.value < minEndDate) {
                    setForm((prev) => ({ ...prev, returnDate: minEndDate }));
                  }
                }}
                className="h-11 w-full min-w-0 rounded-xl border border-line bg-ivory/60 px-3 text-base font-semibold text-ink focus:border-brand focus:bg-white focus:outline-none sm:text-sm"
              />
            </label>
          </div>

          {/* Row 2: Number of Travellers, dynamic mandatory Member Age inputs, Search Button */}
          <div
            data-testid="hero-search-row-2"
            className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:items-start lg:grid-cols-4"
          >
            <label data-testid="hero-travellers-box" className="block min-w-0">
              <span className="mb-1 flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-subtle">
                <Users className="size-3 text-brand" aria-hidden />{t('trips:home.fields.travellersLabel')}
              </span>
              <select
                id="hero-filter-travellers"
                value={form.travellers}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setForm((prev) => ({ ...prev, travellers: nextVal }));
                  setFilterAges((prev) => resizeTravellerAges(prev, Number(nextVal) || 1));
                  setFilterAgesSubmitted(false);
                  setSearchError('');
                }}
                className="h-11 w-full min-w-0 rounded-xl border border-line bg-ivory/60 px-3 text-base font-semibold text-ink focus:border-brand focus:bg-white focus:outline-none sm:text-sm"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>{t('trips:home.fields.personCount', { count: n })}</option>
                ))}
              </select>
            </label>

            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start lg:col-span-3">
              <TravellerAgesField
                inline
                count={Number(form.travellers) || 1}
                ages={filterAges}
                onChange={(next) => { setFilterAges(next); setSearchError(''); }}
                touched={filterAgesTouched}
                onTouch={(idx) => setFilterAgesTouched((p) => ({ ...p, [idx]: true }))}
                showAllErrors={filterAgesSubmitted}
                idPrefix="hero-filter-age"
                testId="hero-filter-ages"
                className="min-w-0 flex-1"
              />

              <div className="flex shrink-0 flex-col justify-end">
                <span aria-hidden="true" className="mb-1 hidden select-none text-[11px] font-extrabold uppercase tracking-wider leading-normal opacity-0 sm:block">&nbsp;</span>
                <Button type="submit" size="md" className="h-11 w-full sm:w-auto sm:px-7">
                  <Search className="size-4" />{t('common:search')}
                </Button>
              </div>
            </div>
          </div>
        </form>
      ) : mode === 'route' ? (
        <form noValidate onSubmit={submitRoute} className="space-y-3">
          <div className="grid min-w-0 gap-3 xl:grid-cols-[1fr_auto_1fr_0.55fr_0.55fr_auto]">
            <div className="grid min-w-0 gap-3 sm:grid-cols-[1fr_auto_1fr] xl:contents">
              <LocationAutocomplete
                label={t('trips:home.route.from')}
                value={routeForm.from}
                onChange={(v) => setRouteForm((p) => ({ ...p, from: v }))}
                allowCurrentLocation
                placeholder={t('trips:home.route.fromPlaceholder')}
              />
              <div className="flex items-end justify-center pb-0.5">
                <button
                  type="button"
                  onClick={() => setRouteForm((p) => ({ ...p, from: p.to, to: p.from }))}
                  aria-label={t('trips:home.route.swapAria')}
                  className="grid size-11 place-items-center rounded-full border border-line bg-ivory text-ink hover:border-brand"
                >
                  <ArrowLeftRight className="size-4" aria-hidden />
                </button>
              </div>
              <LocationAutocomplete
                label={t('trips:home.route.to')}
                value={routeForm.to}
                onChange={(v) => setRouteForm((p) => ({ ...p, to: v }))}
                placeholder={t('trips:home.route.toPlaceholder')}
              />
            </div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-3 xl:contents">
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-extrabold uppercase tracking-wider text-subtle">{t('trips:home.route.days')}</span>
                <input type="number" min="1" max="30" value={routeForm.days} onChange={(e) => setRouteForm((p) => ({ ...p, days: e.target.value }))} className="h-11 w-full rounded-xl border border-line bg-white px-3 text-base font-semibold focus:border-brand focus:outline-none sm:text-sm" />
              </label>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-extrabold uppercase tracking-wider text-subtle">{t('trips:home.route.travellers')}</span>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={routeForm.travellers}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRouteForm((p) => ({ ...p, travellers: val }));
                    const n = Number(val);
                    if (Number.isInteger(n) && n >= 1 && n <= 20) {
                      setRouteAges((prev) => resizeTravellerAges(prev, n));
                    }
                    setRouteAgesSubmitted(false);
                    setSearchError('');
                  }}
                  className="h-11 w-full rounded-xl border border-line bg-white px-3 text-base font-semibold focus:border-brand focus:outline-none sm:text-sm"
                />
              </label>
              <div className="flex min-w-0 items-end">
                <Button type="submit" className="h-11 w-full xl:w-auto"><Route className="size-4" />{t('trips:home.route.planTrip')}</Button>
              </div>
            </div>
          </div>

          {!travellersCountError(routeForm.travellers) && (
            <TravellerAgesField
              inline
              inlineSurface="white"
              inlineLabelSize="xs"
              count={Number(routeForm.travellers) || 2}
              ages={routeAges}
              onChange={(next) => { setRouteAges(next); setSearchError(''); }}
              touched={routeAgesTouched}
              onTouch={(idx) => setRouteAgesTouched((p) => ({ ...p, [idx]: true }))}
              showAllErrors={routeAgesSubmitted}
              idPrefix="hero-route-age"
              testId="hero-route-ages"
            />
          )}
        </form>
      ) : (
        <form noValidate onSubmit={submitAi} className="flex min-w-0 flex-col gap-3 sm:flex-row">
          <label className="sr-only" htmlFor="hero-ai-input">{t('trips:home.ai.placeholder')}</label>
          <input
            id="hero-ai-input"
            value={aiQuery}
            onChange={(e) => setAiQuery(e.target.value)}
            placeholder={t('trips:home.ai.placeholder')}
            className="h-12 min-w-0 flex-1 rounded-2xl border border-line bg-ivory/60 px-4 text-base font-semibold focus:border-brand focus:bg-white focus:outline-none sm:text-[15px]"
          />
          <Button type="submit" size="lg" className="h-12 shrink-0"><Sparkles className="size-4" />{t('trips:home.ai.cta')}</Button>
        </form>
      )}
      {searchError && (
        <p role="alert" className="mt-2.5 text-xs font-bold text-danger">{searchError}</p>
      )}
    </div>
  );
}

export default function HomePage() {
  const { t } = useTranslation(['trips', 'common']);
  usePageTitle(t('trips:home.pageTitle'));
  const paths = usePaths();
  const hero = useRef(null);
  useSceneMotion(hero);
  const trips = useAsync(() => listTrips({ available: true, limit: 6 }), []);
  const landscapes = useAsync(getLandscapes, []);
  const cities = useAsync(getCities, []);
  const organisers = useAsync(getOrganisers, []);
  const hasDemo = trips.data?.items.some((tr) => tr.isDemo);
  const failed = [trips, landscapes, cities].filter((x) => x.error);
  const outage = failed.length > 1;
  const retryAll = () => failed.forEach((x) => x.reload());

  return (
    <>
      <section ref={hero} className="relative isolate overflow-hidden">
        <div data-scene className="absolute inset-0 -z-10 [&_svg]:h-full [&_svg]:w-full"><Himalayas /></div>
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-ivory/85 via-ivory/70 to-ivory sm:from-ivory/55 sm:via-ivory/45" aria-hidden />
        <div className="mx-auto w-full px-4 pb-10 pt-10 sm:px-6 sm:pb-16 sm:pt-16 lg:px-10 lg:pb-20 lg:pt-20 xl:px-14">
          <div className="max-w-4xl">
            <p className="inline-flex items-center gap-2 rounded-full bg-white/85 px-3.5 py-1.5 text-[13px] font-extrabold text-brand-ink ring-1 ring-white backdrop-blur">
              <span className="size-1.5 rounded-full bg-brand" aria-hidden />{t('common:tagline')}
            </p>
            <h1 className="mt-5 text-[34px] font-extrabold leading-[1.04] tracking-[-0.035em] sm:text-6xl lg:text-[72px]">
              {t('trips:home.heroTitleLine1')}<br /><span className="text-brand">{t('trips:home.heroTitleLine2')}</span>
            </h1>
            <p className="mt-4 max-w-2xl text-base font-medium leading-relaxed text-ink/85 sm:mt-5 sm:text-lg">
              {t('trips:home.heroSubtitle')}
            </p>
          </div>

          <HeroSearch />

          <div className="mt-5 grid gap-3 sm:mt-7 sm:grid-cols-2 lg:max-w-4xl">
            <Link to={paths.trips()} className="group flex items-start gap-4 rounded-[24px] bg-white/90 p-4 ring-1 ring-white backdrop-blur transition hover:-translate-y-0.5 hover:shadow-lift motion-reduce:hover:translate-y-0 sm:p-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-peach text-brand-ink sm:size-12"><MapPinned className="size-5 sm:size-6" aria-hidden /></span>
              <span className="min-w-0">
                <span className="block text-lg font-extrabold">{t('trips:home.quickCards.browseTitle')}</span>
                <span className="mt-0.5 hidden text-sm text-subtle sm:block">{t('trips:home.quickCards.browseSubtitle')}</span>
                <span className="mt-1 inline-flex items-center gap-1 text-sm font-extrabold text-brand-ink sm:mt-2">{t('trips:home.quickCards.browseCta')}<ArrowRight className="size-4 shrink-0 transition group-hover:translate-x-0.5" aria-hidden /></span>
              </span>
            </Link>
            <Link to={paths.decide} className="group flex items-start gap-4 rounded-[24px] bg-ink p-4 text-white transition hover:-translate-y-0.5 hover:shadow-lift motion-reduce:hover:translate-y-0 sm:p-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-action text-white sm:size-12"><Sparkles className="size-5 sm:size-6" aria-hidden /></span>
              <span className="min-w-0">
                <span className="block text-lg font-extrabold">{t('trips:home.quickCards.aiTitle')}</span>
                <span className="mt-0.5 hidden text-sm text-white/75 sm:block">{t('trips:home.quickCards.aiSubtitle')}</span>
                <span className="mt-1 inline-flex items-center gap-1 text-sm font-extrabold text-brand-soft sm:mt-2">{t('trips:home.quickCards.aiCta')}<ArrowRight className="size-4 shrink-0 transition group-hover:translate-x-0.5" aria-hidden /></span>
              </span>
            </Link>
          </div>
        </div>
      </section>

      <div className="mx-auto w-full space-y-16 px-4 pt-4 sm:space-y-20 sm:px-6 sm:pt-8 lg:px-10 xl:px-14">
        {outage && <ErrorState error={failed[0].error} onRetry={retryAll} />}

        {!(outage && trips.error) && (
          <section aria-labelledby="curated">
            <SectionHead eyebrow={t('trips:home.featured.eyebrow')} id="curated" title={t('trips:home.featured.title')} action={<Button variant="secondary" to={paths.trips()}>{t('trips:home.featured.allTrips')}<ArrowRight className="size-4" /></Button>}>
              {t('trips:home.featured.subtitle')}{hasDemo && t('trips:home.featured.demoSuffix')}
            </SectionHead>
            {trips.loading ? <GridSkeleton count={3} label={t('trips:home.featured.loading')} />
              : trips.error ? (outage ? null : <ErrorState error={trips.error} onRetry={trips.reload} />)
                : trips.data.items.length === 0 ? <EmptyState title={t('trips:home.featured.emptyTitle')}>{t('trips:home.featured.emptyCopy')}</EmptyState>
                  : <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{trips.data.items.slice(0, 6).map((tr) => <TripCard key={tr._id} trip={tr} />)}</div>}
          </section>
        )}

        {!(outage && landscapes.error) && (
          <section aria-labelledby="explore">
            <SectionHead eyebrow={t('trips:home.explore.eyebrow')} id="explore" title={t('trips:home.explore.title')} action={<Button variant="secondary" to={paths.india()}>{t('trips:home.explore.cta')}<Compass className="size-4" /></Button>}>
              {t('trips:home.explore.subtitle')}
            </SectionHead>
            {landscapes.loading ? <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Bone key={i} className="aspect-[4/3] rounded-[24px]" />)}</div>
              : landscapes.error ? (outage ? null : <ErrorState error={landscapes.error} onRetry={landscapes.reload} />)
                : <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">{landscapes.data.map((l) => <LandscapeTile key={l.slug} landscape={l} to={paths.india(`#${l.slug}`)} />)}</div>}
          </section>
        )}

        {!(outage && cities.error) && (
          <section aria-labelledby="cities">
            <SectionHead eyebrow={t('trips:home.cities.eyebrow')} id="cities" title={t('trips:home.cities.title')} action={<Button variant="secondary" to={paths.cities}>{t('trips:home.cities.allCities')}<ArrowRight className="size-4" /></Button>}>
              {t('trips:home.cities.subtitle')}
            </SectionHead>
            {cities.loading ? <GridSkeleton count={5} kind="place" label={t('trips:home.cities.loading')} />
              : cities.error ? (outage ? null : <ErrorState error={cities.error} onRetry={cities.reload} />)
                : (
                  <ul className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0" aria-label={t('common:nav.cities')}>
                    {cities.data.map((c) => (
                      <li key={c.slug} className="w-[62%] shrink-0 snap-start sm:w-[30%] lg:w-[19%]">
                        <DestinationCard place={c} size="sm" tripCount={c.tripCounts.to + c.tripCounts.from} />
                      </li>
                    ))}
                  </ul>
                )}
          </section>
        )}

        {organisers.data?.length > 0 && (
          <section aria-labelledby="organisers">
            <SectionHead eyebrow={t('trips:home.organisers.eyebrow')} id="organisers" title={t('trips:home.organisers.title')} action={<Button variant="secondary" to="/partners">{t('trips:home.organisers.cta')}<ArrowRight className="size-4" /></Button>}>
              {t('trips:home.organisers.subtitle')}
            </SectionHead>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {organisers.data.slice(0, 6).map((op) => (
                <Link key={op._id} to={`/organisers/${op.slug}`} className="group flex min-w-0 flex-col rounded-3xl border border-line bg-white p-5 transition hover:-translate-y-0.5 hover:border-brand-soft hover:shadow-soft">
                  <div className="flex items-center gap-3">
                    {op.logoUrl ? <SafeImage src={op.logoUrl} alt="" className="size-12 rounded-2xl" /> : <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-peach text-lg font-extrabold text-brand-ink">{op.businessName[0]}</div>}
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 truncate font-extrabold group-hover:text-brand-ink">
                        <span className="truncate">{op.businessName}</span>
                        {op.verified && <BadgeCheck className="size-4 shrink-0 text-success" aria-label={t('common:verified')} />}
                      </p>
                      <p className="truncate text-xs font-semibold text-subtle">{op.location || 'India'} · {t('trips:home.organisers.activeTrips', { count: op.tripCount })}</p>
                    </div>
                    {op.isDemo && <Badge className="shrink-0">{t('common:demo')}</Badge>}
                  </div>
                  {op.description && <p className="mt-3 line-clamp-2 text-sm text-subtle">{op.description}</p>}
                </Link>
              ))}
            </div>
          </section>
        )}

        <section aria-labelledby="how-travex" className="rounded-[32px] bg-sand p-6 sm:p-10">
          <SectionHead eyebrow={t('trips:home.how.eyebrow')} id="how-travex" title={t('trips:home.how.title')} action={<Button variant="secondary" to="/how-it-works">{t('trips:home.how.cta')}<ArrowRight className="size-4" /></Button>} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              [Search, t('trips:home.how.step1Title'), t('trips:home.how.step1Desc')],
              [Scale, t('trips:home.how.step2Title'), t('trips:home.how.step2Desc')],
              [HeartHandshake, t('trips:home.how.step3Title'), t('trips:home.how.step3Desc')],
              [Briefcase, t('trips:home.how.step4Title'), t('trips:home.how.step4Desc')],
            ].map(([Icon, title, desc]) => (
              <div key={title} className="rounded-3xl bg-white p-5 ring-1 ring-line">
                <div className="grid size-11 place-items-center rounded-2xl bg-peach text-brand-ink"><Icon className="size-5" aria-hidden /></div>
                <h3 className="mt-4 text-base font-extrabold">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-subtle">{desc}</p>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="safety-spot" className="grid items-center gap-8 rounded-[32px] border border-line bg-white p-6 sm:p-10 lg:grid-cols-[1.3fr_1fr]">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-success-bg px-3 py-1 text-xs font-extrabold text-success"><ShieldCheck className="size-4" aria-hidden />{t('trips:home.safety.badge')}</p>
            <h2 id="safety-spot" className="mt-3 text-3xl font-extrabold leading-tight sm:text-4xl">{t('trips:home.safety.title')}</h2>
            <p className="mt-3 text-[16px] leading-relaxed text-subtle">{t('trips:home.safety.subtitle')}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button to="/me/trips?tab=contacts">{t('trips:home.safety.manageCta')}</Button>
              <Button variant="secondary" to="/how-it-works#trust">{t('trips:home.safety.standardsCta')}</Button>
            </div>
          </div>
          <div className="min-w-0 rounded-3xl bg-sand p-5 ring-1 ring-line">
            <p className="text-xs font-extrabold uppercase tracking-wider text-brand-ink">{t('trips:home.safety.listHeading')}</p>
            <ul className="mt-3 space-y-2 text-sm font-semibold text-ink/85">
              {[t('trips:home.safety.item1'), t('trips:home.safety.item2'), t('trips:home.safety.item3'), t('trips:home.safety.item4'), t('trips:home.safety.item5')].map((x) => (
                <li key={x} className="flex items-center gap-2"><ShieldCheck className="size-4 shrink-0 text-success" aria-hidden />{x}</li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="testimonials">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('trips:home.testimonials.eyebrow')}</p>
              <h2 id="testimonials" className="mt-1 text-[28px] font-extrabold leading-tight sm:text-4xl">{t('trips:home.testimonials.title')}</h2>
            </div>
            <DemoBadge />
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {DEMO_TESTIMONIALS.map((story) => (
              <figure key={story.name} className="flex min-w-0 flex-col justify-between rounded-3xl border border-line bg-white p-6">
                <div>
                  <Quote className="size-6 text-brand-soft" aria-hidden />
                  <blockquote className="mt-3 text-[15px] leading-relaxed text-ink/85">“{story.quote}”</blockquote>
                </div>
                <figcaption className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold">{story.name}</p>
                    <p className="text-xs font-semibold text-subtle">{story.route}</p>
                  </div>
                  <Badge className="shrink-0">{t('common:demo')}</Badge>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section id="about" aria-labelledby="about-travex" className="grid items-center gap-8 rounded-[32px] border border-line bg-white p-6 sm:p-10 lg:grid-cols-[1.25fr_1fr]">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-peach px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-brand-ink">
              <Compass className="size-3.5" aria-hidden />{t('trips:home.about.eyebrow')}
            </p>
            <h2 id="about-travex" className="mt-3 text-3xl font-extrabold leading-tight sm:text-4xl">{t('trips:home.about.title')}</h2>
            <p className="mt-3 text-[16px] leading-relaxed text-subtle">{t('trips:home.about.subtitle')}</p>
            <p className="mt-2.5 text-[15px] leading-relaxed text-subtle">{t('trips:home.about.detail')}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button to="/about">{t('trips:home.about.cta')}<ArrowRight className="size-4" /></Button>
              <Button variant="secondary" to="/how-it-works">{t('trips:home.about.guideCta')}</Button>
            </div>
          </div>
          <div className="min-w-0 rounded-3xl bg-sand p-5 ring-1 ring-line">
            <p className="text-xs font-extrabold uppercase tracking-wider text-brand-ink">{t('trips:home.about.pillarsHeading')}</p>
            <ul className="mt-4 space-y-3">
              {[
                [Scale, t('trips:home.about.point1Title'), t('trips:home.about.point1Desc')],
                [BadgeCheck, t('trips:home.about.point2Title'), t('trips:home.about.point2Desc')],
                [ShieldCheck, t('trips:home.about.point3Title'), t('trips:home.about.point3Desc')],
              ].map(([Icon, title, desc]) => (
                <li key={title} className="flex items-start gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-line/70">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-peach text-brand-ink">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-ink">{title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-subtle">{desc}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="relative overflow-hidden rounded-[32px] bg-ink px-6 py-12 text-white sm:px-12">
          <div className="absolute -right-24 -top-24 size-80 rounded-full bg-brand/30 blur-3xl" aria-hidden />
          <div className="relative grid items-center gap-8 lg:grid-cols-[1.4fr_1fr]">
            <div className="min-w-0">
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-soft">{t('trips:home.organiserBanner.eyebrow')}</p>
              <h2 className="mt-2 text-3xl font-extrabold leading-tight sm:text-4xl">{t('trips:home.organiserBanner.title')}</h2>
              <p className="mt-3 max-w-xl text-white/80">{t('trips:home.organiserBanner.subtitle')}</p>
            </div>
            <div className="flex flex-wrap gap-3 lg:justify-end">
              <Button to="/register?role=operator" size="lg"><Briefcase className="size-5" />{t('trips:home.organiserBanner.listCta')}</Button>
              <Button to="/partners" size="lg" variant="secondary">{t('trips:home.organiserBanner.howCta')}</Button>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
