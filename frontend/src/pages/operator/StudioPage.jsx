import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Sparkles, Wand2, PenLine, RotateCcw, Trash2, CalendarPlus, ShieldCheck, ListChecks, KeyRound } from 'lucide-react';
import api from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { numberFormat as formatNum, toInputDate, todayInputDate } from '../../lib/format';
import { Button, Input, Textarea, Card, Spinner, ErrorState, Notice, PageHeader, ListEditor, Badge, cx } from '../../components/ui';
import { CategoryPicker, ItineraryEditor } from './packageForm';

const MAX = 8000;
const SAMPLE = 'Manali Kasol trip, 5 days 4 nights, 7999 per person, Delhi to Delhi Volvo, 2 nights hotel, breakfast, dinner, bonfire, Solang Valley, DJ night, starting 15 December.';

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toInputDate(d);
};

const s = (v) => (v == null ? '' : String(v));

function draftToForm(d) {
  return {
    title: s(d.title), destination: s(d.destination), region: s(d.region), country: s(d.country), startLocation: s(d.startLocation),
    durationDays: s(d.durationDays), durationNights: s(d.durationNights), basePrice: s(d.basePrice), currency: s(d.currency),
    transport: s(d.transport), accommodation: s(d.accommodation), meals: s(d.meals), pickupInfo: s(d.pickupInfo),
    cancellationPolicy: s(d.cancellationPolicy), summary: s(d.summary),
    highlights: d.highlights || [], inclusions: d.inclusions || [], exclusions: d.exclusions || [], categories: d.categories || [],
    itinerary: (d.itinerary || []).map((x) => ({ title: x.title || '', description: x.description || '', meals: x.meals || '', stay: x.stay || '' })),
  };
}

export default function StudioPage() {
  const { t } = useTranslation('dashboard');
  const status = useAsync(() => api.get('/ai/status'), []);
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [notConfigured, setNotConfigured] = useState(false);

  const generate = async () => {
    if (text.trim().length < 30) { toast.error(t('operatorExtra.studio.pasteMinToast')); return; }
    setGenerating(true);
    try {
      const res = await api.post('/ai/extract-package', { text });
      setResult(res);
      toast.success(t('operatorExtra.studio.extractedToast'));
    } catch (err) {
      if (err.status === 503 || err.code === 'AI_NOT_CONFIGURED') setNotConfigured(true);
      toast.error(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const configured = status.data?.configured && !notConfigured;
  const steps = t('operatorExtra.studio.steps', { returnObjects: true });
  const features = t('operatorExtra.studio.features', { returnObjects: true });
  const featIcons = [ShieldCheck, ListChecks, PenLine];

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={<span className="inline-flex items-center gap-1.5"><Sparkles className="size-4" />{t('operator.studio')}</span>} title={t('operatorExtra.studio.pageTitle')}
        actions={<Button variant="secondary" to="/operator/packages/new"><PenLine className="size-4" />{t('operatorExtra.studio.createManualBtn')}</Button>}>
        {t('operatorExtra.studio.postHint')}
      </PageHeader>

      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label={t('operatorExtra.studio.stepsAria')}>
        {steps.map((label, i) => {
          const current = (result ? 1 : 0) === i;
          return (
            <li key={label} aria-current={current ? 'step' : undefined} className={cx('flex items-center gap-2 rounded-2xl px-3 py-2.5 text-[13px] font-bold', current ? 'bg-ink text-white' : 'bg-white text-subtle ring-1 ring-line')}>
              <span className={cx('grid size-6 shrink-0 place-items-center rounded-full text-xs', current ? 'bg-action text-white' : 'bg-sand text-ink')}>{i + 1}</span>{label}
            </li>
          );
        })}
      </ol>

      <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
        {features.map((feat, idx) => { const Ico = featIcons[idx] || PenLine; return (
          <div key={feat.title} className="flex min-w-0 gap-3 rounded-2xl border border-line bg-white p-4">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-peach text-brand-ink"><Ico className="size-[18px]" aria-hidden /></div>
            <div className="min-w-0"><p className="text-sm font-extrabold">{feat.title}</p><p className="mt-0.5 text-[13px] text-subtle">{feat.desc}</p></div>
          </div>
        ); })}
      </div>

      {status.loading && <Spinner label={t('operatorExtra.studio.checkingSetup')} />}
      {status.error && <ErrorState error={status.error} onRetry={status.reload} />}

      {!status.loading && !status.error && !configured && <SetupNotice />}

      {configured && !result && (
        <Card className="overflow-hidden">
          <div className="border-b border-line bg-gradient-to-br from-peach/60 to-ivory px-5 py-4 sm:px-6">
            <p className="text-sm font-extrabold">{t('operatorExtra.studio.postLabel')}</p>
            <p className="text-[13px] text-subtle">{t('operatorExtra.studio.postHint')}</p>
          </div>
          <div className="space-y-3 p-5 sm:p-6">
            <label htmlFor="studio-text" className="sr-only">{t('operatorExtra.studio.postAria')}</label>
            <textarea id="studio-text" value={text} maxLength={MAX} onChange={(e) => setText(e.target.value)} rows={10} disabled={generating}
              placeholder={t('operatorExtra.studio.postPlaceholder')}
              className="w-full rounded-2xl border border-line bg-ivory/50 p-4 text-base sm:text-[15px] leading-relaxed placeholder:text-muted/80 focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10" />
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <Button variant="ghost" size="sm" onClick={() => setText(SAMPLE)} disabled={generating}>{t('operatorExtra.studio.trySampleBtn')}</Button>
                <span className={cx('num text-[13px]', text.length > MAX * 0.9 ? 'text-warning' : 'text-subtle')}>{formatNum(text.length)} / {formatNum(MAX)}</span>
              </div>
              <Button onClick={generate} loading={generating} disabled={text.trim().length < 30}>
                {!generating && <Wand2 className="size-4" />}{generating ? t('operatorExtra.studio.readingBtn') : t('operatorExtra.studio.generateBtn')}
              </Button>
            </div>
            <p className="text-[13px] text-subtle">{t('operatorExtra.studio.pdfHint')}</p>
            {generating && <p className="text-[13px] text-subtle" role="status">{t('operatorExtra.studio.extractingStatus')}</p>}
          </div>
        </Card>
      )}

      {configured && result && (
        <Review result={result} onReset={() => setResult(null)} />
      )}
    </div>
  );
}

function SetupNotice() {
  const { t } = useTranslation('dashboard');
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex gap-4">
        <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-peach text-brand-ink"><KeyRound className="size-5" aria-hidden /></div>
        <div className="min-w-0 space-y-3">
          <div>
            <h2 className="text-lg font-extrabold">{t('operatorExtra.studio.unavailableTitle')}</h2>
            <p className="mt-1 text-[15px] text-subtle">{t('operatorExtra.studio.unavailableBody')}</p>
          </div>
          <Button to="/operator/packages/new"><PenLine className="size-4" />{t('operatorExtra.studio.unavailableBtn')}</Button>
        </div>
      </div>
    </Card>
  );
}

function NF({ value }) {
  const { t } = useTranslation('dashboard');
  return value === '' || value == null ? <Badge tone="warning" className="ml-1 align-middle">{t('operatorExtra.studio.notFoundBadge')}</Badge> : null;
}

function Review({ result, onReset }) {
  const { t } = useTranslation('dashboard');
  const navigate = useNavigate();
  const { draft, missing = [], warnings = [], provider, model } = result;
  const [form, setForm] = useState(() => draftToForm(draft));
  const [deps, setDeps] = useState(() => (draft.departureDates || []).map((d) => ({
    key: d, startDate: d, capacity: draft.capacity != null ? String(draft.capacity) : '', price: draft.basePrice != null ? String(draft.basePrice) : '',
  })));
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setVal = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const today = todayInputDate();

  const label = (text, k) => <>{text}<NF value={form[k]} /></>;

  const save = async () => {
    if (form.title.trim().length < 4) { toast.error(t('operatorExtra.studio.titleMinToast')); return; }
    const num = (v) => (v === '' ? null : Number(v));
    for (const k of ['durationDays', 'durationNights', 'basePrice']) {
      if (form[k] !== '' && (!Number.isFinite(Number(form[k])) || Number(form[k]) < 0)) { toast.error(t('operatorExtra.studio.positiveNumToast')); return; }
    }
    if (form.durationDays !== '' && form.durationNights !== '' && Number(form.durationNights) > Number(form.durationDays)) { toast.error(t('operatorExtra.editor.nightsExceedErr')); return; }
    const toCreate = deps.filter((d) => d.startDate && d.capacity !== '' && d.price !== '');
    if (deps.some((d) => d.startDate && (d.capacity === '' || d.price === '') && (d.capacity !== '' || d.price !== ''))) {
      toast.error(t('operatorExtra.studio.depBothFieldsToast'));
      return;
    }
    if (toCreate.some((d) => !Number.isInteger(Number(d.capacity)) || Number(d.capacity) < 1 || Number(d.capacity) > 500)) { toast.error(t('operatorExtra.studio.seatsRangeToast')); return; }
    if (toCreate.some((d) => d.startDate < today)) { toast.error(t('operatorExtra.studio.depFutureToast')); return; }

    setSaving(true);
    try {
      const pkg = await api.post('/operator/packages', {
        title: form.title, destination: form.destination, region: form.region, country: form.country || undefined, startLocation: form.startLocation,
        durationDays: num(form.durationDays), durationNights: num(form.durationNights), basePrice: num(form.basePrice), currency: form.currency || 'INR',
        transport: form.transport, accommodation: form.accommodation, meals: form.meals, highlights: form.highlights,
        itinerary: form.itinerary.filter((d) => d.title.trim()), inclusions: form.inclusions, exclusions: form.exclusions,
        cancellationPolicy: form.cancellationPolicy, pickupInfo: form.pickupInfo, categories: form.categories, summary: form.summary.slice(0, 300),
        source: 'ai', aiWarnings: [...missing.map((m) => t('operatorExtra.studio.missingPrefix', { item: m })), ...warnings],
      });

      const days = Number(form.durationDays);
      let created = 0;
      let skipped = 0;
      const failed = [];
      if (toCreate.length && !days) {
        skipped = toCreate.length;
      } else {
        for (const d of toCreate) {
          try {
            await api.post(`/operator/packages/${pkg._id}/departures`, { startDate: d.startDate, endDate: addDays(d.startDate, days - 1), price: Number(d.price), totalCapacity: Number(d.capacity) });
            created += 1;
          } catch (err) {
            failed.push(`${d.startDate}: ${err.message}`);
          }
        }
      }
      const suffix = created ? t('operatorExtra.studio.draftSavedDeps', { count: created }) : '';
      toast.success(t('operatorExtra.studio.draftSavedToast', { suffix }));
      if (skipped) toast.error(t('operatorExtra.studio.depSkippedToast'), { duration: 6000 });
      if (failed.length) toast.error(t('operatorExtra.studio.depFailedToast', { errs: failed.join('; ') }), { duration: 7000 });
      navigate(`/operator/packages/${pkg._id}`);
    } catch (err) {
      toast.error(err.message);
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-extrabold">{t('operatorExtra.studio.reviewHeading')}</h2>
          <p className="text-[13px] text-subtle">{t('operatorExtra.studio.reviewProvider', { provider, model })}</p>
        </div>
        <Button variant="ghost" size="sm" className="self-start sm:self-auto shrink-0" onClick={onReset} disabled={saving}><RotateCcw className="size-4" />{t('operatorExtra.studio.startOverBtn')}</Button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Notice tone="warning" title={t('operatorExtra.studio.missingHeading', { count: missing.length })}>
          {missing.length ? (
            <ul className="mt-1 grid gap-1 sm:grid-cols-2">{missing.map((m) => <li key={m} className="flex items-center gap-2"><span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />{m}</li>)}</ul>
          ) : t('operatorExtra.studio.allFieldsCovered')}
        </Notice>
        <Notice tone="info" title={t('operatorExtra.studio.checkBeforePubTitle')}>
          {warnings.length ? <ul className="mt-1 list-disc space-y-0.5 pl-5">{warnings.map((w) => <li key={w}>{w}</li>)}</ul> : t('operatorExtra.studio.noAmbiguities')}
        </Notice>
      </div>

      <Card className="space-y-5 p-5 sm:p-6">
        <h3 className="text-base font-extrabold">{t('operatorExtra.studio.basicsHeading')}</h3>
        <Input label={label(t('operatorExtra.editor.packageTitleLabel'), 'title')} required value={form.title} onChange={set('title')} />
        <Textarea label={label(t('operatorExtra.editor.shortSummaryLabel'), 'summary')} rows={2} maxLength={300} value={form.summary} onChange={set('summary')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={label(t('operatorExtra.editor.destinationLabel'), 'destination')} value={form.destination} onChange={set('destination')} />
          <Input label={label(t('operatorExtra.editor.regionLabel'), 'region')} value={form.region} onChange={set('region')} />
          <Input label={label(t('operatorExtra.editor.countryLabel'), 'country')} value={form.country} onChange={set('country')} />
          <Input label={label(t('operatorExtra.editor.startCityLabel'), 'startLocation')} value={form.startLocation} onChange={set('startLocation')} />
        </div>
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <Input label={label(t('operatorExtra.editor.daysLabel'), 'durationDays')} type="number" min="1" value={form.durationDays} onChange={set('durationDays')} />
          <Input label={label(t('operatorExtra.editor.nightsLabel'), 'durationNights')} type="number" min="0" value={form.durationNights} onChange={set('durationNights')} />
          <Input label={label(t('operatorExtra.editor.basePriceLabel'), 'basePrice')} type="number" min="0" value={form.basePrice} onChange={set('basePrice')} />
          <Input label={label(t('operatorExtra.editor.currencyLabel'), 'currency')} value={form.currency} onChange={set('currency')} placeholder={t('operatorExtra.studio.currencyPlaceholder')} />
        </div>
        <CategoryPicker value={form.categories} onChange={setVal('categories')} hint={form.categories.length ? undefined : t('operatorExtra.studio.noCatDetected')} />
        <ListEditor label={t('operatorExtra.studio.activitiesHighlightsLabel')} value={form.highlights} onChange={setVal('highlights')} placeholder={t('operatorExtra.studio.addActivityPlaceholder')} hint={form.highlights.length ? undefined : t('operatorExtra.studio.notFoundBadge')} />
      </Card>

      <Card className="space-y-5 p-5 sm:p-6">
        <h3 className="text-base font-extrabold">{t('operatorExtra.studio.logisticsHeading')}</h3>
        <Textarea label={label(t('operatorExtra.editor.transportLabel'), 'transport')} rows={2} value={form.transport} onChange={set('transport')} />
        <Textarea label={label(t('operatorExtra.editor.accommodationLabel'), 'accommodation')} rows={2} value={form.accommodation} onChange={set('accommodation')} />
        <Input label={label(t('operatorExtra.editor.mealsLabel'), 'meals')} value={form.meals} onChange={set('meals')} />
        <Textarea label={label(t('operatorExtra.editor.pickupInfoLabel'), 'pickupInfo')} rows={2} value={form.pickupInfo} onChange={set('pickupInfo')} />
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <ListEditor label={t('operatorExtra.studio.inclusionsLabel')} value={form.inclusions} onChange={setVal('inclusions')} placeholder={t('operatorExtra.studio.addInclusionPlaceholder')} hint={form.inclusions.length ? undefined : t('operatorExtra.studio.notFoundBadge')} />
          <ListEditor label={t('operatorExtra.studio.exclusionsLabel')} value={form.exclusions} onChange={setVal('exclusions')} placeholder={t('operatorExtra.studio.addExclusionPlaceholder')} hint={form.exclusions.length ? undefined : t('operatorExtra.studio.notFoundTravellerHint')} />
        </div>
        <Textarea label={label(t('operatorExtra.studio.cancellationLabel'), 'cancellationPolicy')} rows={3} value={form.cancellationPolicy} onChange={set('cancellationPolicy')} hint={t('operatorExtra.studio.reqBeforePub')} />
      </Card>

      <div className="space-y-3">
        <h3 className="text-base font-extrabold">{t('operatorExtra.studio.itineraryHeading')} {form.itinerary.length === 0 && <Badge tone="warning" className="ml-1 align-middle">{t('operatorExtra.studio.notFoundBadge')}</Badge>}</h3>
        <ItineraryEditor value={form.itinerary} onChange={setVal('itinerary')} />
      </div>

      <Card className="space-y-4 p-5 sm:p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-extrabold">{t('operatorExtra.studio.detectedDepsHeading')}</h3>
            <p className="text-[13px] text-subtle">{t('operatorExtra.studio.detectedDepsSub')}</p>
          </div>
          <Button size="sm" variant="secondary" className="self-start sm:self-auto shrink-0" onClick={() => setDeps((x) => [...x, { key: `n${Date.now()}`, startDate: '', capacity: '', price: form.basePrice }])}><CalendarPlus className="size-4" />{t('operatorExtra.studio.addRowBtn')}</Button>
        </div>
        {deps.length === 0 && <p className="rounded-xl bg-sand px-4 py-3 text-sm text-subtle">{t('operatorExtra.studio.noDepsFound')}</p>}
        {deps.map((d, i) => (
          <div key={d.key} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-line p-3 sm:grid-cols-2 md:grid-cols-[1.4fr_1fr_1fr_auto]">
            <Input className="sm:col-span-2 md:col-span-1" label={t('operatorExtra.departure.departureDate')} type="date" min={today} value={d.startDate} onChange={(e) => setDeps((x) => x.map((y, j) => (j === i ? { ...y, startDate: e.target.value } : y)))} />
            <Input label={<>{t('operatorExtra.studio.seatsLabel')}{d.capacity === '' && <NF value="" />}</>} type="number" min="1" max="500" value={d.capacity} onChange={(e) => setDeps((x) => x.map((y, j) => (j === i ? { ...y, capacity: e.target.value } : y)))} />
            <Input label={t('operatorExtra.studio.priceLabel')} type="number" min="0" value={d.price} onChange={(e) => setDeps((x) => x.map((y, j) => (j === i ? { ...y, price: e.target.value } : y)))} />
            <button type="button" onClick={() => setDeps((x) => x.filter((_, j) => j !== i))} className="grid h-11 place-items-center rounded-xl text-subtle hover:bg-danger-bg hover:text-danger sm:col-span-2 md:col-span-1 md:w-11" aria-label={t('operatorExtra.studio.removeDepAria')}><Trash2 className="size-4" /></button>
          </div>
        ))}
        {deps.length > 0 && !form.durationDays && (
          <Notice tone="warning">{t('operatorExtra.studio.unknownDurationWarning')}</Notice>
        )}
      </Card>

      <div className="sticky bottom-4 z-30">
        <div className="flex flex-col gap-3 rounded-2xl border border-line bg-white/95 p-4 shadow-lift backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-subtle">{t('operatorExtra.studio.savedAsDraftNote')}</p>
          <Button onClick={save} loading={saving}>{t('operatorExtra.studio.saveAsDraftBtn')}</Button>
        </div>
      </div>
    </div>
  );
}