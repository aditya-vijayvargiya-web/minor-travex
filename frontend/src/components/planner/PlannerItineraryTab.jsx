import { Suspense, lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown, ArrowUp, BedDouble, BookmarkCheck, CloudSun, Download, Plus, RefreshCw, Share2, Trash2, Utensils,
} from 'lucide-react';
import { Button, SafeImage, cx } from '../ui';
import { money } from '../../lib/format';
import { activityTextError } from '../../lib/validation';
const DynamicRouteMap = lazy(() => import('../DynamicRouteMap'));

let stopSeq = 1;
const nextStopId = (prefix) => `${prefix}-${stopSeq += 1}`;

export default function PlannerItineraryTab({
  origin,
  destination,
  waypoints,
  route,
  explore,
  days,
  setDays,
  itineraryTemplate = null,
  activeMapDay = 0,
  onSelectMapDay,
  hideMap = false,
  onRegenerateDay,
  onRegenerateAll,
  onSaveItinerary,
  onShareItinerary,
  saving,
  savedId,
  regenBusyDay,
}) {
  const { t } = useTranslation(['itinerary', 'common', 'explore']);
  const [localMapDay, setLocalMapDay] = useState(0);
  const currentMapDay = onSelectMapDay ? activeMapDay : localMapDay;
  const setCurrentMapDay = onSelectMapDay || setLocalMapDay;
  const [customDraft, setCustomDraft] = useState({});
  const [customErr, setCustomErr] = useState({});

  const patchDayStops = (dayIdx, getNextStops, costDelta = 0) => {
    setDays(days.map((d, idx) => {
      if (idx !== dayIdx) return d;
      const nextStops = getNextStops(d.stops || []);
      const baseDaily = Number(d.estimatedDailyCostInr);
      const nextDaily = Number.isFinite(baseDaily) ? Math.max(0, baseDaily + costDelta) : d.estimatedDailyCostInr;
      return { ...d, stops: nextStops, estimatedDailyCostInr: nextDaily };
    }));
  };

  const removeStop = (dayIdx, stopIdx) => {
    const removed = days[dayIdx]?.stops?.[stopIdx];
    const delta = -(Number(removed?.estimatedCostInr) || 0);
    patchDayStops(dayIdx, (stops) => stops.filter((_, si) => si !== stopIdx), delta);
  };

  const moveStop = (dayIdx, stopIdx, delta) => {
    const day = days[dayIdx];
    const targetIdx = stopIdx + delta;
    if (!day || targetIdx < 0 || targetIdx >= day.stops.length) return;
    patchDayStops(dayIdx, (stops) => {
      const copy = [...stops];
      const [picked] = copy.splice(stopIdx, 1);
      copy.splice(targetIdx, 0, picked);
      return copy;
    }, 0);
  };

  const addCustomActivity = (dayIdx) => {
    const label = String(customDraft[dayIdx] || '').replace(/\s+/g, ' ').trim();
    const err = activityTextError(label);
    if (err) {
      setCustomErr((prev) => ({ ...prev, [dayIdx]: err }));
      return;
    }
    const existing = days[dayIdx]?.stops || [];
    if (existing.some((s) => String(s.name || '').trim().toLowerCase() === label.toLowerCase())) {
      setCustomErr((prev) => ({ ...prev, [dayIdx]: t('itinerary:extra.duplicateActivity') }));
      return;
    }
    const stop = {
      id: nextStopId('custom'),
      name: label,
      category: 'custom',
      lat: destination?.lat ?? null,
      lng: destination?.lng ?? null,
      durationMins: 90,
      travelMinutesFromPrev: 15,
      distanceKmFromPrev: 2,
      estimatedCostInr: 250,
      openingHours: '',
      notes: t('itinerary:extra.addedByTraveller'),
      source: 'user',
    };
    patchDayStops(dayIdx, (stops) => [...stops, stop], stop.estimatedCostInr);
    setCustomDraft((prev) => ({ ...prev, [dayIdx]: '' }));
    setCustomErr((prev) => ({ ...prev, [dayIdx]: '' }));
  };

  const addDiscoveredAttraction = (dayIdx, poiName) => {
    const poi = (explore?.attractions || []).find((a) => a.name === poiName);
    if (!poi) return;
    const stop = {
      id: poi.id || nextStopId('poi'),
      name: poi.name,
      category: poi.bucket || 'attraction',
      lat: poi.lat ?? null,
      lng: poi.lng ?? null,
      durationMins: 90,
      travelMinutesFromPrev: 15,
      distanceKmFromPrev: poi.distanceKm || 3,
      estimatedCostInr: 150,
      openingHours: poi.openingHours || '',
      notes: poi.subtype || 'OpenStreetMap POI',
      eligibility: poi.eligibility,
      source: poi.source || 'openstreetmap',
    };
    patchDayStops(dayIdx, (stops) => [...stops, stop], stop.estimatedCostInr);
  };

  const exportItinerary = () => {
    const lines = [
      `TraveX Trip Plan: ${origin?.name || ''} -> ${destination?.name || ''}`,
      `Days: ${days.length} | Route distance: ${route?.distanceKm || '—'} km${explore?.travellerAccommodation?.summaryLabel ? ` | Group: ${explore.travellerAccommodation.summaryLabel}` : ''}`,
      ...(explore?.travellerAccommodation?.guidance ? [`Stay Guidance: ${explore.travellerAccommodation.guidance}`] : []),
      '',
      ...days.flatMap((d) => [
        `DAY ${d.day}${d.date ? ` (${d.date})` : ''}: ${d.title}`,
        `Stay Area: ${d.areaStaySuggestion}`,
        `Meals: ${(d.mealSuggestions || []).join(' | ')}`,
        `Est. Daily Spend: Rs ${(d.estimatedDailyCostInr || 0).toLocaleString('en-IN')}`,
        ...d.stops.map((s, i) => `  ${i + 1}. ${s.name} (${s.durationMins} mins${s.travelMinutesFromPrev ? `, ~${s.travelMinutesFromPrev}m travel` : ''}) - ${s.notes || ''}`),
        '',
      ]),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `travex-${(destination?.name || 'itinerary').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[24px] border border-line bg-white p-4 sm:p-5">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-brand-ink">{t('itinerary:tab.eyebrow')}</p>
          <h2 className="mt-1 text-xl font-extrabold text-ink">
            {t('itinerary:tab.planHeading', { days: days.length, from: origin?.name, to: destination?.name })}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={onRegenerateAll} loading={regenBusyDay === 'all'}>
            <RefreshCw className="size-3.5" />{t('itinerary:tab.regenerateAll')}
          </Button>
          <Button size="sm" variant="secondary" onClick={exportItinerary}>
            <Download className="size-3.5" />{t('itinerary:tab.export')}
          </Button>
          {savedId && (
            <Button size="sm" variant="secondary" onClick={onShareItinerary}>
              <Share2 className="size-3.5" />{t('itinerary:tab.shareLink')}
            </Button>
          )}
          <Button size="sm" onClick={onSaveItinerary} loading={saving}>
            <BookmarkCheck className="size-3.5" />{savedId ? t('itinerary:tab.updateSavedPlan') : t('itinerary:tab.saveItinerary')}
          </Button>
        </div>
      </div>

      {itineraryTemplate && (
        <div
          data-testid="itinerary-template-notice"
          className="rounded-2xl border border-brand/25 bg-peach/35 px-4 py-3 text-xs text-ink"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-extrabold text-brand-ink">
              {t('itinerary:extra.templateTitle', { id: itineraryTemplate.templateId, days: itineraryTemplate.suggestedDays })}
            </p>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold text-subtle ring-1 ring-line">
              {itineraryTemplate.isConfirmedSchedule ? t('itinerary:extra.confirmedSchedule') : t('itinerary:extra.sampleTemplate')}
            </span>
          </div>
          <p className="mt-1 font-semibold text-ink/90">{itineraryTemplate.dayPlanTemplate}</p>
          {itineraryTemplate.validationNote && (
            <p className="mt-1 text-[11px] text-subtle">{itineraryTemplate.validationNote}</p>
          )}
        </div>
      )}

      {!hideMap && (
        <Suspense fallback={<div className="h-[340px] animate-pulse rounded-[24px] bg-sand" />}>
          <DynamicRouteMap
            origin={origin}
            destination={destination}
            waypoints={waypoints}
            route={route}
            attractions={explore?.attractions || []}
            stays={explore?.stays || []}
            restaurants={explore?.restaurants || []}
            itineraryDays={days}
            activeDay={currentMapDay}
            onSelectDay={setCurrentMapDay}
          />
        </Suspense>
      )}

      <div className="space-y-5">
        {days.map((day, dayIdx) => (
          <section key={day.day} className="rounded-[24px] border border-line bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-action px-3 py-0.5 text-xs font-extrabold text-white">{t('itinerary:tab.dayMapFocus', { day: day.day })}</span>
                  {day.date && <span className="text-xs font-bold text-subtle">{day.date}</span>}
                  {day.weatherNote && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-ivory px-2.5 py-0.5 text-xs font-bold text-ink ring-1 ring-line">
                      <CloudSun className="size-3.5 text-brand" aria-hidden />{day.weatherNote}
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-lg font-extrabold text-ink">{day.title}</h3>
                {day.summary && <p className="mt-0.5 text-sm text-subtle">{day.summary}</p>}
                {day.pacingNote && (
                  <p className="mt-1 inline-block rounded-full bg-peach/50 px-2.5 py-0.5 text-[11px] font-bold text-brand-ink">
                    {day.pacingNote}
                  </p>
                )}
                {day.templateGuidance && (
                  <p className="mt-1 text-xs font-semibold text-brand-ink">
                    Pattern guide: {day.templateGuidance}
                  </p>
                )}
                {day.suggestedActivities?.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {day.suggestedActivities.map((act) => (
                      <span
                        key={act.activityId}
                        title={act.eligibility?.warning || act.safetyNote || act.typicalDuration || ''}
                        className={cx(
                          'rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1',
                          act.eligibility?.status === 'restricted'
                            ? 'bg-danger-bg text-danger ring-danger/30'
                            : act.eligibility?.status === 'caution'
                              ? 'bg-warning-bg text-warning ring-warning/30'
                              : 'bg-ivory text-ink ring-line',
                        )}
                      >
                        {act.activityName} · {act.indicativeCostBand}
                        {act.eligibility?.badge && act.eligibility.status !== 'suitable' ? ` (${act.eligibility.badge})` : ''}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="num rounded-full bg-sand px-3 py-1 text-xs font-extrabold text-ink">
                  {t('itinerary:tab.dailySpend')}: {money(day.estimatedDailyCostInr, 'INR')}
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentMapDay(currentMapDay === day.day ? 0 : day.day)}
                  className={cx('min-h-8 rounded-full px-3 py-1 text-xs font-bold ring-1 transition', currentMapDay === day.day ? 'bg-ink text-white ring-ink' : 'bg-white text-ink ring-line hover:ring-brand')}
                >
                  {currentMapDay === day.day ? t('itinerary:tab.allDaysMap') : t('itinerary:tab.dayMapFocus', { day: day.day })}
                </button>
                <button
                  type="button"
                  onClick={() => onRegenerateDay(day.day)}
                  disabled={Boolean(regenBusyDay)}
                  className="inline-flex min-h-8 items-center gap-1 rounded-full bg-peach px-3 py-1 text-xs font-extrabold text-brand-ink hover:bg-brand hover:text-white disabled:opacity-60"
                >
                  <RefreshCw className={cx('size-3', regenBusyDay === day.day && 'animate-spin')} aria-hidden />{t('itinerary:tab.regenerateDay', { day: day.day })}
                </button>
              </div>
            </div>

            <ol className="mt-4 space-y-2.5">
              {day.stops.map((stop, stopIdx) => (
                <li key={`${stop.id}-${stopIdx}`} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-ivory/50 px-3.5 py-3 sm:px-4">
                  {stop.imageUrl && (
                    <div className="size-16 shrink-0 overflow-hidden rounded-xl bg-sand sm:size-20">
                      <SafeImage src={stop.imageUrl} alt={stop.name} sizes="80px" className="size-full" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-extrabold text-white">{stopIdx + 1}</span>
                      <p className="min-w-0 [overflow-wrap:anywhere] font-extrabold text-ink">{stop.name}</p>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-subtle ring-1 ring-line">
                        {t(`explore:plannerExplore.categories.${stop.category}`, { defaultValue: stop.category })}
                      </span>
                      {stop.eligibility?.badge && stop.eligibility.badge !== 'All ages eligible' && (
                        <span
                          title={stop.eligibility.warning || ''}
                          className={cx(
                            'rounded-full px-2 py-0.5 text-[10px] font-bold',
                            stop.eligibility.status === 'restricted'
                              ? 'bg-danger-bg text-danger'
                              : stop.eligibility.status === 'caution'
                                ? 'bg-warning-bg text-warning'
                                : 'bg-success-bg text-success',
                          )}
                        >
                          {stop.eligibility.badge}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-subtle">
                      {t('itinerary:tab.durationMins', { mins: stop.durationMins })}
                      {stop.travelMinutesFromPrev > 0 ? ` · ${t('itinerary:tab.travelTime', { mins: stop.travelMinutesFromPrev })} (${stop.distanceKmFromPrev} km)` : ''}
                      {stop.notes ? ` · ${stop.notes}` : ''}
                    </p>
                    {stop.eligibility?.warning && (
                      <p className="mt-0.5 text-[11px] font-semibold text-warning">{stop.eligibility.warning}</p>
                    )}
                    {stop.imageCredit && (
                      <p className="mt-0.5 truncate text-[10px] font-semibold text-subtle">
                        Photo: {stop.imageCredit}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveStop(dayIdx, stopIdx, -1)}
                      disabled={stopIdx === 0}
                      aria-label={`${t('itinerary:tab.moveUp')}: ${stop.name}`}
                      className="grid size-10 sm:size-8 place-items-center rounded-lg text-subtle hover:bg-white hover:text-ink disabled:opacity-35"
                    >
                      <ArrowUp className="size-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveStop(dayIdx, stopIdx, 1)}
                      disabled={stopIdx === day.stops.length - 1}
                      aria-label={`${t('itinerary:tab.moveDown')}: ${stop.name}`}
                      className="grid size-10 sm:size-8 place-items-center rounded-lg text-subtle hover:bg-white hover:text-ink disabled:opacity-35"
                    >
                      <ArrowDown className="size-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeStop(dayIdx, stopIdx)}
                      aria-label={`${t('itinerary:tab.removeStop')}: ${stop.name}`}
                      className="grid size-10 sm:size-8 place-items-center rounded-lg text-danger hover:bg-danger-bg"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ol>

            {/* Add custom or discovered POI to this day */}
            <div className="mt-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  maxLength={80}
                  value={customDraft[dayIdx] || ''}
                  onChange={(e) => {
                    setCustomDraft((prev) => ({ ...prev, [dayIdx]: e.target.value }));
                    if (customErr[dayIdx]) setCustomErr((prev) => ({ ...prev, [dayIdx]: '' }));
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomActivity(dayIdx); } }}
                  aria-invalid={customErr[dayIdx] ? true : undefined}
                  placeholder={t('itinerary:tab.addCustomPlaceholder', { day: day.day })}
                  className={cx(
                    'h-10 sm:h-9 min-w-0 basis-full sm:basis-auto sm:min-w-[200px] flex-1 rounded-xl border bg-white px-3 text-base sm:text-xs font-semibold text-ink focus:outline-none',
                    customErr[dayIdx] ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
                  )}
                />
                <Button size="sm" variant="secondary" onClick={() => addCustomActivity(dayIdx)}>
                  <Plus className="size-3.5" />{t('common:add')}
                </Button>
                {explore?.attractions?.length > 0 && (
                  <select
                    aria-label={t('itinerary:tab.addDiscovered')}
                    value=""
                    onChange={(e) => { if (e.target.value) addDiscoveredAttraction(dayIdx, e.target.value); }}
                    className="h-10 sm:h-9 w-full sm:w-auto sm:max-w-[220px] rounded-xl border border-line bg-ivory px-2.5 text-base sm:text-xs font-bold text-ink"
                  >
                    <option value="">{t('itinerary:tab.addDiscovered')}</option>
                    {explore.attractions.map((a) => (
                      <option key={a.id} value={a.name}>{a.name} ({a.bucket})</option>
                    ))}
                  </select>
                )}
              </div>
              {customErr[dayIdx] && (
                <p role="alert" className="mt-1 text-xs font-semibold text-danger">{customErr[dayIdx]}</p>
              )}
            </div>

            <div className="mt-4 grid gap-2 border-t border-line pt-3 text-xs font-semibold text-subtle sm:grid-cols-2">
              <p className="flex min-w-0 items-center gap-1.5">
                <BedDouble className="size-4 shrink-0 text-brand" aria-hidden />
                <span><strong className="text-ink">{t('itinerary:tab.stayArea')}:</strong> {day.areaStaySuggestion}</span>
              </p>
              <p className="flex min-w-0 items-center gap-1.5">
                <Utensils className="size-4 shrink-0 text-brand" aria-hidden />
                <span><strong className="text-ink">{t('itinerary:tab.meals')}:</strong> {(day.mealSuggestions || []).join(' · ')}</span>
              </p>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
