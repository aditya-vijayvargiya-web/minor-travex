import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, BusFront, Clock, ExternalLink, Hotel, Plane, TrainFront, TrendingDown, Zap } from 'lucide-react';
import { getRoutePrices } from '../lib/discover';
import useAsync from '../lib/useAsync';
import { money } from '../lib/format';
import LocationAutocomplete from './LocationAutocomplete';
import { cx } from './ui';

const MODE_ICON = {
  bus: BusFront,
  train: TrainFront,
  flight: Plane,
};

export default function RoutePriceComparison({ from: initialFrom = 'Delhi', to, className }) {
  const { t } = useTranslation(['comparison', 'common']);
  const [originDraft, setOriginDraft] = useState(initialFrom || 'Delhi');
  const [origin, setOrigin] = useState(initialFrom || 'Delhi');

  const { data, loading, error } = useAsync(
    ({ signal } = {}) => (to ? getRoutePrices(origin, to, { signal }) : Promise.resolve(null)),
    [origin, to],
  );

  if (!to) return null;

  const availableModes = (data?.modes || []).filter((m) => m.available && m.avgPrice);
  const maxAvg = availableModes.length ? Math.max(...availableModes.map((m) => m.avgPrice)) : 0;
  const cheapest = availableModes.find((m) => m.mode === data?.cheapestMode);
  const priciest = availableModes.length ? availableModes.reduce((a, b) => (b.avgPrice > a.avgPrice ? b : a), availableModes[0]) : null;
  const savings = cheapest && priciest && priciest.avgPrice > cheapest.avgPrice ? priciest.avgPrice - cheapest.avgPrice : 0;

  return (
    <div className={cx('rounded-[24px] border border-line bg-white p-4 sm:p-6', className)}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-ink">{t('comparison:routePriceCard.eyebrow')}</p>
          <h3 className="mt-1 text-lg font-extrabold text-ink sm:text-xl">
            {origin} → {to}
            {data?.distanceKm ? <span className="mt-0.5 block text-sm font-semibold text-subtle sm:mt-0 sm:ml-2 sm:inline">{t('comparison:routePriceCard.distanceApprox', { km: data.distanceKm })}</span> : null}
          </h3>
        </div>
        <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
          <LocationAutocomplete
            label={t('comparison:routePriceCard.fromLabel')}
            value={originDraft}
            onChange={(v) => setOriginDraft(v)}
            onSelect={(loc) => { setOriginDraft(loc.name); setOrigin(loc.name); }}
            placeholder={t('comparison:routePriceCard.fromPlaceholder')}
            className="w-full sm:w-56"
          />
          <button
            type="button"
            onClick={() => { if (originDraft.trim().length >= 2) setOrigin(originDraft.trim()); }}
            className="h-11 shrink-0 rounded-xl bg-ink px-3.5 text-xs font-extrabold text-white hover:bg-action"
          >
            {t('common:update')}
          </button>
          <Link
            to={`/plan?from=${encodeURIComponent(origin)}&to=${encodeURIComponent(to)}`}
            className="inline-flex h-11 shrink-0 items-center gap-1 rounded-xl bg-peach px-3.5 text-xs font-extrabold text-brand-ink hover:bg-brand hover:text-white"
          >
            {t('comparison:routePriceCard.planRoute')}<ArrowRight className="size-3.5 shrink-0" aria-hidden />
          </Link>
        </div>
      </div>

      {loading && (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-32 animate-pulse rounded-2xl bg-sand" />)}
        </div>
      )}

      {!loading && error && (
        <p className="mt-4 rounded-xl bg-danger-bg px-4 py-3 text-sm font-semibold text-danger">{error}</p>
      )}

      {!loading && !error && data && (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.modes.map((m) => {
              const Icon = MODE_ICON[m.mode] || BusFront;
              const isCheapest = m.available && data.cheapestMode === m.mode;
              const isFastest = m.available && data.fastestMode === m.mode;
              return (
                <div
                  key={m.mode}
                  className={cx(
                    'flex min-w-0 flex-col rounded-2xl border p-4 transition',
                    !m.available
                      ? 'border-line bg-sand/40'
                      : isCheapest ? 'border-brand/60 bg-ivory' : 'border-line bg-white',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="grid size-8 place-items-center rounded-xl bg-peach text-brand-ink">
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <div>
                        <p className="text-sm font-extrabold text-ink">{m.label}</p>
                        <p className="text-[11px] font-semibold text-ink/75">{m.sublabel}</p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {isCheapest && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-extrabold text-success">
                        <TrendingDown className="size-3" aria-hidden />{t('comparison:routePriceCard.cheapest')} · Lowest Price Available
                      </span>
                    )}
                    {isFastest && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-peach px-2 py-0.5 text-[11px] font-extrabold text-action-hover">
                        <Zap className="size-3" aria-hidden />{t('comparison:routePriceCard.fastest')}
                      </span>
                    )}
                    {m.available && (
                      <span className={cx(
                        'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-extrabold',
                        m.pricingType === 'verified' ? 'bg-success-bg text-success' : 'bg-sand text-subtle',
                      )}>
                        {m.pricingType === 'verified'
                          ? 'Live API'
                          : m.inventoryType === 'schedule_only'
                            ? 'Live Schedule'
                            : m.pricingType}
                      </span>
                    )}
                  </div>

                  {m.available ? (
                    <div className="mt-3">
                      <p className="num text-lg font-extrabold text-ink">
                        {money(m.minPrice, 'INR')} – {money(m.maxPrice, 'INR')}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-ink/75">
                        <Clock className="size-3.5 text-brand" aria-hidden />
                        Est. {m.duration} · Typical ~{money(m.avgPrice, 'INR')}
                      </p>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs font-semibold text-ink/75">{m.note}</p>
                  )}
                </div>
              );
            })}
          </div>

          {availableModes.length > 1 && maxAvg > 0 && (
            <div className="mt-5 rounded-2xl bg-ivory p-4 ring-1 ring-line">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-ink/75">{t('comparison:routePriceCard.typicalFare')}</p>
                {savings > 0 && cheapest && priciest && (
                  <p className="text-xs font-extrabold text-success">
                    {cheapest.label} · −{money(savings, 'INR')}
                  </p>
                )}
              </div>
              <div className="mt-3 space-y-2.5">
                {availableModes.map((m) => {
                  const pct = Math.max(12, Math.round((m.avgPrice / maxAvg) * 100));
                  return (
                    <div key={m.mode} className="grid grid-cols-[minmax(52px,auto)_1fr_minmax(68px,auto)] items-center gap-2.5 text-xs font-bold sm:gap-3">
                      <span className="text-ink">{m.label}</span>
                      <div className="h-2.5 overflow-hidden rounded-full bg-white/80 ring-1 ring-line">
                        <div
                          className={cx('h-full rounded-full transition-all', m.mode === data.cheapestMode ? 'bg-success' : 'bg-brand')}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="num text-right text-ink">{money(m.avgPrice, 'INR')}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <p className="mt-3 text-[11px] text-subtle">{data.disclaimer}</p>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <span className="text-xs font-extrabold text-subtle">{t('comparison:labels.booking')}:</span>
            {[
              ['RedBus', `https://www.redbus.in/bus-tickets/${encodeURIComponent(origin.toLowerCase())}-to-${encodeURIComponent(to.toLowerCase())}`, BusFront],
              ['IRCTC', 'https://www.irctc.co.in/nget/train-search', TrainFront],
              ['Google Flights', `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${origin} to ${to}`)}`, Plane],
              ['Skyscanner', `https://www.skyscanner.co.in/transport/flights/?q=${encodeURIComponent(`${origin} to ${to}`)}`, Plane],
              ['MakeMyTrip', 'https://www.makemytrip.com/flights/', Plane],
              [`Booking.com (${to})`, `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(to)}`, Hotel],
              [`Agoda (${to})`, `https://www.agoda.com/search?textToSearch=${encodeURIComponent(to)}`, Hotel],
              [`Expedia (${to})`, `https://www.expedia.com/Hotel-Search?destination=${encodeURIComponent(to)}`, Hotel],
            ].map(([label, href, Icon]) => (
              <a
                key={label}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-ivory/80 px-3 py-1.5 text-xs font-bold text-ink ring-1 ring-line transition hover:border-brand hover:bg-peach/40 hover:text-brand-ink sm:min-h-9"
              >
                <Icon className="size-3.5 shrink-0 text-brand" aria-hidden />
                <span>{label}</span>
                <ExternalLink className="size-3 shrink-0 opacity-60" aria-hidden />
              </a>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
