import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ArrowLeft, CalendarPlus, Eye, Lock, Rocket, Save, Sparkles, EyeOff, Users, ChevronRight, Trash2 } from 'lucide-react';
import api from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { money, date, dateRange, todayInputDate, addDaysIso } from '../../lib/format';
import {
  Button, Input, Textarea, Select, StatusBadge, Card, Spinner, EmptyState, ErrorState, Notice, Modal, Tabs, PageHeader, ListEditor, Badge, cx,
} from '../../components/ui';
import {
  BUDGET_MAX_INR, bookingDeadlineError, coordinatePairErrors, endDateError, httpUrlError, integerRangeError, positivePriceError, startDateError,
} from '../../lib/validation';
import { CategoryPicker, ItineraryEditor, PhotoManager } from './packageForm';

const CURRENCIES = ['INR', 'USD', 'EUR', 'IDR', 'THB', 'AED'];

const toForm = (p = {}) => ({
  title: p.title || '',
  summary: p.summary || '',
  overview: p.overview || '',
  destination: p.destination || '',
  region: p.region || '',
  country: p.country || 'India',
  startLocation: p.startLocation || '',
  categories: p.categories || [],
  durationDays: p.durationDays ?? '',
  durationNights: p.durationNights ?? '',
  basePrice: p.basePrice ?? '',
  currency: p.currency || 'INR',
  groupSize: p.groupSize || '',
  highlights: p.highlights || [],
  activities: p.activities || [],
  itinerary: (p.itinerary || []).map((d) => ({ title: d.title || '', description: d.description || '', meals: d.meals || '', stay: d.stay || '' })),
  accommodation: p.accommodation || '',
  transport: p.transport || '',
  meals: p.meals || '',
  pickupInfo: p.pickupInfo || '',
  inclusions: p.inclusions || [],
  exclusions: p.exclusions || [],
  cancellationPolicy: p.cancellationPolicy || '',
  termsAndConditions: p.termsAndConditions || '',
  externalBookingUrl: p.externalBookingUrl || '',
  destLat: p.coordinates?.lat ?? '',
  destLng: p.coordinates?.lng ?? '',
  pickupLat: p.pickupCoordinates?.lat ?? '',
  pickupLng: p.pickupCoordinates?.lng ?? '',
  coverImage: p.coverImage || '',
  images: p.images || [],
});

const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

const toPayload = ({ destLat, destLng, pickupLat, pickupLng, ...f }) => ({
  ...f,
  durationDays: numOrNull(f.durationDays),
  durationNights: numOrNull(f.durationNights),
  basePrice: numOrNull(f.basePrice),
  coordinates: destLat !== '' && destLng !== '' ? { lat: Number(destLat), lng: Number(destLng) } : null,
  pickupCoordinates: pickupLat !== '' && pickupLng !== '' ? { lat: Number(pickupLat), lng: Number(pickupLng) } : null,
  itinerary: f.itinerary.filter((d) => d.title.trim()),
});

function validate(f, t) {
  const e = {};
  if (f.title.trim().length < 4) e.title = t('dashboard:operatorExtra.editor.titleMinErr');
  if (f.summary.length > 300) e.summary = t('dashboard:operatorExtra.editor.summaryMaxErr');
  const dErr = integerRangeError(f.durationDays, { label: 'Duration days', min: 1, max: 60 });
  if (dErr) e.durationDays = f.durationDays !== '' && Number(f.durationDays) < 1 ? t('dashboard:operatorExtra.editor.minOneDayErr') : dErr;
  const nErr = integerRangeError(f.durationNights, { label: 'Duration nights', min: 0, max: 60 });
  if (nErr) e.durationNights = nErr;
  const pErr = positivePriceError(f.basePrice, { label: 'Base price', allowZero: true, max: BUDGET_MAX_INR });
  if (pErr) e.basePrice = pErr;
  if (!e.durationDays && !e.durationNights && f.durationDays !== '' && f.durationNights !== '' && Number(f.durationNights) > Number(f.durationDays)) {
    e.durationNights = t('dashboard:operatorExtra.editor.nightsExceedErr');
  }
  const urlErr = httpUrlError(f.externalBookingUrl, { label: 'External booking URL' });
  if (urlErr) e.externalBookingUrl = urlErr;
  if (f.itinerary.some((d) => !d.title.trim() && (d.description.trim() || d.meals.trim() || d.stay.trim()))) e.itinerary = t('dashboard:operatorExtra.editor.dayTitleErr');
  for (const [latK, lngK, label] of [['destLat', 'destLng', t('dashboard:operatorExtra.editor.destLatLabel')], ['pickupLat', 'pickupLng', t('dashboard:operatorExtra.editor.pickupLatLabel')]]) {
    const pairErr = coordinatePairErrors(f[latK], f[lngK], label);
    if (pairErr.lat) e[latK] = pairErr.lat;
    if (pairErr.lng) e[lngK] = pairErr.lng;
  }
  return e;
}

const addDays = (iso, n) => addDaysIso(iso, n);

export default function PackageEditorPage() {
  const { id } = useParams();
  if (!id) return <CreatePackage />;
  return <EditPackageLoader key={id} id={id} />;
}

/* ------------------------------------ Create ------------------------------------ */

function CreatePackage() {
  const { t } = useTranslation(['dashboard', 'common']);
  const navigate = useNavigate();
  const [form, setForm] = useState(toForm());
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => {
    const val = e.target.value;
    setForm((f) => {
      const next = { ...f, [k]: val };
      if (Object.keys(errors).length) setErrors(validate(next, t));
      return next;
    });
  };
  const liveValid = Object.keys(validate(form, t)).length === 0;

  const submit = async (e) => {
    e.preventDefault();
    const errs = validate(form, t);
    setErrors(errs);
    if (Object.keys(errs).length) { toast.error(t('dashboard:operatorExtra.editor.fixFieldsToast')); return; }
    setSaving(true);
    try {
      const pkg = await api.post('/operator/packages', toPayload(form));
      toast.success(t('dashboard:operatorExtra.editor.draftCreatedToast'));
      navigate(`/operator/packages/${pkg._id}`, { replace: true });
    } catch (err) {
      toast.error(err.message);
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <Link to="/operator/packages" className="inline-flex items-center gap-1.5 text-sm font-bold text-subtle hover:text-ink"><ArrowLeft className="size-4" />{t('dashboard:operatorExtra.editor.allPackagesLink')}</Link>
      <PageHeader eyebrow={t('dashboard:operatorExtra.editor.newEyebrow')} title={t('dashboard:operatorExtra.editor.newTitle')}>
        {t('dashboard:operatorExtra.editor.createSubtitle')}
      </PageHeader>
      <Notice tone="brand" title={t('dashboard:operatorExtra.editor.captionNoticeTitle')} action={<Button size="sm" variant="soft" to="/operator/studio"><Sparkles className="size-4" />{t('dashboard:operatorExtra.editor.captionNoticeAction')}</Button>}>
        {t('dashboard:operatorExtra.editor.captionNoticeBody')}
      </Notice>
      <Card as="form" onSubmit={submit} className="space-y-5 p-5 sm:p-6" noValidate>
        <Input label={t('dashboard:operatorExtra.editor.packageTitleLabel')} required value={form.title} onChange={set('title')} error={errors.title} placeholder={t('dashboard:operatorExtra.editor.titlePlaceholder')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('dashboard:operatorExtra.editor.destinationLabel')} value={form.destination} onChange={set('destination')} placeholder={t('dashboard:operatorExtra.editor.destPlaceholder')} />
          <Input label={t('dashboard:operatorExtra.editor.startCityLabel')} value={form.startLocation} onChange={set('startLocation')} placeholder="Delhi" />
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Input label={t('dashboard:operatorExtra.editor.daysLabel')} type="number" min="1" inputMode="numeric" value={form.durationDays} onChange={set('durationDays')} error={errors.durationDays} />
          <Input label={t('dashboard:operatorExtra.editor.nightsLabel')} type="number" min="0" inputMode="numeric" value={form.durationNights} onChange={set('durationNights')} error={errors.durationNights} />
          <Input className="col-span-2 sm:col-span-1" label={t('dashboard:operatorExtra.editor.pricePerPersonLabel')} type="number" min="0" inputMode="numeric" value={form.basePrice} onChange={set('basePrice')} error={errors.basePrice} />
        </div>
        <CategoryPicker value={form.categories} onChange={(categories) => setForm((f) => ({ ...f, categories }))} />
        <Textarea label={t('dashboard:operatorExtra.editor.shortSummaryLabel')} rows={2} value={form.summary} onChange={set('summary')} error={errors.summary} hint={t('dashboard:operatorExtra.editor.summaryHint', { len: form.summary.length })} />
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-5">
          <Button variant="ghost" to="/operator/packages">{t('common:cancel')}</Button>
          <Button type="submit" loading={saving} disabled={!liveValid}>{t('dashboard:operatorExtra.editor.createDraftBtn')}</Button>
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------------- Edit ------------------------------------- */

function EditPackageLoader({ id }) {
  const { t } = useTranslation('dashboard');
  const { data, error, loading, reload } = useAsync(() => api.get(`/operator/packages/${id}`), [id]);
  if (loading && !data) return <Spinner label={t('operatorExtra.editor.loadingPkg')} />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  return <Editor key={data.package._id} data={data} reload={reload} />;
}

const TAB_KEYS = ['basics', 'itinerary', 'details', 'photos', 'departures'];

function Editor({ data, reload }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const ctx = useOutletContext() || {};
  const [params, setParams] = useSearchParams();
  const tab = TAB_KEYS.includes(params.get('tab')) ? params.get('tab') : 'basics';
  const setTab = (v) => setParams((p) => { p.set('tab', v); return p; }, { replace: true });

  const pkg = data.package;
  const optQuery = useAsync(() => api.get(`/operator/packages/${pkg._id}/optimization`), [pkg._id]);
  const [form, setForm] = useState(() => toForm(pkg));
  const [saved, setSaved] = useState(() => JSON.stringify(toForm(pkg)));
  const [status, setStatus] = useState(pkg.status);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(null);
  const [aiDismissed, setAiDismissed] = useState(false);

  const readOnly = status === 'removed';
  const dirty = JSON.stringify(form) !== saved;
  const operatorStatus = data.operatorStatus || ctx.operator?.status;
  const approved = operatorStatus === 'approved';

  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setVal = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const save = async ({ quiet } = {}) => {
    const errs = validate(form, t);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error(t('dashboard:operatorExtra.editor.fixFieldsToast'));
      if (errs.itinerary) setTab('itinerary'); else setTab('basics');
      return false;
    }
    setBusy('save');
    try {
      const updated = await api.put(`/operator/packages/${pkg._id}`, toPayload(form));
      const next = toForm(updated);
      setForm(next);
      setSaved(JSON.stringify(next));
      setStatus(updated.status);
      if (!quiet) toast.success(t('dashboard:operatorExtra.editor.savedToast'));
      await reload({ silent: true });
      optQuery.reload({ silent: true });
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const publish = async () => {
    if (dirty && !(await save({ quiet: true }))) return;
    setBusy('publish');
    try {
      const updated = await api.post(`/operator/packages/${pkg._id}/publish`);
      setStatus(updated.status);
      toast.success(t('dashboard:operatorExtra.editor.liveToast'));
      await reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
      await reload({ silent: true });
    } finally {
      setBusy(null);
    }
  };

  const unpublish = async () => {
    setBusy('unpublish');
    try {
      const updated = await api.post(`/operator/packages/${pkg._id}/unpublish`);
      setStatus(updated.status);
      toast.success(t('dashboard:operatorExtra.editor.unpublishedToast'));
      await reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const blockers = data.publishBlockers || [];
  const aiWarnings = pkg.aiWarnings || [];
  const tabs = TAB_KEYS.map((v) => ({
    value: v,
    label: t(`dashboard:operatorExtra.editor.tabs.${v}`),
    ...(v === 'departures' ? { count: data.departures.length } : {}),
  }));

  return (
    <div className="space-y-6">
      <Link to="/operator/packages" className="inline-flex items-center gap-1.5 text-sm font-bold text-subtle hover:text-ink"><ArrowLeft className="size-4" />{t('dashboard:operatorExtra.editor.allPackagesLink')}</Link>

      <div className="border-b border-line bg-ivory/95 px-4 py-3 -mx-4 backdrop-blur sm:-mx-6 sm:px-6 lg:sticky lg:top-0 lg:z-30 lg:-mx-10 lg:px-10 xl:-mx-12 xl:px-12">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={status} />
              {pkg.source === 'ai' && <Badge tone="brand" icon={Sparkles}>{t('dashboard:operatorExtra.editor.fromAiStudio')}</Badge>}
              {dirty && <Badge tone="warning">{t('dashboard:operatorExtra.editor.unsavedBadge')}</Badge>}
            </div>
            <h1 className="mt-1.5 truncate text-xl font-extrabold sm:text-2xl">{form.title || t('dashboard:operatorExtra.editor.untitledPkg')}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" href={`/trips/${pkg.slug}`} target="_blank" rel="noreferrer"><Eye className="size-4" />{t('dashboard:adminExtra.previewBtn')}</Button>
            {!readOnly && <Button variant="secondary" size="sm" onClick={() => save()} loading={busy === 'save'} disabled={!dirty || !!busy}><Save className="size-4" />{t('common:save')}</Button>}
            {!readOnly && (status === 'published'
              ? <Button variant="dark" size="sm" onClick={unpublish} loading={busy === 'unpublish'} disabled={!!busy}><EyeOff className="size-4" />{t('dashboard:operatorExtra.packages.unpublish')}</Button>
              : <Button size="sm" onClick={publish} loading={busy === 'publish'} disabled={!approved || !!busy} title={approved ? undefined : t('dashboard:operatorExtra.editor.publishDisabledHint')}><Rocket className="size-4" />{t('dashboard:operatorExtra.packages.publish')}</Button>)}
          </div>
        </div>
      </div>

      {readOnly && (
        <Notice tone="danger" title={t('dashboard:operatorExtra.editor.removedByModsTitle')}>
          {pkg.removedReason || t('dashboard:operatorExtra.editor.removedDefaultReason')} {t('dashboard:operatorExtra.editor.removedReadOnlyNote')}
        </Notice>
      )}
      {!readOnly && !approved && (
        <Notice tone="warning" title={operatorStatus === 'rejected' ? t('dashboard:operatorExtra.editor.appNeedsChangesTitle') : t('dashboard:operatorExtra.editor.appUnlockTitle')}>
          {t('dashboard:operatorExtra.editor.underReviewNote')} <Link className="font-bold underline" to="/operator/profile">{t('dashboard:operatorExtra.editor.checkProfileStatus')}</Link>
        </Notice>
      )}
      {!readOnly && status !== 'published' && blockers.length > 0 && (
        <Notice tone="info" title={t('dashboard:operatorExtra.editor.checklistBeforePubTitle')}>
          <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
            {blockers.map((b) => <li key={b} className="flex items-center gap-2"><span className="size-1.5 shrink-0 rounded-full bg-brand" aria-hidden />{b}</li>)}
          </ul>
          {dirty && <p className="mt-2 text-[13px] text-subtle">{t('dashboard:operatorExtra.editor.checklistUpdatesOnSave')}</p>}
        </Notice>
      )}
      {!readOnly && status !== 'published' && blockers.length === 0 && approved && (
        <Notice tone="success" title={t('dashboard:operatorExtra.editor.readyToPubTitle')}>{t('dashboard:operatorExtra.editor.readyToPubDesc')}</Notice>
      )}
      {aiWarnings.length > 0 && !aiDismissed && !readOnly && (
        <Notice tone="warning" title={t('dashboard:operatorExtra.editor.checkAiNotesTitle')} action={<button type="button" onClick={() => setAiDismissed(true)} className="text-sm font-bold underline">{t('common:close')}</button>}>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{aiWarnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </Notice>
      )}
      {optQuery.data && (tab === 'basics' || tab === 'departures') && (optQuery.data.insights?.length > 0 || optQuery.data.dataQualityIssues?.length > 0 || optQuery.data.metrics?.upcomingDepartures > 0) && (
        <div data-testid="operator-optimization-card" className="rounded-2xl border border-line bg-ivory/80 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-brand-ink">
              <Sparkles className="size-3.5 text-brand" aria-hidden />
              <span>Package Optimization</span>
            </p>
            <div className="flex flex-wrap gap-2 text-xs font-bold text-ink">
              <span>Occupancy: {optQuery.data.metrics?.occupancyPct ?? 0}%</span>
              {optQuery.data.metrics?.minLivePrice != null && (
                <span>· Live min: {money(optQuery.data.metrics.minLivePrice, pkg.currency)}</span>
              )}
              {optQuery.data.metrics?.overlapCount > 0 && (
                <span className="text-warning">· {optQuery.data.metrics.overlapCount} overlap(s)</span>
              )}
              {optQuery.data.metrics?.staleOpenCount > 0 && (
                <span className="text-warning">· {optQuery.data.metrics.staleOpenCount} past open</span>
              )}
            </div>
          </div>
          {(optQuery.data.insights?.length > 0 || optQuery.data.dataQualityIssues?.length > 0) && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-subtle">
              {(optQuery.data.insights || []).map((ins, idx) => (
                <li key={`ins-${idx}`} className={ins.severity === 'warning' ? 'font-semibold text-warning' : 'text-ink/85'}>{ins.message}</li>
              ))}
              {(optQuery.data.dataQualityIssues || []).map((dq, idx) => (
                <li key={`dq-${idx}`}>{dq}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <Tabs tabs={tabs} value={tab} onChange={setTab} className="max-w-full" />

      {tab === 'basics' && (
        <Card className="space-y-5 p-5 sm:p-6">
          <Input label={t('dashboard:operatorExtra.editor.packageTitleLabel')} required value={form.title} onChange={set('title')} error={errors.title} disabled={readOnly} />
          <Textarea label={t('dashboard:operatorExtra.editor.shortSummaryLabel')} rows={2} value={form.summary} onChange={set('summary')} error={errors.summary} disabled={readOnly} hint={t('dashboard:operatorExtra.editor.summaryHint', { len: form.summary.length })} />
          <Textarea label={t('dashboard:operatorExtra.editor.overviewLabel')} rows={5} value={form.overview} onChange={set('overview')} disabled={readOnly} hint={t('dashboard:operatorExtra.editor.overviewHint')} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={t('dashboard:operatorExtra.editor.destinationLabel')} value={form.destination} onChange={set('destination')} disabled={readOnly} placeholder={t('dashboard:operatorExtra.editor.destPlaceholder')} />
            <Input label={t('dashboard:operatorExtra.editor.regionLabel')} value={form.region} onChange={set('region')} disabled={readOnly} />
            <Input label={t('dashboard:operatorExtra.editor.countryLabel')} value={form.country} onChange={set('country')} disabled={readOnly} />
            <Input label={t('dashboard:operatorExtra.editor.startCityLabel')} value={form.startLocation} onChange={set('startLocation')} disabled={readOnly} placeholder="Delhi" />
          </div>
          <CategoryPicker value={form.categories} onChange={setVal('categories')} disabled={readOnly} />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
            <Input label={t('dashboard:operatorExtra.editor.daysLabel')} type="number" min="1" inputMode="numeric" value={form.durationDays} onChange={set('durationDays')} error={errors.durationDays} disabled={readOnly} />
            <Input label={t('dashboard:operatorExtra.editor.nightsLabel')} type="number" min="0" inputMode="numeric" value={form.durationNights} onChange={set('durationNights')} error={errors.durationNights} disabled={readOnly} />
            <Input label={t('dashboard:operatorExtra.editor.basePriceLabel')} type="number" min="0" inputMode="numeric" value={form.basePrice} onChange={set('basePrice')} error={errors.basePrice} disabled={readOnly} />
            <Select label={t('dashboard:operatorExtra.editor.currencyLabel')} value={form.currency} onChange={set('currency')} disabled={readOnly}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            <Input className="col-span-2 sm:col-span-1" label={t('dashboard:operatorExtra.editor.groupSizeLabel')} value={form.groupSize} onChange={set('groupSize')} disabled={readOnly} placeholder="12–24" />
          </div>
          {readOnly ? null : <ListEditor label={t('dashboard:operatorExtra.editor.highlightsLabel')} value={form.highlights} onChange={setVal('highlights')} />}
          {readOnly ? null : <ListEditor label={t('dashboard:operatorExtra.editor.activitiesLabel')} value={form.activities} onChange={setVal('activities')} />}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Input label={t('dashboard:operatorExtra.editor.destLatLabel')} type="number" step="any" value={form.destLat} onChange={set('destLat')} error={errors.destLat} disabled={readOnly} placeholder="32.2432" />
            <Input label={t('dashboard:operatorExtra.editor.destLngLabel')} type="number" step="any" value={form.destLng} onChange={set('destLng')} error={errors.destLng} disabled={readOnly} placeholder="77.1892" />
            <Input label={t('dashboard:operatorExtra.editor.pickupLatLabel')} type="number" step="any" value={form.pickupLat} onChange={set('pickupLat')} error={errors.pickupLat} disabled={readOnly} placeholder="22.7196" />
            <Input label={t('dashboard:operatorExtra.editor.pickupLngLabel')} type="number" step="any" value={form.pickupLng} onChange={set('pickupLng')} error={errors.pickupLng} disabled={readOnly} placeholder="75.8577" />
          </div>
        </Card>
      )}

      {tab === 'itinerary' && (
        <div className="space-y-3">
          {errors.itinerary && <Notice tone="danger">{errors.itinerary}</Notice>}
          <ItineraryEditor value={form.itinerary} onChange={setVal('itinerary')} disabled={readOnly} />
        </div>
      )}

      {tab === 'details' && (
        <Card className="space-y-5 p-5 sm:p-6">
          <Textarea label={t('dashboard:operatorExtra.editor.accommodationLabel')} rows={2} value={form.accommodation} onChange={set('accommodation')} disabled={readOnly} hint={t('dashboard:operatorExtra.editor.accommodationHint')} />
          <Textarea label={t('dashboard:operatorExtra.editor.transportLabel')} rows={2} value={form.transport} onChange={set('transport')} disabled={readOnly} hint={t('dashboard:operatorExtra.editor.transportHint')} />
          <Input label={t('dashboard:operatorExtra.editor.mealsLabel')} value={form.meals} onChange={set('meals')} disabled={readOnly} />
          <Textarea label={t('dashboard:operatorExtra.editor.pickupInfoLabel')} rows={2} value={form.pickupInfo} onChange={set('pickupInfo')} disabled={readOnly} hint={t('dashboard:operatorExtra.editor.pickupInfoHint')} />
          {!readOnly && (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <ListEditor label={t('dashboard:operatorExtra.editor.inclusionsLabel')} value={form.inclusions} onChange={setVal('inclusions')} />
              <ListEditor label={t('dashboard:operatorExtra.editor.exclusionsLabel')} value={form.exclusions} onChange={setVal('exclusions')} hint={t('dashboard:operatorExtra.editor.exclusionsHint')} />
            </div>
          )}
          {readOnly && (
            <div className="grid gap-5 text-[14px] md:grid-cols-2">
              <div><p className="font-bold">{t('dashboard:operatorExtra.editor.includedHeading')}</p><ul className="mt-1 list-disc pl-5 text-subtle">{form.inclusions.map((x) => <li key={x}>{x}</li>)}</ul></div>
              <div><p className="font-bold">{t('dashboard:operatorExtra.editor.excludedHeading')}</p><ul className="mt-1 list-disc pl-5 text-subtle">{form.exclusions.map((x) => <li key={x}>{x}</li>)}</ul></div>
            </div>
          )}
          <Textarea label={t('dashboard:operatorExtra.editor.cancellationLabel')} required rows={4} value={form.cancellationPolicy} onChange={set('cancellationPolicy')} disabled={readOnly} />
          <Textarea label={t('dashboard:operatorExtra.editor.termsLabel')} rows={3} value={form.termsAndConditions} onChange={set('termsAndConditions')} disabled={readOnly} hint={t('dashboard:operatorExtra.editor.termsHint')} />
          <Input label={t('dashboard:operatorExtra.editor.externalUrlLabel')} type="url" value={form.externalBookingUrl} onChange={set('externalBookingUrl')} error={errors.externalBookingUrl} disabled={readOnly} placeholder="https://..." />
        </Card>
      )}

      {tab === 'photos' && (
        <PhotoManager cover={form.coverImage} images={form.images} disabled={readOnly} onChange={({ coverImage, images }) => setForm((f) => ({ ...f, coverImage, images }))} />
      )}

      {tab === 'departures' && (
        <DeparturesPanel
          pkg={pkg}
          form={form}
          departures={data.departures}
          reload={async (opts) => {
            await reload(opts);
            optQuery.reload({ silent: true });
          }}
          readOnly={readOnly}
        />
      )}

      {dirty && !readOnly && (
        <div className="sticky bottom-4 z-30 flex justify-center">
          <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl sm:rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white shadow-lift">
            <span>{t('dashboard:operatorExtra.editor.unsavedBarText')}</span>
            <Button size="sm" onClick={() => save()} loading={busy === 'save'}>{t('common:save')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------- Departures ---------------------------------- */

function DeparturesPanel({ pkg, form, departures, reload, readOnly }) {
  const { t } = useTranslation('dashboard');
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const now = useMemo(() => new Date(), []);

  const act = async (dep, fn, msg) => {
    setBusyId(dep._id);
    try { await fn(); toast.success(msg); await reload({ silent: true }); } catch (err) { toast.error(err.message); } finally { setBusyId(null); }
  };

  const upcoming = departures.filter((d) => new Date(d.endDate) >= now);
  const past = departures.filter((d) => new Date(d.endDate) < now);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[15px] text-subtle">{t('operatorExtra.editor.depIntro')}</p>
        {!readOnly && <Button onClick={() => setOpen(true)}><CalendarPlus className="size-4" />{t('operatorExtra.editor.addDepartureBtn')}</Button>}
      </div>

      {departures.length === 0 ? (
        <EmptyState icon={CalendarPlus} title={t('operatorExtra.editor.noDepsTitle')} action={!readOnly && <Button onClick={() => setOpen(true)}>{t('operatorExtra.editor.addFirstDepBtn')}</Button>}>
          {t('operatorExtra.editor.addDepNeedUpcoming')}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {[...upcoming, ...past].map((d) => {
            const c = d.bookingCounts || {};
            const hasBookings = Object.values(c).some((x) => x.count > 0);
            const isPast = new Date(d.endDate) < now;
            const booked = d.totalCapacity - d.seatsAvailable;
            return (
              <li key={d._id}>
                <Card className={cx('p-4 sm:p-5', isPast && 'opacity-70')}>
                  <div className="flex flex-col gap-4 md:flex-row md:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[17px] font-extrabold">{dateRange(d.startDate, d.endDate)}</p>
                        {isPast ? <Badge>{t('operatorExtra.departure.statusCompleted')}</Badge> : <StatusBadge status={d.status} />}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-subtle">
                        <span className="num font-bold text-ink">{money(d.price, pkg.currency)} {t('operatorExtra.packages.perPerson')}</span>
                        <span className="num">{t('operatorExtra.editor.depSeatsFree', { free: d.seatsAvailable, total: d.totalCapacity })}</span>
                        {d.bookingDeadline && <span>{t('operatorExtra.editor.bookBy', { date: date(d.bookingDeadline) })}</span>}
                        {d.pickupPoint && <span className="max-w-full truncate">{d.pickupPoint}</span>}
                      </div>
                      <div className="mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-sand" aria-hidden>
                        <div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, (booked / d.totalCapacity) * 100)}%` }} />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {c.requested?.count > 0 && <Badge tone="warning">{t('operatorExtra.editor.awaitingConfirmBadge', { count: c.requested.count })}</Badge>}
                        {c.confirmed?.count > 0 && <Badge tone="success">{t('operatorExtra.editor.confirmedSeatsBadge', { count: c.confirmed.count, seats: c.confirmed.seats })}</Badge>}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" to={`/operator/departures/${d._id}`}><Users className="size-4" />{t('operatorExtra.editor.manifestBtn')}<ChevronRight className="size-4" /></Button>
                      {!readOnly && !isPast && d.status !== 'cancelled' && (
                        d.status === 'open'
                          ? <Button size="sm" variant="ghost" loading={busyId === d._id} onClick={() => act(d, () => api.put(`/operator/departures/${d._id}`, { status: 'closed' }), t('operatorExtra.editor.depClosedToast'))}><Lock className="size-4" />{t('operatorExtra.editor.closeBtn')}</Button>
                          : <Button size="sm" variant="ghost" loading={busyId === d._id} onClick={() => act(d, () => api.put(`/operator/departures/${d._id}`, { status: 'open' }), t('operatorExtra.editor.depReopenedToast'))}>{t('operatorExtra.editor.reopenBtn')}</Button>
                      )}
                      {!readOnly && !hasBookings && (
                        <Button size="sm" variant="danger" disabled={busyId === d._id} onClick={() => { if (window.confirm(t('operatorExtra.editor.deleteDepConfirm'))) act(d, () => api.delete(`/operator/departures/${d._id}`), t('operatorExtra.editor.depDeletedToast')); }} aria-label={t('operatorExtra.editor.deleteDepAria')}><Trash2 className="size-4" /></Button>
                      )}
                    </div>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {open && <AddDepartureModal pkg={pkg} form={form} onClose={() => setOpen(false)} onCreated={async () => { setOpen(false); await reload({ silent: true }); }} />}
    </div>
  );
}

function AddDepartureModal({ pkg, form, onClose, onCreated }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const days = Number(form.durationDays) || pkg.durationDays || null;
  const [d, setD] = useState({ startDate: '', endDate: '', price: form.basePrice ?? pkg.basePrice ?? '', totalCapacity: '', bookingDeadline: '', pickupPoint: '', reportingTime: '' });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const today = todayInputDate();

  const getDepErrors = (cur) => {
    const errs = {};
    if (!cur.startDate) errs.startDate = t('dashboard:operatorExtra.editor.requiredErr');
    else {
      const sErr = startDateError(cur.startDate, today);
      if (sErr) errs.startDate = cur.startDate < today ? t('dashboard:operatorExtra.editor.dateTodayErr') : sErr;
    }
    if (!cur.endDate) errs.endDate = t('dashboard:operatorExtra.editor.requiredErr');
    else {
      const eErr = endDateError(cur.endDate, cur.startDate, today);
      if (eErr) errs.endDate = (cur.startDate && cur.endDate < cur.startDate) ? t('dashboard:operatorExtra.editor.returnAfterDepErr') : eErr;
    }
    const pErr = positivePriceError(cur.price, { label: 'Price', required: true, allowZero: true, max: BUDGET_MAX_INR });
    if (pErr) errs.price = cur.price === '' ? t('dashboard:operatorExtra.editor.enterPriceErr') : pErr;
    const capErr = integerRangeError(cur.totalCapacity, { label: 'Total seats', required: true, min: 1, max: 500 });
    if (capErr) errs.totalCapacity = t('dashboard:operatorExtra.editor.seatsRangeErr');
    const dlErr = bookingDeadlineError(cur.bookingDeadline, cur.startDate, today);
    if (dlErr) errs.bookingDeadline = dlErr;
    return errs;
  };
  const liveDepErrors = getDepErrors(d);
  const depValid = Object.keys(liveDepErrors).length === 0;

  const onStart = (e) => {
    const startDate = e.target.value;
    setD((x) => {
      const next = { ...x, startDate, endDate: days && startDate ? (addDays(startDate, days - 1) || x.endDate) : x.endDate };
      if (Object.keys(errors).length) setErrors(getDepErrors(next));
      return next;
    });
  };
  const set = (k) => (e) => {
    const val = e.target.value;
    setD((x) => {
      const next = { ...x, [k]: val };
      if (Object.keys(errors).length) setErrors(getDepErrors(next));
      return next;
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    const errs = getDepErrors(d);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      await api.post(`/operator/packages/${pkg._id}/departures`, {
        ...d, price: Number(d.price), totalCapacity: Number(d.totalCapacity), bookingDeadline: d.bookingDeadline || null,
      });
      toast.success(t('dashboard:operatorExtra.editor.depAddedToast'));
      await onCreated();
    } catch (err) {
      toast.error(err.message);
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t('dashboard:operatorExtra.editor.addDepModalTitle')} footer={<><Button variant="ghost" onClick={onClose}>{t('common:cancel')}</Button><Button type="submit" form="add-departure" loading={saving} disabled={!depValid}>{t('dashboard:operatorExtra.editor.addDepartureBtn')}</Button></>}>
      <form id="add-departure" onSubmit={submit} className="grid gap-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('dashboard:operatorExtra.departure.departureDate')} type="date" required min={today} value={d.startDate} onChange={onStart} error={errors.startDate} />
          <Input label={t('dashboard:operatorExtra.departure.returnDate')} type="date" required min={d.startDate || today} value={d.endDate} onChange={set('endDate')} error={errors.endDate} hint={days ? t('dashboard:operatorExtra.editor.autoFillHint', { days }) : undefined} />
          <Input label={`${t('dashboard:operatorExtra.departure.pricePerPerson').replace(/\s*\(₹\)/, '')} (${pkg.currency || 'INR'})`} type="number" min="0" inputMode="numeric" required value={d.price} onChange={set('price')} error={errors.price} />
          <Input label={t('dashboard:operatorExtra.editor.totalSeatsLabel')} type="number" min="1" max="500" inputMode="numeric" required value={d.totalCapacity} onChange={set('totalCapacity')} error={errors.totalCapacity} />
          <Input label={t('dashboard:operatorExtra.departure.bookingDeadline')} type="date" min={today} max={d.startDate || undefined} value={d.bookingDeadline} onChange={set('bookingDeadline')} error={errors.bookingDeadline} hint={t('dashboard:operatorExtra.editor.deadlineOptionalHint')} />
          <Input label={t('dashboard:operatorExtra.departure.reportingTime')} value={d.reportingTime} onChange={set('reportingTime')} placeholder="6:30 PM" />
        </div>
        <Input label={t('dashboard:operatorExtra.departure.pickupPoint')} value={d.pickupPoint} onChange={set('pickupPoint')} placeholder={t('dashboard:operatorExtra.editor.pickupPlaceholder')} />
      </form>
    </Modal>
  );
}
