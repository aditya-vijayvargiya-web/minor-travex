import { useTranslation } from 'react-i18next';
import { CalendarDays, Check, Clock3, Sparkles, Sun } from 'lucide-react';
import { cx } from '../ui';

export default function DestinationSeasonCard({
  season,
  compact = false,
  onApplyDates,
  appliedStartDate = '',
  className = '',
}) {
  const { t } = useTranslation('itinerary');
  if (!season?.destinationName) return null;

  const isApplied = Boolean(appliedStartDate && season.suggestedStartDate && appliedStartDate === season.suggestedStartDate);

  return (
    <div
      data-testid={compact ? 'explore-destination-season' : 'planner-destination-season'}
      className={cx(
        'min-w-0 rounded-2xl border border-line bg-ivory/80 p-4',
        compact && 'bg-sand/50 p-3.5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-peach text-brand-ink">
            <Sun className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-ink">
              {t('season.heading', { destination: season.destinationName })}
            </p>
            <p className="text-sm font-extrabold text-ink">{season.seasonLabel}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cx(
              'rounded-full px-2.5 py-1 text-[11px] font-extrabold',
              season.inBestSeasonNow ? 'bg-success-bg text-success' : 'bg-peach text-brand-ink',
            )}
          >
            {season.inBestSeasonNow ? t('season.inSeasonNow') : t('season.upcomingWindow')}
          </span>
          {onApplyDates && season.suggestedStartDate && (
            <button
              type="button"
              onClick={() => onApplyDates(season.suggestedStartDate)}
              className={cx(
                'inline-flex min-h-9 sm:min-h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-extrabold transition',
                isApplied
                  ? 'bg-success text-white'
                  : 'bg-white text-ink ring-1 ring-line hover:border-brand hover:text-brand-ink',
              )}
            >
              {isApplied ? <Check className="size-3.5 shrink-0" aria-hidden /> : <CalendarDays className="size-3.5 shrink-0 text-brand" aria-hidden />}
              {isApplied ? t('season.datesApplied') : t('season.useDates')}
            </button>
          )}
        </div>
      </div>

      <div className={cx('mt-3 grid gap-2.5 sm:grid-cols-3', compact && 'sm:grid-cols-1 xl:grid-cols-3')}>
        <div className="min-w-0 rounded-xl bg-white p-3 ring-1 ring-line">
          <p className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-subtle">
            <Sparkles className="size-3 shrink-0 text-brand" aria-hidden />
            {t('season.bestSeasonLabel')}
          </p>
          <p className="mt-1 text-xs font-extrabold text-ink">{season.seasonLabel}</p>
        </div>

        <div className="min-w-0 rounded-xl bg-white p-3 ring-1 ring-line">
          <p className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-subtle">
            <Clock3 className="size-3 shrink-0 text-brand" aria-hidden />
            {t('season.bestMonthsLabel')}
          </p>
          <p className="mt-1 text-xs font-extrabold text-ink">{season.monthsLabel}</p>
          {season.monthNamesShort?.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {season.monthNamesShort.map((m, idx) => (
                <span key={`${m}-${idx}`} className="rounded-md bg-sand px-1.5 py-0.5 text-[10px] font-bold text-ink">
                  {m}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="min-w-0 rounded-xl bg-white p-3 ring-1 ring-line">
          <p className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-subtle">
            <CalendarDays className="size-3 shrink-0 text-brand" aria-hidden />
            {t('season.bestDatesLabel')}
          </p>
          <p className="mt-1 text-xs font-extrabold text-ink">{season.windowDatesLabel}</p>
          {season.suggestedDatesLabel && (
            <p className="mt-1 text-[11px] font-semibold text-brand-ink">
              {t('season.suggestedTripDates', { days: season.days || 4 })}: {season.suggestedDatesLabel}
            </p>
          )}
        </div>
      </div>

      {season.note && (
        <p className="mt-2.5 text-xs leading-relaxed text-subtle">{season.note}</p>
      )}
    </div>
  );
}
