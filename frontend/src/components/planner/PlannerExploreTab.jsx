import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Calendar, Compass, ExternalLink, Heart, Hospital, Hotel, Landmark, MapPin, RefreshCw, ShieldAlert, ShoppingBag, Utensils,
} from 'lucide-react';
import { convertCurrency } from '../../lib/planner';
import { money } from '../../lib/format';
import { SafeImage, Button, cx } from '../ui';
import DestinationWeatherCard from '../DestinationWeatherCard';
import DestinationSeasonCard from './DestinationSeasonCard';
import { TripCard } from '../../design/Cards';

const CATEGORY_KEYS = ['all', 'nature', 'heritage', 'religious', 'adventure', 'food', 'shopping'];

const CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'THB', 'SGD', 'JPY', 'AUD'];

export default function PlannerExploreTab({
  explore,
  isFavourite,
  onToggleFavourite,
  onFilterCategory,
  categoryFilter = 'all',
}) {
  const { t } = useTranslation(['explore', 'common']);
  const [fxAmount, setFxAmount] = useState('10000');
  const [fxTarget, setFxTarget] = useState('USD');
  const [fxResult, setFxResult] = useState(null);
  const [fxBusy, setFxBusy] = useState(false);
  const [eligibleOnly, setEligibleOnly] = useState(false);

  if (!explore?.found) return null;
  const { location, profile } = explore;
  const visibleAttractions = eligibleOnly
    ? (explore.attractions || []).filter((a) => a.eligibility?.suitableForGroup !== false)
    : (explore.attractions || []);

  const runFxConvert = async () => {
    setFxBusy(true);
    try {
      const out = await convertCurrency(Number(fxAmount) || 1000, 'INR', fxTarget);
      setFxResult(out);
    } catch {
      setFxResult({ available: false, reason: t('explore:plannerExplore.fxUnavailable') });
    } finally {
      setFxBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Overview Card */}
      <div className="grid gap-6 rounded-[22px] sm:rounded-[28px] border border-line bg-white p-4 sm:p-6 lg:grid-cols-[1.3fr_0.9fr]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-peach px-3 py-1 text-xs font-extrabold text-brand-ink">
                {explore.dataStatuses?.attractions === 'live'
                  ? t('explore:plannerExplore.livePoi')
                  : explore.dataStatuses?.attractions === 'cached'
                    ? t('explore:plannerExplore.cachedPoi')
                    : t('explore:plannerExplore.directoryFallback')}
              </span>
              {profile?.terrainTags?.map((tag) => (
                <span key={tag} className="rounded-full bg-sand px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-ink">
                  {tag.replace(/_/g, ' ')}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={onToggleFavourite}
              className={cx('inline-flex min-h-10 sm:min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-extrabold ring-1 transition', isFavourite ? 'bg-action text-white ring-action' : 'bg-white text-ink ring-line hover:border-brand')}
            >
              <Heart className={cx('size-3.5', isFavourite && 'fill-white')} aria-hidden />
              {isFavourite ? t('explore:plannerExplore.savedFavourite') : t('explore:plannerExplore.saveDestination')}
            </button>
          </div>

          <h2 className="mt-3 text-2xl font-extrabold text-ink sm:text-3xl">{location.name}</h2>
          <p className="text-sm font-bold text-subtle">{[location.state, location.country].filter(Boolean).join(', ')}</p>
          {explore.overview ? (
            <p className="mt-3 text-sm leading-relaxed text-ink/85">{explore.overview}</p>
          ) : (
            <p className="mt-3 text-sm text-subtle">{t('explore:plannerExplore.overviewUnavailable')}</p>
          )}
          {explore.wikipediaUrl && (
            <a href={explore.wikipediaUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-extrabold text-brand-ink hover:underline">
              {t('explore:plannerExplore.wikiGuide')} <ExternalLink className="size-3" aria-hidden />
            </a>
          )}
        </div>

        <div className="min-w-0 space-y-3">
          {explore.imageUrl ? (
            <div className="space-y-1.5">
              <div className="relative aspect-[16/10] overflow-hidden rounded-2xl bg-sand">
                <SafeImage
                  src={explore.imageUrl}
                  alt={explore.imageMeta?.caption || `${location.name} destination view`}
                  sizes="(min-width:1024px) 38vw, 92vw"
                  eager
                  className="size-full"
                />
                {explore.imageMeta?.attractionName && (
                  <span className="pointer-events-none absolute bottom-2 left-2.5 max-w-[90%] truncate rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-bold text-white backdrop-blur-sm">
                    {explore.imageMeta.attractionName}
                  </span>
                )}
              </div>
              {explore.imageMeta?.credit && (
                <p className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] font-semibold text-subtle">
                  <span className="truncate">{t('explore:plannerExtra.photoCredit', { credit: explore.imageMeta.credit, license: explore.imageMeta.license || 'CC BY-SA' })}</span>
                  {explore.imageMeta.sourceUrl && (
                    <a href={explore.imageMeta.sourceUrl} target="_blank" rel="noreferrer noopener" className="shrink-0 font-bold text-brand-ink hover:underline">
                      {t('explore:plannerExtra.sourceLabel')}
                    </a>
                  )}
                </p>
              )}
            </div>
          ) : (
            <div className="grid aspect-[16/10] place-items-center rounded-2xl bg-sand p-4 text-center text-xs font-semibold text-subtle">
              {t('explore:plannerExplore.photoUnavailable', { lat: location.lat.toFixed(3), lng: location.lng.toFixed(3) })}
            </div>
          )}
          {explore.gallery?.length > 1 && (
            <div className="grid grid-cols-4 gap-1.5">
              {explore.gallery.slice(1, 5).map((g) => (
                <a
                  key={g.url}
                  href={g.sourceUrl || g.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  title={`${g.attractionName || location.name} · Photo: ${g.credit || 'Wikimedia Commons'}`}
                  className="relative aspect-[4/3] overflow-hidden rounded-xl bg-sand ring-1 ring-line"
                >
                  <SafeImage src={g.url} alt={g.caption || g.attractionName || location.name} sizes="120px" className="size-full" />
                </a>
              ))}
            </div>
          )}
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              [t('explore:plannerExplore.budgetPerDay'), profile?.estimatedDailyBudgetInr?.budgetInr],
              [t('explore:plannerExplore.standardPerDay'), profile?.estimatedDailyBudgetInr?.standardInr],
              [t('explore:plannerExplore.premiumPerDay'), profile?.estimatedDailyBudgetInr?.premiumInr],
            ].map(([label, val]) => (
              <div key={label} className="min-w-0 rounded-xl bg-ivory p-2 sm:p-2.5 ring-1 ring-line">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-subtle">{label}</p>
                <p className="num mt-0.5 text-sm font-extrabold text-ink">{val ? money(val, 'INR') : '—'}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Weather + Practical Details */}
      <DestinationWeatherCard place={location.name} />

      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0 rounded-[22px] border border-line bg-white p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-ink">
            <Calendar className="size-4 text-brand" aria-hidden />{t('explore:plannerExplore.bestTimeMobility')}
          </h3>
          {profile?.seasonDetails ? (
            <DestinationSeasonCard season={profile.seasonDetails} compact className="mt-3" />
          ) : (
            <p className="mt-2 text-xs font-semibold text-ink">{profile?.bestSeason}</p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-subtle">{profile?.localTransportAdvice}</p>
          {explore.holidays?.available && explore.holidays.holidays?.length > 0 && (
            <div className="mt-3 rounded-xl bg-ivory p-3 ring-1 ring-line">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-brand-ink">{t('explore:plannerExplore.holidaysNotice', { country: explore.holidays.countryCode })}</p>
              <p className="mt-1 text-xs font-semibold text-ink">
                {explore.holidays.holidays.slice(0, 3).map((h) => `${h.date}: ${h.name}`).join(' · ')}
              </p>
            </div>
          )}
        </div>

        <div className="min-w-0 rounded-[22px] border border-line bg-white p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-ink">
            <RefreshCw className="size-4 text-brand" aria-hidden />{t('explore:plannerExplore.fxTitle', { source: explore.currency?.source || 'Frankfurter' })}
          </h3>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="number"
              min="0"
              aria-label="INR"
              value={fxAmount}
              onChange={(e) => setFxAmount(e.target.value)}
              className="h-10 sm:h-9 w-full sm:w-28 rounded-xl border border-line bg-ivory px-3 text-base sm:text-xs font-bold text-ink"
            />
            <span className="text-xs font-extrabold text-subtle">INR →</span>
            <select
              aria-label={t('explore:plannerExtra.currencyAria')}
              value={fxTarget}
              onChange={(e) => setFxTarget(e.target.value)}
              className="h-10 sm:h-9 w-full sm:w-auto rounded-xl border border-line bg-ivory px-2.5 text-base sm:text-xs font-bold text-ink"
            >
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <Button size="sm" variant="secondary" onClick={runFxConvert} loading={fxBusy}>{fxBusy ? t('explore:plannerExplore.converting') : t('explore:plannerExplore.convert')}</Button>
          </div>
          {fxResult?.available ? (
            <p className="mt-2.5 text-sm font-extrabold text-ink">
              {fxResult.amount} {fxResult.from} = {fxResult.converted} {fxResult.to}
              <span className="ml-2 text-xs font-semibold text-subtle">({fxResult.rate}, ECB {fxResult.date})</span>
            </p>
          ) : explore.currency?.available && explore.currency?.rates ? (
            <p className="mt-2.5 text-xs font-semibold text-subtle">
              1,000 INR ≈ ${(1000 * explore.currency.rates.USD).toFixed(2)} USD · €{(1000 * explore.currency.rates.EUR).toFixed(2)} EUR · £{(1000 * explore.currency.rates.GBP).toFixed(2)} GBP
            </p>
          ) : (
            <p className="mt-2.5 text-xs text-subtle">{t('explore:plannerExplore.fxUnavailable')}</p>
          )}
        </div>
      </div>

      {/* Dynamic Category Filter + Real Attractions */}
      <div className="rounded-[24px] border border-line bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 text-lg font-extrabold text-ink">
            <Landmark className="size-5 shrink-0 text-brand" aria-hidden />{t('explore:plannerExplore.attractions')} — {location.name}
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORY_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => onFilterCategory(key)}
                className={cx('min-h-8 rounded-full px-3 py-1 text-xs font-bold transition', categoryFilter === key ? 'bg-ink text-white' : 'bg-ivory text-ink ring-1 ring-line hover:ring-brand')}
              >
                {t(`explore:plannerExplore.categories.${key}`)}
              </button>
            ))}
            {explore.travellerAccommodation && (
              <button
                type="button"
                onClick={() => setEligibleOnly((v) => !v)}
                className={cx('min-h-8 rounded-full px-3 py-1 text-xs font-bold transition', eligibleOnly ? 'bg-action text-white' : 'bg-peach text-brand-ink hover:bg-[#ffd9bf]')}
              >
                {eligibleOnly ? t('explore:plannerExtra.ageSuitableOnly') : t('explore:plannerExtra.filterAgeSuitable')}
              </button>
            )}
          </div>
        </div>

        {visibleAttractions.length > 0 ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleAttractions.map((a) => (
              <div key={a.id} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-ivory/50">
                {a.imageUrl && (
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-sand">
                    <SafeImage
                      src={a.imageUrl}
                      alt={`${a.name}, ${location.name}`}
                      sizes="(min-width:1024px) 28vw, (min-width:640px) 45vw, 90vw"
                      className="size-full"
                    />
                    {a.imageCredit && (
                      <span className="pointer-events-none absolute bottom-1.5 right-2 max-w-[85%] truncate rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white/95 backdrop-blur-sm">
                        {a.imageCredit}
                      </span>
                    )}
                  </div>
                )}
                <div className="flex flex-1 flex-col p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 [overflow-wrap:anywhere] font-extrabold text-ink">{a.name}</p>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-brand-ink ring-1 ring-line">{t(`explore:plannerExplore.categories.${a.bucket}`, { defaultValue: a.bucket })}</span>
                  </div>
                  <p className="mt-1 text-xs text-subtle">{a.subtype}{a.distanceKm != null ? ` · ${t('explore:plannerExplore.distanceAway', { km: a.distanceKm })}` : ''}</p>
                  {a.eligibility?.badge && a.eligibility.badge !== 'All ages eligible' && (
                    <div className="mt-1">
                      <p
                        title={a.eligibility.warning || ''}
                        className={cx(
                          'inline-block w-fit rounded-full px-2 py-0.5 text-[10px] font-bold',
                          a.eligibility.status === 'restricted'
                            ? 'bg-danger-bg text-danger'
                            : a.eligibility.status === 'caution'
                              ? 'bg-warning-bg text-warning'
                              : 'bg-success-bg text-success',
                        )}
                      >
                        {a.eligibility.badge}
                      </p>
                      {a.eligibility.warning && (
                        <p className="mt-0.5 text-[11px] font-semibold text-warning">{a.eligibility.warning}</p>
                      )}
                    </div>
                  )}
                  {a.verifyBeforeDisplay && (
                    <p className="mt-1 inline-block w-fit rounded-full bg-warning-bg px-2 py-0.5 text-[10px] font-bold text-warning">
                      {t('explore:plannerExtra.starterVerifyNote')}
                    </p>
                  )}
                  {a.openingHours && <p className="mt-1 text-[11px] font-semibold text-ink/80">{a.openingHours}</p>}
                  {a.imageSourceUrl && (
                    <a href={a.imageSourceUrl} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex w-fit items-center gap-1 text-[10px] font-bold text-brand-ink hover:underline">
                      {t('explore:plannerExtra.photoSource')} <ExternalLink className="size-2.5" aria-hidden />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-4 rounded-2xl bg-sand/50 p-4 text-sm font-semibold text-subtle">
            {t('common:states.noData')}
          </p>
        )}
      </div>

      {/* Group Hotel & Room Recommendation Summary */}
      {explore.travellerAccommodation && (
        <div data-testid="explore-hotel-guidance" className="rounded-[22px] border border-line bg-peach/35 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-extrabold text-ink">
              <Hotel className="size-4 shrink-0 text-brand" aria-hidden />
              {t('explore:plannerExtra.hotelGuidanceHeading', { summary: explore.travellerAccommodation.summaryLabel })}
            </p>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-extrabold text-brand-ink ring-1 ring-line">
              {t('explore:plannerExtra.roomsSummary', { rooms: explore.travellerAccommodation.roomsNeeded })}
              {explore.travellerAccommodation.childExtraBeds > 0 ? ` ${t('explore:plannerExtra.childBedPlus', { count: explore.travellerAccommodation.childExtraBeds })}` : ''}
              {explore.travellerAccommodation.infantCribs > 0 ? ` ${t('explore:plannerExtra.cribPlus', { count: explore.travellerAccommodation.infantCribs })}` : ''}
            </span>
          </div>
          <p className="mt-1 text-ink/85">{explore.travellerAccommodation.guidance}</p>
          {explore.travellerAccommodation.advisories?.length > 0 && (
            <p className="mt-1 font-semibold text-brand-ink">{explore.travellerAccommodation.advisories.join(' · ')}</p>
          )}
        </div>
      )}

      {/* Restaurants, Stays, Shopping, Essentials */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          [t('explore:plannerExplore.restaurants'), explore.restaurants, Utensils],
          [t('explore:plannerExplore.stays'), explore.stays, Hotel],
          [t('explore:plannerExplore.categories.shopping'), explore.shopping, ShoppingBag],
          [t('explore:plannerExplore.essentials'), explore.essentials, Hospital],
        ].map(([title, list, Icon]) => (
          <div key={title} className="min-w-0 rounded-[22px] border border-line bg-white p-4">
            <h4 className="flex items-center gap-1.5 text-sm font-extrabold text-ink">
              <Icon className="size-4 shrink-0 text-brand" aria-hidden />{title}
            </h4>
            {list?.length ? (
              <ul className="mt-3 space-y-2 text-xs">
                {list.slice(0, 6).map((item) => (
                  <li key={item.id} className="border-b border-line/60 pb-1.5 last:border-none">
                    <div className="flex items-start justify-between gap-1.5">
                      <p className="min-w-0 [overflow-wrap:anywhere] font-bold text-ink">{item.name}</p>
                      {item.suitabilityBadge && (
                        <span className="shrink-0 rounded-full bg-success-bg px-1.5 py-0.5 text-[9px] font-extrabold text-success">
                          {item.suitabilityBadge}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-subtle">{item.subtype}{item.distanceKm != null ? ` · ${item.distanceKm} km` : ''}</p>
                    {item.suitabilityNote && <p className="mt-0.5 text-[10px] font-semibold text-brand-ink">{item.suitabilityNote}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-subtle">{t('common:states.noData')}</p>
            )}
          </div>
        ))}
      </div>

      {/* Practical Tips */}
      {explore.tips?.length > 0 && (
        <div className="rounded-[22px] border border-line bg-ivory/70 p-5">
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-ink">
            <ShieldAlert className="size-4 text-brand" aria-hidden />{location.name}
          </h3>
          <ul className="mt-2 space-y-1.5 text-xs font-semibold text-subtle">
            {explore.tips.map((tip) => <li key={tip} className="flex items-start gap-2"><MapPin className="mt-0.5 size-3.5 shrink-0 text-brand" aria-hidden /><span>{tip}</span></li>)}
          </ul>
        </div>
      )}

      {/* Official State Tourism Context + Open-Data Attribution */}
      {(explore.officialStateTourism || explore.attribution?.length > 0) && (
        <div className="rounded-[22px] border border-line bg-white p-4 text-xs">
          {explore.officialStateTourism && (
            <div className="mb-2 border-b border-line pb-2">
              <p className="font-extrabold text-ink">
                {t('explore:plannerExtra.tourismHeading', { state: explore.officialStateTourism.state, year: explore.officialStateTourism.year })}
              </p>
              <p className="mt-0.5 text-subtle">
                {t('explore:plannerExtra.annualDomestic')} <span className="num font-bold text-ink">{(explore.officialStateTourism.domesticVisits || 0).toLocaleString('en-IN')}</span>
                {' · '}{t('explore:plannerExtra.annualForeign')} <span className="num font-bold text-ink">{(explore.officialStateTourism.foreignVisits || 0).toLocaleString('en-IN')}</span>
              </p>
              <p className="mt-0.5 text-[11px] text-subtle">{explore.officialStateTourism.disclaimer}</p>
            </div>
          )}
          {explore.attribution?.length > 0 && (
            <p className="text-[11px] [overflow-wrap:anywhere] text-subtle">
              {t('explore:plannerExtra.sourcesPrefix')} {explore.attribution.join(' · ')}
            </p>
          )}
        </div>
      )}

      {/* Community Organizer Listings if available */}
      {explore.communityPackages?.length > 0 && (
        <div>
          <h3 className="flex items-center gap-2 text-lg font-extrabold text-ink">
            <Compass className="size-5 shrink-0 text-brand" aria-hidden />{t('explore:plannerExplore.matchingPackages')} ({location.name})
          </h3>
          <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {explore.communityPackages.map((pkg) => <TripCard key={pkg._id} trip={pkg} />)}
          </div>
        </div>
      )}
    </div>
  );
}
