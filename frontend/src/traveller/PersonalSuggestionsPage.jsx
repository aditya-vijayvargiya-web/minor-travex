import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, Bookmark, Compass, Plus, RotateCcw, Sparkles, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button, SafeImage, cx } from '../components/ui';
import RoutePriceComparison from '../components/RoutePriceComparison';
import usePageTitle from '../lib/usePageTitle';
import { getPersonalSuggestions, saveRecommendation } from '../lib/discover';
import { useAuth } from '../lib/auth';
import { PlaceArt } from '../scenes';
import { ErrorState, GridSkeleton } from '../design/Feedback';
import { usePaths } from '../design/context';

const LIKE_PRESETS = [
  ['mountains', 'Mountains & Snow'],
  ['beaches', 'Beaches & Coast'],
  ['heritage', 'Heritage & Forts'],
  ['trekking', 'Trekking & Adventure'],
  ['peaceful', 'Peaceful Retreats'],
  ['wildlife', 'Wildlife & Nature'],
  ['spiritual', 'Spiritual & Temples'],
  ['culture', 'Culture & Local Food'],
  ['lakes', 'Lakes & Waterfalls'],
  ['roadTrips', 'Road Trips'],
];

const DISLIKE_PRESETS = [
  ['crowded', 'Crowded Cities'],
  ['steepTreks', 'Steep Treks'],
  ['extremeCold', 'Extreme Cold'],
  ['hotHumid', 'Hot & Humid'],
  ['nightlife', 'Nightlife & Parties'],
  ['longRoad', 'Long Road Journeys'],
  ['lowNetwork', 'Remote / Low Network'],
  ['touristTraps', 'Heavy Tourist Traps'],
];

function TagPicker({ title, icon: Icon, tone, presets, nsPrefix, selected, onToggle, onAddCustom, placeholder }) {
  const { t } = useTranslation(['explore', 'common']);
  const [draft, setDraft] = useState('');
  const add = () => {
    const clean = draft.trim();
    if (!clean) return;
    onAddCustom(clean);
    setDraft('');
  };
  const presetValues = presets.map(([, val]) => val);
  const customTags = selected.filter((tag) => !presetValues.includes(tag));

  return (
    <div className="rounded-[24px] border border-line bg-white p-5 sm:p-6">
      <div className="flex items-center gap-2.5">
        <span className={cx('grid size-9 shrink-0 place-items-center rounded-full', tone === 'like' ? 'bg-peach text-brand-ink' : 'bg-sand text-ink')}>
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold text-ink">{title}</h2>
          <p className="text-xs text-subtle">{t('explore:personalSuggestions.pickerHint')}</p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {presets.map(([key, item]) => {
          const active = selected.includes(item);
          return (
            <button
              key={item}
              type="button"
              onClick={() => onToggle(item)}
              aria-pressed={active}
              className={cx(
                'min-h-9 max-w-full break-words rounded-full px-3.5 py-1.5 text-sm font-bold ring-1 transition',
                active
                  ? (tone === 'like' ? 'bg-brand text-white ring-brand' : 'bg-ink text-white ring-ink')
                  : 'bg-ivory/70 text-ink ring-line hover:ring-brand-soft',
              )}
            >
              {t(`explore:personalSuggestions.${nsPrefix}.${key}`)}
            </button>
          );
        })}
        {customTags.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => onToggle(item)}
            className={cx(
              'inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-bold text-white',
              tone === 'like' ? 'bg-brand' : 'bg-ink',
            )}
          >
            <span className="min-w-0 break-words">{item}</span>
            <X className="size-3.5 shrink-0" aria-hidden />
          </button>
        ))}
      </div>

      <div className="mt-4 flex gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          placeholder={placeholder}
          maxLength={60}
          className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-ivory/40 px-3 text-base font-semibold text-ink placeholder:text-subtle/70 focus:border-brand focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand/10 sm:h-10 sm:text-sm"
        />
        <Button type="button" size="sm" variant="secondary" onClick={add} disabled={!draft.trim()}>
          <Plus className="size-4" />{t('common:add')}
        </Button>
      </div>
    </div>
  );
}

export default function PersonalSuggestionsPage() {
  const { t } = useTranslation(['explore', 'common', 'comparison']);
  usePageTitle(t('explore:personalSuggestions.pageTitle'));
  const paths = usePaths();
  const { user } = useAuth();

  const [likes, setLikes] = useState([]);
  const [dislikes, setDislikes] = useState([]);
  const [notes, setNotes] = useState('');
  const [budget, setBudget] = useState('');
  const [season, setSeason] = useState('');
  const [activityLevel, setActivityLevel] = useState('');
  const [popularity, setPopularity] = useState('');
  const [ageGroup, setAgeGroup] = useState('');
  const [safetyPreference, setSafetyPreference] = useState('');
  const [travellerType, setTravellerType] = useState('');
  const [savedSlugs, setSavedSlugs] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [selectedDest, setSelectedDest] = useState('');

  const toggle = (list, setList, value) => {
    setList((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]));
  };

  const addCustom = (list, setList, value) => {
    if (list.some((x) => x.toLowerCase() === value.toLowerCase())) return;
    setList((prev) => [...prev, value]);
  };

  const canSubmit = likes.length > 0 || dislikes.length > 0 || notes.trim().length >= 3
    || Boolean(budget || season || activityLevel || popularity || ageGroup || safetyPreference || travellerType);

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!canSubmit || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await getPersonalSuggestions({
        likes,
        dislikes,
        notes: notes.trim(),
        budget,
        season,
        ageGroup,
        activityLevel,
        safetyPreference,
        popularity,
        travellerType,
      });
      setResult(data);
      setSelectedDest(data?.suggestions?.[0]?.name || data?.datasetRecommendations?.[0]?.name || '');
    } catch (err) {
      setError(err.message || t('common:states.errorFallback'));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setLikes([]);
    setDislikes([]);
    setNotes('');
    setBudget('');
    setSeason('');
    setActivityLevel('');
    setPopularity('');
    setAgeGroup('');
    setSafetyPreference('');
    setTravellerType('');
    setResult(null);
    setError('');
  };

  const handleSaveRec = async (rec) => {
    if (!user) {
      toast.error(t('explore:personalExtra.loginToSave'));
      return;
    }
    try {
      await saveRecommendation({
        destinationSlug: rec.slug,
        destinationName: rec.name,
        state: rec.state,
        matchScore: rec.matchScore,
        preferencesSnapshot: {
          budget,
          season,
          ageGroup,
          activityLevel,
          safetyPreference,
          popularity,
          travellerType,
          interests: likes,
        },
        reasons: rec.reasons || [],
        sourceModels: ['stravl_calibrated', 'geonames_india'],
      });
      setSavedSlugs((prev) => ({ ...prev, [rec.slug]: true }));
      toast.success(t('explore:personalExtra.savedToast', { name: rec.name }));
    } catch (err) {
      toast.error(err.message || t('common:states.errorFallback'));
    }
  };

  return (
    <div className="mx-auto w-full px-4 py-10 sm:px-6 lg:px-10 xl:px-14">
      <div className="max-w-2xl">
        <p className="inline-flex items-center gap-1.5 rounded-full bg-peach px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-brand-ink">
          <Sparkles className="size-3.5 text-brand" aria-hidden />{t('explore:personalSuggestions.eyebrow')}
        </p>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
          {t('explore:personalSuggestions.title')}
        </h1>
        <p className="mt-2 text-base text-subtle">
          {t('explore:personalSuggestions.subtitle')}
        </p>
      </div>

      <form onSubmit={submit} className="mt-8 space-y-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <TagPicker
            title={t('explore:personalSuggestions.likesTitle')}
            icon={ThumbsUp}
            tone="like"
            presets={LIKE_PRESETS}
            nsPrefix="likes"
            selected={likes}
            onToggle={(v) => toggle(likes, setLikes, v)}
            onAddCustom={(v) => addCustom(likes, setLikes, v)}
            placeholder={t('explore:personalSuggestions.addLikePlaceholder')}
          />
          <TagPicker
            title={t('explore:personalSuggestions.dislikesTitle')}
            icon={ThumbsDown}
            tone="dislike"
            presets={DISLIKE_PRESETS}
            nsPrefix="dislikes"
            selected={dislikes}
            onToggle={(v) => toggle(dislikes, setDislikes, v)}
            onAddCustom={(v) => addCustom(dislikes, setDislikes, v)}
            placeholder={t('explore:personalSuggestions.addDislikePlaceholder')}
          />
        </div>

        <div className="rounded-[24px] border border-line bg-white p-4 sm:p-6">
          <div className="mb-5 grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
            <label className="min-w-0 text-xs font-extrabold text-subtle">
              {t('explore:personalExtra.budgetLabel')}
              <select value={budget} onChange={(e) => setBudget(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-ivory/40 px-2.5 text-base font-bold text-ink sm:text-xs">
                <option value="">{t('explore:personalExtra.anyBudget')}</option>
                <option value="budget">{t('explore:indiaExplorer.budgets.budget')}</option>
                <option value="mid-range">{t('explore:indiaExplorer.budgets.mid-range')}</option>
                <option value="luxury">{t('explore:indiaExplorer.budgets.luxury')}</option>
              </select>
            </label>
            <label className="min-w-0 text-xs font-extrabold text-subtle">
              {t('explore:personalExtra.seasonLabel')}
              <select value={season} onChange={(e) => setSeason(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-ivory/40 px-2.5 text-base font-bold text-ink sm:text-xs">
                <option value="">{t('explore:personalExtra.anySeason')}</option>
                <option value="winter">{t('explore:indiaExplorer.seasons.winter')}</option>
                <option value="spring">{t('explore:indiaExplorer.seasons.spring')}</option>
                <option value="summer">{t('explore:indiaExplorer.seasons.summer')}</option>
                <option value="monsoon">{t('explore:indiaExplorer.seasons.monsoon')}</option>
                <option value="autumn">{t('explore:indiaExplorer.seasons.autumn')}</option>
              </select>
            </label>
            <label className="min-w-0 text-xs font-extrabold text-subtle">
              {t('explore:personalExtra.activityLabel')}
              <select value={activityLevel} onChange={(e) => setActivityLevel(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-ivory/40 px-2.5 text-base font-bold text-ink sm:text-xs">
                <option value="">{t('explore:personalExtra.anyPace')}</option>
                <option value="relaxed">{t('explore:personalExtra.paces.relaxed')}</option>
                <option value="balanced">{t('explore:personalExtra.paces.balanced')}</option>
                <option value="active">{t('explore:personalExtra.paces.active')}</option>
              </select>
            </label>
            <label className="min-w-0 text-xs font-extrabold text-subtle">
              {t('explore:personalExtra.popularityLabel')}
              <select value={popularity} onChange={(e) => setPopularity(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-ivory/40 px-2.5 text-base font-bold text-ink sm:text-xs">
                <option value="">{t('explore:personalExtra.anyStyle')}</option>
                <option value="offbeat">{t('explore:personalExtra.styles.offbeat')}</option>
                <option value="classic">{t('explore:personalExtra.styles.classic')}</option>
                <option value="mainstream">{t('explore:personalExtra.styles.mainstream')}</option>
              </select>
            </label>
            <label className="min-w-0 text-xs font-extrabold text-subtle">
              {t('explore:personalExtra.ageGroupLabel')}
              <select value={ageGroup} onChange={(e) => setAgeGroup(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-ivory/40 px-2.5 text-base font-bold text-ink sm:text-xs">
                <option value="">{t('explore:personalExtra.allAges')}</option>
                <option value="0-19">0–19</option>
                <option value="20-39">20–39</option>
                <option value="40-59">40–59</option>
                <option value="60+">60+</option>
              </select>
            </label>
            <label className="min-w-0 text-xs font-extrabold text-subtle">
              {t('explore:personalExtra.safetyLabel')}
              <select value={safetyPreference} onChange={(e) => setSafetyPreference(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-ivory/40 px-2.5 text-base font-bold text-ink sm:text-xs">
                <option value="">{t('explore:personalExtra.safetyOptions.balanced')}</option>
                <option value="very_safe">{t('explore:personalExtra.safetyOptions.very_safe')}</option>
                <option value="adventurous">{t('explore:personalExtra.safetyOptions.adventurous')}</option>
              </select>
            </label>
            <label className="min-w-0 text-xs font-extrabold text-subtle">
              {t('explore:personalExtra.travellerTypeLabel')}
              <select value={travellerType} onChange={(e) => setTravellerType(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-ivory/40 px-2.5 text-base font-bold text-ink sm:text-xs">
                <option value="">{t('explore:personalExtra.anyTraveller')}</option>
                <option value="family">{t('explore:personalExtra.travellerTypes.family')}</option>
                <option value="solo">{t('explore:personalExtra.travellerTypes.solo')}</option>
                <option value="couple">{t('explore:personalExtra.travellerTypes.couple')}</option>
                <option value="friends">{t('explore:personalExtra.travellerTypes.friends')}</option>
              </select>
            </label>
          </div>

          <label htmlFor="personal-notes" className="text-sm font-extrabold text-ink">
            {t('explore:personalSuggestions.notesLabel')}
          </label>
          <input
            id="personal-notes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={300}
            placeholder={t('explore:personalSuggestions.notesPlaceholder')}
            className="mt-2 h-11 w-full rounded-xl border border-line bg-ivory/40 px-3.5 text-base font-semibold text-ink placeholder:text-subtle/70 focus:border-brand focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand/10 sm:text-[15px]"
          />

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button type="submit" size="lg" loading={busy} disabled={!canSubmit}>
              <Compass className="size-4" />{t('explore:personalSuggestions.cta')}
            </Button>
            {(likes.length > 0 || dislikes.length > 0 || notes || budget || season || activityLevel || popularity || travellerType || result) && (
              <Button type="button" variant="ghost" onClick={reset}>
                <RotateCcw className="size-4" />{t('common:reset')}
              </Button>
            )}
          </div>
        </div>
      </form>

      <section aria-live="polite" className="mt-10">
        {busy && <GridSkeleton count={3} />}
        {!busy && error && <ErrorState error={{ message: error }} onRetry={submit} />}
        {!busy && !error && result && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-2xl font-extrabold text-ink">{t('explore:personalSuggestions.resultsTitle')}</h2>
                <p className="mt-1 text-sm text-subtle">{result.summary}</p>
              </div>
              <span className="rounded-full bg-sand px-3 py-1 text-xs font-extrabold text-subtle">
                {result.mode === 'ai' ? t('explore:personalSuggestions.aiMatched') : t('explore:personalSuggestions.directoryMatched')}
              </span>
            </div>

            {result.suggestions?.length ? (
              <>
                <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {result.suggestions.map((place) => (
                    <article key={place.slug} className="flex min-w-0 flex-col overflow-hidden rounded-[24px] border border-line bg-white transition hover:-translate-y-0.5 hover:shadow-lift">
                      <Link to={paths.place(place.slug)} className="relative block aspect-[16/10] overflow-hidden bg-sand">
                        {place.imageUrl ? (
                          <SafeImage
                            src={place.imageUrl}
                            alt={place.imageMeta?.alt || `${place.name}, ${place.state}`}
                            sizes="(min-width:1024px) 30vw, (min-width:640px) 45vw, 90vw"
                            fallback={<PlaceArt place={place} className="absolute inset-0 [&>svg]:size-full" />}
                            className="size-full transition duration-500 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <PlaceArt place={place} className="absolute inset-0 [&>svg]:size-full" />
                        )}
                        {place.imageMeta?.credit && (
                          <span className="pointer-events-none absolute right-2.5 top-2.5 max-w-[75%] truncate rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm">
                            {place.imageMeta.credit}
                          </span>
                        )}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-4 pt-12 text-white">
                          {place.state && <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-white/80">{place.state}</p>}
                          <h3 className="mt-0.5 flex items-center justify-between gap-2 text-xl font-extrabold">
                            <span className="min-w-0 break-words">{place.name}</span>
                            <ArrowUpRight className="size-5 shrink-0 opacity-80" aria-hidden />
                          </h3>
                        </div>
                      </Link>

                      <div className="flex flex-1 flex-col p-5">
                        {place.bestFor && (
                          <span className="inline-block w-fit rounded-full bg-peach px-2.5 py-1 text-xs font-extrabold text-brand-ink">
                            {typeof place.bestFor === 'string' ? place.bestFor : place.bestFor?.name}
                          </span>
                        )}
                        <p className="mt-3 text-sm leading-relaxed text-ink">{place.reason}</p>
                        {place.experiences?.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {place.experiences.slice(0, 3).map((exp) => (
                              <span key={exp} className="rounded-full bg-sand px-2.5 py-0.5 text-xs font-semibold text-subtle">
                                {exp}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
                          <Button size="sm" variant="soft" to={paths.place(place.slug)} className="min-w-[120px] flex-1">
                            {t('explore:personalSuggestions.explorePlace')}
                          </Button>
                          <Button size="sm" variant="secondary" to={`${paths.trips()}?q=${encodeURIComponent(place.name)}`}>
                            {t('common:nav.trips')}
                          </Button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>

                <div className="mt-10">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xl font-extrabold text-ink">{t('comparison:routePriceCard.eyebrow')}</h3>
                    <div className="flex flex-wrap gap-1.5">
                      {result.suggestions.map((p) => (
                        <button
                          key={p.slug}
                          type="button"
                          onClick={() => setSelectedDest(p.name)}
                          className={cx(
                            'min-h-9 rounded-full px-3 py-1.5 text-xs font-extrabold ring-1 transition sm:min-h-8',
                            (selectedDest || result.suggestions[0].name) === p.name
                              ? 'bg-brand text-white ring-brand'
                              : 'bg-white text-ink ring-line hover:ring-brand-soft',
                          )}
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>
                  </div>
                  <RoutePriceComparison to={selectedDest || result.suggestions[0].name} />
                </div>
              </>
            ) : (
              <p className="mt-6 rounded-2xl border border-line bg-white p-6 text-sm text-subtle">
                {t('explore:personalExtra.noExactFilters')}
              </p>
            )}

            {result.datasetRecommendations?.length > 0 && (
              <div className="mt-12 border-t border-line pt-8" data-testid="stravl-recommendations-section">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-2xl font-extrabold text-ink">{t('explore:personalExtra.datasetMatchesTitle')}</h3>
                    <p className="mt-1 text-xs font-semibold text-subtle">{result.calibratedBy || t('explore:personalExtra.datasetMatchesSubtitle')}</p>
                  </div>
                </div>
                <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {result.datasetRecommendations.map((rec) => (
                    <article key={rec.slug} className="flex min-w-0 flex-col overflow-hidden rounded-[22px] border border-line bg-white shadow-xs">
                      {rec.imageUrl && (
                        <div className="relative aspect-[16/10] w-full overflow-hidden bg-sand">
                          <SafeImage
                            src={rec.imageUrl}
                            alt={rec.imageMeta?.caption || `${rec.name}, ${rec.state}`}
                            sizes="(min-width:1024px) 22vw, (min-width:640px) 45vw, 90vw"
                            className="size-full"
                          />
                          {rec.imageMeta?.credit && (
                            <span className="pointer-events-none absolute bottom-1.5 right-2 max-w-[85%] truncate rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white">
                              {rec.imageMeta.credit}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex flex-1 flex-col p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-extrabold uppercase tracking-wider text-subtle">{rec.state}</p>
                            <h4 className="break-words text-lg font-extrabold text-ink">{rec.name}</h4>
                          </div>
                          <span className="num shrink-0 rounded-full bg-peach px-2.5 py-1 text-xs font-extrabold text-brand-ink">
                            {rec.matchScore}% match
                          </span>
                        </div>
                        <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-ink/85">{rec.verifiedOverview}</p>
                        <div className="mt-2.5 flex flex-wrap gap-1">
                          <span className="rounded-full bg-sand px-2 py-0.5 text-[10px] font-bold uppercase text-ink">{rec.budgetTier}</span>
                          <span className="rounded-full bg-sand px-2 py-0.5 text-[10px] font-bold uppercase text-ink">{rec.popularityTier}</span>
                          {rec.stravlSignals?.likeRatePct != null && (
                            <span className="rounded-full bg-ivory px-2 py-0.5 text-[10px] font-bold text-brand-ink ring-1 ring-line">
                              Stravl {rec.stravlSignals.likeRatePct}% affinity
                            </span>
                          )}
                        </div>
                        {rec.reasons?.length > 0 && (
                          <p className="mt-2 text-[11px] font-semibold text-subtle">{rec.reasons.join(' · ')}</p>
                        )}
                        {rec.recommendedActivities?.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1" data-testid="recommended-activities">
                            {rec.recommendedActivities.map((act) => (
                              <span
                                key={act.activityId}
                                title={`${act.typicalDuration || ''} · ${act.safetyNote || ''}`.trim()}
                                className="rounded-md bg-ivory px-2 py-0.5 text-[10px] font-bold text-ink ring-1 ring-line"
                              >
                                {act.activityName} ({act.indicativeCostBand})
                              </span>
                            ))}
                          </div>
                        )}
                        {rec.officialStateContext && (
                          <p className="mt-1.5 text-[10px] text-subtle">
                            State annual context ({rec.officialStateContext.year}): {(rec.officialStateContext.annualDomesticVisits || 0).toLocaleString('en-IN')} DTV
                          </p>
                        )}
                        <div className="mt-auto flex items-center gap-2 pt-4">
                          <Button size="sm" variant="soft" to={`/plan?to=${encodeURIComponent(rec.name)}&tab=explore`} className="flex-1">
                            Explore &amp; Plan
                          </Button>
                          <button
                            type="button"
                            onClick={() => handleSaveRec(rec)}
                            aria-label={`Save ${rec.name}`}
                            className={cx(
                              'grid size-10 shrink-0 place-items-center rounded-full ring-1 transition sm:size-8',
                              savedSlugs[rec.slug] ? 'bg-brand text-white ring-brand' : 'bg-ivory text-subtle ring-line hover:text-ink',
                            )}
                          >
                            <Bookmark className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
