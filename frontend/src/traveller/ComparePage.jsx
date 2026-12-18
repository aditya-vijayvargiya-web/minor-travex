import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Scale, Users } from 'lucide-react';
import { Button } from '../components/ui';
import TravellerAgesField from '../components/TravellerAgesField';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { getTrip } from '../lib/catalog';
import ComparisonTable from '../design/ComparisonTable';
import { EmptyState, ErrorState, Bone } from '../design/Feedback';
import { useCompare } from '../design/Compare';
import { usePaths } from '../design/context';
import { parseAgesList, resizeTravellerAges, travellerAgeError } from '../lib/validation';

const MAX = 3;

/* Compare up to three trips from their live listings. A trip that can't be loaded (for
   example unpublished since it was added) is reported, never silently dropped. */
export default function ComparePage() {
  const { t } = useTranslation(['trips', 'common', 'comparison']);
  usePageTitle(t('trips:compare.pageTitle'));
  const { user } = useAuth();
  const paths = usePaths();
  const [params, setParams] = useSearchParams();
  const { remove } = useCompare();
  const key = params.get('trips') || '';
  const initialTrav = Math.min(Math.max(1, Number(params.get('travellers')) || 1), 10);
  const initialAgesParam = params.get('ages') || '';
  const [travellers, setTravellers] = useState(initialTrav);
  const [travellerAges, setTravellerAges] = useState(() => (
    initialAgesParam ? parseAgesList(initialAgesParam, initialTrav) : Array.from({ length: initialTrav }, () => '')
  ));
  const [agesTouched, setAgesTouched] = useState({});
  const [highlightDiffs, setHighlightDiffs] = useState(true);
  const slugs = useMemo(() => [...new Set(key.split(',').filter(Boolean))].slice(0, MAX), [key]);
  const { data, error, loading, reload } = useAsync(
    () => Promise.allSettled(slugs.map(getTrip)).then((rs) => ({
      trips: rs.filter((r) => r.status === 'fulfilled').map((r) => r.value),
      missing: rs.map((r, i) => (r.status === 'rejected' ? slugs[i] : null)).filter(Boolean),
    })),
    [key]
  );

  useEffect(() => {
    if (user && data?.trips?.length >= 2) {
      api.post('/auth/comparison-history', {
        slugs: data.trips.map((t) => t.slug),
        titles: data.trips.map((t) => t.title),
      }).catch(() => { });
    }
  }, [user, data?.trips]);

  const drop = (slug) => {
    remove(slug);
    const next = slugs.filter((s) => s !== slug);
    setParams(next.length ? { trips: next.join(',') } : {}, { replace: true });
  };

  return (
    <div className="mx-auto w-full px-4 pt-10 sm:px-6 lg:px-10 xl:px-14">
      <h1 className="text-3xl font-extrabold leading-tight sm:text-5xl">{t('trips:compare.title')}</h1>
      <p className="mt-1 text-subtle">{t('trips:compare.subtitle')}</p>
      <div className="mt-8">
        {slugs.length < 2 ? (
          <EmptyState icon={Scale} title={t('trips:compare.emptyTitle')} action={<div className="flex flex-wrap justify-center gap-2"><Button to={paths.trips()}>{t('trips:catalog.browseTrips')}</Button><Button variant="secondary" to="/plan?tab=compare">{t('trips:home.tabs.route')}</Button></div>}>
            {t('trips:compare.emptyCopy')}
          </EmptyState>
        ) : loading ? (
          <div role="status" aria-busy="true"><span className="sr-only">{t('common:loading')}</span><Bone className="h-[480px] rounded-[24px]" /></div>
        ) : error ? <ErrorState error={error} onRetry={reload} /> : (
          <>
            {data.missing.length > 0 && (
              <p role="status" className="mb-4 rounded-2xl bg-warning-bg px-4 py-3 text-sm font-semibold text-warning">
                {data.missing.join(', ')}
              </p>
            )}
            {data.trips.length >= 2 ? (
              <>
                <div className="mb-4 space-y-3 rounded-2xl border border-line bg-white px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-3">
                      <label className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
                        <Users className="size-4 shrink-0 text-brand" aria-hidden />
                        <span>{t('trips:catalog.travellersCount')}:</span>
                        <select
                          aria-label={t('trips:catalog.travellersCount')}
                          value={travellers}
                          onChange={(e) => {
                            const nextCount = Number(e.target.value);
                            setTravellers(nextCount);
                            setTravellerAges((prev) => resizeTravellerAges(prev, nextCount));
                          }}
                          className="min-h-10 min-w-0 max-w-full rounded-xl border border-line bg-ivory px-3 py-1.5 text-base font-bold sm:min-h-0 sm:text-sm"
                        >
                          {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                            <option key={n} value={n}>{t('comparison:travellers', { count: n })}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
                      <input
                        type="checkbox"
                        checked={highlightDiffs}
                        onChange={(e) => setHighlightDiffs(e.target.checked)}
                        className="size-4 shrink-0 accent-[#F26A2E]"
                      />
                      <span>{t('trips:compareExtra.highlightDiffs')}</span>
                    </label>
                  </div>
                  <TravellerAgesField
                    compact
                    count={travellers}
                    ages={travellerAges}
                    onChange={setTravellerAges}
                    touched={agesTouched}
                    onTouch={(idx) => setAgesTouched((p) => ({ ...p, [idx]: true }))}
                    showAllErrors={Boolean(params.get('ages'))}
                    idPrefix="compare-age"
                    testId="compare-ages-section"
                    subtitle={t('common:ages.enterEverySubtitle')}
                  />
                </div>
                <ComparisonTable
                  trips={data.trips}
                  onRemove={drop}
                  travellers={travellers}
                  travellerAges={travellerAges.every((a) => !travellerAgeError(a)) ? travellerAges.map(Number) : []}
                  highlightDiffs={highlightDiffs}
                />
              </>
            ) : <EmptyState icon={Scale} title={t('trips:compare.emptyTitle')} action={<Button to={paths.trips()}>{t('trips:catalog.browseTrips')}</Button>}>{t('trips:compare.emptyCopy')}</EmptyState>}
          </>
        )}
      </div>
    </div>
  );
}
