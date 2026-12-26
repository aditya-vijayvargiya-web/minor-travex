import { memo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ArrowUpRight, BadgeCheck, CalendarDays, Heart, MapPin, Share2 } from 'lucide-react';
import { SafeImage, cx } from '../components/ui';
import { shortDate, durationLong } from '../lib/format';
import { PlaceArt, LandscapeArt } from '../scenes';
import { PriceLabel, AvailabilityBadge } from './Booking';
import { DataBadge } from './Feedback';
import { CompareToggle } from './Compare';
import { usePaths, useSaved } from './context';
import { prefetchTrip } from '../lib/catalog';

/* Save toggle: shown only where saving is supported (live app). */
export function SaveToggle({ trip, className, onImage }) {
  const { t } = useTranslation('common');
  const saved = useSaved();
  if (!saved) return null;
  const on = saved.has(trip.slug);
  return (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); saved.toggle(trip); }}
      aria-pressed={on}
      className={cx('grid size-10 shrink-0 place-items-center rounded-full transition sm:size-9', on ? 'bg-action text-white' : onImage ? 'bg-white/90 text-ink hover:bg-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-soft', className)}
    >
      <Heart className={cx('size-4', on && 'fill-current')} aria-hidden />
      <span className="sr-only">{on ? `${t('remove')} ${trip.title}` : `${t('save')} ${trip.title}`}</span>
    </button>
  );
}

export function QuickShareButton({ trip, className, onImage }) {
  const { t } = useTranslation('common');
  const paths = usePaths();
  const handleShare = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const sharePath = paths.trip(trip.slug);
    const url = typeof window !== 'undefined' ? `${window.location.origin}${sharePath}` : sharePath;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: trip.title, text: `${trip.destination || ''} · ${trip.operator?.businessName || 'TraveX'}`, url });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      }
      toast.success(t('ui.tripLinkCopied'));
    } catch {
      toast.success(t('ui.tripLinkReady'));
    }
  };
  return (
    <button
      type="button"
      onClick={handleShare}
      data-testid={`share-trip-card-${trip.slug}`}
      className={cx('grid size-10 shrink-0 place-items-center rounded-full transition sm:size-9', onImage ? 'bg-white/90 text-ink hover:bg-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-soft', className)}
    >
      <Share2 className="size-4" aria-hidden />
      <span className="sr-only">{t('ui.shareTrip', { title: trip.title })}</span>
    </button>
  );
}

const cityNames = (trip) => (trip.places?.departureCities?.length ? trip.places.departureCities.map((c) => c.name).join(', ') : trip.startLocation);

/* TripCard: the information needed to decide is always visible: where, who runs it, from
   where and when, how long, price, and seats from the real inventory. */
function TripCardBase({ trip, className, showCompare = true, reason, caveats, difference, lowestPriceLabel = false }) {
  const { t } = useTranslation(['trips', 'common']);
  const paths = usePaths();
  const next = trip.nextDeparture;
  const firstPlace = trip.places?.destinations?.[0];
  const from = cityNames(trip);
  const warmTrip = () => { if (trip?.slug) prefetchTrip(trip.slug); };
  return (
    <article
      onMouseEnter={warmTrip}
      onFocus={warmTrip}
      className={cx('group relative flex flex-col overflow-hidden rounded-[24px] bg-white ring-1 ring-line transition duration-300 hover:-translate-y-0.5 hover:shadow-lift motion-reduce:hover:translate-y-0', className)}
    >
      <div className="relative aspect-[16/9] overflow-hidden bg-sand sm:aspect-[4/3]">
        <SafeImage
          src={trip.coverImage}
          alt={trip.coverAlt || trip.title}
          sizes="(min-width:1024px) 30vw, (min-width:640px) 45vw, 90vw"
          fallback={firstPlace
            ? <PlaceArt place={firstPlace} className="size-full [&>svg]:size-full" />
            : (
              <div className="grid size-full place-items-center bg-gradient-to-br from-peach via-sand to-ivory p-4 text-center">
                <div>
                  <MapPin className="mx-auto size-7 text-brand" aria-hidden />
                  <p className="mt-1.5 text-sm font-extrabold text-ink">{trip.destination || trip.title}</p>
                </div>
              </div>
            )}
          className="size-full transition duration-700 group-hover:scale-[1.03] motion-reduce:group-hover:scale-100"
        />
        {trip.coverMedia?.credit && (
          <span
            title={`${trip.coverMedia.attractionName || trip.destination} · ${trip.coverMedia.credit}`}
            className="pointer-events-none absolute bottom-2.5 left-3 max-w-[78%] truncate rounded-full bg-black/55 px-2.5 py-0.5 text-[10px] font-semibold text-white/95 backdrop-blur-sm"
          >
            {trip.coverMedia.attractionName || trip.destination} · {trip.coverMedia.credit}
          </span>
        )}
        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2.5 sm:p-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <DataBadge trip={trip} onImage />
            {lowestPriceLabel && (
              <span className="max-w-full rounded-full bg-success px-2.5 py-1 text-[10px] font-extrabold leading-tight text-white shadow-soft sm:text-[11px]">
                {t('common:ui.lowestPriceAvailable')}
              </span>
            )}
          </div>
          <div className="relative z-10 ml-auto flex shrink-0 items-center gap-1.5">
            <QuickShareButton trip={trip} onImage />
            <SaveToggle trip={trip} onImage />
          </div>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col p-4 sm:p-5">
        <p className="flex items-center gap-1 text-[13px] font-bold text-brand-ink"><MapPin className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{trip.destination}{trip.country && trip.country !== 'India' ? `, ${trip.country}` : ''}</span></p>
        <h3 className="mt-1 text-[17px] font-extrabold leading-snug [overflow-wrap:anywhere]">
          <Link to={paths.trip(trip.slug)} className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none group-focus-within:underline">{trip.title}</Link>
        </h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-1 text-[13px] font-medium text-subtle">
          <span className="min-w-0 break-words">{trip.operator?.businessName}</span>
          {trip.operator?.verified && <BadgeCheck className="size-4 shrink-0 text-success" aria-label={t('common:verified')} />}
        </p>
        <p className="mt-0.5 text-[13px] font-medium text-subtle">
          {durationLong(trip.durationDays, trip.durationNights)}{from && <> · {t('common:from')} {from}</>}
        </p>
        {difference && <p className="relative z-10 mt-3 rounded-2xl bg-warning-bg p-3 text-[13px] font-bold text-warning">{difference}</p>}
        {reason && (
          <div className="relative z-10 mt-3 rounded-2xl bg-peach/50 p-3 text-[13px]">
            <p className="font-extrabold text-brand-ink">{t('trips:detail.overview')}</p>
            <ul className="mt-1 space-y-1 font-semibold text-ink/85">{reason.map((r) => <li key={r}>• {r}</li>)}</ul>
          </div>
        )}
        {caveats?.length > 0 && <ul className="relative z-10 mt-2 space-y-0.5 text-[13px] text-subtle">{caveats.map((c) => <li key={c}>– {c}</li>)}</ul>}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] font-semibold">
          {next ? <span className="flex items-center gap-1"><CalendarDays className="size-3.5 shrink-0 text-brand" aria-hidden />{shortDate(next.startDate)}{trip.departureCount > 1 && <span className="font-medium text-subtle"> +{trip.departureCount - 1}</span>}</span> : null}
          <AvailabilityBadge departure={next} />
        </div>
        <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-4">
          <PriceLabel amount={trip.priceFrom} currency={trip.currency} className="min-w-0" />
          {reason
            ? <span className="text-sm font-extrabold text-brand-ink" aria-hidden>{t('trips:detail.overview')} →</span>
            : showCompare && <CompareToggle trip={trip} plain className="relative z-10 shrink-0" />}
        </div>
      </div>
    </article>
  );
}

export const TripCard = memo(TripCardBase);

/* DestinationCard: a city or destination with its colour mood. */
export function DestinationCard({ place, className, tripCount, size = 'md' }) {
  const { t } = useTranslation('trips');
  const paths = usePaths();
  const pal = place.theme?.palette;
  const fallback = <PlaceArt place={place} className="absolute inset-0 [&>svg]:size-full" />;
  return (
    <Link to={paths.place(place.slug)} className={cx('group relative block overflow-hidden rounded-[24px] ring-1 ring-black/5 transition duration-300 hover:-translate-y-0.5 hover:shadow-lift motion-reduce:hover:translate-y-0', size === 'sm' ? 'aspect-[4/5]' : 'aspect-[3/4]', className)} style={{ background: pal?.secondary }}>
      {place.imageUrl ? (
        <SafeImage
          src={place.imageUrl}
          alt={place.imageMeta?.alt || `${place.name}, ${place.state}`}
          sizes="(min-width:1024px) 24vw, 48vw"
          fallback={fallback}
          className="absolute inset-0 size-full transition duration-700 group-hover:scale-[1.04] motion-reduce:group-hover:scale-100"
        />
      ) : fallback}
      {place.imageMeta?.credit && (
        <span className="pointer-events-none absolute right-2.5 top-2.5 max-w-[70%] truncate rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm">
          {place.imageMeta.credit}
        </span>
      )}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-3 pt-10 text-white sm:p-4 sm:pt-16">
        <p className="truncate text-[10px] font-extrabold uppercase tracking-[0.14em] text-white/80 sm:text-[11px]">{place.state}</p>
        <p className="mt-0.5 flex items-center justify-between gap-1.5 text-base font-extrabold leading-tight sm:gap-2 sm:text-xl"><span className="min-w-0 break-words">{place.name}</span><ArrowUpRight className="size-4 shrink-0 opacity-70 transition group-hover:opacity-100 sm:size-5" aria-hidden /></p>
        {place.theme?.name && <p className="mt-0.5 line-clamp-1 text-xs font-semibold text-white/85 sm:text-[13px]">{place.theme.name}</p>}
        {tripCount != null && <p className="mt-1.5 inline-block max-w-full rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-bold leading-snug backdrop-blur sm:mt-2 sm:text-xs">{tripCount ? t('trips:home.organisers.activeTrips', { count: tripCount }) : t('trips:catalog.noOpenDepartures')}</p>}
      </div>
    </Link>
  );
}

/* LandscapeTile: entry point into a landscape chapter. */
export function LandscapeTile({ landscape, to, className }) {
  const { t } = useTranslation('common');
  const fallback = <LandscapeArt slug={landscape.slug} className="absolute inset-0 [&>svg]:size-full" />;
  return (
    <Link to={to} className={cx('group relative block aspect-[4/3] overflow-hidden rounded-[24px] ring-1 ring-black/5 transition duration-300 hover:-translate-y-0.5 hover:shadow-lift motion-reduce:hover:translate-y-0', className)}>
      {landscape.imageUrl ? (
        <SafeImage
          src={landscape.imageUrl}
          alt={landscape.imageMeta?.alt || landscape.name}
          sizes="(min-width:1024px) 30vw, 48vw"
          fallback={fallback}
          className="absolute inset-0 size-full transition duration-700 group-hover:scale-[1.04] motion-reduce:group-hover:scale-100"
        />
      ) : fallback}
      {landscape.imageMeta?.credit && (
        <span className="pointer-events-none absolute right-2.5 top-2.5 max-w-[70%] truncate rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm">
          {landscape.imageMeta.credit}
        </span>
      )}
      <div className="absolute inset-x-2 bottom-2 rounded-xl bg-white/90 p-2 backdrop-blur sm:inset-x-3 sm:bottom-3 sm:rounded-2xl sm:p-3">
        <p className="line-clamp-2 text-sm font-extrabold leading-snug sm:text-base">{t(`landscapes.${landscape.slug}`, { defaultValue: landscape.name })}</p>
        <p className="mt-0.5 line-clamp-1 text-[11px] font-semibold text-subtle sm:text-xs">{landscape.tagline}</p>
      </div>
    </Link>
  );
}
