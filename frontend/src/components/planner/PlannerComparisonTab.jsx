import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BusFront, Car, CheckCircle2, Clock, ExternalLink, Filter, Plane, Route, ShieldAlert, TrainFront, TrendingDown, Zap,
} from 'lucide-react';
import { money, getFormatLocale } from '../../lib/format';
import { cx } from '../ui';

const MODE_ICON = {
  flight: Plane,
  train: TrainFront,
  bus: BusFront,
  cab: Car,
  self_drive: Car,
  local: Car,
};

export default function PlannerComparisonTab({
  comparison,
  route,
  selectedMode,
  onSelectMode,
}) {
  const { t } = useTranslation('comparison');
  const [sortBy, setSortBy] = useState('best');
  const [maxCost, setMaxCost] = useState('');
  const [maxHours, setMaxHours] = useState('');
  const [directOnly, setDirectOnly] = useState(false);

  const modes = useMemo(() => {
    let list = [...(comparison?.modes || [])];
    if (directOnly) list = list.filter((m) => !m.stops || m.stops === 0);
    if (maxCost && Number(maxCost) > 0) list = list.filter((m) => m.typicalCostPerPerson == null || m.typicalCostPerPerson <= Number(maxCost));
    if (maxHours && Number(maxHours) > 0) list = list.filter((m) => m.durationMinutes == null || m.durationMinutes <= Number(maxHours) * 60);

    const bestMode = comparison?.recommendations?.bestBalanced?.mode;
    const rankMap = { cab: 1, flight: 2, self_drive: 3, train: 4, bus: 5 };
    list.sort((a, b) => {
      if (a.available !== b.available) return a.available ? -1 : 1;
      if (sortBy === 'cheapest') return (a.typicalCostPerPerson ?? 1e9) - (b.typicalCostPerPerson ?? 1e9);
      if (sortBy === 'fastest') return (a.durationMinutes ?? 1e9) - (b.durationMinutes ?? 1e9);
      if (sortBy === 'shortest') return (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9);
      if (sortBy === 'transfers') return (a.stops ?? 9) - (b.stops ?? 9);
      if (sortBy === 'convenience') return (rankMap[a.mode] || 9) - (rankMap[b.mode] || 9);
      if (a.mode === bestMode) return -1;
      if (b.mode === bestMode) return 1;
      return (a.typicalCostPerPerson ?? 1e9) - (b.typicalCostPerPerson ?? 1e9);
    });
    return list;
  }, [comparison, sortBy, maxCost, maxHours, directOnly]);

  if (!comparison) return null;
  const recs = comparison.recommendations || {};

  return (
    <div className="space-y-6">
      {/* Route & Corridor Overview */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[24px] border border-line bg-white p-4 sm:p-5">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-brand-ink">{t('eyebrow')}</p>
          <h2 className="mt-1 text-xl font-extrabold text-ink sm:text-2xl">
            {comparison.from} → {comparison.to}
            {comparison.distanceKm ? <span className="mt-0.5 block text-sm font-bold text-subtle sm:mt-0 sm:ml-2 sm:inline sm:text-base">{t('routeCorridorKm', { km: comparison.distanceKm })}</span> : null}
          </h2>
          {route?.intermediateStops?.length > 0 && (
            <p className="mt-1 text-xs font-semibold text-subtle">
              {t('enRouteCities')} {route.intermediateStops.map((s) => s.name).join(' · ')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="inline-flex items-center gap-1 rounded-full bg-sand px-3 py-1 text-ink">
            <Route className="size-3.5 text-brand" aria-hidden />
            {t('driveTime', { time: route?.durationText || comparison.roadDurationText || '—' })}
          </span>
          <span className="rounded-full bg-peach px-3 py-1 text-brand-ink">
            {t('travellers', { count: comparison.travellers })}
            {comparison.travellerProfile?.summaryLabel ? ` (${comparison.travellerProfile.summaryLabel})` : ''}
          </span>
        </div>
      </div>

      {/* Recommendations: Cheapest / Fastest / Best Balanced */}
      {(recs.cheapest || recs.fastest || recs.bestBalanced) && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ['cheapest', t('picks.cheapest'), recs.cheapest, TrendingDown, 'bg-success-bg text-success'],
            ['fastest', t('picks.fastest'), recs.fastest, Zap, 'bg-peach text-action-hover'],
            ['bestBalanced', t('picks.bestBalanced'), recs.bestBalanced, CheckCircle2, 'bg-ink text-white'],
          ].filter(([, , r]) => Boolean(r)).map(([key, title, rec, Icon, badgeCls]) => (
            <div key={key} className="min-w-0 rounded-[22px] border border-line bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-extrabold', badgeCls)}>
                    <Icon className="size-3.5" aria-hidden />{title}
                  </span>
                  {key === 'cheapest' && (
                    <span className="rounded-full bg-success px-2 py-0.5 text-[10px] font-extrabold text-white">
                      {t('lowestPriceAvailable')}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onSelectMode(rec.mode)}
                  className={cx('min-h-8 shrink-0 rounded-full px-3 py-1 text-xs font-extrabold transition', selectedMode === rec.mode ? 'bg-action text-white' : 'bg-sand text-ink hover:bg-peach')}
                >
                  {selectedMode === rec.mode ? t('picks.inBudget') : t('picks.useMode')}
                </button>
              </div>
              <p className="mt-3 text-lg font-extrabold text-ink">{t(`modes.${rec.mode}`, { defaultValue: rec.label })} · {money(rec.cost, 'INR')}<span className="text-xs font-semibold text-subtle">{t('picks.perPerson')}</span></p>
              <p className="mt-1 text-xs leading-relaxed text-subtle">{rec.why}</p>
            </div>
          ))}
        </div>
      )}

      {/* Sort & Filter Controls */}
      <div className="flex flex-col gap-3 rounded-[22px] border border-line bg-ivory/70 p-4 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
          <Filter className="size-4 shrink-0 text-brand" aria-hidden />{t('controls.filterSort')}
        </div>
        <label className="flex flex-col gap-1 text-xs font-bold text-subtle sm:flex-row sm:items-center sm:gap-2">
          {t('controls.sort')}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="h-10 w-full rounded-xl border border-line bg-white px-2.5 text-base font-bold text-ink sm:h-9 sm:w-auto sm:text-xs"
          >
            <option value="best">{t('controls.sortOptions.best')}</option>
            <option value="cheapest">{t('controls.sortOptions.cheapest')}</option>
            <option value="fastest">{t('controls.sortOptions.fastest')}</option>
            <option value="shortest">{t('controls.sortOptions.shortest')}</option>
            <option value="transfers">{t('controls.sortOptions.transfers')}</option>
            <option value="convenience">{t('controls.sortOptions.convenience')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-bold text-subtle sm:flex-row sm:items-center sm:gap-2">
          {t('controls.maxFare')}
          <input
            type="number"
            min="0"
            placeholder={t('controls.anyPlaceholder')}
            value={maxCost}
            onChange={(e) => setMaxCost(e.target.value)}
            className="h-10 w-full rounded-xl border border-line bg-white px-2.5 text-base font-bold text-ink sm:h-9 sm:w-24 sm:text-xs"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-bold text-subtle sm:flex-row sm:items-center sm:gap-2">
          {t('controls.maxHours')}
          <input
            type="number"
            min="1"
            placeholder={t('controls.anyPlaceholder')}
            value={maxHours}
            onChange={(e) => setMaxHours(e.target.value)}
            className="h-10 w-full rounded-xl border border-line bg-white px-2.5 text-base font-bold text-ink sm:h-9 sm:w-20 sm:text-xs"
          />
        </label>
        <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs font-bold text-ink">
          <input
            type="checkbox"
            checked={directOnly}
            onChange={(e) => setDirectOnly(e.target.checked)}
            className="size-4 accent-[#F26A2E]"
          />
          {t('controls.directOnly')}
        </label>
      </div>

      {/* Mode Cards Grid */}
      <div className="grid gap-4 md:grid-cols-2">
        {modes.map((m) => {
          const Icon = MODE_ICON[m.mode] || BusFront;
          const isSelected = selectedMode === m.mode;
          const modeLabel = t(`modes.${m.mode}`, { defaultValue: m.label });
          return (
            <div
              key={m.mode}
              className={cx(
                'flex min-w-0 flex-col rounded-[24px] border p-4 sm:p-5 transition',
                !m.available ? 'border-line bg-sand/40' : isSelected ? 'border-brand bg-ivory ring-2 ring-brand/20' : 'border-line bg-white',
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-peach text-brand-ink">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-base font-extrabold text-ink">{modeLabel}</h3>
                    <p className="text-xs font-semibold text-subtle">{m.sublabel}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {m.available && recs.cheapest?.mode === m.mode && (
                    <span className="rounded-full bg-success px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                      {t('lowestPriceAvailable')}
                    </span>
                  )}
                  <span className={cx(
                    'rounded-full px-2.5 py-0.5 text-[11px] font-extrabold',
                    m.pricingType === 'verified'
                      ? 'bg-success-bg text-success'
                      : m.inventoryType === 'schedule_only'
                        ? 'bg-peach text-brand-ink'
                        : 'bg-sand text-ink',
                  )}>
                    {m.pricingType === 'verified'
                      ? t('liveApi')
                      : m.inventoryType === 'schedule_only'
                        ? m.availabilityStatus
                        : m.available ? t('labels.estimatedCost') : t('labels.unavailable')}
                  </span>
                </div>
              </div>

              {m.available ? (
                <>
                  <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
                    <p className="num text-xl font-extrabold text-ink">
                      {money(m.minCostPerPerson, 'INR')} – {money(m.maxCostPerPerson, 'INR')}
                      <span className="ml-1 text-xs font-semibold text-subtle">{t('picks.perPerson')}</span>
                    </p>
                    <p className="text-xs font-bold text-subtle">{t('labels.groupTotal')} ~{money(m.groupTotalTypical, 'INR')}</p>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-3 text-xs font-semibold text-ink/80">
                    <span className="inline-flex items-center gap-1"><Clock className="size-3.5 text-brand" aria-hidden />{m.duration}</span>
                    <span>{m.distanceKm} km</span>
                    <span>{m.stops === 0 ? t('labels.direct') : t('labels.transfersCount', { count: m.stops })}</span>
                  </div>
                  <p className="mt-2 text-xs text-subtle"><strong className="text-ink">{t('labels.comfort')}:</strong> {m.comfort}</p>
                  <p className="mt-1 text-xs text-subtle"><strong className="text-ink">{t('labels.tradeOff')}:</strong> {m.tradeOff}</p>
                  {m.ageAdjustedNote && (
                    <p className="mt-1 text-[11px] font-bold text-[#0F766E]">{m.ageAdjustedNote}</p>
                  )}
                  {m.categoryFares?.length > 1 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-bold">
                      {m.categoryFares.map((cf) => (
                        <span key={cf.category} className="rounded-full bg-ivory px-2 py-0.5 text-ink ring-1 ring-line">
                          {cf.label} ({cf.count}): {money(cf.typicalPerPersonInr, 'INR')}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-brand-ink">
                    <span>{t('labels.availability')}: {m.availabilityStatus}</span>
                    {m.dataStatus && m.fetchedAt && (
                      <span className="rounded-full bg-sand px-2 py-0.5 text-[10px] font-bold text-subtle">
                        {new Date(m.fetchedAt).toLocaleTimeString(getFormatLocale(), { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(m.bookingLinks || []).map((b) => (
                        <a
                          key={b.provider}
                          href={b.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-8 items-center gap-1 rounded-full bg-ivory px-2.5 py-1 text-[11px] font-bold text-ink ring-1 ring-line hover:border-brand hover:text-brand-ink"
                        >
                          {b.provider}<ExternalLink className="size-2.5" aria-hidden />
                        </a>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectMode(m.mode)}
                      className={cx('rounded-full px-3.5 py-1.5 text-xs font-extrabold transition', isSelected ? 'bg-action text-white' : 'bg-ink text-white hover:bg-action')}
                    >
                      {isSelected ? t('picks.inBudget') : t('picks.useMode')}
                    </button>
                  </div>
                </>
              ) : (
                <p className="mt-3 text-xs font-semibold text-subtle">{m.tradeOff}</p>
              )}
            </div>
          );
        })}
      </div>

      {/* Comparison Matrix Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label={t('matrixAria')}
        className="overflow-x-auto rounded-[24px] border border-line bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="border-b border-line bg-sand/70 font-extrabold uppercase tracking-wider text-subtle">
            <tr>
              <th className="sticky left-0 z-10 bg-[#FAF6F0] px-4 py-3">{t('controls.sort')}</th>
              <th className="px-4 py-3">{t('labels.estimatedCost')}</th>
              <th className="px-4 py-3">{t('labels.duration')}</th>
              <th className="px-4 py-3">{t('labels.distance')}</th>
              <th className="px-4 py-3">{t('labels.stops')}</th>
              <th className="px-4 py-3">{t('labels.availability')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line font-semibold text-ink">
            {modes.map((m) => (
              <tr key={m.mode} className={selectedMode === m.mode ? 'bg-peach/20' : ''}>
                <td className={cx('sticky left-0 z-10 px-4 py-3 font-extrabold shadow-[2px_0_6px_-2px_rgba(0,0,0,0.06)]', selectedMode === m.mode ? 'bg-[#FFF5EC]' : 'bg-white')}>{t(`modes.${m.mode}`, { defaultValue: m.label })}</td>
                <td className="num px-4 py-3">{m.available ? `${money(m.minCostPerPerson, 'INR')} – ${money(m.maxCostPerPerson, 'INR')}` : '—'}</td>
                <td className="px-4 py-3">{m.duration || '—'}</td>
                <td className="px-4 py-3">{m.distanceKm ? `${m.distanceKm} km` : '—'}</td>
                <td className="px-4 py-3">{m.available ? (m.stops === 0 ? t('labels.direct') : t('labels.transfersCount', { count: m.stops })) : t('labels.unavailable')}</td>
                <td className="px-4 py-3 text-subtle">{m.availabilityStatus}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="flex items-start gap-2 rounded-2xl bg-sand/60 px-4 py-3 text-xs font-semibold text-subtle">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
        <span>{comparison.disclaimer}</span>
      </p>
    </div>
  );
}
