import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Award, BedDouble, CalendarDays, CheckCircle2, ExternalLink, Info, Sparkles, Tag, Users } from 'lucide-react';
import { money, shortDate } from '../../lib/format';
import { Button, Modal, cx } from '../ui';

/**
 * Automatic Lowest Price Selection Pricing Section.
 * Compares all genuinely available packages (verified group departures + dynamic route packages)
 * within the dynamically computed [minPrice, maxPrice] range, automatically defaults to the
 * lowest-priced valid package, and updates whenever route, dates, travellers/ages, or preferences change.
 */
export default function PricingSection({
  packagePricing,
  selectedPackageId,
  onSelectPackage,
  optimization = null,
  onApplyOptimizedDate,
  onApplyPriceSuggestion,
  travellerAges = [],
  className = '',
}) {
  const { t } = useTranslation(['itinerary', 'comparison', 'common']);
  const [bookingModalPkg, setBookingModalPkg] = useState(null);

  if (!packagePricing) return null;
  if (packagePricing.pricingAvailable === false || !Array.isArray(packagePricing.packages) || packagePricing.packages.length === 0) {
    return (
      <section
        data-testid="pricing-section-unavailable"
        className={cx('mb-6 rounded-[24px] border border-warning/35 bg-warning-bg/40 p-5 text-sm text-ink', className)}
      >
        <p className="font-extrabold text-warning">Pricing currently unavailable</p>
        <p className="mt-1 text-xs font-semibold text-subtle">
          {packagePricing.unavailableReason || 'We could not calculate verified pricing for the selected route, dates, and preferences. Please adjust your dates or try again.'}
        </p>
      </section>
    );
  }

  const {
    packages,
    minGroupPriceInr,
    maxGroupPriceInr,
    minPerPersonInr,
    maxPerPersonInr,
    lowestPackageId,
    budgetCapBelowMinimum,
    budgetLimitInr,
    seasonNote,
    criteriaSummary,
  } = packagePricing;

  // Enforce strict bounds: never show any package below dynamic min or above dynamic max
  const rangedPackages = packages.filter(
    (p) => p.available === true && p.totalGroupPriceInr >= minGroupPriceInr && p.totalGroupPriceInr <= maxGroupPriceInr,
  );
  if (!rangedPackages.length) return null;

  const activePkg = rangedPackages.find((p) => p.id === selectedPackageId)
    || rangedPackages.find((p) => p.id === lowestPackageId)
    || rangedPackages[0];

  const agesQuery = Array.isArray(travellerAges) && travellerAges.length
    ? `&ages=${travellerAges.join(',')}`
    : '';

  const fallbackTripsSearchUrl = (() => {
    const params = new URLSearchParams();
    if (criteriaSummary?.from) params.set('from', criteriaSummary.from);
    if (criteriaSummary?.to) params.set('q', criteriaSummary.to);
    if (criteriaSummary?.travellers) params.set('travellers', String(criteriaSummary.travellers));
    if (criteriaSummary?.startDate) params.set('startDate', criteriaSummary.startDate);
    return `/trips?${params.toString()}${agesQuery}`;
  })();

  const verifiedGroupOptions = rangedPackages.filter((p) => p.kind === 'organized_package' && p.bookUrl);

  return (
    <section
      data-testid="pricing-section"
      aria-labelledby="pricing-section-heading"
      className={cx('mb-6 rounded-[24px] border border-line bg-white p-5 shadow-soft sm:p-6', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div className="min-w-0 flex-1">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-ink">
            <Tag className="size-3.5 text-brand" aria-hidden />
            <span>{t('itinerary:pricing.eyebrow')}</span>
          </p>
          <h2 id="pricing-section-heading" className="mt-1 text-lg font-extrabold text-ink sm:text-xl">
            {t('itinerary:pricing.heading')}
          </h2>
          <p className="mt-0.5 text-xs font-bold text-ink">
            {criteriaSummary?.from} → {criteriaSummary?.to}
          </p>
          <p className="mt-0.5 text-xs text-subtle">
            {t('itinerary:pricing.travellerSummary', { days: criteriaSummary?.days, count: criteriaSummary?.travellers || 1 })}
            {criteriaSummary?.summaryLabel ? ` (${criteriaSummary.summaryLabel})` : ''}
            {criteriaSummary?.startDate ? ` · ${t('itinerary:pricing.travelDatePrefix', { date: shortDate(criteriaSummary.startDate) })}` : ''}
            {criteriaSummary?.style ? ` · ${t('itinerary:pricing.stylePrefix', { style: t(`itinerary:form.styles.${criteriaSummary.style}`, { defaultValue: criteriaSummary.style }) })}` : ''}
            {criteriaSummary?.accommodationType ? ` · ${t('itinerary:pricing.stayPrefix', { stay: t(`itinerary:form.accommodations.${criteriaSummary.accommodationType}`, { defaultValue: criteriaSummary.accommodationType }) })}` : ''}
            {seasonNote ? ` · ${seasonNote}` : ''}
          </p>
        </div>

        <div data-testid="pricing-available-range" className="w-full sm:w-auto rounded-2xl bg-ivory px-3.5 py-2 text-left sm:text-right ring-1 ring-line">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-subtle">
            {t('itinerary:pricing.dynamicRange', { count: rangedPackages.length })}
          </p>
          <p className="num text-sm font-extrabold text-ink">
            {money(minPerPersonInr, 'INR')} – {money(maxPerPersonInr, 'INR')}
            <span className="ml-1 text-[11px] font-semibold text-subtle">{t('itinerary:pricing.perPersonSuffix')}</span>
          </p>
          <p className="num text-[11px] font-bold text-brand-ink">
            {t('itinerary:pricing.groupTotalPrefix', { min: money(minGroupPriceInr, 'INR'), max: money(maxGroupPriceInr, 'INR') })}
          </p>
        </div>
      </div>

      {budgetCapBelowMinimum && budgetLimitInr != null && (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-xl bg-warning-bg px-3.5 py-2.5 text-xs font-bold text-warning">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {t('itinerary:pricing.budgetCapWarning', { cap: money(budgetLimitInr, 'INR'), min: money(minGroupPriceInr, 'INR') })}
          </span>
        </p>
      )}

      {optimization && (optimization.hasRecommendations || optimization.autoAppliedOptimizations?.length > 0 || optimization.dataQualityNotices?.length > 0) && (
        <div
          data-testid="optimization-panel"
          className="mt-4 space-y-2.5 rounded-2xl border border-brand/25 bg-peach/35 p-3.5 sm:p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-brand-ink">
              <Sparkles className="size-3.5 text-brand" aria-hidden />
              <span>Smart Optimization</span>
            </p>
            {optimization.totalPotentialSavingsInr > 0 && (
              <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-[11px] font-extrabold text-success">
                Save up to {money(optimization.totalPotentialSavingsInr, 'INR')}
              </span>
            )}
          </div>

          {optimization.bestDateOption && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <CalendarDays className="size-3.5 shrink-0 text-brand" aria-hidden />
                  <span className="text-xs font-extrabold text-ink">
                    {shortDate(optimization.bestDateOption.startDate)} – {shortDate(optimization.bestDateOption.endDate)}
                  </span>
                  {optimization.currentTotalInr > optimization.bestDateOption.totalGroupCostInr && (
                    <span className="num text-[11px] font-bold text-subtle">
                      <span className="line-through">{money(optimization.currentTotalInr, 'INR')}</span>
                      {' → '}
                      <span className="font-extrabold text-success">{money(optimization.bestDateOption.totalGroupCostInr, 'INR')}</span>
                    </span>
                  )}
                  {optimization.bestDateOption.savingsInr > 0 ? (
                    <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-extrabold text-success">
                      Save {money(optimization.bestDateOption.savingsInr, 'INR')} ({optimization.bestDateOption.savingsPercent}%)
                    </span>
                  ) : (
                    <span className="rounded-full bg-ivory px-2 py-0.5 text-[10px] font-bold text-subtle ring-1 ring-line">
                      {optimization.bestDateOption.badge}
                    </span>
                  )}
                </div>
                {optimization.bestDateOption.reasons?.length > 0 && (
                  <p className="mt-1 text-[11px] font-semibold text-subtle">
                    {optimization.bestDateOption.reasons.join(' · ')}
                  </p>
                )}
              </div>
              {onApplyOptimizedDate && (
                <button
                  type="button"
                  data-testid="apply-optimized-date-btn"
                  onClick={() => onApplyOptimizedDate(optimization.bestDateOption.startDate)}
                  className="min-h-8 shrink-0 rounded-full bg-ink px-3 py-1 text-[11px] font-extrabold text-white transition hover:bg-action"
                >
                  Apply dates
                </button>
              )}
            </div>
          )}

          {optimization.priceSuggestions?.filter((s) => s.kind !== 'date_shift' || !optimization.bestDateOption).slice(0, 3).map((sug) => (
            <div key={sug.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white/90 px-3.5 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold text-ink">
                  {sug.title}
                  {sug.savingsInr > 0 && (
                    <span className="ml-1.5 text-[11px] font-extrabold text-success">
                      (Save {money(sug.savingsInr, 'INR')})
                    </span>
                  )}
                </p>
                <p className="text-[11px] font-semibold text-subtle">{sug.reason}</p>
              </div>
              {sug.action && onApplyPriceSuggestion && (
                <button
                  type="button"
                  onClick={() => onApplyPriceSuggestion(sug)}
                  className="min-h-8 shrink-0 rounded-full bg-peach px-3 py-1 text-[11px] font-extrabold text-brand-ink transition hover:bg-brand hover:text-white"
                >
                  {sug.actionLabel || 'Apply'}
                </button>
              )}
            </div>
          ))}

          {(optimization.autoAppliedOptimizations?.length > 0 || optimization.dataQualityNotices?.length > 0) && (
            <p className="text-[11px] font-semibold text-subtle">
              {[...(optimization.autoAppliedOptimizations || []), ...(optimization.dataQualityNotices || [])].slice(0, 3).join(' · ')}
            </p>
          )}
        </div>
      )}

      {/* Active Auto-Selected Lowest Package Summary */}
      {activePkg && (
        <div
          data-testid="pricing-selected-summary"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-success/35 bg-success-bg/50 px-4 py-3"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {activePkg.id === lowestPackageId ? (
                <span data-testid="lowest-price-badge" className="inline-flex items-center gap-1 rounded-full bg-success px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                  <Award className="size-3" aria-hidden />{t('comparison:lowestPriceAvailable')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                  <CheckCircle2 className="size-3" aria-hidden />{t('itinerary:pricing.selectedPackage')}
                </span>
              )}
              <span className="text-xs font-bold text-ink">{activePkg.title}</span>
              <span className="text-[11px] font-semibold text-subtle">({activePkg.availabilityStatus})</span>
            </div>
            {activePkg.perCategoryBreakdown?.length > 1 && (
              <p className="mt-1 text-[11px] font-bold text-ink/85">
                {activePkg.perCategoryBreakdown.map((c) => `${c.shortLabel} (${c.count}): ${money(c.avgPerPersonInr, 'INR')}${t('itinerary:pricing.perPersonSuffix')}`).join(' · ')}
              </p>
            )}
            {activePkg.pricingBreakdown && (
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-semibold text-ink/80">
                {activePkg.pricingBreakdown.weekdayNights > 0 && (
                  <span className="rounded-full bg-white/80 px-2 py-0.5 ring-1 ring-line">
                    {activePkg.pricingBreakdown.weekdayNights} weekday night{activePkg.pricingBreakdown.weekdayNights > 1 ? 's' : ''}
                  </span>
                )}
                {activePkg.pricingBreakdown.weekendNights > 0 && (
                  <span className="rounded-full bg-peach px-2 py-0.5 font-bold text-brand-ink">
                    {activePkg.pricingBreakdown.weekendNights} weekend night{activePkg.pricingBreakdown.weekendNights > 1 ? 's' : ''} (+{money(activePkg.pricingBreakdown.weekendSurchargeInr, 'INR')})
                  </span>
                )}
                {activePkg.pricingBreakdown.seasonalSurchargeInr > 0 && (
                  <span className="rounded-full bg-peach/70 px-2 py-0.5 text-brand-ink">
                    Seasonal +{money(activePkg.pricingBreakdown.seasonalSurchargeInr, 'INR')}
                  </span>
                )}
                {activePkg.pricingBreakdown.holidaySurchargeInr > 0 && (
                  <span className="rounded-full bg-warning-bg px-2 py-0.5 text-warning">
                    Holiday +{money(activePkg.pricingBreakdown.holidaySurchargeInr, 'INR')}
                  </span>
                )}
                {activePkg.pricingBreakdown.offPeakDiscountInr > 0 && (
                  <span className="rounded-full bg-success-bg px-2 py-0.5 text-success">
                    Off-peak −{money(activePkg.pricingBreakdown.offPeakDiscountInr, 'INR')}
                  </span>
                )}
                {activePkg.pricingBreakdown.groupDiscountInr > 0 && (
                  <span className="rounded-full bg-success-bg px-2 py-0.5 text-success">
                    Group −{money(activePkg.pricingBreakdown.groupDiscountInr, 'INR')}
                  </span>
                )}
                {activePkg.pricingBreakdown.gstTaxesInr > 0 && (
                  <span className="rounded-full bg-white/80 px-2 py-0.5 ring-1 ring-line">
                    GST {money(activePkg.pricingBreakdown.gstTaxesInr, 'INR')}
                  </span>
                )}
                {activePkg.datePricing?.spansYearBoundary && (
                  <span className="rounded-full bg-white/80 px-2 py-0.5 ring-1 ring-line">Cross-year dates</span>
                )}
                {activePkg.datePricing?.includesLeapDay && (
                  <span className="rounded-full bg-white/80 px-2 py-0.5 ring-1 ring-line">Includes Feb 29 (leap day)</span>
                )}
              </div>
            )}
          </div>
          <div className="w-full sm:w-auto text-left sm:text-right">
            <p className="num text-lg font-extrabold text-ink">
              {money(activePkg.totalGroupPriceInr, 'INR')}
              <span className="ml-1.5 text-xs font-semibold text-subtle">
                ({money(activePkg.perPersonPriceInr, 'INR')}{t('itinerary:pricing.perPersonSuffix')})
              </span>
            </p>
          </div>
        </div>
      )}

      {/* Matching Packages Grid within [minGroupPriceInr, maxGroupPriceInr] */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rangedPackages.map((pkg) => {
          const isSelected = activePkg?.id === pkg.id;
          const isLowest = pkg.id === lowestPackageId;
          return (
            <div
              key={pkg.id}
              data-testid="pricing-package-card"
              data-selected={isSelected ? 'true' : 'false'}
              data-lowest={isLowest ? 'true' : 'false'}
              className={cx(
                'flex min-w-0 flex-col rounded-2xl border p-4 transition',
                isSelected
                  ? 'border-success bg-ivory ring-2 ring-success/25'
                  : 'border-line bg-white hover:border-brand-soft',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                {isLowest ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2.5 py-0.5 text-[10px] font-extrabold text-success">
                    <Sparkles className="size-3" aria-hidden />{t('comparison:lowestPriceAvailable')}
                  </span>
                ) : (
                  <span className="rounded-full bg-sand px-2.5 py-0.5 text-[10px] font-extrabold text-ink">
                    {pkg.kind === 'organized_package' ? t('itinerary:pricing.verifiedGroup') : pkg.transportLabel || t('itinerary:pricing.routePackageFallback')}
                  </span>
                )}
                <span className={cx(
                  'rounded-full px-2 py-0.5 text-[10px] font-bold',
                  pkg.pricingType === 'verified' ? 'bg-success-bg text-success' : 'bg-ivory text-subtle ring-1 ring-line',
                )}>
                  {pkg.availabilityStatus}
                </span>
              </div>

              <h3 className="mt-2 text-sm font-extrabold text-ink">
                {pkg.kind === 'organized_package'
                  ? pkg.title
                  : t('itinerary:pricing.routePackageTitle', { transport: pkg.transportLabel || t('comparison:modes.local'), style: t(`itinerary:form.styles.${pkg.style}`, { defaultValue: pkg.style }), stay: pkg.accommodationType })}
              </h3>
              <p className="mt-0.5 text-[11px] font-semibold text-subtle">{pkg.subtitle}</p>

              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-subtle">
                {pkg.departureDate && (
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="size-3 text-brand" aria-hidden />{shortDate(pkg.departureDate)}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <BedDouble className="size-3 text-brand" aria-hidden />{pkg.accommodationType}
                </span>
                {pkg.seatsAvailable != null && (
                  <span className="inline-flex items-center gap-1">
                    <Users className="size-3 text-brand" aria-hidden />{t('itinerary:pricing.seatsLeft', { count: pkg.seatsAvailable })}
                  </span>
                )}
              </div>

              {pkg.highlights?.length > 0 && (
                <p className="mt-2 text-[11px] leading-snug text-subtle">{pkg.highlights.slice(0, 2).join(' · ')}</p>
              )}

              <div className="mt-auto flex flex-wrap items-end justify-between gap-2 border-t border-line pt-3">
                <div className="min-w-0">
                  <p className="num text-base font-extrabold text-ink">{money(pkg.totalGroupPriceInr, 'INR')}</p>
                  <p className="num text-[11px] font-semibold text-subtle">{money(pkg.perPersonPriceInr, 'INR')}{t('itinerary:pricing.perPersonSuffix')}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {pkg.kind === 'organized_package' && pkg.bookUrl ? (
                    <Link
                      to={`${pkg.bookUrl}${agesQuery}`}
                      data-testid="pricing-book-btn"
                      className="inline-flex min-h-8 items-center rounded-full bg-peach px-2.5 py-1 text-[11px] font-extrabold text-brand-ink transition hover:bg-brand hover:text-white"
                    >
                      {t('itinerary:pricing.bookPackage')}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      data-testid="pricing-book-btn"
                      onClick={() => {
                        onSelectPackage?.(pkg);
                        setBookingModalPkg(pkg);
                      }}
                      className="min-h-8 rounded-full bg-peach px-2.5 py-1 text-[11px] font-extrabold text-brand-ink transition hover:bg-brand hover:text-white"
                    >
                      {t('itinerary:pricing.bookPackage')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectPackage?.(pkg)}
                    aria-pressed={isSelected}
                    className={cx(
                      'min-h-8 rounded-full px-3 py-1 text-xs font-extrabold transition',
                      isSelected ? 'bg-success text-white' : 'bg-ink text-white hover:bg-action',
                    )}
                  >
                    {isSelected ? t('itinerary:pricing.selectedBtn') : t('itinerary:pricing.selectBtn')}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Modal
        open={Boolean(bookingModalPkg)}
        onClose={() => setBookingModalPkg(null)}
        title={bookingModalPkg ? t('itinerary:pricing.modalTitle', { name: bookingModalPkg.transportLabel || bookingModalPkg.title }) : ''}
        footer={(
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              to={bookingModalPkg?.tripsSearchUrl || fallbackTripsSearchUrl}
              onClick={() => setBookingModalPkg(null)}
              className="text-xs font-extrabold text-brand-ink hover:underline"
            >
              {t('itinerary:pricing.browseGroupDepartures')}
            </Link>
            <Button variant="secondary" onClick={() => setBookingModalPkg(null)}>
              {t('common:close')}
            </Button>
          </div>
        )}
      >
        {bookingModalPkg && (
          <div data-testid="package-booking-modal" className="space-y-4">
            <div className="rounded-2xl border border-line bg-ivory p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-ink">{bookingModalPkg.title}</p>
                  <p className="mt-0.5 text-xs font-semibold text-subtle">{bookingModalPkg.subtitle}</p>
                  <p className="mt-1.5 text-xs text-subtle">
                    {bookingModalPkg.departureDate ? t('itinerary:pricing.travelDatePrefix', { date: shortDate(bookingModalPkg.departureDate) }) : t('itinerary:pricing.flexibleDates')}
                    {criteriaSummary?.travellers ? ` · ${t('comparison:travellers', { count: criteriaSummary.travellers })}` : ''}
                    {criteriaSummary?.summaryLabel ? ` (${criteriaSummary.summaryLabel})` : ''}
                  </p>
                </div>
                <div className="w-full sm:w-auto text-left sm:text-right">
                  <p className="num text-lg font-extrabold text-ink">{money(bookingModalPkg.totalGroupPriceInr, 'INR')}</p>
                  <p className="num text-xs font-semibold text-subtle">{money(bookingModalPkg.perPersonPriceInr, 'INR')}{t('itinerary:pricing.perPersonSuffix')}</p>
                </div>
              </div>
              {bookingModalPkg.perCategoryBreakdown?.length > 1 && (
                <p className="mt-2 border-t border-line pt-2 text-[11px] font-bold text-ink/85">
                  {bookingModalPkg.perCategoryBreakdown.map((c) => `${c.shortLabel} (${c.count}): ${money(c.avgPerPersonInr, 'INR')}${t('itinerary:pricing.perPersonSuffix')}`).join(' · ')}
                </p>
              )}
              {bookingModalPkg.budgetSummary?.breakdown?.length > 0 && (
                <dl className="mt-3 space-y-1 border-t border-line pt-2.5 text-xs">
                  {bookingModalPkg.budgetSummary.breakdown.map((row) => (
                    <div key={row.key} className="flex items-center justify-between gap-2">
                      <dt className="min-w-0 text-subtle">{row.label}</dt>
                      <dd className={cx('num shrink-0 font-bold', row.amountInr < 0 ? 'text-success' : 'text-ink')}>
                        {row.amountInr < 0 ? `−${money(Math.abs(row.amountInr), 'INR')}` : money(row.amountInr, 'INR')}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {bookingModalPkg.pricingBreakdown?.holidayNote && (
                <p className="mt-2 text-[11px] font-semibold text-warning">{bookingModalPkg.pricingBreakdown.holidayNote}</p>
              )}
            </div>

            {bookingModalPkg.bookingLinks?.length > 0 && (
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-subtle">
                  {t('itinerary:pricing.bookTransportTickets', { transport: bookingModalPkg.transportLabel || t('budget:categories.transport') })}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {bookingModalPkg.bookingLinks.map((link) => (
                    <a
                      key={`${link.provider}-${link.url}`}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-extrabold text-ink transition hover:border-brand hover:bg-peach/40 hover:text-brand-ink"
                    >
                      <span>{link.provider}</span>
                      <ExternalLink className="size-3.5" aria-hidden />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {bookingModalPkg.stayBookingLinks?.length > 0 && (
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-subtle">
                  {t('itinerary:pricing.bookStayHeading', { stay: bookingModalPkg.accommodationType, place: criteriaSummary?.to || bookingModalPkg.destinationName || t('common:map.destination') })}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {bookingModalPkg.stayBookingLinks.map((link) => (
                    <a
                      key={`${link.provider}-${link.url}`}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-extrabold text-ink transition hover:border-brand hover:bg-peach/40 hover:text-brand-ink"
                    >
                      <span>{link.provider}</span>
                      <ExternalLink className="size-3.5" aria-hidden />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {verifiedGroupOptions.length > 0 && (
              <div className="rounded-2xl border border-line bg-white p-3.5">
                <p className="text-xs font-extrabold uppercase tracking-wider text-subtle">
                  {t('itinerary:pricing.orManagedGroups')}
                </p>
                <div className="mt-2 space-y-2">
                  {verifiedGroupOptions.slice(0, 3).map((orgPkg) => (
                    <div key={orgPkg.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ivory px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-extrabold text-ink">{orgPkg.title}</p>
                        <p className="text-[11px] font-semibold text-subtle">
                          {orgPkg.departureDate ? shortDate(orgPkg.departureDate) : ''} · {money(orgPkg.totalGroupPriceInr, 'INR')}
                        </p>
                      </div>
                      <Link
                        to={`${orgPkg.bookUrl}${agesQuery}`}
                        onClick={() => setBookingModalPkg(null)}
                        className="min-h-8 rounded-full bg-peach px-3 py-1 text-[11px] font-extrabold text-brand-ink hover:bg-brand hover:text-white"
                      >
                        {t('itinerary:pricing.bookVerifiedGroup')}
                      </Link>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </section>
  );
}
