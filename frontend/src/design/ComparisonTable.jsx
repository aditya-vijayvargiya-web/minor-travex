import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BadgeCheck, ChevronDown, ChevronUp, X } from 'lucide-react';
import { money, shortDate, duration } from '../lib/format';
import { compareRows } from '../lib/discovery';
import { summarizeTravellerAges } from '../lib/validation';
import { AvailabilityBadge } from './Booking';
import { NotStated, DataBadge } from './Feedback';
import { usePaths } from './context';

function ItineraryCell({ items }) {
  const { t } = useTranslation(['trips', 'itinerary']);
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, 5);
  return (
    <div>
      <ol className="space-y-1 text-[13px]">
        {shown.map((d) => (
          <li key={d.day}>
            <span className="font-bold">{t('itinerary:tab.dayHeader', { day: d.day, title: d.title })}</span>
            {d.stay && <span className="block text-[11px] text-subtle">{t('trips:compare.rows.accommodation')}: {d.stay}</span>}
          </li>
        ))}
      </ol>
      {items.length > 5 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1.5 inline-flex items-center gap-1 text-xs font-bold text-brand-ink hover:underline"
        >
          {expanded ? <><ChevronUp className="size-3.5" />{t('trips:detail.overview')}</> : <><ChevronDown className="size-3.5" />{items.length}</>}
        </button>
      )}
    </div>
  );
}

const buildRenderers = (travellers, ageSummary, t) => ({
  price: (v, trip) => {
    const count = Math.max(1, Number(travellers) || 1);
    const total = v * count;
    return (
      <div>
        <span className="num text-lg font-extrabold">{money(total, trip.currency)}</span>
        <span className="block text-xs font-semibold text-subtle">
          {count > 1 ? `${money(v, trip.currency)} × ${t('comparison:travellers', { count })}` : t('trips:catalog.perPerson')}
        </span>
        {ageSummary?.allValid && ageSummary.summaryLabel && (
          <span className="mt-0.5 block text-[11px] font-semibold text-brand-ink">
            {ageSummary.summaryLabel}
          </span>
        )}
      </div>
    );
  },
  departures: (v) => (
    <ul className="space-y-2">
      {v.slice(0, 4).map((d) => <li key={d._id} className="flex flex-wrap items-center gap-2"><span className="font-bold">{shortDate(d.startDate)}</span><AvailabilityBadge departure={d} /></li>)}
      {v.length > 4 && <li className="text-xs text-subtle">+{v.length - 4}</li>}
    </ul>
  ),
  duration: (v) => duration(v.days, v.nights),
  from: (v, trip) => (
    <div>
      <p className="font-semibold">{v.join(', ')}</p>
      {trip.pickupInfo && <p className="mt-1 text-xs text-subtle">{trip.pickupInfo}</p>}
    </div>
  ),
  itinerary: (v) => <ItineraryCell items={v} />,
  activities: (v) => <ul className="space-y-1">{v.slice(0, 6).map((x) => <li key={x}>• {x}</li>)}</ul>,
  inclusions: (v) => <ul className="space-y-1">{v.map((x) => <li key={x}>• {x}</li>)}</ul>,
  exclusions: (v) => <ul className="space-y-1">{v.map((x) => <li key={x}>• {x}</li>)}</ul>,
  reviews: (v) => <span className="font-bold">{v.average} / 5 ({t('trips:detail.reviewsCount', { count: v.count })})</span>,
  organiser: (op) => (
    <span>
      <span className="font-bold">{op.businessName}</span>
      <span className="mt-0.5 flex items-center gap-1 text-xs text-subtle">
        {op.verified ? <><BadgeCheck className="size-3.5 shrink-0 text-success" aria-hidden /><span>{t('common:verified')}</span></> : t('trips:detail.notYetVerified')}
        {op.location ? ` · ${op.location}` : ''}
      </span>
    </span>
  ),
});

const ROW_LABEL_KEYS = {
  destination: 'trips:compare.rows.destination',
  price: 'trips:compare.rows.price',
  departures: 'trips:compare.rows.nextDeparture',
  duration: 'trips:compare.rows.duration',
  from: 'trips:compare.rows.startLocation',
  accommodation: 'trips:compare.rows.accommodation',
  itinerary: 'trips:detail.itinerary',
  transport: 'trips:compare.rows.transport',
  meals: 'trips:compare.rows.meals',
  inclusions: 'trips:compare.rows.inclusions',
  exclusions: 'trips:compare.rows.exclusions',
  cancellation: 'trips:compare.rows.cancellation',
  organiser: 'trips:compare.rows.organiser',
};

function Cell({ row, cell, trip, renderers, t }) {
  if (cell.missing) return <NotStated>{t('common:states.notStated')}</NotStated>;
  return renderers[row.key] ? renderers[row.key](cell.value, trip) : cell.value;
}

function TravellerFitCell({ trip, travellers, ageSummary }) {
  const { t } = useTranslation(['trips']);
  const open = (trip.departures || []).filter((d) => d.availability === 'available');
  if (!open.length) return <NotStated>{t('compareExtra.noOpenDeparture')}</NotStated>;
  const maxSeats = Math.max(...open.map((d) => Number(d.seatsAvailable) || 0));
  const fits = maxSeats >= travellers;
  const accommHay = `${trip.accommodation || ''} ${(trip.itinerary || []).map((d) => d.stay || '').join(' ')}`.toLowerCase();
  const actHay = `${trip.title || ''} ${(trip.activities || []).join(' ')} ${(trip.highlights || []).join(' ')}`.toLowerCase();
  const notes = [];
  if (ageSummary?.allValid) {
    if ((ageSummary.children > 0 || ageSummary.seniors > 0) && /\b(dorm|hostel|camp|tent|triple sharing|bunk)\b/i.test(accommHay)) {
      notes.push(t('compareExtra.sharedStayNote'));
    } else if (ageSummary.seniors > 0) {
      notes.push(t('compareExtra.seniorNote'));
    } else if (ageSummary.children > 0) {
      notes.push(t('compareExtra.familyNote'));
    }
    if ((ageSummary.infants + ageSummary.youngChildren > 0 || ageSummary.seniors > 0) && /\b(rafting|paragliding|trek|bungee|scuba|skydiving|atv)\b/i.test(actHay)) {
      notes.push(t('compareExtra.trekNote'));
    }
  }
  return (
    <div>
      <span className={`font-bold ${fits ? 'text-success' : 'text-danger'}`}>
        {fits ? t('compareExtra.fitsTravellers', { count: travellers }) : t('compareExtra.onlySeatsLeft', { count: maxSeats })}
      </span>
      <span className="mt-0.5 block text-xs text-subtle">{t('compareExtra.maxSeatsDeparture', { count: maxSeats })}</span>
      {notes.map((n) => (
        <span key={n} className="mt-1 block text-[11px] font-semibold text-brand-ink">{n}</span>
      ))}
    </div>
  );
}

function TripHead({ t, onRemove, paths, compact = false }) {
  const { t: tCommon } = useTranslation('common');
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <Link to={paths.trip(t.slug)} className={`${compact ? 'text-[15px]' : 'text-base'} min-w-0 font-extrabold leading-snug [overflow-wrap:anywhere] hover:text-brand-ink`}>{t.title}</Link>
        {onRemove && <button type="button" onClick={() => onRemove(t.slug)} className="-mr-1 -mt-1 grid size-10 shrink-0 place-items-center rounded-full hover:bg-sand sm:size-8" aria-label={tCommon('ui.removeItem', { item: t.title })}><X className="size-4" /></button>}
      </div>
      <p className="mt-1 text-xs font-semibold text-subtle">{t.destination}</p>
      <DataBadge trip={t} className="mt-2" />
    </>
  );
}

function StackedComparison({ trips, rows, bySlug, onRemove, paths, renderers, travellers, ageSummary, highlightDiffs, t }) {
  const scrollWrap = trips.length > 2;
  const cols = { gridTemplateColumns: `repeat(${trips.length}, minmax(${scrollWrap ? '152px' : '0'}, 1fr))` };
  return (
    <div className="overflow-x-auto rounded-[24px] bg-white ring-1 ring-line sm:hidden">
      <div className={scrollWrap ? 'min-w-[480px]' : ''}>
        <div className="grid gap-3 border-b border-line bg-white/95 p-4" style={cols}>
          {trips.map((tr) => <div key={tr.slug} className="min-w-0"><TripHead t={tr} onRemove={onRemove} paths={paths} compact /></div>)}
        </div>
        <section className="border-t border-line p-4" aria-label={t('trips:catalog.travellersCount')}>
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('comparison:travellers', { count: travellers })}</h3>
          <div className="mt-2 grid gap-3 text-[14px] font-medium" style={cols}>
            {trips.map((tr) => (
              <div key={tr.slug} className="min-w-0"><TravellerFitCell trip={tr} travellers={travellers} ageSummary={ageSummary} /></div>
            ))}
          </div>
        </section>
        {rows.map((r) => {
          const label = ROW_LABEL_KEYS[r.key] ? t(ROW_LABEL_KEYS[r.key]) : r.label;
          return (
            <section key={r.key} className={`border-t border-line p-4 ${highlightDiffs && r.differs ? 'bg-peach/15' : ''}`} aria-label={label}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-subtle">{label}</h3>
              </div>
              <div className="mt-2 grid gap-3 text-[14px] font-medium [overflow-wrap:anywhere]" style={cols}>
                {r.cells.map((c) => (
                  <div key={c.slug} className="min-w-0">
                    <span className="sr-only">{bySlug.get(c.slug)?.title}: </span>
                    <Cell row={r} cell={c} trip={bySlug.get(c.slug)} renderers={renderers} t={t} />
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default function ComparisonTable({ trips, onRemove, travellers = 1, travellerAges = [], highlightDiffs = true }) {
  const { t } = useTranslation(['trips', 'common', 'comparison', 'itinerary']);
  const paths = usePaths();
  const rows = compareRows(trips);
  const bySlug = new Map(trips.map((tr) => [tr.slug, tr]));
  const ageSummary = travellerAges?.length === travellers ? summarizeTravellerAges(travellerAges) : null;
  const renderers = buildRenderers(travellers, ageSummary, t);
  return (
    <>
      <StackedComparison trips={trips} rows={rows} bySlug={bySlug} onRemove={onRemove} paths={paths} renderers={renderers} travellers={travellers} ageSummary={ageSummary} highlightDiffs={highlightDiffs} t={t} />
      <div className="hidden overflow-x-auto rounded-[24px] bg-white ring-1 ring-line sm:block" tabIndex={0} role="region" aria-label={t('trips:compare.title')}>
        <table className="w-full min-w-[640px] border-collapse text-left text-[14px]">
          <caption className="sr-only">{t('trips:compare.title')}</caption>
          <thead>
            <tr>
              <td className="sticky left-0 z-10 w-32 bg-white p-4 md:w-40" />
              {trips.map((tr) => (
                <th key={tr.slug} scope="col" className="min-w-[185px] border-l border-line p-4 align-top md:min-w-[210px]">
                  <TripHead t={tr} onRemove={onRemove} paths={paths} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-line">
              <th scope="row" className="sticky left-0 z-10 bg-white p-4 align-top text-xs font-extrabold uppercase tracking-wider text-subtle">
                {t('trips:catalog.travellersCount')}
              </th>
              {trips.map((tr) => (
                <td key={tr.slug} className="border-l border-line p-4 align-top font-medium [overflow-wrap:anywhere]">
                  <TravellerFitCell trip={tr} travellers={travellers} ageSummary={ageSummary} />
                </td>
              ))}
            </tr>
            {rows.map((r) => {
              const diffRow = highlightDiffs && r.differs;
              const label = ROW_LABEL_KEYS[r.key] ? t(ROW_LABEL_KEYS[r.key]) : r.label;
              return (
                <tr key={r.key} className={`border-t border-line ${diffRow ? 'bg-peach/15' : ''}`}>
                  <th scope="row" aria-label={label} className={`sticky left-0 z-10 p-4 align-top text-xs font-extrabold uppercase tracking-wider text-subtle ${diffRow ? 'bg-[#FFF5EC]' : 'bg-white'}`}>
                    <span>{label}</span>
                  </th>
                  {r.cells.map((c) => (
                    <td key={c.slug} className="border-l border-line p-4 align-top font-medium [overflow-wrap:anywhere]">
                      <Cell row={r} cell={c} trip={bySlug.get(c.slug)} renderers={renderers} t={t} />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
