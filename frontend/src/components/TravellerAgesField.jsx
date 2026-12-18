import { useTranslation } from 'react-i18next';
import { AlertTriangle, Users } from 'lucide-react';
import {
  TRAVELLER_AGE_MAX,
  TRAVELLER_AGE_MIN,
  classifyTravellerAge,
  resizeTravellerAges,
  summarizeTravellerAges,
  travellerAgeError,
} from '../lib/validation';
import { cx } from './ui';

function CategorySummary({ summary, showMissing = true, chipBg = 'bg-white ring-1 ring-line' }) {
  const { t } = useTranslation('common');
  const hasItems = summary.adults > 0 || summary.children > 0 || summary.seniors > 0 || (showMissing && summary.missingCount > 0);
  if (!hasItems) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
      {summary.adults > 0 && (
        <span className={cx('rounded-full px-2.5 py-0.5 text-ink', chipBg)}>
          {t('ages.adultChip', { count: summary.adults })}
        </span>
      )}
      {summary.children > 0 && (
        <span className="rounded-full bg-peach px-2.5 py-0.5 text-brand-ink">
          {t('ages.childChip', { count: summary.children })}
        </span>
      )}
      {summary.seniors > 0 && (
        <span className="rounded-full bg-warning-bg px-2.5 py-0.5 text-warning">
          {t('ages.seniorChip', { count: summary.seniors })}
        </span>
      )}
      {showMissing && summary.missingCount > 0 && (
        <span className="rounded-full bg-danger-bg px-2.5 py-0.5 text-danger">
          {t('ages.agesRequired', { count: summary.missingCount })}
        </span>
      )}
    </div>
  );
}

/**
 * Reusable mandatory individual member age input fields with live Adult / Child / Senior
 * identification, completeness indicators, and minor-companion guidance.
 */
export default function TravellerAgesField({
  count = 1,
  ages = [],
  onChange,
  touched = {},
  onTouch,
  showAllErrors = false,
  compact = false,
  narrow = false,
  inline = false,
  inlineSurface = 'ivory',
  inlineLabelSize = '11',
  inlineCols,
  idPrefix = 'traveller-age',
  testId = 'traveller-ages-section',
  title,
  subtitle,
  className = '',
}) {
  const { t } = useTranslation('common');
  const safeCount = Math.max(1, Math.min(20, Number(count) || 1));
  const activeAges = resizeTravellerAges(ages, safeCount);
  const summary = summarizeTravellerAges(activeAges);
  const ageErrors = activeAges.map((val, idx) => (
    showAllErrors || touched?.[idx]
      ? travellerAgeError(val, idx + 1)
      : (String(val ?? '').trim() !== '' ? travellerAgeError(val, idx + 1) : undefined)
  ));

  const handleAgeChange = (idx, val) => {
    const nextList = activeAges.map((item, i) => (i === idx ? val : item));
    onTouch?.(idx);
    onChange?.(nextList);
  };

  const renderInput = (idx, inputId, rawVal, errMsg, baseClass) => (
    <input
      id={inputId}
      type="number"
      inputMode="numeric"
      min={TRAVELLER_AGE_MIN}
      max={TRAVELLER_AGE_MAX}
      step={1}
      required
      aria-required="true"
      value={rawVal}
      placeholder={t('ages.enterAge')}
      aria-invalid={errMsg ? true : undefined}
      onWheel={(e) => e.currentTarget.blur()}
      onChange={(e) => handleAgeChange(idx, e.target.value)}
      onBlur={() => onTouch?.(idx)}
      className={cx(baseClass, errMsg ? 'border-danger focus:border-danger' : 'border-line focus:border-brand')}
    />
  );

  if (inline) {
    const inlineGridClass = inlineCols === 6
      ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-6'
      : safeCount === 1
        ? 'grid-cols-1'
        : safeCount === 2
          ? 'grid-cols-1 sm:grid-cols-2'
          : safeCount === 3
            ? 'grid-cols-1 sm:grid-cols-3'
            : 'grid-cols-2 md:grid-cols-4';
    const inlineBg = inlineSurface === 'white' ? 'bg-white' : 'bg-ivory/60';
    const inlineLabelText = inlineLabelSize === 'xs' ? 'text-xs' : 'text-[11px]';
    const inlineIconSize = inlineLabelSize === 'xs' ? 'size-3.5' : 'size-3';
    return (
      <div data-testid={testId} className={cx('min-w-0', className)}>
        <div className={cx('grid min-w-0 gap-3', inlineGridClass)}>
          {activeAges.map((ageVal, idx) => {
            const rawVal = String(ageVal ?? '');
            const errMsg = ageErrors[idx];
            const inputId = `${idPrefix}-${idx + 1}`;
            return (
              <div key={inputId} className="min-w-0">
                <div className="mb-1 flex items-center justify-between gap-1">
                  <label
                    htmlFor={inputId}
                    className={cx('flex min-w-0 items-center gap-1 font-extrabold uppercase tracking-wider text-subtle', inlineLabelText)}
                  >
                    <Users className={cx('shrink-0 text-brand', inlineIconSize)} aria-hidden />
                    <span className="min-w-0 break-words">
                      {t('ages.memberAge', { n: idx + 1 })}<span className="ml-0.5 text-danger" aria-hidden="true">*</span>
                    </span>
                  </label>
                </div>
                {renderInput(
                  idx,
                  inputId,
                  rawVal,
                  errMsg,
                  cx('h-11 w-full min-w-0 rounded-xl border px-3 text-base font-semibold text-ink placeholder:font-medium placeholder:text-subtle focus:bg-white focus:outline-none sm:text-sm', inlineBg),
                )}
                {errMsg && <p role="alert" className="mt-1 text-[11px] font-semibold text-danger">{errMsg}</p>}
              </div>
            );
          })}
        </div>
        {(summary.adults > 0 || summary.children > 0 || summary.seniors > 0) && (
          <div className="mt-2">
            <CategorySummary summary={summary} showMissing={false} chipBg="bg-sand" />
          </div>
        )}
        {summary.hasMinorWithoutAdult && (
          <p role="status" className="mt-2 flex items-center gap-1.5 rounded-xl bg-warning-bg px-3 py-1.5 text-xs font-bold text-warning">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            <span>{t('ages.minorWarning')}</span>
          </p>
        )}
      </div>
    );
  }

  const gridClass = narrow
    ? 'mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2'
    : compact
      ? 'mt-2.5 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4'
      : 'mt-3 grid grid-cols-1 gap-2.5 min-[380px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5';

  return (
    <div
      data-testid={testId}
      className={cx(
        'rounded-2xl border border-line bg-ivory/65',
        compact ? 'p-3' : 'p-4',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-ink">
            <Users className="size-3.5 shrink-0 text-brand" aria-hidden />
            <span>{title || t('ages.titleWithCount', { count: safeCount })}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-subtle">
            {subtitle || t('ages.defaultSubtitle')}
          </p>
        </div>

        <CategorySummary summary={summary} />
      </div>

      <div className={gridClass}>
        {activeAges.map((ageVal, idx) => {
          const cat = classifyTravellerAge(ageVal);
          const rawVal = String(ageVal ?? '');
          const errMsg = ageErrors[idx];
          const inputId = `${idPrefix}-${idx + 1}`;
          return (
            <div
              key={inputId}
              className={cx(
                'min-w-0 rounded-xl border bg-white transition',
                compact ? 'p-2' : 'p-2.5',
                errMsg ? 'border-danger ring-1 ring-danger/20' : 'border-line',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <label htmlFor={inputId} className="text-xs font-extrabold text-ink">
                  {t('ages.memberAge', { n: idx + 1 })}<span className="ml-0.5 text-danger" aria-hidden="true">*</span>
                </label>
                {cat && (
                  <span
                    className={cx(
                      'rounded-full px-2 py-0.5 text-[10px] font-extrabold',
                      cat.category === 'child'
                        ? 'bg-peach text-brand-ink'
                        : cat.category === 'senior'
                          ? 'bg-warning-bg text-warning'
                          : 'bg-sand text-ink',
                    )}
                  >
                    {cat.label}
                  </span>
                )}
              </div>
              {renderInput(
                idx,
                inputId,
                rawVal,
                errMsg,
                'mt-1.5 h-11 w-full min-w-0 rounded-lg border bg-ivory/60 px-2.5 text-base font-semibold text-ink placeholder:font-medium placeholder:text-subtle focus:bg-white focus:outline-none sm:h-9 sm:text-sm',
              )}
              {errMsg && <p role="alert" className="mt-1 text-[11px] font-semibold text-danger">{errMsg}</p>}
            </div>
          );
        })}
      </div>

      {summary.hasMinorWithoutAdult && (
        <p role="status" className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-warning-bg px-3 py-2 text-xs font-bold text-warning">
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
          <span>{t('ages.minorWarning')}</span>
        </p>
      )}
    </div>
  );
}
