import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ArrowLeft, Check, CalendarDays, Minus, Plus, ShieldAlert, X, MapPin } from 'lucide-react';
import i18n from '../i18n';
import api from '../lib/api';
import { getTrip } from '../lib/catalog';
import useAsync from '../lib/useAsync';
import { useAuth } from '../lib/auth';
import { Button, Input, Select, Textarea, Notice, Spinner, EmptyState, SafeImage, cx } from '../components/ui';
import TravellerAgesField from '../components/TravellerAgesField';
import { money, dateRange, durationLong, isWeekendDayIso, toInputDate } from '../lib/format';
import {
  classifyTravellerAge, isPhone, nameError, optionalPhoneError, parseAgesList, safeEmailError, summarizeTravellerAges, travellerAgeError, PHONE_MAX_LENGTH, EMERGENCY_CONTACT_MAX_LENGTH,
} from '../lib/validation';

const blankTraveller = () => ({ fullName: '', age: '', gender: 'prefer_not', phone: '', email: '', emergencyContact: '' });
const SPECIAL_MAX_LENGTH = 1000;

function validateTravellers(list) {
  const errs = list.map((tr, idx) => {
    const e = {};
    const nmErr = nameError(tr.fullName);
    if (nmErr) e.fullName = tr.fullName.trim().length < 2 ? i18n.t('trips:bookingExtra.fullNameOnId') : nmErr;
    const ageErr = travellerAgeError(tr.age, idx + 1);
    if (ageErr) e.age = ageErr;
    const emErr = safeEmailError(tr.email);
    if (emErr) e.email = i18n.t('trips:bookingExtra.emailInvalid');
    const phoneError = optionalPhoneError(tr.phone);
    if (phoneError) e.phone = phoneError;
    if (tr.emergencyContact.trim().length > EMERGENCY_CONTACT_MAX_LENGTH) e.emergencyContact = i18n.t('trips:bookingExtra.maxChars', { max: EMERGENCY_CONTACT_MAX_LENGTH });
    return e;
  });
  return errs.some((e) => Object.keys(e).length) ? errs : null;
}
function validateContact(c) {
  const e = {};
  const nmErr = nameError(c.name);
  if (nmErr) e.name = c.name.trim().length < 2 ? i18n.t('trips:bookingExtra.requiredField') : nmErr;
  if (safeEmailError(c.email, { required: true })) e.email = i18n.t('common:validation.emailValid');
  if (!isPhone(c.phone)) e.phone = i18n.t('common:validation.loginPhoneInvalid');
  return Object.keys(e).length ? e : null;
}

export default function BookPage() {
  const { t } = useTranslation(['trips', 'common', 'auth']);
  const STEPS = [t('trips:bookingExtra.selectDepartureStep'), t('trips:booking.travellerDetails'), t('trips:bookingExtra.reviewStep')];
  const { slug } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: trip, loading, error } = useAsync(() => getTrip(slug), [slug]);

  const initialDeparture = params.get('departure');
  const initialSeats = Math.max(1, Number(params.get('seats')) || 1);
  const initialAgesParam = params.get('ages') || '';
  const parsedInitialAges = useMemo(
    () => (initialAgesParam ? parseAgesList(initialAgesParam, initialSeats) : []),
    [initialAgesParam, initialSeats],
  );

  const [step, setStep] = useState(0);
  const [departureId, setDepartureId] = useState(initialDeparture);
  const [seats, setSeats] = useState(initialSeats);
  const [step0AgeSubmitted, setStep0AgeSubmitted] = useState(false);
  const [step0AgeTouched, setStep0AgeTouched] = useState({});
  const [travellers, setTravellers] = useState(() => {
    const list = [blankTraveller()];
    if (user?.name) {
      list[0] = { ...list[0], fullName: user.name, email: user.email || '', phone: user.phone || '' };
    }
    while (list.length < initialSeats) list.push(blankTraveller());
    return list.map((tr, i) => ({
      ...tr,
      age: parsedInitialAges[i] ?? tr.age,
    }));
  });
  const [contact, setContact] = useState({ name: user?.name || '', email: user?.email || '', phone: user?.phone || '' });
  const [special, setSpecial] = useState('');
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState({});
  const [step1Touched, setStep1Touched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refusal, setRefusal] = useState('');
  const [conflictAlternatives, setConflictAlternatives] = useState(null);
  const idemKeyRef = useRef('');

  const bookableList = useMemo(() => (trip?.departures || []).filter((d) => d.isBookable && d.seatsAvailable >= seats), [trip, seats]);
  const firstBookable = useMemo(() => {
    const source = bookableList.length ? bookableList : (trip?.departures || []).filter((d) => d.isBookable);
    return [...source].sort((a, b) => a.price - b.price || new Date(a.startDate) - new Date(b.startDate))[0] || null;
  }, [trip, bookableList]);
  const minBookablePrice = useMemo(() => {
    const source = bookableList.length ? bookableList : (trip?.departures || []).filter((d) => d.isBookable);
    return source.length ? Math.min(...source.map((d) => d.price)) : null;
  }, [trip, bookableList]);
  const chosenDep = useMemo(() => trip?.departures.find((d) => d._id === departureId) || null, [trip, departureId]);
  const dep = (chosenDep?.isBookable && chosenDep.seatsAvailable >= seats) ? chosenDep : firstBookable;
  const maxSeats = dep ? Math.min(10, dep.seatsAvailable) : 10;
  const effectiveSeats = Math.max(1, Math.min(seats, maxSeats));

  const changeSeats = (count, maxLimit = maxSeats) => {
    const nextCount = Math.max(1, Math.min(maxLimit, count));
    setSeats(nextCount);
    setStep0AgeSubmitted(false);
    setTravellers((list) => {
      const next = list.slice(0, nextCount);
      while (next.length < nextCount) next.push(blankTraveller());
      return next;
    });
  };

  const handleDepartureChange = (id) => {
    setDepartureId(id);
    const selected = trip?.departures.find((d) => d._id === id);
    if (selected) {
      const newMax = Math.min(10, selected.seatsAvailable);
      if (seats > newMax) {
        changeSeats(Math.max(1, newMax), newMax);
      }
    }
  };

  const [prevTrip, setPrevTrip] = useState(trip);
  if (trip !== prevTrip) {
    setPrevTrip(trip);
    if (trip && seats > maxSeats) {
      const clamped = Math.max(1, maxSeats);
      setSeats(clamped);
      setTravellers((list) => {
        const next = list.slice(0, clamped);
        while (next.length < clamped) next.push(blankTraveller());
        return next;
      });
    }
  }

  const [prevUser, setPrevUser] = useState(user);
  if (user !== prevUser) {
    setPrevUser(user);
    if (user?.name && travellers.length === 1 && !travellers[0].fullName) {
      setTravellers((list) => {
        if (list.length === 1 && !list[0].fullName) {
          return [{ ...list[0], fullName: user.name, email: user.email || '', phone: user.phone || '' }];
        }
        return list;
      });
    }
    if (user?.name && !contact.name) {
      setContact((prev) => ({
        ...prev,
        name: prev.name || user.name,
        email: prev.email || user.email || '',
        phone: prev.phone || user.phone || '',
      }));
    }
  }

  if (loading) return <Spinner className="py-40" />;
  if (error || !trip) return <div className="mx-auto max-w-2xl px-4 py-24"><EmptyState title={t('common:states.errorTitle')} action={<Button to="/trips">{t('trips:catalog.browseTrips')}</Button>}>{error?.message}</EmptyState></div>;
  if (trip.preview) return <div className="mx-auto max-w-2xl px-4 py-24"><EmptyState title={t('trips:catalog.notTakingBookings')} action={<Button to={`/trips/${slug}`}>{t('common:back')}</Button>} /></div>;

  const updateT = (i, patch) => {
    setTravellers((l) => {
      const nextList = l.map((t, j) => (j === i ? { ...t, ...patch } : t));
      if (step1Touched || errors.travellers) {
        setErrors((prev) => ({ ...prev, travellers: validateTravellers(nextList.slice(0, effectiveSeats)) }));
      }
      return nextList;
    });
  };
  const updateContact = (patch) => {
    setContact((prev) => {
      const nextContact = { ...prev, ...patch };
      if (step1Touched || errors.contact) {
        setErrors((errPrev) => ({ ...errPrev, contact: validateContact(nextContact) }));
      }
      return nextContact;
    });
  };

  const activeSliceAll = travellers.slice(0, effectiveSeats);
  const step0AgeSummary = summarizeTravellerAges(activeSliceAll.map((tr) => tr.age));
  const hasValidDepPrice = dep && Number.isFinite(Number(dep.price)) && Number(dep.price) >= 0;
  const step0Valid = Boolean(dep && dep.isBookable && hasValidDepPrice && step0AgeSummary.allValid && !step0AgeSummary.hasMinorWithoutAdult);
  const liveTravellersErr = validateTravellers(activeSliceAll);
  const liveContactErr = validateContact(contact);
  const specialErr = special.length > SPECIAL_MAX_LENGTH ? `Special requests must be ${SPECIAL_MAX_LENGTH} characters or fewer` : '';
  const step1Valid = !liveTravellersErr && !liveContactErr && !specialErr && !step0AgeSummary.hasMinorWithoutAdult;

  const next = () => {
    if (step === 0) {
      if (!dep || !dep.isBookable) return toast.error(t('trips:bookingExtra.chooseDepartureToast'));
      if (!hasValidDepPrice) return toast.error('Pricing is unavailable for this departure right now');
      for (let i = 0; i < effectiveSeats; i += 1) {
        const aErr = travellerAgeError(activeSliceAll[i]?.age, i + 1);
        if (aErr) {
          setStep0AgeSubmitted(true);
          return toast.error(t('trips:bookingExtra.enterAllAgesToast', { err: aErr }));
        }
      }
      if (step0AgeSummary.hasMinorWithoutAdult) {
        setStep0AgeSubmitted(true);
        return toast.error(t('trips:bookingExtra.minorNeedsAdultToast'));
      }
      setStep(1);
    } else if (step === 1) {
      setStep1Touched(true);
      setErrors({ travellers: liveTravellersErr, contact: liveContactErr });
      if (liveTravellersErr || liveContactErr || specialErr) return toast.error(specialErr || t('trips:bookingExtra.fixFieldsToast'));
      if (step0AgeSummary.hasMinorWithoutAdult) {
        return toast.error(t('trips:bookingExtra.minorNeedsAdultToast'));
      }
      setStep(2);
    }
    return window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submit = async () => {
    if (submitting) return;
    if (!agree) return toast.error(t('trips:bookingExtra.confirmPoliciesToast'));
    if (!hasValidDepPrice) return toast.error('Pricing is unavailable for this departure right now');
    if (!idemKeyRef.current) {
      idemKeyRef.current = `bk-${dep._id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }
    setSubmitting(true);
    setRefusal('');
    setConflictAlternatives(null);
    try {
      const booking = await api.post('/bookings', {
        departureId: dep._id, seats: effectiveSeats,
        travelers: travellers.slice(0, effectiveSeats).map((t) => ({ ...t, age: Number(t.age) })),
        contact: { name: contact.name.trim(), email: contact.email.trim().toLowerCase(), phone: contact.phone.trim() },
        specialRequests: special.trim(),
        idempotencyKey: idemKeyRef.current,
      });
      idemKeyRef.current = '';
      navigate(`/bookings/${booking._id}?new=1`, { replace: true });
    } catch (e) {
      if (e.status === 409) {
        setRefusal(e.message);
        setConflictAlternatives(e.details?.alternatives || null);
      } else toast.error(e.message);
      setSubmitting(false);
    }
  };

  const total = hasValidDepPrice ? Number(dep.price) * effectiveSeats : null;
  const depIsWeekend = dep?.startDate ? isWeekendDayIso(toInputDate(dep.startDate)) : false;

  return (
    <div className="mx-auto w-full px-4 py-8 sm:px-6 lg:px-10 xl:px-14 lg:py-12">
      <Link to={`/trips/${slug}`} className="inline-flex items-center gap-1.5 text-sm font-bold text-subtle hover:text-ink"><ArrowLeft className="size-4" />{t('common:back')}</Link>
      <h1 className="mt-3 text-3xl font-extrabold sm:text-4xl">{t('trips:booking.requestBookingTitle')}</h1>

      <ol className="mt-6 flex items-center gap-2 sm:gap-3" aria-label={t('trips:bookingExtra.stepsAria')}>
        {STEPS.map((s, i) => (
          <li key={s} className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
            <span className={cx('grid size-8 shrink-0 place-items-center rounded-full text-sm font-extrabold', i < step ? 'bg-success text-white' : i === step ? 'bg-action text-white' : 'bg-sand text-subtle')}>{i < step ? <Check className="size-4" strokeWidth={3} /> : i + 1}</span>
            <span className={cx('truncate text-sm font-bold', i === step ? 'text-ink' : 'text-subtle', i !== step && 'hidden sm:inline')}>{s}</span>
            {i < STEPS.length - 1 && <span className="h-0.5 flex-1 rounded bg-line sm:w-10 sm:flex-none" />}
          </li>
        ))}
      </ol>

      <div className="mt-8 lg:grid lg:grid-cols-[1fr_360px] lg:gap-10">
        <div className="min-w-0 space-y-6">
          {step === 0 && (
            <section className="rounded-3xl border border-line bg-white p-5 sm:p-6">
              <h2 className="text-xl font-extrabold">{t('trips:detail.departures')}</h2>
              <div className="mt-4 grid gap-2" role="radiogroup">
                {trip.departures.map((d) => {
                  const fitsSeats = d.isBookable && d.seatsAvailable >= effectiveSeats;
                  const isCheapest = fitsSeats && minBookablePrice != null && d.price === minBookablePrice;
                  return (
                    <button key={d._id} type="button" role="radio" aria-checked={d._id === dep?._id} disabled={!fitsSeats} onClick={() => handleDepartureChange(d._id)}
                      className={cx('flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border px-4 py-3.5 text-left transition sm:flex-nowrap sm:gap-3', d._id === dep?._id ? 'border-brand bg-peach/40 ring-2 ring-brand/20' : 'border-line hover:border-brand-soft', !fitsSeats && 'cursor-not-allowed opacity-50')}>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 font-bold">
                          <CalendarDays className="size-4 shrink-0 text-brand" />
                          <span>{dateRange(d.startDate, d.endDate)}</span>
                          {isCheapest && (
                            <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-extrabold text-success">
                              Lowest Price Available
                            </span>
                          )}
                        </span>
                        <span className="text-[13px] font-semibold text-subtle">{d.isBookable ? t('trips:catalog.seatsLeft', { count: d.seatsAvailable }) : d.seatsAvailable === 0 ? t('trips:catalog.soldOut') : t('trips:catalog.bookingClosed')}</span>
                      </span>
                      <span className="num shrink-0 font-extrabold">{money(d.price, trip.currency)}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-sand p-4">
                <div><p className="font-bold">{t('trips:catalog.travellersCount')}</p><p className="text-[13px] text-subtle">Max {maxSeats}</p></div>
                <div className="flex items-center gap-1 rounded-full bg-white p-1 ring-1 ring-line">
                  <button type="button" onClick={() => changeSeats(effectiveSeats - 1)} disabled={effectiveSeats <= 1} className="grid size-10 place-items-center rounded-full hover:bg-sand disabled:opacity-40 sm:size-9" aria-label="-"><Minus className="size-4" /></button>
                  <span className="num w-8 text-center text-lg font-extrabold">{effectiveSeats}</span>
                  <button type="button" onClick={() => changeSeats(effectiveSeats + 1)} disabled={effectiveSeats >= maxSeats} className="grid size-10 place-items-center rounded-full hover:bg-sand disabled:opacity-40 sm:size-9" aria-label="+"><Plus className="size-4" /></button>
                </div>
              </div>
              <TravellerAgesField
                className="mt-4"
                compact
                count={effectiveSeats}
                ages={travellers.slice(0, effectiveSeats).map((tr) => tr.age)}
                touched={step0AgeTouched}
                onTouch={(idx) => setStep0AgeTouched((p) => ({ ...p, [idx]: true }))}
                showAllErrors={step0AgeSubmitted}
                idPrefix="book-step0-age"
                testId="book-step0-ages"
                onChange={(nextAges) => {
                  setTravellers((list) => list.map((tr, i) => (i < nextAges.length ? { ...tr, age: nextAges[i] } : tr)));
                }}
              />
            </section>
          )}

          {step === 1 && (() => {
            const activeSlice = travellers.slice(0, effectiveSeats);
            const ageSummary = summarizeTravellerAges(activeSlice.map((tr) => tr.age));
            const remainingAges = effectiveSeats - ageSummary.validCount;
            return (
              <>
                <div data-testid="booking-age-summary" className="rounded-3xl border border-line bg-ivory/80 p-4 sm:px-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-extrabold uppercase tracking-wider text-ink">
                        Individual Traveller Ages ({effectiveSeats} member{effectiveSeats > 1 ? 's' : ''})
                      </p>
                      <p className="mt-0.5 text-xs text-subtle">
                        Children (&lt;18) must travel with an adult; seniors (60+) receive priority comfort &amp; lower-berth assistance where available.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
                      {ageSummary.summaryLabel && (
                        <span className="rounded-full bg-white px-3 py-1 text-ink ring-1 ring-line">{ageSummary.summaryLabel}</span>
                      )}
                      {remainingAges > 0 && (
                        <span className="rounded-full bg-peach px-3 py-1 text-brand-ink">
                          {remainingAges} age{remainingAges > 1 ? 's' : ''} remaining
                        </span>
                      )}
                    </div>
                  </div>
                  {ageSummary.hasMinorWithoutAdult && (
                    <p role="alert" className="mt-2 rounded-xl bg-warning-bg px-3 py-2 text-xs font-bold text-warning">
                      Children (&lt;18) must travel with at least one Adult (18+) or Senior Citizen (60+).
                    </p>
                  )}
                </div>
                {activeSlice.map((tr, i) => {
                  const e = errors.travellers?.[i] || {};
                  const ageCat = classifyTravellerAge(tr.age);
                  return (
                    <section key={i} className="rounded-3xl border border-line bg-white p-5 sm:p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-lg font-extrabold">{t('trips:booking.travellers')} {i + 1}</h2>
                        {ageCat && (
                          <span
                            className={cx(
                              'rounded-full px-2.5 py-0.5 text-xs font-extrabold',
                              ageCat.category === 'child'
                                ? 'bg-peach text-brand-ink'
                                : ageCat.category === 'senior'
                                  ? 'bg-warning-bg text-warning'
                                  : 'bg-sand text-ink',
                            )}
                          >
                            {ageCat.label}
                          </span>
                        )}
                      </div>
                      <div className="mt-4 grid gap-4 sm:grid-cols-2">
                        <Input label={t('auth:fullName')} required value={tr.fullName} error={e.fullName} onChange={(ev) => updateT(i, { fullName: ev.target.value })} autoComplete={i === 0 ? 'name' : 'off'} />
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Input label={t('trips:bookingExtra.ageLabel')} required type="number" inputMode="numeric" min={0} max={100} step={1} placeholder={t('trips:bookingExtra.enterAgePlaceholder')} value={tr.age} error={e.age} onWheel={(ev) => ev.currentTarget.blur()} onChange={(ev) => updateT(i, { age: ev.target.value })} />
                          <Select label={t('trips:bookingExtra.genderLabel')} value={tr.gender} onChange={(ev) => updateT(i, { gender: ev.target.value })}>
                            <option value="prefer_not">{t('trips:bookingExtra.genders.prefer_not')}</option><option value="female">{t('trips:bookingExtra.genders.female')}</option><option value="male">{t('trips:bookingExtra.genders.male')}</option><option value="other">{t('trips:bookingExtra.genders.other')}</option>
                          </Select>
                        </div>
                        <Input label={t('auth:phone')} type="tel" value={tr.phone} error={e.phone} maxLength={PHONE_MAX_LENGTH} onChange={(ev) => updateT(i, { phone: ev.target.value })} hint={t('common:optional')} />
                        <Input label={t('auth:email')} type="email" value={tr.email} error={e.email} onChange={(ev) => updateT(i, { email: ev.target.value })} hint={t('common:optional')} />
                        <Input label={t('trips:detail.policies')} className="sm:col-span-2" value={tr.emergencyContact} error={e.emergencyContact} maxLength={EMERGENCY_CONTACT_MAX_LENGTH} onChange={(ev) => updateT(i, { emergencyContact: ev.target.value })} hint={t('common:optional')} />
                      </div>
                    </section>
                  );
                })}
                <section className="rounded-3xl border border-line bg-white p-5 sm:p-6">
                  <h2 className="text-lg font-extrabold">{t('trips:booking.contactDetails')}</h2>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    <Input label={t('auth:fullName')} required value={contact.name} error={errors.contact?.name} onChange={(e) => updateContact({ name: e.target.value })} />
                    <Input label={t('auth:email')} required type="email" value={contact.email} error={errors.contact?.email} onChange={(e) => updateContact({ email: e.target.value })} />
                    <Input label={t('auth:phone')} required type="tel" value={contact.phone} error={errors.contact?.phone} maxLength={PHONE_MAX_LENGTH} onChange={(e) => updateContact({ phone: e.target.value })} placeholder="+91 98xxx xxxxx" />
                  </div>
                  <Textarea className="mt-4" label={t('trips:booking.specialRequests')} rows={3} maxLength={SPECIAL_MAX_LENGTH} value={special} error={specialErr} onChange={(e) => setSpecial(e.target.value)} hint={`${special.length}/${SPECIAL_MAX_LENGTH} · ${t('common:optional')}`} />
                </section>
              </>
            );
          })()}

          {step === 2 && (
            <>
              <section className="rounded-3xl border border-line bg-white p-5 sm:p-6">
                <h2 className="text-lg font-extrabold">{t('trips:booking.travellers')}</h2>
                <ul className="mt-3 divide-y divide-line">
                  {travellers.slice(0, effectiveSeats).map((tr, i) => {
                    const cat = classifyTravellerAge(tr.age);
                    return (
                      <li key={i} className="flex flex-wrap justify-between gap-2 py-2.5 text-[15px]">
                        <span className="min-w-0 break-words font-bold">{tr.fullName}</span>
                        <span className="shrink-0 text-subtle">{t('trips:bookingExtra.yrsOld', { age: tr.age })}{cat ? ` · ${cat.label}` : ''}</span>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-3 break-words text-sm text-subtle">{contact.name} · {contact.email} · {contact.phone}</p>
                <button type="button" className="mt-2 text-sm font-bold text-brand-ink hover:underline" onClick={() => setStep(1)}>{t('common:edit')}</button>
              </section>
              <section className="rounded-3xl border border-line bg-white p-5 sm:p-6">
                <h2 className="flex items-center gap-2 text-lg font-extrabold"><ShieldAlert className="size-5 text-brand" />{t('trips:detail.policies')}</h2>
                <h3 className="mt-4 text-sm font-extrabold uppercase tracking-wider text-subtle">{t('trips:compare.rows.cancellation')}</h3>
                <p className="mt-1 text-[15px] leading-relaxed">{trip.cancellationPolicy || t('common:states.notStated')}</p>
                <h3 className="mt-5 text-sm font-extrabold uppercase tracking-wider text-subtle">{t('trips:detail.notIncluded')}</h3>
                {trip.exclusions?.length ? <ul className="mt-2 space-y-1.5">{trip.exclusions.map((x) => <li key={x} className="flex gap-2 text-[15px]"><X className="mt-0.5 size-4 shrink-0 text-danger" strokeWidth={3} />{x}</li>)}</ul>
                  : <p className="mt-1 text-[15px] text-subtle">{t('common:states.notStated')}</p>}
                {trip.pickupInfo && <><h3 className="mt-5 text-sm font-extrabold uppercase tracking-wider text-subtle">{t('trips:home.fields.pickupCity')}</h3><p className="mt-1 flex gap-2 text-[15px]"><MapPin className="mt-0.5 size-4 shrink-0 text-brand" />{trip.pickupInfo}</p></>}
                <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-2xl bg-sand p-4">
                  <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[#F26A2E]" />
                  <span className="text-[14px] font-medium leading-relaxed">{t('trips:booking.nextStep.requested')} ({trip.operator.businessName})</span>
                </label>
              </section>
              <Notice tone="brand" title={t('trips:booking.nextStep.requested')} />
            </>
          )}

          {refusal && (
            <div data-testid="booking-conflict-panel" className="space-y-3">
              <Notice tone="danger" title={t('common:states.errorTitle')} action={<Link to="/me/trips" className="shrink-0 text-sm font-bold underline">{t('trips:booking.myTripsTitle')}</Link>}>{refusal}</Notice>
              {(conflictAlternatives?.departures?.length > 0 || conflictAlternatives?.similarTrips?.length > 0) && (
                <div className="rounded-2xl border border-line bg-ivory p-4 text-sm">
                  {conflictAlternatives.departures?.length > 0 && (
                    <div>
                      <p className="text-xs font-extrabold uppercase tracking-wider text-brand-ink">Available alternative dates</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {conflictAlternatives.departures.map((alt) => (
                          <button
                            key={alt._id}
                            type="button"
                            onClick={() => {
                              handleDepartureChange(alt._id);
                              setRefusal('');
                              setConflictAlternatives(null);
                              idemKeyRef.current = '';
                              setStep(0);
                            }}
                            className="rounded-full border border-line bg-white px-3 py-1.5 text-xs font-extrabold text-ink transition hover:border-brand hover:bg-peach/40"
                          >
                            {dateRange(alt.startDate, alt.endDate)} · {money(alt.price, trip.currency)} ({alt.seatsAvailable} left)
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {conflictAlternatives.similarTrips?.length > 0 && (
                    <div className={conflictAlternatives.departures?.length > 0 ? 'mt-3 border-t border-line pt-3' : ''}>
                      <p className="text-xs font-extrabold uppercase tracking-wider text-brand-ink">Similar available trips</p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {conflictAlternatives.similarTrips.map((st) => (
                          <Link
                            key={`${st.slug}-${st.departureId}`}
                            to={st.bookUrl}
                            className="rounded-xl border border-line bg-white px-3 py-2 text-xs transition hover:border-brand"
                          >
                            <p className="truncate font-extrabold text-ink">{st.title}</p>
                            <p className="text-subtle">{st.destination} · {money(st.price, st.currency)} ({st.seatsAvailable} left)</p>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            {step > 0 ? <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={submitting}><ArrowLeft className="size-4" />{t('common:back')}</Button> : <span />}
            {step < 2 ? (
              <Button size="lg" onClick={next} disabled={step === 0 ? !step0Valid : !step1Valid}>{t('common:continue')}</Button>
            ) : (
              <Button size="lg" onClick={submit} loading={submitting} disabled={!agree || !hasValidDepPrice}>{t('trips:booking.sendRequest')}</Button>
            )}
          </div>
        </div>

        <aside className="mt-8 min-w-0 lg:mt-0">
          <div className="sticky top-24 overflow-hidden rounded-3xl border border-line bg-white">
            <SafeImage src={trip.coverImage} alt={trip.title} className="aspect-[16/9] w-full" sizes="(min-width: 1024px) 360px, 100vw" />
            <div className="p-5">
              <h2 className="break-words text-lg font-extrabold leading-snug">{trip.title}</h2>
              <p className="mt-1 text-sm font-semibold text-subtle">{trip.operator.businessName} · {durationLong(trip.durationDays, trip.durationNights)}</p>
              <dl className="mt-4 space-y-2 text-[14px]">
                <div className="flex justify-between gap-3"><dt className="shrink-0 text-subtle">{t('trips:compare.rows.nextDeparture')}</dt><dd className="min-w-0 text-right font-bold">{dep ? dateRange(dep.startDate, dep.endDate) : '—'}{depIsWeekend ? ' (Weekend)' : ''}</dd></div>
                <div className="flex justify-between gap-3"><dt className="shrink-0 text-subtle">{t('trips:booking.travellers')}</dt><dd className="min-w-0 text-right font-bold">{effectiveSeats}{step0AgeSummary.summaryLabel ? ` (${step0AgeSummary.summaryLabel})` : ''}</dd></div>
                <div className="flex justify-between gap-3"><dt className="shrink-0 text-subtle">{t('trips:booking.perPerson')}</dt><dd className="num min-w-0 text-right font-bold">{hasValidDepPrice ? money(dep.price, trip.currency) : 'Unavailable'}</dd></div>
                {hasValidDepPrice && (
                  <div className="flex justify-between gap-3 text-xs text-subtle">
                    <dt>{effectiveSeats} × {money(dep.price, trip.currency)}</dt>
                    <dd className="num font-semibold">{money(total, trip.currency)}</dd>
                  </div>
                )}
              </dl>
              <div className="mt-4 flex items-end justify-between border-t border-line pt-4">
                <span className="font-bold">{t('trips:booking.total')}</span>
                <span className="num text-2xl font-extrabold">{total != null ? money(total, trip.currency) : '—'}</span>
              </div>
              <p className="mt-2 text-[11px] text-subtle">
                {hasValidDepPrice
                  ? 'Final amount is verified server-side from live departure rates. Any exclusions/taxes follow organiser policy.'
                  : 'Pricing is unavailable for this departure. Select another departure to continue.'}
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
