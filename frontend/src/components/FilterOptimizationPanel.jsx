import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  IndianRupee,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
  Users,
} from 'lucide-react';
import { cx } from './ui';
import { dateRange, money, shortDate } from '../lib/format';

const CATEGORY_LABELS = {
  budget: 'Budget',
  dates: 'Dates',
  duration: 'Duration',
  city: 'Origin City',
  category: 'Preference',
  destination: 'Destination',
  travellers: 'Seats',
  sort: 'Sorting',
  availability: 'Availability',
};

const BUDGET_STATUS_META = {
  within_budget_optimized: { label: 'Savings Found', cls: 'bg-success-bg text-success' },
  budget_too_low: { label: 'Raise Budget', cls: 'bg-warning-bg text-warning' },
  budget_tight: { label: 'Tight Match', cls: 'bg-peach text-brand-ink' },
  flexible_best_value: { label: 'Best Value', cls: 'bg-success-bg text-success' },
  no_inventory: { label: 'Unavailable', cls: 'bg-sand text-subtle' },
};

/**
 * Prominent Smart Filter Optimization section shared by TripsPage (catalog filters)
 * and DecidePage (guided/AI discovery filters).
 * Renders strictly real server-computed prices, open future departures, savings,
 * monthly trends, alternatives, and 1-click apply patches into existing filters.
 */
export default function FilterOptimizationPanel({
  optimization,
  onApplyPatch,
  loading = false,
  className = '',
}) {
  if (!optimization && !loading) return null;
  if (loading && !optimization) {
    return (
      <section
        aria-busy="true"
        data-testid="filter-optimization-loading"
        className={cx('rounded-[24px] border border-brand/25 bg-gradient-to-br from-peach/35 via-white to-ivory p-4 sm:p-5', className)}
      >
        <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.14em] text-brand-ink">
          <Sparkles className="size-3.5 animate-pulse text-brand motion-reduce:animate-none" aria-hidden />
          <span>Analyzing filters for best dates &amp; budget…</span>
        </div>
      </section>
    );
  }

  const {
    travellers = 1,
    summary,
    bestOption,
    budgetOptimization: budgetOpt,
    dateOptimization: dateOpt,
    alternatives = [],
    suggestions = [],
    mode = 'catalog',
  } = optimization;

  if (!summary?.hasOptimization) return null;

  const currency = bestOption?.currency || 'INR';
  const budgetMeta = BUDGET_STATUS_META[budgetOpt?.status] || BUDGET_STATUS_META.flexible_best_value;
  const hasGroup = travellers > 1;
  const showOriginalStruck = summary.originalPrice != null
    && summary.optimizedPrice != null
    && summary.originalPrice > summary.optimizedPrice;

  return (
    <section
      data-testid="filter-optimization-panel"
      aria-labelledby="filter-opt-heading"
      className={cx(
        'rounded-[24px] border border-brand/30 bg-gradient-to-br from-peach/45 via-white to-ivory p-4 shadow-soft sm:p-5',
        loading && 'opacity-80 transition-opacity',
        className,
      )}
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/80 pb-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-white">
              <Sparkles className="size-3" aria-hidden />
              Smart Optimization
            </span>
            {summary.savingsInr > 0 && (
              <span
                data-testid="filter-opt-savings-badge"
                className="inline-flex items-center gap-1 rounded-full bg-success px-2.5 py-0.5 text-[11px] font-extrabold text-white"
              >
                <TrendingDown className="size-3" aria-hidden />
                Save {money(summary.savingsInr, currency)}/person ({summary.savingsPercent}%)
                {hasGroup ? ` · ${money(summary.savingsTotalInr, currency)} total` : ''}
              </span>
            )}
          </div>
          <h2 id="filter-opt-heading" className="mt-1.5 text-base font-extrabold text-ink sm:text-lg">
            {summary.exactMatches > 0
              ? 'Optimized Options From Your Filters'
              : 'Smart Alternatives For Your Filters'}
          </h2>
          <p className="mt-0.5 text-xs font-semibold text-subtle">
            {summary.exactMatches} exact match{summary.exactMatches === 1 ? '' : 'es'} · {summary.availableOpenDepartures} open departure{summary.availableOpenDepartures === 1 ? '' : 's'} analyzed
            {hasGroup ? ` for ${travellers} travellers` : ''}
          </p>
        </div>

        {/* Original vs Optimized Mini Pill */}
        {summary.optimizedPrice != null && (
          <div
            data-testid="filter-opt-price-compare"
            className="w-full rounded-2xl border border-line bg-white px-3.5 py-2 text-left sm:w-auto sm:text-right"
          >
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-subtle">
              Original vs Optimized
            </p>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-2 sm:justify-end">
              {showOriginalStruck && (
                <span className="num text-xs font-bold text-subtle line-through">
                  {money(summary.originalPrice, currency)}
                </span>
              )}
              <span className="num text-base font-extrabold text-success">
                {money(summary.optimizedPrice, currency)}
                <span className="ml-0.5 text-[10px] font-semibold text-subtle">/person</span>
              </span>
            </div>
            {hasGroup && (
              <p className="num text-[11px] font-semibold text-ink/80">
                Group total: {money(summary.optimizedTotalPrice, currency)}
              </p>
            )}
          </div>
        )}
      </div>

      {/* 3-Card Metrics Grid: Price Comparison | Recommended Budget | Best Travel Dates */}
      <div className="mt-3.5 grid gap-3 md:grid-cols-3">
        {/* Card 1: Best Option Price & Savings */}
        <div className="flex flex-col rounded-2xl border border-line bg-white p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-subtle">
              <TrendingDown className="size-3.5 text-success" aria-hidden />
              Estimated Savings
            </span>
            <span className={cx('rounded-full px-2 py-0.5 text-[10px] font-extrabold', summary.savingsInr > 0 ? 'bg-success-bg text-success' : 'bg-ivory text-subtle ring-1 ring-line')}>
              {summary.savingsInr > 0 ? `${summary.savingsPercent}% lower` : 'Best live rate'}
            </span>
          </div>
          <p className="num mt-2 text-xl font-extrabold text-ink">
            {summary.savingsInr > 0 ? money(summary.savingsInr, currency) : money(summary.optimizedPrice ?? 0, currency)}
            <span className="ml-1 text-[11px] font-semibold text-subtle">
              {summary.savingsInr > 0 ? '/person saved' : '/person lowest'}
            </span>
          </p>
          <p className="mt-1 text-[11px] font-semibold text-subtle">
            {summary.savingsInr > 0 && summary.originalLabel
              ? `vs ${money(summary.originalPrice, currency)} (${summary.originalLabel.toLowerCase()})`
              : 'Already showing the lowest verified open fare.'}
          </p>
          {hasGroup && summary.savingsTotalInr > 0 && (
            <p className="num mt-auto pt-2 text-[11px] font-extrabold text-success">
              Total group savings: {money(summary.savingsTotalInr, currency)}
            </p>
          )}
        </div>

        {/* Card 2: Smart Budget Optimization */}
        <div data-testid="filter-opt-budget-card" className="flex flex-col rounded-2xl border border-line bg-white p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-subtle">
              <IndianRupee className="size-3.5 text-brand" aria-hidden />
              Recommended Budget
            </span>
            <span className={cx('rounded-full px-2 py-0.5 text-[10px] font-extrabold', budgetMeta.cls)}>
              {budgetMeta.label}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <p className="num text-xl font-extrabold text-ink">
              {budgetOpt?.recommendedBudget != null ? money(budgetOpt.recommendedBudget, currency) : '—'}
            </p>
            {budgetOpt?.originalBudget != null && budgetOpt.originalBudget !== budgetOpt.recommendedBudget && (
              <span className="num text-xs font-bold text-subtle">
                (current: {money(budgetOpt.originalBudget, currency)})
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] font-semibold leading-snug text-subtle">
            {budgetOpt?.headline}
          </p>
          {budgetOpt?.applyPatch && onApplyPatch && (
            <div className="mt-auto pt-2.5">
              <button
                type="button"
                data-testid="filter-opt-apply-budget"
                onClick={() => onApplyPatch(budgetOpt.applyPatch)}
                className="inline-flex min-h-8 w-fit items-center gap-1 rounded-full bg-ink px-3 py-1 text-[11px] font-extrabold text-white transition hover:bg-action"
              >
                {budgetOpt.applyLabel || 'Apply budget'}
                <ArrowRight className="size-3" aria-hidden />
              </button>
            </div>
          )}
        </div>

        {/* Card 3: Smart Date Optimization */}
        <div data-testid="filter-opt-dates-card" className="flex flex-col rounded-2xl border border-line bg-white p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-subtle">
              <CalendarDays className="size-3.5 text-brand" aria-hidden />
              Best Travel Dates
            </span>
            {dateOpt?.cheapestMonth && (
              <span className="rounded-full bg-peach px-2 py-0.5 text-[10px] font-extrabold text-brand-ink">
                Best: {dateOpt.cheapestMonth.label}
              </span>
            )}
          </div>
          <p className="mt-2 text-sm font-extrabold text-ink">
            {dateOpt?.cheaperDateAlternative
              ? `${shortDate(dateOpt.cheaperDateAlternative.startKey)} (${dateOpt.cheaperDateAlternative.dayType})`
              : dateOpt?.bestDeparture
                ? `${shortDate(dateOpt.bestDeparture.startKey)} (${dateOpt.bestDeparture.dayType})`
                : 'No open dates'}
          </p>
          <p className="mt-1 text-[11px] font-semibold leading-snug text-subtle">
            {dateOpt?.headline}
          </p>
          {dateOpt?.monthlyTrends?.length > 1 && mode === 'catalog' && onApplyPatch && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {dateOpt.monthlyTrends.slice(0, 3).map((m) => (
                <button
                  key={m.month}
                  type="button"
                  onClick={() => onApplyPatch({ month: m.month, startDate: '', returnDate: '', page: '' })}
                  className={cx(
                    'rounded-full px-2 py-0.5 text-[10px] font-bold transition',
                    m.isCheapest
                      ? 'bg-success-bg text-success ring-1 ring-success/30 hover:bg-success hover:text-white'
                      : 'bg-ivory text-ink ring-1 ring-line hover:border-brand',
                  )}
                >
                  {m.label}: {money(m.minPrice, currency)}
                </button>
              ))}
            </div>
          )}
          {dateOpt?.applyPatch && onApplyPatch && (
            <button
              type="button"
              data-testid="filter-opt-apply-date"
              onClick={() => onApplyPatch(dateOpt.applyPatch)}
              className="mt-2.5 inline-flex min-h-8 w-fit items-center gap-1 rounded-full bg-peach px-3 py-1 text-[11px] font-extrabold text-brand-ink transition hover:bg-brand hover:text-white"
            >
              {dateOpt.applyLabel || 'Apply dates'}
              <ArrowRight className="size-3" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {/* Best Optimized Option Spotlight */}
      {bestOption && (
        <div
          data-testid="filter-opt-best-option"
          className="mt-3.5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border-2 border-success/40 bg-success-bg/35 p-4"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-success px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                <CheckCircle2 className="size-3" aria-hidden />
                Best Optimized Option
              </span>
              {(bestOption.badges || []).slice(0, 3).map((b) => (
                <span key={b} className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-ink ring-1 ring-line">
                  {b}
                </span>
              ))}
            </div>
            <h3 className="mt-2 text-sm font-extrabold text-ink sm:text-base">
              {bestOption.title}
            </h3>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs font-semibold text-subtle">
              <span>{bestOption.destination}{bestOption.startLocation ? ` · From ${bestOption.startLocation}` : ''}</span>
              {bestOption.durationDays ? <span>{bestOption.durationDays}D/{bestOption.durationNights ?? Math.max(0, bestOption.durationDays - 1)}N</span> : null}
              <span className="inline-flex items-center gap-1 text-ink">
                <CalendarDays className="size-3 text-brand" aria-hidden />
                {dateRange(bestOption.startDate, bestOption.endDate)}
              </span>
              <span className="inline-flex items-center gap-1">
                <Users className="size-3 text-brand" aria-hidden />
                {bestOption.seatsAvailable} seats left
              </span>
            </p>
            {bestOption.reasons?.length > 0 && (
              <p className="mt-1 text-[11px] font-semibold text-ink/75">
                {bestOption.reasons.join(' · ')}
              </p>
            )}
          </div>

          <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:flex-col sm:items-end sm:gap-2">
            <div className="text-left sm:text-right">
              <div className="flex items-baseline gap-2 sm:justify-end">
                {bestOption.originalPrice != null && bestOption.originalPrice > bestOption.price && (
                  <span className="num text-xs font-bold text-subtle line-through">
                    {money(bestOption.originalPrice, currency)}
                  </span>
                )}
                <span className="num text-xl font-extrabold text-ink">
                  {money(bestOption.price, currency)}
                  <span className="ml-0.5 text-[11px] font-semibold text-subtle">/person</span>
                </span>
              </div>
              {hasGroup && (
                <p className="num text-[11px] font-bold text-success">
                  {travellers} travellers: {money(bestOption.totalGroupPrice, currency)}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Link
                to={bestOption.detailUrl}
                className="inline-flex min-h-9 items-center rounded-full border border-line bg-white px-3 py-1.5 text-xs font-extrabold text-ink transition hover:border-brand"
              >
                View
              </Link>
              <Link
                to={bestOption.bookUrl}
                className="inline-flex min-h-9 items-center rounded-full bg-ink px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:bg-action"
              >
                Book best date
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Actionable Optimization Suggestions Across All Filters */}
      {suggestions.length > 0 && (
        <div className="mt-3.5">
          <p className="mb-2 inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-subtle">
            <SlidersHorizontal className="size-3 text-brand" aria-hidden />
            One-Click Filter Optimizations
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {suggestions.slice(0, 6).map((sug) => (
              <div
                key={sug.id}
                data-testid="filter-opt-suggestion"
                className="flex flex-col justify-between gap-2 rounded-xl border border-line bg-white p-3"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="rounded-full bg-sand px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-ink">
                      {CATEGORY_LABELS[sug.category] || sug.category}
                    </span>
                    {sug.impactLabel && (
                      <span className={cx('rounded-full px-2 py-0.5 text-[10px] font-extrabold', sug.savingsInr > 0 ? 'bg-success-bg text-success' : 'bg-peach text-brand-ink')}>
                        {sug.impactLabel}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs font-extrabold text-ink">{sug.title}</p>
                  <p className="mt-0.5 text-[11px] font-semibold leading-snug text-subtle">{sug.reason}</p>
                </div>
                {sug.applyPatch && onApplyPatch && (
                  <button
                    type="button"
                    onClick={() => onApplyPatch(sug.applyPatch)}
                    className="inline-flex min-h-8 w-fit items-center gap-1 rounded-full bg-peach px-2.5 py-1 text-[11px] font-extrabold text-brand-ink transition hover:bg-brand hover:text-white"
                  >
                    {sug.applyLabel || 'Apply'}
                    <ArrowRight className="size-3" aria-hidden />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Better Available Alternatives Comparison Strip */}
      {alternatives.length > 0 && (
        <div className="mt-3.5 border-t border-line/80 pt-3">
          <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.12em] text-subtle">
            Better Available Alternatives
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {alternatives.map((alt) => (
              <Link
                key={`${alt._id}-${alt.departureId}`}
                to={alt.detailUrl}
                className="flex items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2.5 transition hover:border-brand hover:bg-ivory"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-extrabold text-ink">{alt.title}</p>
                  <p className="truncate text-[11px] font-semibold text-subtle">
                    {alt.destination} · {shortDate(alt.startKey)} ({alt.dayType}) · {alt.seatsAvailable} left
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="num text-xs font-extrabold text-ink">{money(alt.price, alt.currency || currency)}</p>
                  {alt.savingsInr > 0 && (
                    <p className="num text-[10px] font-extrabold text-success">
                      Save {money(alt.savingsInr, alt.currency || currency)}
                    </p>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
