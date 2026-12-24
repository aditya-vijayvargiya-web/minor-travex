import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  MapPin, Clock, Users, BusFront, BedDouble, Utensils, Check, X, ChevronDown, BadgeCheck, Phone, Mail, AtSign, Globe,
  CalendarDays, Minus, Plus, Flag, ShieldAlert, Star, Images, ChevronLeft, ChevronRight, Navigation, Info, Share2, ExternalLink, Compass,
} from 'lucide-react';
import api from '../lib/api';
import { getTrip } from '../lib/catalog';
import useAsync from '../lib/useAsync';
import { useAuth } from '../lib/auth';
import { Button, Badge, SafeImage, Spinner, EmptyState, Notice, Modal, Select, Textarea, cx } from '../components/ui';
import ShareTripModal from '../components/ShareTripModal';
const TripMap = lazy(() => import('../components/TripMap'));
import DestinationWeatherCard from '../components/DestinationWeatherCard';
import RoutePriceComparison from '../components/RoutePriceComparison';
import TravellerAgesField from '../components/TravellerAgesField';
import { TripCard, SaveToggle } from '../design/Cards';
import { PlaceArt } from '../scenes';
import { CompareToggle } from '../design/Compare';
import { AvailabilityBadge } from '../design/Booking';
import { AIInput } from '../design/Inputs';
import { DemoBadge } from '../design/Feedback';
import { askTripQuestion } from '../lib/discover';
import { money, dateRange, durationLong, date, weekdayDate, CATEGORY_LABELS } from '../lib/format';
import { writeTravelDraft } from '../lib/travelDraft';
import { resizeTravellerAges, summarizeTravellerAges, travellerAgeError } from '../lib/validation';

function Section({ id, title, children, className }) {
  return (
    <section id={id} className={cx('scroll-mt-28 border-t border-line pt-8', className)}>
      <h2 className="mb-4 text-xl font-extrabold sm:text-2xl">{title}</h2>
      {children}
    </section>
  );
}

function Gallery({ images, media = [], title, fallbackPlace = null }) {
  const { t } = useTranslation(['common', 'trips']);
  const [open, setOpen] = useState(null);
  const mediaByUrl = useMemo(() => new Map((media || []).filter((m) => m?.url).map((m) => [m.url, m])), [media]);
  if (!images.length) {
    return (
      <div className="relative h-[280px] overflow-hidden rounded-[28px] bg-gradient-to-br from-peach via-sand to-ivory ring-1 ring-line sm:h-[360px]">
        {fallbackPlace ? (
          <PlaceArt place={fallbackPlace} className="size-full [&>svg]:size-full" />
        ) : (
          <div className="grid size-full place-items-center p-6 text-center">
            <div>
              <Compass className="mx-auto size-10 text-brand" aria-hidden />
              <p className="mt-2 text-lg font-extrabold text-ink">{title}</p>
              <p className="mt-1 text-xs font-semibold text-subtle">{t('trips:detailExtra.galleryUnavailable')}</p>
            </div>
          </div>
        )}
      </div>
    );
  }
  const list = images;
  const openMeta = open != null ? mediaByUrl.get(list[open]) : null;
  return (
    <>
      <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 sm:hidden">
        {list.map((src, i) => {
          const meta = mediaByUrl.get(src);
          return (
            <button key={i} type="button" onClick={() => setOpen(i)} className="relative aspect-[4/3] w-[88%] shrink-0 snap-center overflow-hidden rounded-3xl">
              <SafeImage src={src} alt={meta?.caption || `${title} photo ${i + 1}`} eager={i === 0} className="size-full" sizes="90vw" />
              {meta?.attractionName && (
                <span className="pointer-events-none absolute bottom-3 left-3 max-w-[65%] truncate rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-sm">
                  {meta.attractionName}
                </span>
              )}
              <span className="glass absolute bottom-3 right-3 rounded-full px-2.5 py-1 text-xs font-bold">{i + 1}/{list.length}</span>
            </button>
          );
        })}
      </div>
      <div className="relative hidden h-[460px] grid-cols-4 grid-rows-2 gap-2 overflow-hidden rounded-[28px] sm:grid lg:h-[520px]">
        {list.slice(0, 4).map((src, i, displayed) => {
          const meta = mediaByUrl.get(src);
          return (
            <button key={i} type="button" onClick={() => setOpen(i)} className={cx('group relative overflow-hidden', i === 0 ? 'col-span-2 row-span-2' : displayed.length < 5 && i === displayed.length - 1 ? 'col-span-2 row-span-1' : '', displayed.length === 1 && 'col-span-4')}>
              <SafeImage src={src} alt={meta?.caption || `${title} photo ${i + 1}`} eager={i === 0} sizes={i === 0 ? '50vw' : '25vw'} className="size-full transition duration-700 group-hover:scale-[1.03]" />
              {meta?.attractionName && !(list.length > 1 && i === displayed.length - 1) && (
                <span className="pointer-events-none absolute bottom-2.5 left-2.5 max-w-[85%] truncate rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] font-semibold text-white/95 backdrop-blur-sm">
                  {meta.attractionName}{meta.credit ? ` · ${meta.credit}` : ''}
                </span>
              )}
            </button>
          );
        })}
        {list.length > 1 && (
          <button type="button" onClick={() => setOpen(0)} className="glass absolute bottom-4 right-4 flex items-center gap-2 rounded-full px-4 py-2 text-sm font-bold"><Images className="size-4" />{t('ui.viewAllPhotos', { count: list.length })}</button>
        )}
      </div>
      {open != null && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-ink/95 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={t('ui.photoViewer')} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(null); }}>
          <button type="button" className="absolute right-3 top-3 z-10 grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25 sm:right-4 sm:top-4" onClick={() => setOpen(null)} aria-label={t('close')} autoFocus><X className="size-6" /></button>
          <div className="relative flex w-full max-w-5xl items-center justify-center px-12 sm:px-16">
            <button type="button" className="absolute left-0 z-10 grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25" onClick={() => setOpen((open - 1 + list.length) % list.length)} aria-label={t('ui.previousPhoto')}><ChevronLeft className="size-6" /></button>
            <SafeImage src={list[open]} alt={openMeta?.caption || `${title} photo ${open + 1}`} eager widths={[800, 1200, 1600, 2000]} sizes="90vw" className="max-h-[72dvh] w-auto max-w-full rounded-2xl object-contain sm:max-h-[78dvh]" />
            <button type="button" className="absolute right-0 z-10 grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25" onClick={() => setOpen((open + 1) % list.length)} aria-label={t('ui.nextPhoto')}><ChevronRight className="size-6" /></button>
          </div>
          <div className="mt-3 max-w-2xl text-center text-xs text-white/85">
            {openMeta?.caption && <p className="text-sm font-bold text-white">{openMeta.caption}</p>}
            <p className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
              <span>{open + 1} / {list.length}</span>
              {openMeta?.locationName && <span>· {openMeta.locationName}</span>}
              {openMeta?.credit && <span>· Photo: {openMeta.credit}</span>}
              {openMeta?.license && <span>({openMeta.license})</span>}
              {openMeta?.sourceUrl && (
                <a href={openMeta.sourceUrl} target="_blank" rel="noreferrer noopener" className="underline hover:text-white">
                  Image source
                </a>
              )}
            </p>
          </div>
        </div>
      )}
    </>
  );
}

function getLowestDepartureMeta(departures = [], minSeats = 1) {
  const valid = (departures || []).filter((d) => d.isBookable && d.seatsAvailable >= minSeats);
  if (!valid.length) return { valid: [], cheapest: null, minPrice: null, maxPrice: null };
  const sorted = [...valid].sort((a, b) => (
    a.price - b.price || new Date(a.startDate) - new Date(b.startDate)
  ));
  return {
    valid,
    cheapest: sorted[0],
    minPrice: sorted[0].price,
    maxPrice: sorted[sorted.length - 1].price,
  };
}

function assessPackageFitForAges(trip, ages) {
  const summary = summarizeTravellerAges(ages);
  if (!summary.allValid) return null;
  const notes = [];
  const accommHay = `${trip.accommodation || ''} ${(trip.itinerary || []).map((d) => d.stay || '').join(' ')}`.toLowerCase();
  const actHay = `${trip.title || ''} ${(trip.activities || []).join(' ')} ${(trip.highlights || []).join(' ')} ${(trip.itinerary || []).map((d) => `${d.title} ${d.description}`).join(' ')}`.toLowerCase();
  if ((summary.children > 0 || summary.seniors > 0) && /\b(dorm|hostel|camp|tent|triple sharing|bunk)\b/i.test(accommHay)) {
    notes.push('Stay mentions dorm/camp/sharing — confirm private family or ground-floor room options with the organiser.');
  } else if (summary.seniors > 0) {
    notes.push('Senior traveller(s): ask organiser for lower-berth / ground-floor room assistance.');
  } else if (summary.children > 0) {
    notes.push('Child traveller(s): confirm extra-bed / child meal options with the organiser.');
  }
  if ((summary.infants + summary.youngChildren > 0 || summary.seniors > 0) && /\b(rafting|paragliding|trek|bungee|scuba|skydiving|atv|high.?altitude|summit)\b/i.test(actHay)) {
    notes.push('Itinerary includes trekking/adventure activities — verify minimum age (12+) and exertion limits before booking.');
  }
  return { summary, notes };
}

function BookingPanel({
  trip,
  departureId,
  setDepartureId,
  seats,
  onChangeSeats,
  seatAges,
  setSeatAges,
  ageSubmitted,
  ageTouched,
  setAgeTouched,
  onBook,
  idPrefix = 'detail-age',
  embedded = false,
}) {
  const { t } = useTranslation(['trips', 'common']);
  const dep = trip.departures.find((d) => d._id === departureId);
  const maxSeats = dep ? Math.min(10, dep.seatsAvailable) : 1;
  useEffect(() => { if (seats > maxSeats) onChangeSeats(Math.max(1, maxSeats), false); }, [maxSeats, seats, onChangeSeats]);
  const bookable = trip.departures.filter((d) => d.isBookable);
  const { minPrice, maxPrice, cheapest } = getLowestDepartureMeta(trip.departures, seats);
  const fit = assessPackageFitForAges(trip, seatAges);
  const opt = trip.optimization || null;
  const cheaperOptDep = cheapest && dep && cheapest._id !== dep._id && cheapest.price < dep.price ? cheapest : null;

  return (
    <div className={embedded ? '' : 'rounded-3xl border border-line bg-white p-5 shadow-soft sm:p-6'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] font-bold uppercase tracking-wider text-subtle">{t('trips:catalog.priceFrom')}</p>
        {minPrice != null && maxPrice != null && (
          <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-[10px] font-extrabold text-success">
            {dep && dep.price === minPrice ? 'Lowest Price Available' : `Available: ${money(minPrice, trip.currency)}–${money(maxPrice, trip.currency)}`}
          </span>
        )}
      </div>
      <p className="num text-3xl font-extrabold">{money(dep ? dep.price : (minPrice ?? trip.priceFrom), trip.currency)}<span className="text-base font-semibold text-subtle"> /{t('trips:catalog.perPerson')}</span></p>
      {minPrice != null && maxPrice != null && maxPrice > minPrice && (
        <p className="mt-0.5 text-xs font-semibold text-subtle">
          Available departure range: {money(minPrice, trip.currency)} – {money(maxPrice, trip.currency)} / {t('trips:catalog.perPerson')}
        </p>
      )}
      {opt && (cheaperOptDep || opt.closingSoonCount > 0 || opt.lowSeatCount > 0 || (opt.needsAlternativeTrip && trip.similar?.length > 0)) && (
        <div data-testid="trip-availability-optimization" className="mt-3 space-y-1.5 rounded-2xl border border-brand/25 bg-peach/35 p-3 text-xs">
          {cheaperOptDep && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-ink">
                Save {money(dep.price - cheaperOptDep.price, trip.currency)}/person on {dateRange(cheaperOptDep.startDate, cheaperOptDep.endDate)}
              </span>
              <button
                type="button"
                onClick={() => setDepartureId(cheaperOptDep._id)}
                className="rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-extrabold text-white hover:bg-action"
              >
                Switch
              </button>
            </div>
          )}
          {opt.closingSoonCount > 0 && (
            <p className="font-semibold text-warning">
              {opt.closingSoonCount} departure(s) close booking within 72 hours.
            </p>
          )}
          {opt.lowSeatCount > 0 && (
            <p className="font-semibold text-brand-ink">
              High demand: {opt.lowSeatCount} departure(s) have 4 or fewer seats left.
            </p>
          )}
          {opt.needsAlternativeTrip && trip.similar?.length > 0 && (
            <a href="#similar" className="inline-block font-extrabold text-brand-ink underline">
              All dates full or unavailable — view similar trips
            </a>
          )}
        </div>
      )}

      {trip.departures.length === 0 ? (
        <Notice className="mt-5" title={t('trips:catalog.noOpenDepartures')}>{t('common:states.noData')}</Notice>
      ) : (
        <>
          <p className="mb-2 mt-5 text-sm font-bold">{t('trips:detail.departures')}</p>
          <div className="max-h-[300px] space-y-2 overflow-y-auto pr-1" role="radiogroup" aria-label={t('trips:detail.departures')}>
            {trip.departures.map((d) => {
              const fitsSeats = d.isBookable && d.seatsAvailable >= seats;
              const active = d._id === departureId;
              const low = d.seatsAvailable > 0 && d.seatsAvailable <= 5;
              const isCheapest = fitsSeats && minPrice != null && d.price === minPrice;
              return (
                <button key={d._id} type="button" role="radio" aria-checked={active} disabled={!fitsSeats} onClick={() => setDepartureId(d._id)}
                  className={cx('flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition',
                    active ? 'border-brand bg-peach/40 ring-2 ring-brand/20' : 'border-line hover:border-brand-soft', !fitsSeats && 'cursor-not-allowed opacity-55 hover:border-line')}>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-[15px] font-bold">
                      <span>{dateRange(d.startDate, d.endDate)}</span>
                      {isCheapest && (
                        <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-extrabold text-success">
                          Lowest Price Available
                        </span>
                      )}
                    </span>
                    <span className={cx('block text-[13px] font-semibold', !fitsSeats ? 'text-subtle' : low ? 'text-warning' : 'text-subtle')}>
                      {d.availability === 'available'
                        ? t('trips:catalog.seatsLeft', { count: d.seatsAvailable })
                        : {
                          sold_out: t('trips:catalog.soldOut'),
                          booking_closed: t('trips:catalog.bookingClosed'),
                          closed: t('trips:catalog.notTakingBookings'),
                          cancelled: t('trips:catalog.cancelled'),
                          departed: t('trips:catalog.departed'),
                        }[d.availability] || t('trips:catalog.notTakingBookings')}
                    </span>
                  </span>
                  <span className="num shrink-0 text-[15px] font-extrabold">{money(d.price, trip.currency)}</span>
                </button>
              );
            })}
          </div>

          {dep && (
            <>
              <div className="mt-5 flex items-center justify-between">
                <div><p className="text-sm font-bold">{t('trips:catalog.travellersCount')}</p><p className="text-[13px] text-subtle">Max {maxSeats}</p></div>
                <div className="flex items-center gap-1 rounded-full border border-line p-1">
                  <button type="button" onClick={() => onChangeSeats(Math.max(1, seats - 1), true)} disabled={seats <= 1} className="grid size-9 place-items-center rounded-full hover:bg-sand disabled:opacity-40" aria-label="-"><Minus className="size-4" /></button>
                  <span className="num w-8 text-center text-lg font-extrabold" aria-live="polite">{seats}</span>
                  <button type="button" onClick={() => onChangeSeats(Math.min(maxSeats, seats + 1), true)} disabled={seats >= maxSeats} className="grid size-9 place-items-center rounded-full hover:bg-sand disabled:opacity-40" aria-label="+"><Plus className="size-4" /></button>
                </div>
              </div>

              <div className="mt-3 space-y-2">
                <TravellerAgesField
                  narrow
                  compact
                  count={seats}
                  ages={seatAges}
                  onChange={setSeatAges}
                  touched={ageTouched}
                  onTouch={(idx) => setAgeTouched((p) => ({ ...p, [idx]: true }))}
                  showAllErrors={ageSubmitted}
                  idPrefix={idPrefix}
                  testId={`${idPrefix}-section`}
                  subtitle={t('common:ages.enterEverySubtitle')}
                />
                {fit?.notes?.length > 0 && (
                  <div className="rounded-xl border border-line bg-peach/30 px-3 py-2 text-[11px] font-semibold text-ink">
                    {fit.notes.map((n) => <p key={n}>• {n}</p>)}
                  </div>
                )}
              </div>

              <div className="mt-5 flex items-end justify-between gap-3 border-t border-line pt-4">
                <span className="min-w-0 text-sm font-semibold text-subtle">{money(dep.price, trip.currency)} × {seats}{fit?.summary?.summaryLabel ? ` (${fit.summary.summaryLabel})` : ''}</span>
                <span className="num shrink-0 text-2xl font-extrabold">{money(dep.price * seats, trip.currency)}</span>
              </div>
              {dep.bookingDeadline && <p className="mt-1 text-[13px] text-subtle">{date(dep.bookingDeadline)}</p>}
            </>
          )}
          <Button className="mt-5 w-full" size="lg" disabled={!dep || !dep.isBookable || trip.preview} onClick={onBook}>
            {dep ? t('trips:detail.bookNow') : bookable.length ? t('trips:detail.departures') : t('trips:catalog.soldOut')}
          </Button>
          <p className="mt-3 text-center text-[13px] leading-relaxed text-subtle">{t('trips:booking.nextStep.requested')}</p>
        </>
      )}
    </div>
  );
}

/* "Ask this trip": answered on the server from this listing only (AI when configured, keyword
   matching otherwise). Answers cite the listing section they came from; anything the listing
   doesn't cover gets "This detail hasn't been confirmed by the organiser." */
function AskThisTrip({ trip }) {
  const { t } = useTranslation('trips');
  const [qa, setQa] = useState([]);
  const [busy, setBusy] = useState(false);
  const ask = async (q) => {
    setBusy(true);
    try {
      const r = await askTripQuestion(trip.slug, q);
      setQa((cur) => [{ q, ...r }, ...cur].slice(0, 5));
    } catch (e) {
      setQa((cur) => [{ q, error: e.message }, ...cur].slice(0, 5));
    } finally { setBusy(false); }
  };
  return (
    <section id="ask" aria-labelledby="ask-h" className="mt-10 scroll-mt-28 rounded-[28px] bg-gradient-to-br from-peach/70 to-white p-5 ring-1 ring-line sm:p-6">
      <h2 id="ask-h" className="text-xl font-extrabold sm:text-2xl">{t('detail.askThisTrip')}</h2>
      <p className="mt-1 text-sm text-subtle">{t('detail.askPlaceholder')}</p>
      <AIInput className="mt-4" label={t('detail.askThisTrip')} placeholder={t('detail.askPlaceholder')} onSubmit={ask} busy={busy}
        suggestions={t('detailExtra.askSuggestions', { returnObjects: true, defaultValue: [] })}
        buttonLabel={t('detail.askBtn')} />
      <div aria-live="polite" className="mt-4 space-y-3">
        {busy && <div className="h-16 animate-pulse rounded-2xl bg-white/70 motion-reduce:animate-none" aria-hidden />}
        {qa.map((r, i) => (
          <div key={`${r.q}-${i}`} className="rounded-2xl bg-white p-4 ring-1 ring-line">
            <p className="text-sm font-extrabold">{r.q}</p>
            {r.error ? <p className="mt-1.5 text-[15px] text-danger">{r.error}</p> : (
              <>
                <p className={cx('mt-1.5 text-[15px]', r.answered ? 'text-ink' : 'italic text-subtle')}>{r.answer}</p>
                {r.sources?.length > 0 && (
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-bold text-subtle">{t('detailExtra.fromListing')}
                    {r.sources.map((s) => <a key={s.key} href={`#${s.anchor}`} className="rounded-full bg-peach px-2 py-0.5 text-brand-ink hover:underline">{s.label}</a>)}
                  </p>
                )}
                {!r.answered && <a href="#organiser" className="mt-2 inline-block text-xs font-bold text-brand-ink underline">{t('detailExtra.askOrganiserDirectly')}</a>}
                {r.notice && <p className="mt-2 text-xs text-subtle">{r.notice}</p>}
                {r.mode === 'basic' && !r.notice && <p className="mt-2 text-xs text-subtle">{t('detailExtra.matchedWithoutAi')}</p>}
              </>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function ReportButton({ trip }) {
  const { t } = useTranslation('trips');
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('misleading');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api.post('/reports', { targetType: 'package', targetId: trip._id, reason, details });
      toast.success(t('detailExtra.reportThanks'));
      setOpen(false); setDetails('');
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-subtle hover:text-danger"><Flag className="size-4" />{t('detailExtra.reportListing')}</button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('detailExtra.reportListing')} footer={user ? <><Button variant="ghost" onClick={() => setOpen(false)}>{t('detailExtra.reportCancel')}</Button><Button onClick={submit} loading={busy}>{t('detailExtra.submitReport')}</Button></> : null}>
        {user ? (
          <div className="space-y-4">
            <Select label={t('detailExtra.whatsWrong')} value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="misleading">{t('detailExtra.reportReasons.misleading')}</option><option value="pricing">{t('detailExtra.reportReasons.pricing')}</option>
              <option value="safety">{t('detailExtra.reportReasons.safety')}</option><option value="fraud">{t('detailExtra.reportReasons.fraud')}</option><option value="other">{t('detailExtra.reportReasons.other')}</option>
            </Select>
            <Textarea label={t('detailExtra.detailsLabel')} value={details} onChange={(e) => setDetails(e.target.value)} placeholder={t('detailExtra.detailsPlaceholder')} />
          </div>
        ) : <p className="text-[15px] text-subtle">{t('detailExtra.pleaseWord')} <Link to="/login" className="font-bold text-brand-ink underline">{t('detailExtra.logInLink')}</Link> {t('detailExtra.toReportSuffix')}</p>}
      </Modal>
    </>
  );
}

function TripDetailView({ trip }) {
  const { t } = useTranslation(['trips', 'common', 'explore']);
  const navigate = useNavigate();
  const { user } = useAuth();
  const [departureId, setDepartureId] = useState(() => getLowestDepartureMeta(trip.departures, 1).cheapest?._id || null);
  const [seats, setSeats] = useState(1);
  const [seatAges, setSeatAges] = useState(['']);
  const [ageSubmitted, setAgeSubmitted] = useState(false);
  const [ageTouched, setAgeTouched] = useState({});
  const [openDays, setOpenDays] = useState({ 0: true });
  const [sheet, setSheet] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const handleChangeSeats = (nextSeats, userTriggered = true) => {
    setSeats(nextSeats);
    setSeatAges((prev) => resizeTravellerAges(prev, nextSeats));
    const { cheapest } = getLowestDepartureMeta(trip.departures, nextSeats);
    if (cheapest) setDepartureId(cheapest._id);
    if (userTriggered) {
      setAgeSubmitted(false);
    }
  };

  useEffect(() => {
    document.title = `${trip.title} · ${t('common:brandName')}`;
    return () => { document.title = t('trips:home.pageTitle'); };
  }, [trip.title, t]);
  // Lift the compare tray above the mobile booking bar on this page.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--travex-bottom-bar', window.matchMedia('(max-width: 1023.98px)').matches ? '76px' : '0px');
    return () => root.style.removeProperty('--travex-bottom-bar');
  }, []);

  const images = useMemo(() => [...new Set([trip.coverImage, ...(trip.images || [])].filter(Boolean))], [trip]);
  const dayPhotos = useMemo(() => {
    const out = new Map();
    const mosaicSet = new Set((trip.images || []).slice(0, 4));
    const usedUrls = new Set(mosaicSet);
    const list = trip.itinerary || [];
    const pool = (trip.media || []).filter((m) => m?.url && !mosaicSet.has(m.url));
    list.forEach((d, i) => {
      const dayText = `${d.title || ''} ${d.description || ''}`.toLowerCase();
      const hit = pool.find((m) => {
        if (usedUrls.has(m.url)) return false;
        const loc = String(m.locationName || '').toLowerCase();
        const attr = String(m.attractionName || '').toLowerCase();
        return (loc && dayText.includes(loc)) || (attr && dayText.includes(attr));
      });
      if (hit) {
        usedUrls.add(hit.url);
        out.set(i, hit);
      }
    });
    // Pair remaining unused unique extra trip photos to sightseeing days that still lack a visual
    const isTransitOnly = (d) => /^\s*(return|departure|checkout|drop at|board (?:overnight )?(?:bus|train|volvo))/i.test(String(d?.title || '').trim());
    const remainingPool = pool.filter((m) => !usedUrls.has(m.url));
    for (let pass = 0; pass < 2 && remainingPool.length; pass += 1) {
      list.forEach((d, i) => {
        if (out.has(i) || !remainingPool.length) return;
        if (pass === 0 && isTransitOnly(d)) return;
        const next = remainingPool.shift();
        usedUrls.add(next.url);
        out.set(i, next);
      });
    }
    return out;
  }, [trip]);

  const onBook = () => {
    const active = resizeTravellerAges(seatAges, seats);
    for (let i = 0; i < seats; i += 1) {
      const aErr = travellerAgeError(active[i], i + 1);
      if (aErr) {
        setAgeSubmitted(true);
        toast.error(t('trips:bookingExtra.enterMemberAgesToast', { err: aErr, count: seats }));
        return null;
      }
    }
    const sum = summarizeTravellerAges(active);
    if (sum.hasMinorWithoutAdult) {
      setAgeSubmitted(true);
      toast.error(t('trips:bookingExtra.minorNeedsAdultToast'));
      return null;
    }
    const cleanAges = active.map((a) => String(Number(a)));
    writeTravelDraft({ travellers: String(seats), travellerAges: cleanAges });
    const target = `/trips/${trip.slug}/book?departure=${departureId}&seats=${seats}&ages=${cleanAges.join(',')}`;
    if (!user) return navigate(`/login?next=${encodeURIComponent(target)}`);
    if (user.role !== 'traveler') return toast.error(t('trips:detailExtra.travelerAccountBookToast'));
    return navigate(target);
  };

  const op = trip.operator;
  const facts = [
    [Clock, t('trips:compare.rows.duration'), durationLong(trip.durationDays, trip.durationNights)],
    [Navigation, t('trips:compare.rows.startLocation'), trip.startLocation || t('common:states.notStated')],
    [Users, t('trips:compare.rows.groupSize'), trip.groupSize || t('common:states.notStated')],
    [BusFront, t('trips:compare.rows.transport'), trip.transport ? trip.transport.split('.')[0] : t('common:states.notStated')],
  ];

  return (
    <div className="pb-28 lg:pb-0">
      {trip.preview && (
        <div className="bg-warning-bg"><div className="mx-auto flex max-w-7xl items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#6b4a0c] sm:px-6 lg:px-10 xl:px-14"><Info className="size-4 shrink-0" /><span>{t('dashboard:adminExtra.previewBtn')} ({t(`common:status.${trip.status}`, { defaultValue: trip.status })})</span></div></div>
      )}
      <div className="mx-auto w-full px-4 pt-5 sm:px-6 lg:px-10 xl:px-14 lg:pt-8">
        <nav className="mb-4 text-sm font-semibold text-subtle" aria-label={t('common:nav.breadcrumb')}>
          <Link to="/trips" className="hover:text-ink">{t('common:nav.trips')}</Link><span className="mx-2">/</span>
          {trip.region && <><Link to={`/trips?destination=${encodeURIComponent(trip.region)}`} className="hover:text-ink">{trip.region}</Link><span className="mx-2">/</span></>}
          <span className="text-ink">{trip.title}</span>
        </nav>
        <Gallery images={images} media={trip.media || []} title={trip.title} fallbackPlace={trip.places?.destinations?.[0] || null} />

        <div className="mt-8 lg:grid lg:grid-cols-[1fr_380px] lg:gap-12">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              {trip.categories?.length > 0 && <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-brand-ink">{trip.categories.map((c) => t(`common:categories.${c}`, { defaultValue: CATEGORY_LABELS[c] || c })).join(' · ')}</p>}
              {trip.isDemo && <DemoBadge />}
            </div>
            <h1 className="mt-3 break-words text-[30px] font-extrabold leading-[1.08] sm:text-[44px]">{trip.title}</h1>
            <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] font-semibold text-subtle">
              <span className="flex items-center gap-1.5"><MapPin className="size-4 shrink-0 text-brand" />{trip.destination}{trip.region && trip.region !== trip.destination ? `, ${trip.region}` : ''}{trip.country !== 'India' ? `, ${trip.country}` : ''}</span>
              <span className="flex items-center gap-1.5"><Clock className="size-4 shrink-0 text-brand" />{durationLong(trip.durationDays, trip.durationNights)}</span>
              {trip.reviews.count > 0 && <span className="flex items-center gap-1"><Star className="size-4 shrink-0 fill-brand text-brand" />{trip.reviews.average} ({trip.reviews.count})</span>}
            </p>

            {(trip.places?.destinations?.length > 0 || trip.places?.departureCities?.length > 0) && (
              <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] font-bold">
                {trip.places.destinations.map((p) => <Link key={p.slug} to={`/places/${p.slug}`} className="inline-flex min-h-8 items-center gap-1 underline decoration-line decoration-2 underline-offset-4 hover:text-brand-ink hover:decoration-brand">{p.name}</Link>)}
                {trip.places.departureCities.map((p) => <Link key={`from-${p.slug}`} to={`/places/${p.slug}`} className="inline-flex min-h-8 items-center underline decoration-line decoration-2 underline-offset-4 hover:text-brand-ink hover:decoration-brand">{t('common:from')} {p.name}</Link>)}
              </p>
            )}
            {!trip.preview && (
              <div className="mt-4 flex flex-wrap gap-2">
                <SaveToggle trip={trip} />
                <CompareToggle trip={trip} />
                <button type="button" onClick={() => setShareOpen(true)} className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-extrabold ring-1 ring-line transition hover:ring-brand-soft sm:min-h-9">
                  <Share2 className="size-3.5 shrink-0 text-brand" aria-hidden />{t('trips:detail.shareSafely')}
                </button>
                <a href="#ask" className="inline-flex min-h-10 items-center rounded-full bg-white px-3 text-xs font-extrabold ring-1 ring-line hover:ring-brand-soft sm:min-h-9">{t('trips:detail.askThisTrip')}</a>
                {trip.externalBookingUrl && (
                  <a href={trip.externalBookingUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-peach px-3 text-xs font-extrabold text-brand-ink hover:bg-[#ffd9bf] sm:min-h-9">
                    {t('trips:detail.organisedBy')} <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                  </a>
                )}
              </div>
            )}

            <Link to={`/organisers/${op.slug}`} className="mt-6 flex items-center gap-3 rounded-2xl border border-line bg-white p-3 pr-4 transition hover:border-brand-soft sm:inline-flex">
              {op.logoUrl ? <SafeImage src={op.logoUrl} alt="" className="size-11 shrink-0 rounded-xl" /> : <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-peach text-lg font-extrabold text-brand-ink">{op.businessName[0]}</div>}
              <div className="min-w-0">
                <p className="text-[12px] font-bold uppercase tracking-wider text-subtle">{t('trips:detail.organisedBy')}</p>
                <p className="flex flex-wrap items-center gap-1.5 font-extrabold"><span>{op.businessName}</span>{op.verified ? <Badge tone="success" icon={BadgeCheck}>{t('common:verified')}</Badge> : <span className="text-[12px] font-semibold text-subtle">· {t('trips:detail.notYetVerified')}</span>}</p>
              </div>
            </Link>

            <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
              {facts.map(([Icon, label, value]) => (
                <div key={label} className="min-w-0 rounded-2xl bg-sand p-4">
                  <Icon className="size-5 shrink-0 text-brand" aria-hidden />
                  <p className="mt-2 text-[12px] font-bold uppercase tracking-wider text-subtle">{label}</p>
                  <p className="mt-0.5 break-words text-[14px] font-bold leading-snug">{value}</p>
                </div>
              ))}
            </div>

            <nav className="no-scrollbar sticky top-16 z-20 -mx-4 mt-8 flex gap-1 overflow-x-auto bg-ivory/90 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0" aria-label={t('trips:detail.overview')}>
              {[['overview', t('trips:detail.overview')], ['itinerary', t('trips:detail.itinerary')], ['stay', t('trips:detail.stayAndTravel')], ['inclusions', t('trips:detail.whatsIncluded')], ['policy', t('trips:detail.policies')], ['ask', t('trips:detail.askThisTrip')], ['organiser', t('trips:compare.rows.organiser')]].map(([id, l]) => (
                <a key={id} href={`#${id}`} className="inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-bold text-subtle hover:bg-sand hover:text-ink sm:min-h-9">{l}</a>
              ))}
            </nav>

            <Section id="overview" title={t('trips:detail.overview')} className="mt-2">
              <p className="whitespace-pre-line text-[16px] leading-[1.75] text-ink/85">{trip.overview || trip.summary}</p>
              {trip.highlights?.length > 0 && (
                <ul className="mt-6 grid gap-2.5 sm:grid-cols-2">
                  {trip.highlights.map((h) => <li key={h} className="flex items-start gap-2.5 text-[15px] font-semibold"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-peach"><Check className="size-3 text-brand-ink" strokeWidth={3} /></span>{h}</li>)}
                </ul>
              )}
              {trip.activities?.length > 0 && (
                <div className="mt-6">
                  <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-subtle"><Compass className="size-4 text-brand" aria-hidden />{t('explore:placePage.experiences')}</h3>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {trip.activities.map((a) => <Badge key={a} tone="brand">{a}</Badge>)}
                  </div>
                </div>
              )}
            </Section>

            <Section id="itinerary" title={t('trips:detail.itinerary')} className="mt-10">
              {trip.itinerary?.length ? (
                <>
                  <div className="mb-3 flex justify-end"><button type="button" className="text-sm font-bold text-brand-ink hover:underline" onClick={() => setOpenDays(Object.keys(openDays).length === trip.itinerary.length ? {} : Object.fromEntries(trip.itinerary.map((_, i) => [i, true])))}>{trip.itinerary.length} {t('trips:home.route.days')}</button></div>
                  <ol className="relative space-y-3 before:absolute before:bottom-6 before:left-[19px] before:top-6 before:w-0.5 before:bg-line">
                    {trip.itinerary.map((d, i) => {
                      const isOpen = !!openDays[i];
                      const dayPhoto = dayPhotos.get(i) || null;
                      return (
                        <li key={i} className="relative pl-14">
                          <span className={cx('absolute left-0 top-3 grid size-10 place-items-center rounded-full text-sm font-extrabold ring-4 ring-ivory', isOpen ? 'bg-action text-white' : 'bg-white text-ink ring-ivory border border-line')}>{d.day}</span>
                          <div className="rounded-2xl border border-line bg-white">
                            <button type="button" className="flex w-full items-center justify-between gap-3 p-4 text-left" aria-expanded={isOpen} onClick={() => setOpenDays((o) => { const n = { ...o }; if (n[i]) delete n[i]; else n[i] = true; return n; })}>
                              <span className="flex min-w-0 items-center gap-3">
                                {dayPhoto?.url && !isOpen && (
                                  <span className="hidden size-12 shrink-0 overflow-hidden rounded-xl bg-sand sm:block">
                                    <SafeImage src={dayPhoto.url} alt={dayPhoto.caption || d.title} sizes="48px" className="size-full" />
                                  </span>
                                )}
                                <span className="min-w-0">
                                  <span className="block text-[12px] font-bold uppercase tracking-wider text-brand-ink">#{d.day}</span>
                                  <span className="block text-[16px] font-extrabold">{d.title}</span>
                                </span>
                              </span>
                              <ChevronDown className={cx('size-5 shrink-0 text-subtle transition', isOpen && 'rotate-180')} />
                            </button>
                            {isOpen && (
                              <div className="border-t border-line px-4 pb-4 pt-3">
                                {dayPhoto?.url && (
                                  <div className="mb-3 overflow-hidden rounded-xl border border-line bg-sand/50">
                                    <div className="aspect-[16/7] w-full overflow-hidden">
                                      <SafeImage src={dayPhoto.url} alt={dayPhoto.caption || d.title} sizes="(min-width:1024px) 45vw, 90vw" className="size-full" />
                                    </div>
                                    <p className="px-3 py-1.5 text-[11px] font-semibold text-subtle">
                                      {dayPhoto.attractionName || dayPhoto.locationName}
                                      {dayPhoto.credit ? ` · Photo: ${dayPhoto.credit}` : ''}
                                    </p>
                                  </div>
                                )}
                                {d.description && <p className="text-[15px] leading-relaxed text-ink/80">{d.description}</p>}
                                {(d.meals || d.stay) && (
                                  <div className="mt-3 flex flex-wrap gap-2">
                                    {d.meals && <Badge icon={Utensils}>{d.meals}</Badge>}
                                    {d.stay && <Badge icon={BedDouble}>{d.stay}</Badge>}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </>
              ) : <p className="text-subtle">{t('common:states.notStated')}</p>}
            </Section>

            <Section id="stay" title={t('trips:detail.stayAndTravel')} className="mt-10">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
                {[[BedDouble, t('trips:compare.rows.accommodation'), trip.accommodation], [BusFront, t('trips:compare.rows.transport'), trip.transport], [Utensils, t('trips:compare.rows.meals'), trip.meals]].map(([Icon, l, v]) => (
                  <div key={l} className="rounded-2xl border border-line bg-white p-5">
                    <div className="flex items-center gap-2"><Icon className="size-5 text-brand" /><h3 className="font-extrabold">{l}</h3></div>
                    <p className="mt-2 text-[14px] leading-relaxed text-ink/80">{v || <span className="text-subtle">{t('common:states.notStated')}</span>}</p>
                  </div>
                ))}
              </div>
              <RoutePriceComparison from={trip.startLocation || 'Delhi'} to={trip.destination} className="mt-5" />
              <DestinationWeatherCard place={trip.destination} className="mt-5" />
            </Section>

            <Section id="inclusions" title={t('trips:detail.whatsIncluded')} className="mt-10">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl bg-success-bg/60 p-5">
                  <h3 className="font-extrabold text-success">{t('trips:detail.included')}</h3>
                  <ul className="mt-3 space-y-2">{(trip.inclusions || []).map((x) => <li key={x} className="flex gap-2 text-[15px]"><Check className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={3} />{x}</li>)}</ul>
                  {!trip.inclusions?.length && <p className="mt-2 text-sm text-subtle">{t('common:states.notStated')}</p>}
                </div>
                <div className="rounded-2xl bg-danger-bg/50 p-5">
                  <h3 className="font-extrabold text-danger">{t('trips:detail.notIncluded')}</h3>
                  <ul className="mt-3 space-y-2">{(trip.exclusions || []).map((x) => <li key={x} className="flex gap-2 text-[15px]"><X className="mt-0.5 size-4 shrink-0 text-danger" strokeWidth={3} />{x}</li>)}</ul>
                  {!trip.exclusions?.length && <p className="mt-2 text-sm text-subtle">{t('common:states.notStated')}</p>}
                </div>
              </div>
            </Section>

            <Section id="policy" title={t('trips:detail.policies')} className="mt-10">
              <div className="space-y-3">
                <div className="rounded-2xl border border-line bg-white p-5">
                  <h3 className="flex items-center gap-2 font-extrabold"><MapPin className="size-5 text-brand" />{t('common:map.pickup')}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink/80">{trip.pickupInfo || <span className="text-subtle">{t('common:states.notStated')}</span>}</p>
                </div>
                <div className="rounded-2xl border border-line bg-white p-5">
                  <h3 className="flex items-center gap-2 font-extrabold"><ShieldAlert className="size-5 text-brand" />{t('trips:compare.rows.cancellation')}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink/80">{trip.cancellationPolicy || <span className="text-subtle">{t('common:states.notStated')}</span>}</p>
                </div>
                {trip.termsAndConditions && (
                  <div className="rounded-2xl border border-line bg-white p-5">
                    <h3 className="font-extrabold">{t('trips:detail.policies')}</h3>
                    <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-ink/80">{trip.termsAndConditions}</p>
                  </div>
                )}
              </div>
              {(trip.coordinates || trip.pickupCoordinates || trip.routeStops?.length > 0) && (
                <Suspense fallback={<div className="mt-6 h-[280px] animate-pulse rounded-2xl bg-sand" />}>
                  <TripMap
                    className="mt-6"
                    destination={trip.destination}
                    destinationCoords={trip.coordinates}
                    pickupLabel={trip.startLocation || t('common:map.pickup')}
                    pickupCoords={trip.pickupCoordinates}
                    stops={trip.routeStops}
                  />
                </Suspense>
              )}
              {trip.departures.length > 0 && (
                <div className="mt-6 overflow-hidden rounded-2xl border border-line bg-white">
                  <h3 className="border-b border-line px-5 py-3 font-extrabold">{t('trips:detail.departures')}</h3>
                  <ul className="divide-y divide-line">
                    {trip.departures.map((d) => (
                      <li key={d._id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[14px] sm:px-5">
                        <span className="flex min-w-0 items-center gap-2 font-bold"><CalendarDays className="size-4 shrink-0 text-brand" /><span>{weekdayDate(d.startDate)} → {weekdayDate(d.endDate)}</span></span>
                        <span className="flex flex-wrap items-center gap-3 sm:gap-4"><AvailabilityBadge departure={d} /><span className="num shrink-0 font-extrabold">{money(d.price, trip.currency)}</span></span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Section>

            {!trip.preview && <AskThisTrip trip={trip} />}

            <Section id="organiser" title={t('trips:detail.organisedBy')} className="mt-10">
              <div className="rounded-3xl border border-line bg-white p-5 sm:p-6">
                <div className="flex items-start gap-4">
                  <Link to={`/organisers/${op.slug}`} aria-label={op.businessName} className="shrink-0">
                    {op.logoUrl ? <SafeImage src={op.logoUrl} alt="" className="size-14 rounded-2xl" /> : <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-peach text-xl font-extrabold text-brand-ink">{op.businessName[0]}</div>}
                  </Link>
                  <div className="min-w-0">
                    <h3 className="flex flex-wrap items-center gap-2 text-lg font-extrabold">{op.businessName}{op.verified && <Badge tone="success" icon={BadgeCheck}>{t('common:verified')}</Badge>}</h3>
                    <p className="text-sm font-semibold text-subtle">{op.location}{op.foundedYear ? ` · ${t('common:organiserPublic.since', { year: op.foundedYear })}` : ''}</p>
                  </div>
                </div>
                {op.description && <p className="mt-4 text-[15px] leading-relaxed text-ink/80">{op.description}</p>}
                <div className="mt-5 grid gap-2 sm:grid-cols-2">
                  {op.contactPhone && <a href={`tel:${op.contactPhone.replace(/\s/g, '')}`} className="flex min-w-0 items-center gap-2 rounded-xl bg-sand px-3.5 py-2.5 text-sm font-semibold hover:bg-peach"><Phone className="size-4 shrink-0 text-brand" /><span className="truncate">{op.contactPhone}</span></a>}
                  {op.contactEmail && <a href={`mailto:${op.contactEmail}`} className="flex min-w-0 items-center gap-2 rounded-xl bg-sand px-3.5 py-2.5 text-sm font-semibold hover:bg-peach"><Mail className="size-4 shrink-0 text-brand" /><span className="truncate">{op.contactEmail}</span></a>}
                  {op.instagram && <span className="flex min-w-0 items-center gap-2 rounded-xl bg-sand px-3.5 py-2.5 text-sm font-semibold"><AtSign className="size-4 shrink-0 text-brand" /><span className="truncate">{op.instagram.replace(/^@/, '')}</span></span>}
                  {op.website && <a href={op.website} target="_blank" rel="noreferrer noopener" className="flex min-w-0 items-center gap-2 rounded-xl bg-sand px-3.5 py-2.5 text-sm font-semibold hover:bg-peach"><Globe className="size-4 shrink-0 text-brand" /><span className="truncate">{op.website.replace(/^https?:\/\//, '')}</span></a>}
                </div>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                  <Link to={`/organisers/${op.slug}`} className="text-sm font-bold text-brand-ink hover:underline">{t('common:organiserPublic.tripsBy', { name: op.businessName })}</Link>
                  <ReportButton trip={trip} />
                </div>
              </div>
            </Section>

            <Section id="reviews" title={t('trips:detail.reviewsCount', { count: trip.reviews.count })} className="mt-10">
              {trip.reviews.count === 0 ? (
                <p className="text-[15px] text-subtle">{t('common:states.noData')}</p>
              ) : (
                <div className="space-y-3">
                  <p className="flex items-center gap-2 text-lg font-extrabold"><Star className="size-5 fill-brand text-brand" />{trip.reviews.average} · {t('trips:detail.reviewsCount', { count: trip.reviews.count })}</p>
                  {trip.reviews.items.map((r) => (
                    <div key={r._id} className="rounded-2xl border border-line bg-white p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2"><p className="min-w-0 truncate font-bold">{r.author}</p><span className="flex shrink-0">{Array.from({ length: 5 }).map((_, i) => <Star key={i} className={cx('size-4', i < r.rating ? 'fill-brand text-brand' : 'text-line')} />)}</span></div>
                      {r.comment && <p className="mt-2 text-[15px] text-ink/80">{r.comment}</p>}
                      <p className="mt-2 text-xs text-subtle">{date(r.createdAt)} · {t('trips:detail.verifiedBooking')}</p>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          </div>

          <aside className="hidden lg:block">
            <div className="sticky top-24">
              <BookingPanel
                trip={trip}
                departureId={departureId}
                setDepartureId={setDepartureId}
                seats={seats}
                onChangeSeats={handleChangeSeats}
                seatAges={seatAges}
                setSeatAges={setSeatAges}
                ageSubmitted={ageSubmitted}
                ageTouched={ageTouched}
                setAgeTouched={setAgeTouched}
                onBook={onBook}
                idPrefix="desktop-detail-age"
              />
            </div>
          </aside>
        </div>

        {trip.similar?.length > 0 && (
          <section id="similar" className="mt-20 scroll-mt-28">
            <h2 className="mb-5 text-2xl font-extrabold">{t('trips:home.featured.allTrips')}</h2>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{trip.similar.map((tr) => <TripCard key={tr._id} trip={tr} />)}</div>
          </section>
        )}
      </div>

      {/* Mobile booking bar */}
      <div className="glass fixed inset-x-0 bottom-0 z-40 !border-x-0 !border-b-0 border-t !border-t-line px-4 py-3 lg:hidden" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="num text-lg font-extrabold leading-tight">{money((trip.departures.find((d) => d._id === departureId)?.price) ?? getLowestDepartureMeta(trip.departures, seats).minPrice ?? trip.priceFrom, trip.currency)}<span className="text-[13px] font-semibold text-subtle"> /{t('trips:catalog.perPerson')}</span></p>
            <p className="truncate text-[13px] font-semibold text-subtle">{trip.nextDeparture ? dateRange(trip.nextDeparture.startDate, trip.nextDeparture.endDate) : t('trips:catalog.noOpenDepartures')}</p>
          </div>
          <Button className="shrink-0" onClick={() => setSheet(true)} disabled={!trip.departures.length}>{t('trips:detail.bookNow')}</Button>
        </div>
      </div>
      <Modal open={sheet} onClose={() => setSheet(false)} title={t('trips:detail.bookNow')}>
        <BookingPanel
          embedded
          trip={trip}
          departureId={departureId}
          setDepartureId={setDepartureId}
          seats={seats}
          onChangeSeats={handleChangeSeats}
          seatAges={seatAges}
          setSeatAges={setSeatAges}
          ageSubmitted={ageSubmitted}
          ageTouched={ageTouched}
          setAgeTouched={setAgeTouched}
          onBook={() => {
            const res = onBook();
            if (res !== null) setSheet(false);
          }}
          idPrefix="mobile-detail-age"
        />
      </Modal>
      <ShareTripModal open={shareOpen} onClose={() => setShareOpen(false)} trip={trip} selectedDepartureId={departureId} />
    </div>
  );
}

export default function TripDetailPage() {
  const { t } = useTranslation(['trips', 'common']);
  const { slug } = useParams();
  const { data: trip, loading, error, reload } = useAsync(() => getTrip(slug), [slug]);

  if (loading) return <Spinner className="py-40" label={t('common:loading')} />;
  if (error || !trip) return <div className="mx-auto max-w-3xl px-4 py-24"><EmptyState icon={MapPin} title={t('common:states.notFoundTitle')} action={<Button to="/trips">{t('trips:catalog.browseTrips')}</Button>}>{error?.message}</EmptyState>{error && error.status !== 404 && <div className="mt-4 text-center"><Button variant="ghost" onClick={reload}>{t('common:tryAgain')}</Button></div>}</div>;

  return <TripDetailView key={trip._id} trip={trip} />;
}
