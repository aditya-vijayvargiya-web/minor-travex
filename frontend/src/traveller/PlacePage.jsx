import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Compass, Landmark, MapPin, MapPinOff } from 'lucide-react';
import { Button, SafeImage } from '../components/ui';
import DestinationWeatherCard from '../components/DestinationWeatherCard';
import RoutePriceComparison from '../components/RoutePriceComparison';
import PlannerExploreTab from '../components/planner/PlannerExploreTab';
import { explorePlace } from '../lib/planner';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { getPlace } from '../lib/catalog';
import { usePaths } from '../design/context';
import { TripCard, DestinationCard } from '../design/Cards';
import { GuideLabel, ErrorState, EmptyState, Bone, GridSkeleton } from '../design/Feedback';
import { PlaceArt } from '../scenes';
import { useSceneMotion } from '../motion/useSceneMotion';
import { EXPERIENCE_LABEL } from '../design/labels';

function TripRail({ id, title, trips, empty }) {
  return (
    <section aria-labelledby={id} className="mt-12">
      <h2 id={id} className="text-2xl font-extrabold">{title}</h2>
      {trips.length
        ? <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{trips.map((t) => <TripCard key={t._id || t.slug} trip={t} />)}</div>
        : <p className="mt-3 rounded-2xl bg-white p-4 text-sm font-semibold text-subtle ring-1 ring-line">{empty}</p>}
    </section>
  );
}

export default function PlacePage() {
  const { t } = useTranslation(['explore', 'trips', 'common']);
  const paths = usePaths();
  const { slug } = useParams();
  const { data: p, error, loading, reload } = useAsync(() => getPlace(slug), [slug]);
  const [dynState, setDynState] = useState({ slug: '', data: null });
  const [dynCategory, setDynCategory] = useState('all');
  const dynLoading = Boolean(error?.status === 404 && slug && dynState.slug !== slug);
  const dynExplore = dynState.slug === slug ? dynState.data : null;

  useEffect(() => {
    if (!error || error.status !== 404 || !slug) return undefined;
    let active = true;
    explorePlace({ q: decodeURIComponent(slug).replace(/-/g, ' ') })
      .then((res) => { if (active) setDynState({ slug, data: res }); })
      .catch(() => { if (active) setDynState({ slug, data: null }); });
    return () => { active = false; };
  }, [error, slug]);

  usePageTitle(p?.name || dynExplore?.location?.name || (error ? (error.status === 404 ? t('common:states.notFoundTitle') : t('common:states.errorTitle')) : undefined));
  const sceneRef = useRef(null);
  useSceneMotion(sceneRef, [p?.slug]);

  if (loading || dynLoading) {
    return (
      <div className="mx-auto w-full px-4 pt-10 sm:px-6 lg:px-10 xl:px-14" role="status" aria-busy="true">
        <span className="sr-only">{t('common:loading')}</span>
        <Bone className="aspect-[16/7] w-full rounded-[32px]" /><Bone className="mt-6 h-10 w-1/2" /><Bone className="mt-3 h-5 w-3/4" />
        <div className="mt-10"><GridSkeleton count={3} /></div>
      </div>
    );
  }
  if (error) {
    if (error.status === 404 && dynExplore?.found) {
      const destName = dynExplore.location.name;
      return (
        <div className="mx-auto w-full space-y-8 px-4 py-10 sm:px-6 lg:px-10 xl:px-14">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <nav aria-label={t('common:nav.breadcrumb')} className="text-sm font-semibold text-subtle">
              <Link to={paths.india()} className="hover:text-ink">{t('explore:indiaPage.eyebrow')}</Link><span className="mx-2">/</span>
              <span className="text-ink">{destName}</span>
            </nav>
            <Button to={`/plan?to=${encodeURIComponent(destName)}`}><Compass className="size-4" />{t('explore:placePage.planCustom', { place: destName })}</Button>
          </div>
          <PlannerExploreTab
            explore={dynExplore}
            isFavourite={false}
            onToggleFavourite={() => { }}
            categoryFilter={dynCategory}
            onFilterCategory={(cat) => {
              setDynCategory(cat);
              explorePlace({ q: destName, lat: dynExplore.location.lat, lng: dynExplore.location.lng, category: cat })
                .then((res) => setDynState({ slug, data: res }))
                .catch(() => { });
            }}
          />
          <RoutePriceComparison to={destName} />
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-3xl px-4 pt-16">
        {error.status === 404
          ? <EmptyState icon={MapPinOff} title={t('common:states.notFoundTitle')} action={<Button to="/plan">{t('common:nav.tripPlanner')}</Button>}>{t('common:states.notFoundCopy')}</EmptyState>
          : <ErrorState error={error} onRetry={reload} />}
      </div>
    );
  }

  if (!p) {
    return (
      <div className="mx-auto max-w-3xl px-4 pt-16">
        <EmptyState icon={MapPinOff} title={t('common:states.notFoundTitle')} action={<Button to="/plan">{t('common:nav.tripPlanner')}</Button>}>{t('common:states.notFoundCopy')}</EmptyState>
      </div>
    );
  }

  const pal = p.theme?.palette || p.landscapes?.[0]?.palette || { primary: '#E07B4F', secondary: '#FBE3D2', ink: '#2B2320' };
  const tripCount = p.relatedPackages.to.length + p.relatedPackages.from.length;
  const heroFallback = <PlaceArt place={p} palette={pal} className="size-full [&>svg]:size-full" label={p.featured ? p.name : undefined} />;
  return (
    <div>
      <section style={{ background: pal.secondary }} className="pb-12 pt-8">
        <div ref={sceneRef} className="mx-auto w-full px-4 sm:px-6 lg:px-10 xl:px-14">
          <nav aria-label={t('common:nav.breadcrumb')} className="mb-4 text-sm font-semibold" style={{ color: pal.ink }}>
            <Link to={paths.india()} className="underline-offset-2 hover:underline">{t('explore:indiaPage.eyebrow')}</Link><span className="mx-2 opacity-50">/</span>
            {p.kind === 'city' && p.featured ? <Link to={paths.cities} className="underline-offset-2 hover:underline">{t('explore:indiaPage.citiesEyebrow')}</Link> : <span>{p.state}</span>}
            <span className="mx-2 opacity-50">/</span><span aria-current="page">{p.name}</span>
          </nav>
          <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr] lg:items-end">
            <div className="min-w-0 space-y-2">
              <div data-scene className="relative aspect-[16/10] overflow-hidden rounded-[32px] ring-1 ring-black/5 [&_svg]:size-full">
                {p.imageUrl ? (
                  <SafeImage
                    src={p.imageUrl}
                    alt={p.imageMeta?.alt || `${p.name}, ${p.state}`}
                    eager
                    sizes="(min-width:1024px) 55vw, 95vw"
                    fallback={heroFallback}
                    className="size-full"
                  />
                ) : heroFallback}
              </div>
              {p.imageMeta?.credit && (
                <p className="flex flex-wrap items-center gap-2 px-1 text-xs font-semibold opacity-80" style={{ color: pal.ink }}>
                  <span>{p.imageMeta.alt || p.name} · Photo: {p.imageMeta.credit} ({p.imageMeta.licence || 'CC BY-SA'})</span>
                  {p.imageMeta.sourceUrl && (
                    <a href={p.imageMeta.sourceUrl} target="_blank" rel="noreferrer noopener" className="underline hover:opacity-100">{t('explore:indiaExplorer.sourceLink')}</a>
                  )}
                </p>
              )}
              {p.gallery?.length > 1 && (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {p.gallery.slice(1, 4).map((g) => (
                    <div key={g.url} className="relative aspect-[16/10] overflow-hidden rounded-2xl ring-1 ring-black/5">
                      <SafeImage src={g.url} alt={g.alt || `${p.name} attraction`} sizes="(min-width:1024px) 18vw, 30vw" className="size-full" />
                      {g.credit && (
                        <span className="pointer-events-none absolute bottom-1.5 left-1.5 max-w-[90%] truncate rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white">
                          {g.credit}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="min-w-0" style={{ color: pal.ink }}>
              {p.intro && <GuideLabel inherit />}
              <h1 className="mt-2 break-words text-3xl font-extrabold leading-tight sm:text-5xl lg:text-6xl">{p.name}</h1>
              <p className="mt-2 font-bold opacity-80">{p.kind === 'city' ? t('explore:placePage.cityType') : t('explore:placePage.destinationType')} · {p.state}{p.theme?.name ? ` · ${p.theme.name}` : ''}</p>
              {p.intro ? <p className="mt-4 text-[17px] leading-relaxed">{p.intro}</p> : <p className="mt-4 text-[15px] opacity-80">{t('common:states.noData')}</p>}
              {(p.landscapes.length > 0 || p.experiences.length > 0) && (
                <p className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] font-bold">
                  {p.landscapes.map((l) => <Link key={l.slug} to={paths.india(`#${l.slug}`)} className="inline-flex min-h-8 items-center gap-1.5 underline decoration-2 underline-offset-4 hover:opacity-80" style={{ textDecorationColor: l.palette.primary }}><span className="size-2.5 rounded-full" style={{ background: l.palette.primary }} aria-hidden />{t(`common:landscapes.${l.slug}`, { defaultValue: l.name })}</Link>)}
                  {p.experiences.length > 0 && <span className="opacity-80">{p.experiences.map((e) => t(`common:experiences.${e}`, { defaultValue: EXPERIENCE_LABEL[e] })).join(' · ')}</span>}
                </p>
              )}
              <div className="mt-6 flex flex-wrap gap-3">
                <Button href="#trips">{tripCount ? t('explore:placePage.relatedTrips', { place: p.name }) : t('common:nav.trips')}<ArrowRight className="size-4" /></Button>
                <Button variant="secondary" to={`/plan?to=${encodeURIComponent(p.name)}`}><Compass className="size-4" />{t('explore:placePage.planCustom', { place: p.name })}</Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto w-full px-4 sm:px-6 lg:px-10 xl:px-14">
        {(p.landmarks.length > 0 || p.highlights.length > 0) && (
          <div className="mt-12 grid gap-10 lg:grid-cols-[1.4fr_1fr]">
            {p.landmarks.length > 0 && (
              <section aria-labelledby="lm" className="min-w-0">
                <h2 id="lm" className="text-2xl font-extrabold">{t('explore:placePage.landmarks')}</h2>
                <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                  {p.landmarks.map((m) => {
                    const lmUrl = m.imageUrl || (m.asset?.status === 'available' ? m.asset.url : '');
                    const lmCredit = m.imageMeta?.credit || m.asset?.credit || '';
                    const lmAlt = m.imageMeta?.alt || m.asset?.alt || `${m.name}, ${p.name}`;
                    const iconFallback = <span className="grid size-14 shrink-0 place-items-center rounded-xl text-white" style={{ background: pal.primary }}><Landmark className="size-5" aria-hidden /></span>;
                    return (
                      <li key={m.slug} className="flex min-w-0 gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-line">
                        {lmUrl ? (
                          <div className="size-16 shrink-0 overflow-hidden rounded-xl bg-sand">
                            <SafeImage src={lmUrl} alt={lmAlt} sizes="64px" fallback={iconFallback} className="size-full" />
                          </div>
                        ) : iconFallback}
                        <span className="min-w-0 flex-1">
                          <span className="block font-extrabold">{m.name}</span>
                          <span className="mt-0.5 block text-sm text-subtle">{m.description}</span>
                          {lmCredit && <span className="mt-1 block truncate text-[11px] font-semibold text-subtle">Photo: {lmCredit}</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {p.highlights.length > 0 && (
              <section aria-labelledby="hl" className="min-w-0">
                <h2 id="hl" className="text-2xl font-extrabold">{t('explore:placePage.experiences')}</h2>
                <ul className="mt-4 space-y-2">{p.highlights.map((h) => <li key={h} className="flex items-center gap-2 rounded-2xl bg-sand px-4 py-3 font-bold"><span className="size-2 shrink-0 rounded-full" style={{ background: pal.primary }} aria-hidden /><span className="min-w-0">{h}</span></li>)}</ul>
              </section>
            )}
          </div>
        )}

        {p.nearby.length > 0 && (
          <section aria-labelledby="nb" className="mt-12">
            <h2 id="nb" className="text-2xl font-extrabold">{p.name} — {t('common:nav.exploreIndia')}</h2>
            <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{p.nearby.map((n) => <li key={n.slug} className="min-w-0"><DestinationCard place={n} size="sm" /></li>)}</ul>
          </section>
        )}

        {p.kind !== 'city' && (
          <div className="mt-12 space-y-6">
            <DestinationWeatherCard place={p.name} />
            <RoutePriceComparison to={p.name} />
          </div>
        )}

        <div id="trips" className="scroll-mt-20">
          <TripRail id="to" title={t('explore:placePage.relatedTrips', { place: p.name })} trips={p.relatedPackages.to} empty={t('explore:placePage.noRelatedTrips', { place: p.name })} />
          {p.kind === 'city' && <TripRail id="from" title={`${t('common:from')} ${p.name}`} trips={p.relatedPackages.from} empty={t('explore:placePage.noRelatedTrips', { place: p.name })} />}
          {p.relatedPackages.nearby.length > 0 && <TripRail id="near" title={t('common:nav.trips')} trips={p.relatedPackages.nearby} />}
          <Button variant="secondary" className="mt-8" to={paths.trips(`?place=${p.slug}`)}><MapPin className="size-4" />{t('trips:home.featured.allTrips')} ({p.name})</Button>
        </div>
      </div>
    </div>
  );
}
