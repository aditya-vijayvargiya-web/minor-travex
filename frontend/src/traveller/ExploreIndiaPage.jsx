import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowRight, Compass, Landmark, MapPin } from 'lucide-react';
import { Button, SafeImage, cx } from '../components/ui';
import LocationAutocomplete from '../components/LocationAutocomplete';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { getLandscapes, getLandscape, getCities, getPlace, listTrips } from '../lib/catalog';
import { discoverDestinations } from '../lib/discover';
import { TripCard, DestinationCard } from '../design/Cards';
import { GuideLabel, ErrorState, Bone, GridSkeleton } from '../design/Feedback';
import { usePaths } from '../design/context';
import { LANDSCAPE_SCENES, CITY_SCENES, LandscapeArt, PlaceArt } from '../scenes';
import { useSceneMotion, useReveal, refreshScroll } from '../motion/useSceneMotion';

const FEATURED = ['jaipur', 'varanasi', 'delhi', 'mumbai'];

async function loadExplore() {
  const [landscapes, cities, soon] = await Promise.all([getLandscapes(), getCities(), listTrips({ available: true, limit: 3 })]);
  const [chapters, stories] = await Promise.all([
    Promise.all(landscapes.map((l) => getLandscape(l.slug))),
    Promise.all(FEATURED.map((s) => getPlace(s))),
  ]);
  return { landscapes, chapters, cities, stories, soon: soon.items };
}

function LandscapeChapter({ landscape, index, total }) {
  const { t } = useTranslation(['explore', 'trips', 'common']);
  const paths = usePaths();
  const Scene = LANDSCAPE_SCENES[landscape.slug];
  const trips = landscape.trips.slice(0, 2);
  const landName = t(`common:landscapes.${landscape.slug}`, { defaultValue: landscape.name });
  const sceneFallback = Scene ? <Scene /> : <LandscapeArt slug={landscape.slug} className="size-full [&>svg]:size-full" />;
  const extraGallery = (landscape.gallery || []).filter((g) => g?.url && g.url !== landscape.imageUrl);
  const bannerMeta = extraGallery[0] || landscape.imageMeta;
  const bannerUrl = bannerMeta?.url || landscape.imageUrl;
  const galleryExtras = extraGallery.length > 1 ? extraGallery.slice(1, 4) : [];
  return (
    <section id={landscape.slug} aria-labelledby={`${landscape.slug}-h`} className="scroll-mt-24">
      <div className="mx-auto w-full px-4 sm:px-6 lg:px-10 xl:px-14">
        <div data-scene className="relative h-[240px] overflow-hidden rounded-[32px] sm:h-[320px] lg:h-[380px] [&_svg]:size-full" style={{ background: landscape.palette.secondary }}>
          {bannerUrl ? (
            <SafeImage
              src={bannerUrl}
              alt={bannerMeta?.alt || `${landName} landscape photograph`}
              sizes="(min-width:1024px) 92vw, 96vw"
              fallback={sceneFallback}
              className="size-full"
            />
          ) : sceneFallback}
          <span className="absolute left-4 top-4 rounded-full bg-white/90 px-3 py-1 text-xs font-extrabold text-ink backdrop-blur">{index + 1} / {total}</span>
          {bannerUrl && (bannerMeta?.alt || bannerMeta?.credit) && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-2 bg-gradient-to-t from-black/70 via-black/25 to-transparent p-4 pt-12 text-white">
              {bannerMeta?.alt && <span className="text-xs font-bold sm:text-sm">{bannerMeta.alt}</span>}
              {bannerMeta?.credit && <span className="rounded-full bg-black/45 px-2.5 py-0.5 text-[11px] font-semibold text-white/90">Photo: {bannerMeta.credit}</span>}
            </div>
          )}
        </div>
        {galleryExtras.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {galleryExtras.map((g) => (
              <div key={g.url} className="group relative aspect-[16/10] overflow-hidden rounded-2xl bg-sand ring-1 ring-black/5">
                <SafeImage src={g.url} alt={g.alt || `${landName} photograph`} sizes="(min-width:1024px) 28vw, 46vw" className="size-full transition duration-500 group-hover:scale-[1.03]" />
                {(g.credit || g.alt) && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-2.5 pt-6 text-white">
                    {g.alt && <p className="truncate text-[11px] font-bold">{g.alt}</p>}
                    {g.credit && <p className="truncate text-[10px] text-white/85">Photo: {g.credit}</p>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <div className={cx('mt-5 grid gap-5 sm:mt-6 lg:grid-cols-[1fr_1.15fr] lg:gap-8', index % 2 && 'lg:[&>*:first-child]:order-2')}>
          <div className="min-w-0 rounded-[28px] bg-white p-5 ring-1 ring-line sm:p-8">
            <GuideLabel />
            <h2 id={`${landscape.slug}-h`} className="mt-2 text-3xl font-extrabold leading-tight sm:text-[40px]" style={{ color: landscape.palette.ink }}>{landName}</h2>
            <p className="mt-1 flex items-center gap-2 text-[15px] font-bold text-ink/75"><span className="size-2.5 shrink-0 rounded-full" style={{ background: landscape.palette.primary }} aria-hidden />{landscape.tagline}</p>
            <p className="mt-4 text-[16px] leading-relaxed text-ink/85">{landscape.intro}</p>
            <ul className="mt-5 flex flex-wrap gap-x-4 gap-y-1.5" aria-label={landName}>
              {landscape.places.slice(0, 8).map((p) => (
                <li key={p.slug}><Link to={paths.place(p.slug)} className="inline-flex min-h-9 items-center gap-1 text-[14px] font-bold underline decoration-line decoration-2 underline-offset-4 hover:text-brand-ink hover:decoration-brand"><MapPin className="size-3.5 shrink-0 text-brand" aria-hidden />{p.name}</Link></li>
              ))}
            </ul>
            <Button variant="dark" className="mt-6" to={paths.trips(`?landscape=${landscape.slug}`)}>
              {t('trips:home.featured.allTrips')} ({landscape.trips.length})<ArrowRight className="size-4" />
            </Button>
          </div>
          <div data-reveal-group className="grid min-w-0 content-end gap-4 sm:grid-cols-2">
            {trips.length ? trips.map((tr) => <div key={tr._id} data-reveal className="min-w-0"><TripCard trip={tr} /></div>) : (
              <p data-reveal className="self-end rounded-[24px] bg-white/80 p-5 text-sm font-semibold text-subtle ring-1 ring-line sm:col-span-2">{t('trips:home.featured.emptyTitle')}</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function CityStory({ city }) {
  const { t } = useTranslation(['explore', 'trips', 'common']);
  const paths = usePaths();
  const Scene = CITY_SCENES[city.slug];
  const pal = city.theme.palette;
  const trips = [...city.relatedPackages.to, ...city.relatedPackages.from, ...city.relatedPackages.nearby]
    .filter((tr, i, a) => a.findIndex((x) => x.slug === tr.slug) === i).slice(0, 3);
  const sceneFallback = Scene
    ? <Scene title={`${city.name}: ${city.landmarks.slice(0, 3).map((m) => m.name).join(', ')}`} />
    : <PlaceArt place={city} className="size-full [&>svg]:size-full" />;
  const nonHeroGallery = (city.gallery || []).filter((g) => g?.url && g.url !== city.imageUrl);
  const storyHeroMeta = nonHeroGallery[0] || city.imageMeta;
  const storyHeroUrl = storyHeroMeta?.url || city.imageUrl;
  const storyGallery = nonHeroGallery.filter((g) => g.url !== storyHeroUrl).slice(0, 3);
  return (
    <section id={`city-${city.slug}`} aria-labelledby={`city-${city.slug}-h`} className="scroll-mt-16 py-16 sm:py-24" style={{ background: pal.secondary }}>
      <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:gap-12 lg:px-10 xl:px-14">
        <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
          <div data-scene data-handoff={city.slug === 'delhi' ? `#city-${city.slug}-trips` : undefined} className="aspect-[4/3] overflow-hidden rounded-[32px] shadow-lift ring-1 ring-black/5 sm:aspect-[16/11] [&_svg]:size-full">
            {storyHeroUrl ? (
              <SafeImage
                src={storyHeroUrl}
                alt={storyHeroMeta?.alt || `${city.name}, ${city.state}`}
                sizes="(min-width:1024px) 48vw, 95vw"
                fallback={sceneFallback}
                className="size-full"
              />
            ) : sceneFallback}
          </div>
          {storyHeroUrl && storyHeroMeta?.credit ? (
            <p className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold" style={{ color: pal.ink }}>
              <span>{storyHeroMeta.alt || city.name} · Photo: {storyHeroMeta.credit} ({storyHeroMeta.licence || 'CC BY-SA'})</span>
              {storyHeroMeta.sourceUrl && (
                <a href={storyHeroMeta.sourceUrl} target="_blank" rel="noreferrer noopener" className="underline hover:opacity-80">{t('explore:indiaExplorer.sourceLink')}</a>
              )}
            </p>
          ) : (
            <p className="mt-3 text-xs font-semibold" style={{ color: pal.ink }}>{t('explore:indiaPage.originalIllustration', { theme: city.theme.name })}</p>
          )}
          {storyGallery.length > 0 && (
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {storyGallery.map((g) => (
                <div key={g.url} className="relative aspect-[16/10] overflow-hidden rounded-2xl bg-sand ring-1 ring-black/5">
                  <SafeImage src={g.url} alt={g.alt || `${city.name} photograph`} sizes="(min-width:1024px) 16vw, 45vw" className="size-full" />
                  {g.credit && (
                    <span title={g.alt || city.name} className="pointer-events-none absolute bottom-1.5 left-1.5 max-w-[90%] truncate rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white">
                      {g.credit}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="min-w-0" style={{ color: pal.ink }}>
          <GuideLabel inherit />
          <h2 id={`city-${city.slug}-h`} className="mt-2 text-3xl font-extrabold leading-none sm:text-6xl">{city.name}</h2>
          <p className="mt-2 text-[15px] font-bold opacity-80">{city.state} · {city.theme.name}</p>
          <p className="mt-5 text-[17px] leading-relaxed">{city.intro}</p>
          <div data-reveal-group className="mt-8">
            <h3 className="text-xs font-extrabold uppercase tracking-[0.16em] opacity-80">{t('explore:placePage.landmarks')}</h3>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {city.landmarks.map((m) => {
                const lmUrl = m.imageUrl || (m.asset?.status === 'available' ? m.asset.url : '');
                const lmCredit = m.imageMeta?.credit || m.asset?.credit || '';
                const lmAlt = m.imageMeta?.alt || m.asset?.alt || `${m.name}, ${city.name}`;
                const iconFallback = <span className="grid size-12 shrink-0 place-items-center rounded-xl text-white" style={{ background: pal.primary }}><Landmark className="size-4" aria-hidden /></span>;
                return (
                  <li key={m.slug} data-reveal className="flex min-w-0 gap-3 rounded-2xl bg-white/80 p-3 text-ink">
                    {lmUrl ? (
                      <div className="size-14 shrink-0 overflow-hidden rounded-xl bg-sand">
                        <SafeImage src={lmUrl} alt={lmAlt} sizes="56px" fallback={iconFallback} className="size-full" />
                      </div>
                    ) : iconFallback}
                    <span className="min-w-0 flex-1">
                      <span className="block font-extrabold leading-snug">{m.name}</span>
                      <span className="mt-0.5 block text-[13px] leading-snug text-subtle">{m.description}</span>
                      {lmCredit && <span className="mt-1 block truncate text-[10px] font-semibold text-subtle">Photo: {lmCredit}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
          <div data-reveal-group className="mt-8">
            <h3 className="text-xs font-extrabold uppercase tracking-[0.16em] opacity-80">{city.name}</h3>
            <ul className="mt-3 flex flex-wrap gap-2">
              {city.nearby.map((n) => (
                <li key={n.slug} data-reveal><Link to={paths.place(n.slug)} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-extrabold text-ink ring-1 ring-black/5 hover:ring-brand"><MapPin className="size-3.5" style={{ color: pal.primary }} aria-hidden />{n.name}</Link></li>
              ))}
            </ul>
          </div>
          <div id={`city-${city.slug}-trips`} data-reveal-group className="mt-10">
            <h3 className="text-xs font-extrabold uppercase tracking-[0.16em] opacity-80">{t('common:nav.trips')}</h3>
            {trips.length
              ? <div className="mt-3 grid gap-4 sm:grid-cols-2">{trips.map((tr) => <div key={tr._id} data-reveal className="min-w-0"><TripCard trip={tr} /></div>)}</div>
              : <p data-reveal className="mt-3 rounded-2xl bg-white/80 p-4 text-sm font-semibold text-ink">{t('explore:placePage.noRelatedTrips', { place: city.name })}</p>}
            <Button className="mt-6" to={paths.trips(`?place=${city.slug}`)}>{t('explore:placePage.relatedTrips', { place: city.name })}<ArrowRight className="size-4" /></Button>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function ExploreIndiaPage() {
  const { t } = useTranslation(['explore', 'trips', 'common']);
  usePageTitle(t('explore:indiaPage.pageTitle'));
  const paths = usePaths();
  const navigate = useNavigate();
  const root = useRef(null);
  const { hash } = useLocation();
  const [destQuery, setDestQuery] = useState('');
  const [destObj, setDestObj] = useState(null);
  const [expQ, setExpQ] = useState('');
  const [debouncedExpQ, setDebouncedExpQ] = useState('');
  const [expType, setExpType] = useState('all');
  const [expBudget, setExpBudget] = useState('');
  const [expSeason, setExpSeason] = useState('all');

  useEffect(() => {
    const id = setTimeout(() => setDebouncedExpQ(expQ), 250);
    return () => clearTimeout(id);
  }, [expQ]);

  const { data, error, loading, reload } = useAsync(loadExplore, []);
  const { data: catalogDests } = useAsync(
    ({ signal } = {}) => discoverDestinations(
      { q: debouncedExpQ.trim(), type: expType, budget: expBudget, season: expSeason, limit: 16 },
      { signal },
    ),
    [debouncedExpQ, expType, expBudget, expSeason],
  );

  const openDynamicPlace = (e) => {
    e.preventDefault();
    const target = destObj?.slug || destQuery.trim();
    if (target.length < 2) return;
    if (destObj?.slug) {
      navigate(paths.place(destObj.slug));
    } else {
      navigate(`/plan?to=${encodeURIComponent(destQuery.trim())}&tab=explore`);
    }
  };
  useSceneMotion(root, [data]);
  useReveal(root, [data]);
  useEffect(() => {
    if (!data || !hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (el) requestAnimationFrame(() => { el.scrollIntoView({ block: 'start' }); refreshScroll(); });
  }, [data, hash]);

  return (
    <div ref={root}>
      <header className="mx-auto grid max-w-7xl items-end gap-10 px-4 pb-10 pt-12 sm:px-6 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:px-10 xl:px-14">
        <div className="min-w-0">
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('explore:indiaPage.eyebrow')}</p>
          <h1 className="mt-2 max-w-3xl text-3xl font-extrabold leading-[1.06] tracking-[-0.03em] sm:text-5xl lg:text-[56px]">{t('explore:indiaPage.title')}</h1>
          <p className="mt-4 max-w-2xl text-[17px] text-subtle">{t('explore:indiaPage.subtitle')}</p>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button href="#all-trips" variant="dark"><ArrowDown className="size-4" />{t('common:nav.trips')}</Button>
            <Button to={paths.trips()} variant="secondary">{t('trips:home.featured.allTrips')}</Button>
            <Button to="/plan" variant="soft"><Compass className="size-4" />{t('common:nav.tripPlanner')}</Button>
          </div>
          <form onSubmit={openDynamicPlace} className="mt-5 flex max-w-xl flex-wrap items-end gap-2 rounded-2xl border border-line bg-white p-3 shadow-soft">
            <LocationAutocomplete
              className="w-full min-w-0 sm:min-w-[210px] sm:flex-1"
              label={t('explore:indiaPage.searchLabel')}
              value={destQuery}
              onChange={(v) => { setDestQuery(v); setDestObj(null); }}
              onSelect={(loc) => {
                setDestQuery(loc.name);
                setDestObj(loc);
                if (loc.slug) navigate(paths.place(loc.slug));
                else navigate(`/plan?to=${encodeURIComponent(loc.name)}&tab=explore`);
              }}
              placeholder={t('explore:indiaPage.searchPlaceholder')}
            />
            <Button type="submit" size="md" className="w-full sm:w-auto">{t('explore:indiaPage.explorePlace')}</Button>
          </form>
          {data && (
            <nav aria-label={t('explore:indiaPage.chaptersLabel')} className="mt-8 lg:hidden">
              <ul className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
                {data.landscapes.map((l) => <li key={l.slug} className="shrink-0"><a href={`#${l.slug}`} className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-bold ring-1 ring-line hover:ring-brand"><span className="size-2.5 rounded-full" style={{ background: l.palette.primary }} aria-hidden />{t(`common:landscapes.${l.slug}`, { defaultValue: l.name })}</a></li>)}
              </ul>
            </nav>
          )}
        </div>
        {data && (
          <nav aria-label={t('explore:indiaPage.chaptersLabel')} className="hidden lg:block">
            <ul className="grid grid-cols-3 gap-3">
              {data.landscapes.map((l, i) => (
                <li key={l.slug}>
                  <a href={`#${l.slug}`} className="group block">
                    <div className="aspect-[4/3] overflow-hidden rounded-2xl ring-1 ring-black/5 transition group-hover:-translate-y-0.5 group-hover:shadow-lift motion-reduce:group-hover:translate-y-0 [&_svg]:size-full">
                      {l.imageUrl ? (
                        <SafeImage
                          src={l.imageUrl}
                          alt={l.imageMeta?.alt || l.name}
                          sizes="160px"
                          fallback={<LandscapeArt slug={l.slug} className="size-full [&>svg]:size-full" />}
                          className="size-full"
                        />
                      ) : (
                        <LandscapeArt slug={l.slug} className="size-full [&>svg]:size-full" />
                      )}
                    </div>
                    <span className="mt-2 block text-[13px] font-extrabold"><span className="text-subtle">{i + 1}.</span> {t(`common:landscapes.${l.slug}`, { defaultValue: l.name })}</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>

      {/* Dynamic Dataset-Powered Pan-India Destination Explorer */}
      <section className="mx-auto mb-16 max-w-7xl px-4 sm:px-6 lg:px-10 xl:px-14" data-testid="dynamic-india-explorer">
        <div className="rounded-[28px] border border-line bg-white p-5 sm:p-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('explore:indiaExplorer.eyebrow')}</p>
              <h2 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">{t('explore:indiaExplorer.title')}</h2>
            </div>
            <div className="grid w-full grid-cols-1 gap-2 sm:flex sm:flex-wrap lg:w-auto">
              <input
                type="search"
                aria-label={t('explore:indiaExplorer.keywordAria')}
                value={expQ}
                onChange={(e) => setExpQ(e.target.value)}
                placeholder={t('explore:indiaExplorer.keywordPlaceholder')}
                className="h-10 w-full min-w-0 rounded-full border border-line bg-ivory px-3.5 text-base font-bold text-ink placeholder:text-subtle/70 focus:border-brand focus:bg-white focus:outline-none sm:h-9 sm:w-52 sm:text-xs"
              />
              <select aria-label={t('explore:indiaExplorer.typeAria')} value={expType} onChange={(e) => setExpType(e.target.value)} className="h-10 w-full min-w-0 rounded-full border border-line bg-ivory px-3 text-base font-bold text-ink sm:h-9 sm:w-auto sm:text-xs">
                <option value="all">{t('explore:indiaExplorer.allTypes')}</option>
                <option value="mountain">{t('explore:indiaExplorer.types.mountain')}</option>
                <option value="coastal">{t('explore:indiaExplorer.types.coastal')}</option>
                <option value="heritage">{t('explore:indiaExplorer.types.heritage')}</option>
                <option value="spiritual">{t('explore:indiaExplorer.types.spiritual')}</option>
                <option value="wildlife">{t('explore:indiaExplorer.types.wildlife')}</option>
                <option value="adventure">{t('explore:indiaExplorer.types.adventure')}</option>
                <option value="desert">{t('explore:indiaExplorer.types.desert')}</option>
                <option value="lakes">{t('explore:indiaExplorer.types.lakes')}</option>
              </select>
              <select aria-label={t('explore:indiaExplorer.budgetAria')} value={expBudget} onChange={(e) => setExpBudget(e.target.value)} className="h-10 w-full min-w-0 rounded-full border border-line bg-ivory px-3 text-base font-bold text-ink sm:h-9 sm:w-auto sm:text-xs">
                <option value="">{t('explore:indiaExplorer.allBudgets')}</option>
                <option value="budget">{t('explore:indiaExplorer.budgets.budget')}</option>
                <option value="mid-range">{t('explore:indiaExplorer.budgets.mid-range')}</option>
                <option value="luxury">{t('explore:indiaExplorer.budgets.luxury')}</option>
              </select>
              <select aria-label={t('explore:indiaExplorer.seasonAria')} value={expSeason} onChange={(e) => setExpSeason(e.target.value)} className="h-10 w-full min-w-0 rounded-full border border-line bg-ivory px-3 text-base font-bold text-ink sm:h-9 sm:w-auto sm:text-xs">
                <option value="all">{t('explore:indiaExplorer.anySeason')}</option>
                <option value="winter">{t('explore:indiaExplorer.seasons.winter')}</option>
                <option value="spring">{t('explore:indiaExplorer.seasons.spring')}</option>
                <option value="summer">{t('explore:indiaExplorer.seasons.summer')}</option>
                <option value="monsoon">{t('explore:indiaExplorer.seasons.monsoon')}</option>
                <option value="autumn">{t('explore:indiaExplorer.seasons.autumn')}</option>
              </select>
            </div>
          </div>

          {catalogDests?.length ? (
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {catalogDests.slice(0, 12).map((d) => (
                <Link
                  key={d.slug}
                  to={`/plan?to=${encodeURIComponent(d.name)}&tab=explore`}
                  className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-ivory/60 transition hover:border-brand hover:bg-white"
                >
                  {d.imageUrl ? (
                    <div className="relative aspect-[16/10] w-full overflow-hidden bg-sand">
                      <SafeImage
                        src={d.imageUrl}
                        alt={d.imageMeta?.caption || `${d.name}, ${d.state}`}
                        sizes="(min-width:1024px) 22vw, (min-width:640px) 45vw, 92vw"
                        fallback={(
                          <div className="grid size-full place-items-center bg-gradient-to-br from-peach via-sand to-ivory p-3 text-center">
                            <span className="inline-flex items-center gap-1 rounded-full bg-white/85 px-3 py-1 text-xs font-extrabold text-ink">
                              <MapPin className="size-3.5 text-brand" aria-hidden />{d.name}
                            </span>
                          </div>
                        )}
                        className="size-full transition duration-500 group-hover:scale-[1.03]"
                      />
                      {d.imageMeta?.credit && (
                        <span className="pointer-events-none absolute bottom-1.5 right-2 max-w-[85%] truncate rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white">
                          {d.imageMeta.credit}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="grid aspect-[16/10] w-full place-items-center bg-gradient-to-br from-peach via-sand to-ivory p-3 text-center">
                      <span className="inline-flex items-center gap-1 rounded-full bg-white/85 px-3 py-1 text-xs font-extrabold text-ink">
                        <MapPin className="size-3.5 text-brand" aria-hidden />{d.name}
                      </span>
                    </div>
                  )}
                  <div className="flex min-w-0 flex-1 flex-col p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-[11px] font-extrabold uppercase tracking-wider text-subtle">{d.state}</span>
                      <span className="shrink-0 rounded-full bg-peach px-2 py-0.5 text-[10px] font-extrabold uppercase text-brand-ink">{d.budgetTier}</span>
                    </div>
                    <h3 className="mt-1 text-base font-extrabold text-ink group-hover:text-brand-ink">{d.name}</h3>
                    <p className="mt-1 line-clamp-2 text-xs text-subtle">{d.summary}</p>
                    {d.highlights?.length > 0 && (
                      <p className="mt-2 truncate text-[11px] font-semibold text-ink/80">{d.highlights.slice(0, 3).join(' · ')}</p>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-sm text-subtle">{t('explore:indiaExplorer.noMatches')}</p>
          )}
        </div>
      </section>

      {loading ? (
        <div className="mx-auto w-full space-y-6 px-4 sm:px-6 lg:px-10 xl:px-14" role="status" aria-busy="true"><span className="sr-only">{t('common:loading')}</span><Bone className="h-[220px] rounded-[32px] sm:h-[300px] lg:h-[360px]" /><Bone className="h-48 rounded-[28px]" /></div>
      ) : error ? (
        <div className="mx-auto max-w-3xl px-4"><ErrorState error={error} onRetry={reload} /></div>
      ) : (
        <>
          <div className="space-y-20 sm:space-y-28">
            {data.chapters.map((l, i) => <LandscapeChapter key={l.slug} landscape={l} index={i} total={data.chapters.length} />)}
          </div>
          <div id="cities" className="mx-auto mt-24 max-w-7xl scroll-mt-20 px-4 pb-10 sm:px-6 lg:px-10 xl:px-14">
            <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('explore:indiaPage.cityStories')}</p>
            <h2 className="mt-1 text-[32px] font-extrabold leading-tight sm:text-5xl">{t('explore:indiaPage.fourCitiesHeading')}</h2>
            <p className="mt-2 max-w-2xl text-subtle">{t('explore:indiaPage.fourCitiesDesc')}</p>
          </div>
          {data.stories.map((c) => <CityStory key={c.slug} city={c} />)}
          <section id="city-index" aria-labelledby="city-index-h" className="mx-auto mt-24 max-w-7xl scroll-mt-20 px-4 sm:px-6 lg:px-10 xl:px-14">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div><p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('explore:indiaPage.citiesEyebrow')}</p><h2 id="city-index-h" className="mt-1 text-[32px] font-extrabold sm:text-4xl">{t('explore:indiaPage.allTenCities')}</h2></div>
              <Button variant="secondary" to={paths.cities}>{t('explore:indiaPage.browseCities')}</Button>
            </div>
            <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
              {data.cities.map((c) => <li key={c.slug} className="min-w-0"><DestinationCard place={c} tripCount={c.tripCounts.to + c.tripCounts.from} /></li>)}
            </ul>
          </section>
        </>
      )}

      <section id="all-trips" aria-labelledby="all-trips-h" className="mx-auto mt-24 max-w-7xl scroll-mt-20 px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('common:nav.trips')}</p><h2 id="all-trips-h" className="mt-1 text-[32px] font-extrabold sm:text-4xl">{t('trips:home.featured.title')}</h2></div>
          <Button to={paths.trips()}>{t('trips:home.featured.allTrips')}<ArrowRight className="size-4" /></Button>
        </div>
        <div className="mt-6">
          {loading ? <GridSkeleton count={3} label={t('trips:home.featured.loading')} /> : data?.soon?.length
            ? <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{data.soon.map((tr) => <TripCard key={tr._id} trip={tr} />)}</div>
            : !error && <p className="rounded-2xl bg-white p-5 text-sm font-semibold text-subtle ring-1 ring-line">{t('trips:home.featured.emptyTitle')}</p>}
        </div>
      </section>
    </div>
  );
}
