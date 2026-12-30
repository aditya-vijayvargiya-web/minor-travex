import { useCallback, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import TravelModeSwitcher from '../components/TravelModeSwitcher';
import usePageTitle from '../lib/usePageTitle';
import {
  buildPlanUrlFromDraft,
  buildTripsUrlFromDraft,
  readTravelDraft,
  writeTravelDraft,
} from '../lib/travelDraft';
import TripPlannerPage from './TripPlannerPage';
import TripsPage from './TripsPage';

export default function PlanYourTripPage({ initialMode = 'own' }) {
  const { t } = useTranslation(['itinerary', 'trips', 'common']);
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [sharedDraft, setSharedDraft] = useState(null);

  const handleDraftChange = useCallback((next) => {
    if (!next || typeof next !== 'object') return;
    setSharedDraft((prev) => ({
      ...(prev || {}),
      ...next,
      style: next.style || prev?.style || '',
      accommodationType: next.accommodationType || prev?.accommodationType || '',
      selectedMode: next.selectedMode || prev?.selectedMode || '',
      checklistState: Object.keys(next.checklistState || {}).length ? next.checklistState : (prev?.checklistState || {}),
    }));
  }, []);

  const modeParam = params.get('mode');
  const mode = useMemo(() => {
    if (modeParam === 'packages') return 'packages';
    if (modeParam === 'own') return 'own';
    return initialMode === 'packages' ? 'packages' : 'own';
  }, [modeParam, initialMode]);

  usePageTitle(
    mode === 'packages'
      ? `${t('common:nav.planYourTrip')} — ${t('trips:catalog.browseTrips')}`
      : `${t('common:nav.planYourTrip')} — ${t('itinerary:pageTitle')}`,
  );

  const handleSelectMode = useCallback((nextSwitchKey) => {
    const latestDraft = { ...readTravelDraft(), ...(sharedDraft || {}) };
    writeTravelDraft(latestDraft);

    if (nextSwitchKey === 'group') {
      const targetUrl = buildTripsUrlFromDraft(latestDraft);
      const qIdx = targetUrl.indexOf('?');
      const nextParams = new URLSearchParams(qIdx >= 0 ? targetUrl.slice(qIdx + 1) : '');
      if (location.pathname === '/trips') {
        nextParams.delete('mode');
        setParams(nextParams, { replace: false });
      } else {
        nextParams.set('mode', 'packages');
        setParams(nextParams, { replace: false });
      }
      return;
    }

    const planUrl = buildPlanUrlFromDraft(latestDraft);
    if (location.pathname === '/trips') {
      navigate(planUrl);
      return;
    }
    const qIdx = planUrl.indexOf('?');
    const nextParams = new URLSearchParams(qIdx >= 0 ? planUrl.slice(qIdx + 1) : '');
    nextParams.delete('mode');
    setParams(nextParams, { replace: false });
  }, [location.pathname, navigate, setParams, sharedDraft]);

  return (
    <div className="mx-auto w-full px-4 py-8 sm:px-6 lg:px-10 xl:px-14">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">
            {mode === 'own' ? t('itinerary:eyebrow') : t('common:nav.planYourTrip')}
          </p>
          <h1 className="mt-1 text-3xl font-extrabold leading-tight text-ink sm:text-5xl">
            {mode === 'own' ? t('itinerary:heroTitle') : t('trips:catalog.browseTrips')}
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-subtle sm:text-base">
            {mode === 'own' ? t('itinerary:heroSubtitle') : t('trips:home.featured.subtitle')}
          </p>
        </div>
      </div>

      <TravelModeSwitcher
        active={mode === 'own' ? 'plan' : 'group'}
        draftSnapshot={sharedDraft}
        onSelectMode={handleSelectMode}
        className="mt-5"
      />

      {mode === 'own' ? (
        <TripPlannerPage embedded onDraftChange={handleDraftChange} />
      ) : (
        <TripsPage embedded onDraftChange={handleDraftChange} />
      )}
    </div>
  );
}
