import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Info, MessageSquareText, Mic, RotateCcw, SearchX, SlidersHorizontal, Sparkles } from 'lucide-react';
import { Button, cx } from '../components/ui';
import TravellerAgesField from '../components/TravellerAgesField';
import FilterOptimizationPanel from '../components/FilterOptimizationPanel';
import usePageTitle from '../lib/usePageTitle';
import { useAssistant } from '../lib/assistantContext';
import { interpretRequest, searchDiscovery, getMoodOptions, getBudgetOptions, getDurationOptions, prefChips } from '../lib/discover';
import { usePreferences } from '../lib/preferences';
import { PreferenceSelector, AIInput } from '../design/Inputs';
import { TripCard } from '../design/Cards';
import { GridSkeleton, ErrorState, EmptyState, Bone } from '../design/Feedback';
import { usePaths, usePlaces } from '../design/context';
import { TRIP_DAYS_MAX, resizeTravellerAges, travellerAgeError, tripDaysError } from '../lib/validation';
import { clampFutureDate, todayInputDate } from '../lib/format';

const STEPS = [
  { key: 'mood', label: 'Mood' },
  { key: 'budget', label: 'Budget' },
  { key: 'duration', label: 'Duration' },
  { key: 'city', label: 'From' },
  { key: 'dates', label: 'Dates' },
  { key: 'travellers', label: 'Travellers' },
];

/* Departure city: pick from the directory or type any city. */
function CityField({ value, onChange }) {
  const { t } = useTranslation(['trips']);
  const id = useId();
  const places = usePlaces();
  const cities = useMemo(() => places.filter((p) => p.kind === 'city'), [places]);
  const [text, setText] = useState(value ? (value.name || value.text) : '');
  const commit = (v) => {
    const val = v.trim();
    if (!val) return onChange(undefined);
    const hit = cities.find((c) => [c.name, ...(c.aliases || [])].some((n) => n.toLowerCase() === val.toLowerCase()));
    return onChange(hit ? { slug: hit.slug, name: hit.name } : { text: val });
  };
  return (
    <div>
      <label htmlFor={id} className="text-sm font-extrabold">{t('trips:decide.departureCity')}</label>
      <p className="mt-0.5 text-xs text-subtle">{t('trips:decide.departureHint')}</p>
      <input id={id} list={`${id}-l`} value={text} onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(e.currentTarget.value); } }}
        placeholder={t('trips:decide.departureCity')} autoComplete="off"
        className="mt-2 h-11 w-full max-w-sm rounded-xl border border-line bg-white px-3 text-base font-semibold focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10 sm:text-[15px]" />
      <datalist id={`${id}-l`}>{cities.map((c) => <option key={c.slug} value={c.name} />)}</datalist>
      <div className="mt-3 flex flex-wrap gap-2">
        {cities.filter((c) => c.featured).slice(0, 6).map((c) => (
          <button key={c.slug} type="button" onClick={() => { setText(c.name); onChange({ slug: c.slug, name: c.name }); }}
            className={cx('min-h-10 rounded-full px-3 py-1.5 text-sm font-bold ring-1 sm:min-h-9', value?.slug === c.slug ? 'bg-ink text-white ring-ink' : 'bg-white ring-line hover:ring-brand-soft')}>{c.name}</button>
        ))}
        {value && <button type="button" onClick={() => { setText(''); onChange(undefined); }} className="min-h-10 rounded-full px-3 py-1.5 text-sm font-bold text-subtle underline sm:min-h-9">{t('trips:decide.anyCity')}</button>}
      </div>
    </div>
  );
}

function DatesField({ value, onChange }) {
  const { t } = useTranslation(['trips']);
  const id = useId();
  const mode = value?.mode || 'flexible';
  const today = todayInputDate();
  const minToDate = value?.from && value.from >= today ? value.from : today;
  return (
    <div>
      <PreferenceSelector legend={t('trips:decide.whenGo')} options={[{ value: 'flexible', label: t('trips:decide.flexible') }, { value: 'weekend', label: t('trips:decide.weekend') }, { value: 'range', label: t('trips:decide.chooseDates') }]}
        value={mode} onChange={(m) => onChange(m === 'weekend' ? { mode: 'weekend' } : m === 'range' ? { mode: 'range', from: clampFutureDate(value?.from || today, today), to: clampFutureDate(value?.to || today, today) } : undefined)} />
      {mode === 'range' && (
        <div className="mt-4 flex flex-wrap gap-3">
          <div className="w-full sm:w-auto"><label htmlFor={`${id}-f`} className="text-xs font-extrabold text-subtle">{t('trips:decide.departingFrom')}</label>
            <input id={`${id}-f`} type="date" min={today} value={value.from} onChange={(e) => { const raw = e.target.value; const next = raw && Number(raw.slice(0, 4)) >= 1900 ? clampFutureDate(raw, today) : raw; onChange({ ...value, from: next, to: value.to < next ? next : value.to }); }} onBlur={(e) => { if (e.target.value && e.target.value < today) onChange({ ...value, from: today, to: value.to < today ? today : value.to }); }} className="mt-1 block h-11 w-full rounded-xl border border-line bg-white px-3 text-base font-semibold sm:w-auto sm:text-sm" /></div>
          <div className="w-full sm:w-auto"><label htmlFor={`${id}-t`} className="text-xs font-extrabold text-subtle">{t('trips:decide.toDate')}</label>
            <input id={`${id}-t`} type="date" min={minToDate} value={value.to} onChange={(e) => { const raw = e.target.value; const next = raw && Number(raw.slice(0, 4)) >= 1900 ? clampFutureDate(raw, minToDate) : raw; onChange({ ...value, to: next }); }} onBlur={(e) => { if (e.target.value && e.target.value < minToDate) onChange({ ...value, to: minToDate }); }} className="mt-1 block h-11 w-full rounded-xl border border-line bg-white px-3 text-base font-semibold sm:w-auto sm:text-sm" /></div>
        </div>
      )}
      <p className="mt-2 text-xs text-subtle">{t('trips:decide.datesHint')}</p>
    </div>
  );
}

/* One step's field. Shared by the guided stepper and the "adjust filters" panel. */
function StepField({ step, prefs, set }) {
  const { t } = useTranslation(['trips', 'common']);
  const daysId = useId();
  const [daysDraft, setDaysDraft] = useState(null);
  const daysDisplay = daysDraft ?? (prefs.days != null ? String(prefs.days) : '');
  const daysErr = daysDraft !== null ? tripDaysError(daysDraft) : undefined;

  if (step === 'mood') return <PreferenceSelector legend={t('trips:decide.whatKind')} multiple options={getMoodOptions(t).map(([value, label]) => ({ value, label }))} value={prefs.moods || []} onChange={(v) => set({ moods: v })} />;
  if (step === 'budget') return <PreferenceSelector legend={t('trips:decide.budget')} options={getBudgetOptions(t).map(([value, label]) => ({ value, label }))} value={prefs.maxPrice ? '' : prefs.budget || ''} onChange={(v) => set({ budget: v || undefined, maxPrice: undefined })} />;
  if (step === 'duration') {
    return (
      <div className="space-y-4">
        <PreferenceSelector legend={t('trips:decide.howLong')} options={getDurationOptions(t).map(([value, label]) => ({ value, label }))} value={prefs.days ? '' : prefs.duration || ''} onChange={(v) => { setDaysDraft(null); set({ duration: v || undefined, days: undefined }); }} />
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor={daysId} className="text-xs font-extrabold text-subtle">{t('trips:catalog.tripLength')}</label>
            <input
              id={daysId}
              type="text"
              inputMode="numeric"
              maxLength={6}
              aria-invalid={daysErr ? true : undefined}
              placeholder={`1–${TRIP_DAYS_MAX}`}
              value={daysDisplay}
              onChange={(e) => {
                const raw = e.target.value;
                const trimmed = raw.trim();
                if (!trimmed) {
                  setDaysDraft(null);
                  set({ days: undefined });
                  return;
                }
                if (tripDaysError(trimmed)) {
                  setDaysDraft(raw);
                  return;
                }
                setDaysDraft(null);
                set({ days: Number(trimmed), duration: undefined });
              }}
              className={cx(
                'h-11 w-28 rounded-xl border bg-white px-3 text-base font-semibold text-ink focus:outline-none sm:h-10 sm:text-sm',
                daysErr ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
              )}
            />
            {(prefs.days || daysDraft !== null) ? <button type="button" onClick={() => { setDaysDraft(null); set({ days: undefined }); }} className="text-xs font-bold text-brand-ink hover:underline">{t('common:reset')}</button> : null}
          </div>
          {daysErr && <p role="alert" className="mt-1.5 text-xs font-semibold text-danger">{daysErr}</p>}
        </div>
      </div>
    );
  }
  if (step === 'city') return <CityField value={prefs.departureCity} onChange={(v) => set({ departureCity: v })} />;
  if (step === 'dates') return <DatesField value={prefs.dates} onChange={(v) => set({ dates: v })} />;
  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={`${daysId}-trav`} className="block text-sm font-extrabold">{t('trips:catalog.travellersCount')}</label>
        <p className="mt-0.5 text-xs text-subtle">{t('trips:decideExtra.travellerStepHint')}</p>
        <select
          id={`${daysId}-trav`}
          value={prefs.travellers ? String(prefs.travellers) : ''}
          onChange={(e) => {
            const val = e.target.value;
            if (!val) {
              set({ travellers: undefined, travellerAges: undefined });
              return;
            }
            const n = Number(val);
            set({ travellers: n, travellerAges: resizeTravellerAges(prefs.travellerAges || [], n) });
          }}
          className="mt-2 h-11 w-full max-w-xs rounded-xl border border-line bg-white px-3 text-base font-semibold focus:border-brand focus:outline-none sm:text-sm"
        >
          <option value="">{t('common:all')}</option>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20].map((n) => (
            <option key={n} value={n}>{t('trips:home.fields.personCount', { count: n })}</option>
          ))}
        </select>
      </div>
      {prefs.travellers && (
        <TravellerAgesField
          compact
          count={prefs.travellers}
          ages={prefs.travellerAges || []}
          onChange={(nextAges) => set({ travellerAges: nextAges })}
          showAllErrors={Boolean(prefs._showAgeErrors)}
          idPrefix={`decide-age-${daysId}`}
          testId="decide-traveller-ages"
        />
      )}
    </div>
  );
}

function Guided({ prefs, set, onSearch, busy }) {
  const { t } = useTranslation(['trips', 'common']);
  const [step, setStep] = useState(0);
  const [ageErr, setAgeErr] = useState('');
  const last = step === STEPS.length - 1;
  const handleFind = () => {
    if (prefs.travellers) {
      const ages = resizeTravellerAges(prefs.travellerAges || [], prefs.travellers);
      for (let i = 0; i < ages.length; i += 1) {
        const err = travellerAgeError(ages[i], i + 1);
        if (err) {
          set({ _showAgeErrors: true });
          setStep(STEPS.length - 1);
          setAgeErr(`${err}. Enter every member's age individually.`);
          return;
        }
      }
    }
    setAgeErr('');
    onSearch();
  };
  return (
    <div>
      <ol className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1">
        {STEPS.map((s, i) => (
          <li key={s.key}>
            <button type="button" onClick={() => setStep(i)} aria-current={i === step ? 'step' : undefined}
              className={cx('flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-bold transition', i === step ? 'bg-ink text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-soft')}>
              <span className={cx('grid size-5 place-items-center rounded-full text-[11px]', i === step ? 'bg-white/20' : 'bg-sand')}>{i + 1}</span>{s.key === 'travellers' ? t('trips:catalog.travellersCount') : t(`trips:decide.steps.${s.key}`)}
            </button>
          </li>
        ))}
      </ol>
      <div className="mt-6 min-h-[180px]"><StepField step={STEPS[step].key} prefs={prefs} set={(patch) => { setAgeErr(''); set(patch); }} /></div>
      {ageErr && <p role="alert" className="mt-3 text-xs font-bold text-danger">{ageErr}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-5">
        {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}><ArrowLeft className="size-4" />{t('common:back')}</Button>}
        {!last && <Button variant="secondary" onClick={() => setStep(step + 1)}>{t('common:next')}<ArrowRight className="size-4" /></Button>}
        <Button className="w-full sm:ml-auto sm:w-auto" onClick={handleFind} loading={busy}><Sparkles className="size-4" />{t('trips:decide.findTrips')}</Button>
      </div>
    </div>
  );
}

function Describe({ onInterpret, busy }) {
  const { t } = useTranslation(['trips']);
  return (
    <div>
      <AIInput label={t('trips:decide.nlLabel')} placeholder={t('trips:decide.nlPlaceholder')} max={500}
        busy={busy} onSubmit={onInterpret} buttonLabel={t('trips:decide.findTrips')} suggestions={t('trips:decideExtra.examples', { returnObjects: true, defaultValue: [] })} />
    </div>
  );
}

function ResultsBlock({ state, onEdit, onReset, setPrefs }) {
  const { t } = useTranslation(['trips', 'common', 'comparison']);
  const { lang } = usePreferences();
  const paths = usePaths();
  const [resultAges, setResultAges] = useState([]);
  const [resultAgesTouched, setResultAgesTouched] = useState({});
  const [resultAgesSubmitted, setResultAgesSubmitted] = useState(false);
  if (state.status === 'loading') {
    return (
      <div className="space-y-4" role="status" aria-busy="true">
        <p className="flex items-center gap-2 text-sm font-bold text-subtle"><Sparkles className="size-4 animate-pulse text-brand motion-reduce:animate-none" aria-hidden />{t('common:loading')}</p>
        <Bone className="h-16 rounded-2xl" /><GridSkeleton count={3} />
      </div>
    );
  }
  if (state.status === 'error') return <ErrorState error={state.error} onRetry={state.retry} />;
  if (state.status !== 'done') return null;
  const { data, interpretation } = state;
  const chips = prefChips(data.prefs, t, lang);
  const applyOptimizationPatch = (patch) => {
    if (!patch || typeof patch !== 'object') return;
    const merged = Object.fromEntries(
      Object.entries({ ...data.prefs, ...patch }).filter(
        ([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0),
      ),
    );
    setPrefs(merged, true);
  };
  return (
    <div>
      <section aria-labelledby="understood-h" className="rounded-[24px] bg-white p-5 ring-1 ring-line sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 id="understood-h" className="text-xs font-extrabold uppercase tracking-[0.14em] text-brand-ink">{t('trips:decide.eyebrow')}</h2>
            <p className="mt-1 text-[17px] font-bold">{data.summary}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={onEdit}><SlidersHorizontal className="size-4" />{t('trips:catalog.filters')}</Button>
            <Button size="sm" variant="ghost" onClick={onReset}><RotateCcw className="size-4" />{t('common:reset')}</Button>
          </div>
        </div>
        {chips.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2" aria-label={t('trips:decideExtra.filtersInUseAria')}>
            {chips.map((c) => (
              <button key={c.key} type="button" onClick={() => setPrefs(c.remove(data.prefs), true)} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-peach px-3 text-[13px] font-bold text-brand-ink hover:bg-[#ffd9bf]">
                {c.label}<span aria-hidden>×</span><span className="sr-only">{t('trips:decideExtra.removeFilterSr')}</span>
              </button>
            ))}
          </div>
        )}
        {interpretation?.notice && <p className="mt-3 flex items-start gap-2 rounded-xl bg-warning-bg px-3 py-2 text-sm font-semibold text-warning"><Info className="mt-0.5 size-4 shrink-0" aria-hidden />{interpretation.notice}</p>}
        {interpretation?.ambiguities?.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-subtle">{interpretation.ambiguities.map((a) => <li key={a.message} className="flex gap-2"><Info className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />{a.message}</li>)}</ul>
        )}
        {data.prefs?.travellers && (!Array.isArray(data.prefs.travellerAges) || data.prefs.travellerAges.length !== data.prefs.travellers) && (
          <form
            noValidate
            className="mt-4 space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              const activeResultAges = resizeTravellerAges(resultAges, data.prefs.travellers);
              if (activeResultAges.some((a) => Boolean(travellerAgeError(a)))) {
                setResultAgesSubmitted(true);
                return;
              }
              setResultAgesSubmitted(false);
              setPrefs({ ...data.prefs, travellerAges: activeResultAges.map(Number) }, true);
            }}
          >
            <TravellerAgesField
              compact
              count={data.prefs.travellers}
              ages={resizeTravellerAges(resultAges, data.prefs.travellers)}
              touched={resultAgesTouched}
              onTouch={(idx) => setResultAgesTouched((p) => ({ ...p, [idx]: true }))}
              showAllErrors={resultAgesSubmitted}
              onChange={(nextAges) => {
                setResultAges(nextAges);
              }}
              idPrefix="decide-result-age"
              testId="decide-result-ages"
              title={t('trips:decideExtra.enterAgesTitle', { count: data.prefs.travellers })}
              subtitle={t('trips:decideExtra.enterAgesSubtitle')}
            />
            <div className="flex justify-end">
              <Button type="submit" size="sm">{t('trips:decideExtra.applyMemberAges')}</Button>
            </div>
          </form>
        )}
      </section>

      <FilterOptimizationPanel
        optimization={data.optimization}
        loading={false}
        onApplyPatch={applyOptimizationPatch}
        className="mt-5"
      />

      <section aria-labelledby="results-h" className="mt-8">
        {data.results.length > 0 ? (
          <>
            <h2 id="results-h" className="text-2xl font-extrabold">{t('trips:decideExtra.tripsFit', { count: data.results.length })}</h2>
            <p className="mt-1 text-sm text-subtle">{t('trips:decideExtra.resultsSubline')}</p>
            <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {data.results.map((r) => <TripCard key={r.trip._id} trip={r.trip} reason={r.reasons} caveats={r.caveats} />)}
            </div>
          </>
        ) : (
          <>
            <h2 id="results-h" className="sr-only">{t('trips:decideExtra.resultsHeading')}</h2>
            <EmptyState icon={SearchX} title={t('trips:decide.noMatchesTitle')} action={<Button variant="secondary" onClick={onEdit}><SlidersHorizontal className="size-4" />{t('trips:catalog.filters')}</Button>}>
              {data.explanation || t('trips:decide.noMatchesCopy')}
            </EmptyState>
            {data.alternatives.length > 0 && (
              <div className="mt-8">
                <h3 className="text-xl font-extrabold">{t('trips:catalog.showTripsCount', { count: data.alternatives.length })}</h3>
                <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {data.alternatives.map((r) => <TripCard key={r.trip._id} trip={r.trip} reason={r.reasons} caveats={r.caveats} difference={r.difference} />)}
                </div>
              </div>
            )}
          </>
        )}
        <Button variant="ghost" className="mt-6" to={paths.trips()}>{t('trips:home.featured.allTrips')}</Button>
      </section>
    </div>
  );
}

/* Help me decide: describe the trip in your own words, or choose step by step. Both produce the
   same editable filters; trips always come from the real catalogue and live inventory. */
export default function DecidePage() {
  const { t } = useTranslation(['trips', 'common']);
  usePageTitle(t('trips:decide.pageTitle'));
  const { setOpen: openVoiceConsultant } = useAssistant();
  const [params] = useSearchParams();
  const initialQuery = params.get('q') || '';
  const [mode, setMode] = useState('describe');
  const [prefs, setPrefsState] = useState({});
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState({ status: 'idle' });
  const resultsRef = useRef(null);
  const ranInitial = useRef('');

  const searchAbortRef = useRef(null);
  useEffect(() => () => { searchAbortRef.current?.abort(); }, []);

  const run = async (p, interpretation) => {
    searchAbortRef.current?.abort();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    searchAbortRef.current = ctrl;
    const cleanPrefs = { ...p };
    delete cleanPrefs._showAgeErrors;
    if (cleanPrefs.travellers && Array.isArray(cleanPrefs.travellerAges)) {
      const trimmed = resizeTravellerAges(cleanPrefs.travellerAges, cleanPrefs.travellers);
      if (trimmed.every((a) => !travellerAgeError(a))) {
        cleanPrefs.travellerAges = trimmed.map(Number);
      } else {
        delete cleanPrefs.travellerAges;
      }
    }
    setState({ status: 'loading' });
    try {
      const data = await searchDiscovery(cleanPrefs, ctrl ? { signal: ctrl.signal } : undefined);
      setPrefsState(data.prefs);
      setState({ status: 'done', data, interpretation });
      requestAnimationFrame(() => resultsRef.current?.focus());
    } catch (error) {
      if (error?.name === 'CanceledError' || error?.name === 'AbortError' || error?.code === 'ERR_CANCELED') return;
      setState({ status: 'error', error, retry: () => run(cleanPrefs, interpretation) });
    }
  };
  const set = (patch) => setPrefsState((p) => Object.fromEntries(Object.entries({ ...p, ...patch }).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))));
  const setPrefs = (next, search) => { setPrefsState(next); if (search) run(next, state.interpretation && { ...state.interpretation, notice: undefined }); };

  const onInterpret = async (text) => {
    searchAbortRef.current?.abort();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    searchAbortRef.current = ctrl;
    setState({ status: 'loading', phase: 'interpret' });
    try {
      const interpretation = await interpretRequest(text, ctrl ? { signal: ctrl.signal } : undefined);
      setEditing(false);
      await run(interpretation.prefs, interpretation);
    } catch (error) {
      if (error?.name === 'CanceledError' || error?.name === 'AbortError' || error?.code === 'ERR_CANCELED') return;
      setState({ status: 'error', error, retry: () => onInterpret(text) });
    }
  };
  const reset = () => { setPrefsState({}); setState({ status: 'idle' }); setEditing(false); };
  const busy = state.status === 'loading';

  useEffect(() => {
    if (initialQuery.trim().length >= 3 && ranInitial.current !== initialQuery) {
      ranInitial.current = initialQuery;
      onInterpret(initialQuery.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  return (
    <div className="mx-auto w-full px-4 pt-10 sm:px-6 lg:px-10 xl:px-14">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="inline-flex items-center gap-1.5 rounded-full bg-peach px-3 py-1 text-xs font-extrabold text-brand-ink"><Sparkles className="size-3.5" aria-hidden />{t('trips:decide.eyebrow')}</p>
        <Button
          type="button"
          variant="soft"
          size="sm"
          data-testid="decide-voice-open"
          onClick={() => openVoiceConsultant(true)}
        >
          <Mic className="size-4 text-brand-ink" aria-hidden />
          {t('common:assistant.openVoiceConsultant')}
        </Button>
      </div>
      <h1 className="mt-3 max-w-3xl text-3xl font-extrabold leading-tight sm:text-5xl">{t('trips:decide.title')}</h1>
      <p className="mt-2 max-w-2xl text-subtle">{t('trips:decide.datesHint')}</p>

      {(state.status === 'idle' || editing || state.status === 'error') && (
        <div className="mt-8 rounded-[28px] bg-white p-4 ring-1 ring-line sm:p-8">
          {!editing && (
            <div role="tablist" aria-label={t('trips:decide.eyebrow')} className="mb-6 inline-flex max-w-full flex-wrap gap-1 rounded-2xl bg-sand p-1 sm:rounded-full">
              {[['describe', t('trips:home.tabs.ai'), MessageSquareText], ['guided', t('trips:home.tabs.filters'), SlidersHorizontal]].map(([k, l, Icon]) => (
                <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)}
                  className={cx('inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition sm:px-4 sm:text-sm', mode === k ? 'bg-white text-ink shadow-soft' : 'text-subtle hover:text-ink')}>
                  <Icon className="size-4 shrink-0" aria-hidden />{l}
                </button>
              ))}
            </div>
          )}
          {editing ? (
            <div>
              <h2 className="text-lg font-extrabold">{t('trips:catalog.filters')}</h2>
              <div className="mt-5 grid gap-8 lg:grid-cols-2">{STEPS.map((s) => <div key={s.key} className="min-w-0"><StepField step={s.key} prefs={prefs} set={set} /></div>)}</div>
              <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-5">
                <Button
                  onClick={() => {
                    if (prefs.travellers) {
                      const ages = resizeTravellerAges(prefs.travellerAges || [], prefs.travellers);
                      if (ages.some((a) => Boolean(travellerAgeError(a)))) {
                        set({ _showAgeErrors: true });
                        return;
                      }
                    }
                    setEditing(false);
                    run(prefs, state.interpretation && { ...state.interpretation, notice: undefined, ambiguities: [] });
                  }}
                  loading={busy}
                >
                  <Sparkles className="size-4" />{t('trips:decide.findTrips')}
                </Button>
                <Button variant="ghost" onClick={() => setEditing(false)}>{t('common:cancel')}</Button>
              </div>
            </div>
          ) : mode === 'describe' ? <Describe onInterpret={onInterpret} busy={busy} />
            : <Guided prefs={prefs} set={set} busy={busy} onSearch={() => run(prefs, null)} />}
        </div>
      )}

      <div ref={resultsRef} tabIndex={-1} aria-live="polite" className="mt-10 outline-none">
        <ResultsBlock state={state} onEdit={() => setEditing(true)} onReset={reset} setPrefs={setPrefs} />
      </div>
    </div>
  );
}
