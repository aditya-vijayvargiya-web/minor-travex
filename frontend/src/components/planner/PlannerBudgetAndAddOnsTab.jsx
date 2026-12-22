import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, BedDouble, BusFront, Check, Compass, ExternalLink, IndianRupee, Plus, ShieldCheck } from 'lucide-react';
import { BUDGET_ABS_MAX_INR } from '../../lib/budgetBounds';
import { money, numberFormat } from '../../lib/format';
import { cx } from '../ui';

const CAT_FILTERS = ['all', 'accommodation', 'transportation', 'activities', 'services'];

const CAT_ICON = {
  accommodation: BedDouble,
  transportation: BusFront,
  activities: Compass,
  services: ShieldCheck,
};

export default function PlannerBudgetAndAddOnsTab({
  addOns,
  selectedAddOnIds = [],
  onToggleAddOn,
  budgetSummary,
  budgetLimit,
  budgetBounds = null,
  budgetErr = '',
  onChangeBudgetLimit,
  style,
  onChangeStyle,
}) {
  const { t } = useTranslation(['addons', 'budget', 'itinerary', 'common']);
  const [cat, setCat] = useState('all');
  const items = (addOns?.items || []).filter((i) => cat === 'all' || i.category === cat);

  return (
    <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
      {/* Left: Dynamic Context-Aware Add-ons */}
      <div className="min-w-0 space-y-5">
        <div className="rounded-[24px] border border-line bg-white p-5">
          <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-brand-ink">{t('addons:eyebrow')}</p>
          <h2 className="mt-1 text-xl font-extrabold text-ink">{t('addons:heading', { place: addOns?.destination || t('addons:fallbackPlace') })}</h2>
          <p className="mt-1 text-xs text-subtle">{addOns?.disclaimer}</p>

          <div className="mt-4 flex flex-wrap gap-1.5">
            {CAT_FILTERS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setCat(key)}
                className={cx('min-h-9 rounded-full px-3 py-1.5 text-xs font-bold transition', cat === key ? 'bg-ink text-white' : 'bg-ivory text-ink ring-1 ring-line hover:ring-brand')}
              >
                {t(`addons:filters.${key}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {items.map((item) => {
            const Icon = CAT_ICON[item.category] || Compass;
            const picked = selectedAddOnIds.includes(item.id);
            return (
              <div
                key={item.id}
                className={cx('flex min-w-0 flex-col rounded-[22px] border p-4 transition', picked ? 'border-brand bg-ivory ring-2 ring-brand/20' : 'border-line bg-white')}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-peach px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-brand-ink">
                    <Icon className="size-3 shrink-0" aria-hidden />{t(`addons:filters.${item.category}`, { defaultValue: item.category })}
                  </span>
                  <span className={cx(
                    'rounded-full px-2 py-0.5 text-[10px] font-bold',
                    item.pricingType === 'verified'
                      ? 'bg-success-bg text-success'
                      : item.inventoryType === 'directory_only'
                        ? 'bg-peach text-brand-ink'
                        : 'bg-sand text-ink',
                  )}>
                    {item.pricingType === 'verified'
                      ? t('addons:badges.verified')
                      : item.inventoryType === 'directory_only'
                        ? t('addons:badges.directoryOnly')
                        : t('addons:badges.estimate')}
                  </span>
                </div>
                <h3 className="mt-2.5 font-extrabold text-ink">{item.name}</h3>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {item.suitabilityBadge && (
                    <span className={cx(
                      'inline-block w-fit rounded-full px-2 py-0.5 text-[10px] font-extrabold',
                      item.recommendedForGroup === false ? 'bg-warning-bg text-warning' : 'bg-success-bg text-success',
                    )}>
                      {item.suitabilityBadge}
                    </span>
                  )}
                  {item.eligibility?.badge && item.eligibility.badge !== 'All ages eligible' && (
                    <span
                      className={cx(
                        'inline-block w-fit rounded-full px-2 py-0.5 text-[10px] font-extrabold',
                        item.eligibility.status === 'restricted'
                          ? 'bg-danger-bg text-danger'
                          : item.eligibility.status === 'caution'
                            ? 'bg-warning-bg text-warning'
                            : 'bg-success-bg text-success',
                      )}
                    >
                      {item.eligibility.badge}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-subtle">{item.description}</p>
                {item.eligibility?.warning && (
                  <p className="mt-1 text-[11px] font-semibold text-warning">{item.eligibility.warning}</p>
                )}
                {(item.boardType || item.cancellationSummary) && (
                  <p className="mt-1 text-[11px] font-semibold text-subtle">
                    {[item.boardType, item.cancellationSummary].filter(Boolean).join(' · ')}
                  </p>
                )}
                <p className="mt-2 text-xs font-bold text-brand-ink">{item.availabilityStatus}</p>

                <div className="mt-auto pt-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3">
                    <div className="min-w-0">
                      <p className="num text-base font-extrabold text-ink">{money(item.estimatedTotalInr, 'INR')}</p>
                      <p className="text-[11px] font-semibold text-subtle">{item.pricingLabel}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleAddOn(item.id)}
                      className={cx('inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition', picked ? 'bg-success text-white' : 'bg-ink text-white hover:bg-action')}
                    >
                      {picked ? <><Check className="size-3.5" aria-hidden />{t('addons:added')}</> : <><Plus className="size-3.5" aria-hidden />{t('addons:addToBudget')}</>}
                    </button>
                  </div>
                  {(item.bookingUrl || item.alternateUrls?.length > 0) && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {item.bookingUrl && (
                        <a href={item.bookingUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 rounded-full bg-ivory px-2.5 py-1 text-[11px] font-bold text-ink ring-1 ring-line hover:text-brand-ink">
                          {t('addons:checkProvider', { provider: item.category === 'accommodation' ? 'Booking.com' : t('budget:defaultProvider') })}<ExternalLink className="size-2.5" aria-hidden />
                        </a>
                      )}
                      {(item.alternateUrls || []).map((a) => (
                        <a key={a.label} href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 rounded-full bg-ivory px-2.5 py-1 text-[11px] font-bold text-ink ring-1 ring-line hover:text-brand-ink">
                          {a.label}<ExternalLink className="size-2.5" aria-hidden />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right: Live Dynamic Budget Calculator */}
      <div className="min-w-0 space-y-4">
        <div className="rounded-[24px] border border-line bg-white p-4 sm:p-6 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto">
          <div className="flex items-center gap-2">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-peach text-brand-ink">
              <IndianRupee className="size-5" aria-hidden />
            </span>
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-ink">{t('budget:eyebrow')}</p>
              <h3 className="text-lg font-extrabold text-ink">{t('budget:title')}</h3>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="block text-xs font-extrabold text-subtle">
              {t('budget:styleLabel')}
              <select
                value={style}
                onChange={(e) => onChangeStyle(e.target.value)}
                className="mt-1 h-10 sm:h-9 w-full rounded-xl border border-line bg-ivory px-2.5 text-base sm:text-xs font-bold text-ink"
              >
                <option value="budget">{t('itinerary:form.styles.budget')}</option>
                <option value="balanced">{t('itinerary:form.styles.balanced')}</option>
                <option value="comfort">{t('itinerary:form.styles.comfort')}</option>
                <option value="luxury">{t('itinerary:form.styles.luxury')}</option>
              </select>
            </label>
            <label className="block text-xs font-extrabold text-subtle">
              {t('budget:budgetCapLabel')}
              <input
                type="number"
                min={budgetBounds?.minInr || 1000}
                max={budgetBounds?.maxInr || BUDGET_ABS_MAX_INR}
                step="500"
                placeholder={t('common:optional')}
                value={budgetLimit}
                aria-invalid={budgetErr ? true : undefined}
                onChange={(e) => onChangeBudgetLimit(e.target.value)}
                className={cx(
                  'mt-1 h-10 sm:h-9 w-full rounded-xl border bg-ivory px-2.5 text-base sm:text-xs font-bold text-ink focus:outline-none',
                  budgetErr ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
                )}
              />
            </label>
          </div>
          {budgetBounds?.minInr && (
            <p className="mt-2 text-[11px] font-semibold text-subtle">
              Realistic range ({budgetBounds.reason}): {money(budgetBounds.minInr, 'INR')} – {money(budgetBounds.maxInr, 'INR')}
            </p>
          )}
          {budgetErr && (
            <p role="alert" className="mt-1 text-xs font-semibold text-danger">{budgetErr}</p>
          )}

          {budgetSummary?.pricingAvailable === false && (
            <div role="status" className="mt-4 rounded-2xl border border-warning/35 bg-warning-bg/40 px-3.5 py-2.5 text-xs font-bold text-warning">
              Pricing data is currently unavailable for the selected dates and route. Please adjust your selections or retry.
            </div>
          )}

          {budgetSummary && budgetSummary.pricingAvailable !== false && (
            <>
              <div className="mt-5 grid grid-cols-1 gap-2 text-center sm:grid-cols-3">
                <div className="min-w-0 rounded-2xl bg-ivory p-3 ring-1 ring-line">
                  <p className="text-[10px] font-extrabold uppercase text-subtle">{t('budget:totalGroup')}</p>
                  <p className="num mt-0.5 break-words text-base font-extrabold text-ink">{money(budgetSummary.totalGroupCostInr, 'INR')}</p>
                </div>
                <div className="min-w-0 rounded-2xl bg-ivory p-3 ring-1 ring-line">
                  <p className="text-[10px] font-extrabold uppercase text-subtle">{t('budget:perPerson')}</p>
                  <p className="num mt-0.5 break-words text-base font-extrabold text-ink">{money(budgetSummary.perPersonCostInr, 'INR')}</p>
                </div>
                <div className="min-w-0 rounded-2xl bg-ivory p-3 ring-1 ring-line">
                  <p className="text-[10px] font-extrabold uppercase text-subtle">{t('budget:dailyPerPerson')}</p>
                  <p className="num mt-0.5 break-words text-base font-extrabold text-ink">{money(budgetSummary.dailyAveragePerPersonInr, 'INR')}</p>
                </div>
              </div>

              {budgetSummary.perMemberBreakdown?.length > 0 && (
                <div data-testid="budget-per-person-breakdown" className="mt-4 rounded-2xl border border-line bg-ivory/75 p-3.5 text-xs">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink">{t('budget:perMemberPricing')}</p>
                  {budgetSummary.perCategoryBreakdown?.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {budgetSummary.perCategoryBreakdown.map((cat) => (
                        <span key={cat.category} className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-ink ring-1 ring-line">
                          {cat.shortLabel} ({cat.count}): {money(cat.avgPerPersonInr, 'INR')}{t('budget:perPersonUnit')}
                        </span>
                      ))}
                    </div>
                  )}
                  <ul className="mt-2.5 divide-y divide-line/70">
                    {budgetSummary.perMemberBreakdown.map((m) => (
                      <li key={m.index} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <span className="font-bold text-ink">
                          {t('budget:travellerLabel', { n: m.index })} <span className="font-semibold text-subtle">({m.age} {t('budget:yrsUnit')} · {m.label})</span>
                        </span>
                        <span className="num font-extrabold text-ink">{money(m.totalInr, 'INR')}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {budgetSummary.travellerProfile?.accommodation?.guidance && (
                <div className="mt-3 rounded-2xl border border-line bg-ivory/75 px-3.5 py-2.5 text-xs">
                  <p className="font-extrabold text-ink">
                    {t('budget:staySetupPrefix', { summary: budgetSummary.travellerProfile.summaryLabel })}
                  </p>
                  <p className="mt-0.5 text-[11px] text-subtle">
                    {budgetSummary.travellerProfile.accommodation.guidance}
                  </p>
                  {budgetSummary.stayRecommendation?.mismatchWarning && (
                    <p className="mt-1 text-[11px] font-bold text-warning">
                      {budgetSummary.stayRecommendation.mismatchWarning}
                    </p>
                  )}
                </div>
              )}

              {budgetSummary.budgetLimitInr != null && (
                <div className={cx('mt-4 flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-extrabold', budgetSummary.overBudget ? 'bg-danger-bg text-danger' : 'bg-success-bg text-success')}>
                  {budgetSummary.overBudget
                    ? <><AlertTriangle className="size-4 shrink-0" aria-hidden />{t('budget:overBudget', { over: numberFormat(budgetSummary.exceededByInr) })}</>
                    : <>{t('budget:withinBudget', { remaining: numberFormat(budgetSummary.remainingInr) })}</>}
                </div>
              )}

              {budgetSummary.pricingBreakdown?.hasDates && (
                <div data-testid="date-pricing-breakdown" className="mt-4 rounded-2xl border border-brand/20 bg-peach/25 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-brand-ink">Date-Based Pricing Details</p>
                    {budgetSummary.pricingBreakdown.monthsCovered?.length > 0 && (
                      <span className="text-[10px] font-bold text-subtle">
                        {budgetSummary.pricingBreakdown.monthsCovered.join(' → ')}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] font-semibold text-ink">{budgetSummary.pricingBreakdown.seasonLabel}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-bold">
                    <span className="rounded-full bg-white px-2 py-0.5 text-ink ring-1 ring-line">
                      Weekday: {budgetSummary.pricingBreakdown.weekdayNights}N
                    </span>
                    <span className={cx('rounded-full px-2 py-0.5', budgetSummary.pricingBreakdown.weekendNights > 0 ? 'bg-peach text-brand-ink' : 'bg-white text-subtle ring-1 ring-line')}>
                      Weekend (Fri/Sat): {budgetSummary.pricingBreakdown.weekendNights}N
                    </span>
                    {budgetSummary.datePricing?.spansYearBoundary && (
                      <span className="rounded-full bg-white px-2 py-0.5 text-ink ring-1 ring-line">Cross-year</span>
                    )}
                    {budgetSummary.datePricing?.includesLeapDay && (
                      <span className="rounded-full bg-white px-2 py-0.5 text-brand-ink ring-1 ring-brand/30">Leap day (Feb 29)</span>
                    )}
                  </div>
                  {budgetSummary.pricingBreakdown.holidayNote && (
                    <p className="mt-1.5 text-[11px] font-semibold text-warning">{budgetSummary.pricingBreakdown.holidayNote}</p>
                  )}
                  {budgetSummary.pricingBreakdown.dailyBreakdown?.length > 0 && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[11px] font-extrabold text-brand-ink hover:underline">
                        View daily rate schedule ({budgetSummary.pricingBreakdown.dailyBreakdown.length} days)
                      </summary>
                      <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto pr-1 text-[11px]">
                        {budgetSummary.pricingBreakdown.dailyBreakdown.map((d) => (
                          <li key={d.date} className="flex items-center justify-between gap-2 rounded-lg bg-white/80 px-2 py-1 ring-1 ring-line/60">
                            <span className="min-w-0 truncate text-ink">
                              <strong className="font-bold">D{d.dayNumber}</strong> · {d.date} ({d.dayName})
                              {d.isWeekendNight ? ' · Wknd' : ''}
                              {d.isHoliday ? ` · ${d.holidayName}` : ''}
                            </span>
                            <span className="num shrink-0 font-bold text-ink">{money(d.dayTotalInr, 'INR')}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              )}

              <div className="mt-5 space-y-2.5">
                {budgetSummary.breakdown.map((row) => {
                  const isDiscount = row.amountInr < 0 || row.isDiscount;
                  return (
                    <div key={row.key} className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-ink">
                        <span className="min-w-0">{t(`budget:categories.${row.key}`, { defaultValue: row.label })}</span>
                        <span className={cx('num shrink-0', isDiscount && 'text-success')}>
                          {isDiscount ? `−${money(Math.abs(row.amountInr), 'INR')}` : money(row.amountInr, 'INR')} ({row.percent}%)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-sand">
                        <div className={cx('h-full rounded-full', isDiscount ? 'bg-success' : 'bg-brand')} style={{ width: `${Math.max(4, Math.min(100, row.percent))}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-5 border-t border-line pt-4">
                <p className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('budget:tierComparison')}</p>
                <div className="mt-2.5 space-y-2">
                  {budgetSummary.tiers.map((tierItem) => (
                    <button
                      key={tierItem.tier}
                      type="button"
                      onClick={() => onChangeStyle(tierItem.tier === 'standard' ? 'balanced' : tierItem.tier === 'premium' ? 'luxury' : tierItem.tier)}
                      className="block w-full rounded-xl border border-line bg-ivory/60 p-3 text-left transition hover:border-brand"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-ink">
                        <span className="min-w-0">{t(`budget:tiers.${tierItem.tier}`, { defaultValue: tierItem.label })}</span>
                        <span className="num shrink-0">{money(tierItem.perPersonTotalInr, 'INR')}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-subtle">{tierItem.includes}</p>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
