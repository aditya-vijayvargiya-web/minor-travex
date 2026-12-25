import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  ArrowLeftRight, BedDouble, CalendarDays, ClipboardCheck, Compass, History, IndianRupee, MapPin, Plus, RefreshCw, Route, Sparkles, Users, Utensils, X,
} from 'lucide-react';
import { Button, Notice, cx } from '../components/ui';
import LocationAutocomplete from '../components/LocationAutocomplete';
const DynamicRouteMap = lazy(() => import('../components/DynamicRouteMap'));
import TravelModeSwitcher from '../components/TravelModeSwitcher';
import TravellerAgesField from '../components/TravellerAgesField';
import DestinationSeasonCard from '../components/planner/DestinationSeasonCard';
import PlannerAiModifier from '../components/planner/PlannerAiModifier';
import PlannerComparisonTab from '../components/planner/PlannerComparisonTab';
import PlannerItineraryTab from '../components/planner/PlannerItineraryTab';
import PlannerExploreTab from '../components/planner/PlannerExploreTab';
import PlannerBudgetAndAddOnsTab from '../components/planner/PlannerBudgetAndAddOnsTab';
import PlannerChecklistTab from '../components/planner/PlannerChecklistTab';
import PricingSection from '../components/planner/PricingSection';
import { GridSkeleton } from '../design/Feedback';
import usePageTitle from '../lib/usePageTitle';
import { useAuth } from '../lib/auth';
import {
  TRIP_DAYS_MAX,
  budgetLimitError,
  endDateError,
  resizeTravellerAges,
  routePlaceError,
  sameRouteError,
  startDateError,
  travellerAgeError,
  travellersCountError,
  tripDaysError,
  waypointStopError,
} from '../lib/validation';
import { BUDGET_ABS_MAX_INR, computeDynamicBudgetBounds } from '../lib/budgetBounds';
import { addDaysIso, clampFutureDate, diffDaysIso, isValidIsoDate, money, shortDate, todayInputDate } from '../lib/format';
import {
  addFavouriteDestination,
  buildChecklist,
  clearRecentRoutes,
  explorePlace,
  generateItinerary,
  getDestinationSeason,
  getPackagePricing,
  getRouteData,
  getSavedPlans,
  getSharedItinerary,
  recalculateBudget,
  removeFavouriteDestination,
  reverseLocation,
  saveItinerary,
  shareSavedItinerary,
  updateSavedItinerary,
} from '../lib/planner';

const INTEREST_KEYS = ['nature', 'heritage', 'spiritual', 'adventure', 'food', 'shopping', 'family'];

const SUGGESTED_EXAMPLES = [
  ['Indore', 'Manali'],
  ['Bhopal', 'Goa'],
  ['Mumbai', 'Jaipur'],
  ['Delhi', 'Varanasi'],
  ['Pune', 'Kochi'],
  ['Jabalpur', 'Udaipur'],
];

const TAB_KEYS = ['compare', 'itinerary', 'explore', 'budget', 'checklist'];
let latestPricingRequestSeq = 0;

export default function TripPlannerPage({ embedded = false, onDraftChange } = {}) {
  const { t, i18n } = useTranslation(['itinerary', 'common', 'explore']);
  usePageTitle(embedded ? null : t('itinerary:pageTitle'));
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [tab, setTab] = useState(TAB_KEYS.includes(params.get('tab')) ? params.get('tab') : 'compare');
  const [fromText, setFromText] = useState(params.get('from') || (params.get('to') ? 'Delhi' : ''));
  const [fromLoc, setFromLoc] = useState(null);
  const [toText, setToText] = useState(params.get('to') || '');
  const [toLoc, setToLoc] = useState(null);
  const [waypoints, setWaypoints] = useState([]); // [{ text, loc }]
  const [startDate, setStartDate] = useState(() => {
    const raw = params.get('startDate') || '';
    const today = todayInputDate();
    return raw && raw >= today ? raw : '';
  });
  const [daysInput, setDaysInput] = useState(params.get('days') || '');
  const [travellers, setTravellers] = useState(params.get('travellers') || '');
  const [travellerAges, setTravellerAges] = useState(() => {
    const rawTrav = params.get('travellers') || '';
    if (!rawTrav) return [];
    const qCount = Math.max(1, Math.min(20, Number(rawTrav) || 1));
    const qAges = params.get('ages');
    if (qAges) {
      const parsed = qAges.split(',').map((s) => s.trim()).slice(0, qCount);
      while (parsed.length < qCount) parsed.push('');
      return parsed;
    }
    return Array.from({ length: qCount }, () => '');
  });
  const [budgetLimit, setBudgetLimit] = useState(params.get('budget') || '');
  const [style, setStyle] = useState(params.get('style') || 'balanced');
  const [accommodationType, setAccommodationType] = useState(params.get('accommodation') || 'hotel');
  const [interests, setInterests] = useState(() => {
    const qInt = params.get('interests');
    if (qInt) return qInt.split(',').map((s) => s.trim()).filter((k) => INTEREST_KEYS.includes(k));
    return [];
  });

  const [plan, setPlan] = useState(null);
  const [itineraryDays, setItineraryDays] = useState([]);
  const [exploreData, setExploreData] = useState(null);
  const [exploreCategory, setExploreCategory] = useState('all');
  const [selectedMode, setSelectedMode] = useState('');
  const [packagePricing, setPackagePricing] = useState(null);
  const [optimization, setOptimization] = useState(null);
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [selectedAddOnIds, setSelectedAddOnIds] = useState([]);
  const [budgetSummary, setBudgetSummary] = useState(null);
  const [checklistData, setChecklistData] = useState(null);
  const [checklistState, setChecklistState] = useState({});
  const [aiReply, setAiReply] = useState('');

  const [loading, setLoading] = useState(
    Boolean(params.get('shared') || (params.get('to') && params.get('days') && params.get('travellers') && travellerAges.length > 0 && travellerAges.every((a) => !travellerAgeError(a)))),
  );
  const [pricingError, setPricingError] = useState('');
  const [error, setError] = useState(() => (
    !params.get('shared') && params.get('to') && travellerAges.some((a) => Boolean(travellerAgeError(a)))
      ? `Please enter individual ages for all ${Math.max(1, Math.min(20, Number(travellers) || 2))} travellers for accurate pricing and planning.`
      : ''
  ));
  const [submitted, setSubmitted] = useState(
    Boolean(!params.get('shared') && params.get('to') && travellerAges.some((a) => Boolean(travellerAgeError(a)))),
  );
  const [touched, setTouched] = useState({});
  const [recentRoutes, setRecentRoutes] = useState(() => {
    clearRecentRoutes();
    return [];
  });
  const [favourites, setFavourites] = useState([]);
  const [savedId, setSavedId] = useState(params.get('savedId') || null);
  const [saving, setSaving] = useState(false);
  const [regenBusyDay, setRegenBusyDay] = useState(null);
  const [destSeason, setDestSeason] = useState(null);
  const [activeMapDay, setActiveMapDay] = useState(0);
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);
  const [liveRouteData, setLiveRouteData] = useState({ origin: null, destination: null, waypoints: [], route: null });
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState('');
  const [mapLocating, setMapLocating] = useState(false);
  const [routeRefreshSeq, setRouteRefreshSeq] = useState(0);
  const routeAbortRef = useRef(null);
  const pricingDebounceRef = useRef(null);
  const lastRouteSigRef = useRef('');
  const pinSeqRef = useRef({ origin: 0, destination: 0 });
  const destQuery = String(toLoc?.name || toText || '').trim();
  const visibleDestSeason = destQuery.length >= 2 ? destSeason : null;

  const today = todayInputDate();
  const fromErr = (submitted || touched.from)
    ? routePlaceError(fromText, t('itinerary:form.fromLabel'), { required: true })
    : (fromText ? routePlaceError(fromText, t('itinerary:form.fromLabel')) : undefined);
  const toErr = (submitted || touched.to)
    ? routePlaceError(toText, t('itinerary:form.toLabel'), { required: true })
    : (toText ? routePlaceError(toText, t('itinerary:form.toLabel')) : undefined);
  const sameEndpointErr = !fromErr && !toErr ? sameRouteError(fromText, toText, fromLoc, toLoc) : undefined;
  const startDateErr = startDateError(startDate, today);
  const daysErr = tripDaysError(daysInput) || ((submitted || touched.days) && !String(daysInput ?? '').trim() ? t('itinerary:validation.daysRange') : undefined);
  const travellersErr = (submitted || touched.travellers || String(travellers ?? '').trim() !== '')
    ? travellersCountError(travellers)
    : undefined;
  const activeTravellerCount = !travellersCountError(travellers) ? Math.max(1, Math.min(20, Number(travellers) || 1)) : 0;
  const activeAges = useMemo(() => resizeTravellerAges(travellerAges, Math.max(1, activeTravellerCount)), [travellerAges, activeTravellerCount]);
  const liveValidAges = useMemo(() => (
    activeTravellerCount > 0
      && activeAges.length === activeTravellerCount
      && activeAges.every((a) => !travellerAgeError(a))
      ? activeAges.map(Number)
      : null
  ), [activeAges, activeTravellerCount]);
  const agesDirtySincePlan = Boolean(
    plan && liveValidAges && (
      Number(plan.travellers) !== activeTravellerCount
      || JSON.stringify(plan.travellerAges || []) !== JSON.stringify(liveValidAges)
    ),
  );
  const effectiveRouteDistanceKm = Number(liveRouteData?.route?.distanceKm || plan?.route?.distanceKm || 0);
  const dynamicBudgetBounds = useMemo(() => computeDynamicBudgetBounds({
    origin: fromLoc?.name || fromText,
    destination: toLoc?.name || toText,
    routeDistanceKm: effectiveRouteDistanceKm,
    days: Number(daysInput) || 4,
    travellers: activeTravellerCount || Number(travellers) || 2,
    travellerAges: liveValidAges || activeAges.map(Number).filter(Number.isFinite),
    transportMode: selectedMode || 'auto',
    accommodationType,
    style,
    interests,
    destDailyRates: (exploreData || plan?.explore)?.profile?.estimatedDailyBudgetInr || destSeason?.dailyRates,
    comparisonModes: plan?.comparison?.modes,
  }), [
    fromLoc?.name, fromText, toLoc?.name, toText, effectiveRouteDistanceKm,
    daysInput, activeTravellerCount, travellers, liveValidAges, activeAges,
    selectedMode, accommodationType, style, interests, exploreData, plan, destSeason?.dailyRates,
  ]);
  const budgetErr = budgetLimitError(budgetLimit, dynamicBudgetBounds);
  const derivedEndDate = useMemo(() => {
    const nDays = Number(daysInput);
    if (!startDate || !isValidIsoDate(startDate) || !Number.isInteger(nDays) || nDays < 1 || nDays > TRIP_DAYS_MAX) return '';
    return addDaysIso(startDate, nDays - 1);
  }, [startDate, daysInput]);
  const derivedEndDateErr = derivedEndDate ? endDateError(derivedEndDate, startDate, today, { maxDays: TRIP_DAYS_MAX }) : undefined;
  const waypointsInvalid = waypoints.some((wp, i) => Boolean(waypointStopError(wp?.text, i, { waypoints, fromText, toText, fromLoc, toLoc })));
  const planFormValid = !routePlaceError(fromText, t('itinerary:form.fromLabel'), { required: true })
    && !routePlaceError(toText, t('itinerary:form.toLabel'), { required: true })
    && !sameEndpointErr
    && !startDateErr
    && !derivedEndDateErr
    && !tripDaysError(daysInput)
    && Boolean(String(daysInput ?? '').trim())
    && !travellersCountError(travellers)
    && Boolean(liveValidAges)
    && !budgetErr
    && !waypointsInvalid;

  useEffect(() => {
    const nextDraft = {
      from: fromText,
      to: toText,
      startDate,
      days: daysInput,
      travellers,
      travellerAges: activeTravellerCount > 0 ? activeAges : [],
      budget: budgetLimit,
      style,
      accommodationType,
      interests,
      selectedMode,
      checklistState,
    };
    onDraftChange?.(nextDraft);
  }, [fromText, toText, startDate, daysInput, travellers, activeTravellerCount, activeAges, budgetLimit, style, accommodationType, interests, selectedMode, checklistState, onDraftChange]);

  const pricingAbortRef = useRef(null);
  const exploreAbortRef = useRef(null);
  const fallbackWaypointLocs = useMemo(() => waypoints.map((w) => w.loc).filter(Boolean), [waypoints]);

  useEffect(() => {
    if (destQuery.length < 2) return undefined;
    let cancelled = false;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const delay = toLoc ? 0 : 260;
    const timer = setTimeout(() => {
      const safeDays = Math.max(1, Math.min(TRIP_DAYS_MAX, Number(daysInput) || 4));
      getDestinationSeason({ q: destQuery, state: toLoc?.state || '', days: safeDays }, ctrl ? { signal: ctrl.signal } : undefined)
        .then((res) => { if (!cancelled) setDestSeason(res); })
        .catch((err) => {
          if (err?.name === 'CanceledError' || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return;
          if (!cancelled) setDestSeason(null);
        });
    }, delay);
    return () => {
      cancelled = true;
      ctrl?.abort();
      clearTimeout(timer);
    };
  }, [destQuery, toLoc, daysInput, i18n.language]);

  useEffect(() => () => {
    pricingAbortRef.current?.abort();
    exploreAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!user) return;
    getSavedPlans().then((res) => {
      if (Array.isArray(res?.favouriteDestinations)) setFavourites(res.favouriteDestinations);
    }).catch(() => { });
  }, [user]);

  const runPlan = useCallback(async (override = {}) => {
    if (!override.fromText && !override.toText) setSubmitted(true);
    const srcText = (override.fromText ?? fromText).trim();
    const dstText = (override.toText ?? toText).trim();
    const effFromLoc = override.fromLoc ?? (override.fromText ? null : fromLoc);
    const effToLoc = override.toLoc ?? (override.toText ? null : toLoc);
    const srcErr = routePlaceError(srcText, t('itinerary:form.fromLabel'), { required: true });
    const dstErr = routePlaceError(dstText, t('itinerary:form.toLabel'), { required: true });
    const dupErr = !srcErr && !dstErr ? sameRouteError(srcText, dstText, effFromLoc, effToLoc) : undefined;
    if (srcErr || dstErr || dupErr) {
      setError(srcErr || dstErr || dupErr || t('itinerary:validation.enterBoth'));
      return null;
    }
    const dayCountStr = String(override.daysInput ?? daysInput).trim();
    const dErr = tripDaysError(dayCountStr);
    if (dErr || !dayCountStr) {
      setError(dErr || t('itinerary:validation.daysRange'));
      return null;
    }
    const travRaw = override.travellers ?? travellers;
    const tErr = travellersCountError(travRaw);
    if (tErr) {
      setError(tErr);
      return null;
    }
    const nTravNum = Math.max(1, Math.min(20, Number(travRaw) || 2));
    const effectiveAgesRaw = Array.isArray(override.travellerAges)
      ? override.travellerAges
      : travellerAges.slice(0, nTravNum);
    for (let i = 0; i < nTravNum; i += 1) {
      const aErr = travellerAgeError(effectiveAgesRaw[i], i + 1);
      if (aErr) {
        setTouched((prev) => ({ ...prev, ages: { ...(prev.ages || {}), [i]: true } }));
        setError(`${aErr}. All ${nTravNum} member ages are required for accurate pricing and planning.`);
        return null;
      }
    }
    const numericAges = effectiveAgesRaw.slice(0, nTravNum).map((a) => Number(a));
    const sDateRaw = override.startDate ?? startDate;
    const sdErr = startDateError(sDateRaw, todayInputDate());
    if (sdErr) {
      setError(sdErr);
      return null;
    }
    const rawWps = override.waypoints ?? waypoints;
    for (let i = 0; i < rawWps.length; i += 1) {
      const wpErrMsg = waypointStopError(rawWps[i]?.text, i, {
        waypoints: rawWps,
        fromText: srcText,
        toText: dstText,
        fromLoc: effFromLoc,
        toLoc: effToLoc,
      });
      if (wpErrMsg) {
        setError(wpErrMsg);
        return null;
      }
    }
    const bRaw = override.budget !== undefined ? override.budget : budgetLimit;
    const effStyle = override.style ?? style;
    const effAccomm = override.accommodationType ?? accommodationType;
    const effTransport = override.preferredTransport && override.preferredTransport !== 'balanced'
      ? override.preferredTransport
      : (selectedMode || 'auto');
    const boundsForRun = override.daysInput || override.style || override.accommodationType || override.preferredTransport || override.fromText || override.toText
      ? computeDynamicBudgetBounds({
        origin: effFromLoc?.name || srcText,
        destination: effToLoc?.name || dstText,
        routeDistanceKm: override.fromText || override.toText ? 0 : effectiveRouteDistanceKm,
        days: Number(dayCountStr) || 4,
        travellers: nTravNum,
        travellerAges: numericAges,
        transportMode: effTransport,
        accommodationType: effAccomm,
        style: effStyle,
        interests,
        destDailyRates: override.toText ? null : ((exploreData || plan?.explore)?.profile?.estimatedDailyBudgetInr || destSeason?.dailyRates),
        comparisonModes: override.fromText || override.toText ? null : plan?.comparison?.modes,
      })
      : dynamicBudgetBounds;
    const bErr = budgetLimitError(bRaw, boundsForRun);
    if (bErr) {
      setError(bErr);
      return null;
    }

    setLoading(true);
    setError('');
    try {
      const wpList = (override.waypoints ?? waypoints)
        .map((w) => w.loc || w.text)
        .filter((x) => (typeof x === 'string' ? x.trim().length >= 2 : Boolean(x?.name)));

      const payload = {
        from: override.fromLoc || (override.fromText ? override.fromText : (fromLoc || srcText)),
        to: override.toLoc || (override.toText ? override.toText : (toLoc || dstText)),
        waypoints: wpList,
        startDate: override.startDate ?? startDate,
        endDate: (override.startDate ?? startDate) && isValidIsoDate(override.startDate ?? startDate)
          ? addDaysIso(override.startDate ?? startDate, Number(dayCountStr) - 1)
          : '',
        days: Number(dayCountStr),
        travellers: nTravNum,
        travellerAges: numericAges,
        budget: (override.budget !== undefined ? override.budget : budgetLimit) ? Number(override.budget !== undefined ? override.budget : budgetLimit) : null,
        style: override.style ?? style,
        accommodationType: override.accommodationType ?? accommodationType,
        preferredTransport: override.preferredTransport || 'auto',
        interests,
        selectedAddOnIds,
        checklistState,
      };
      const customStopsByDay = Array.isArray(override.baseDays)
        ? override.baseDays.reduce((acc, d) => {
          const custom = (d.stops || []).filter(
            (s) => s?.source === 'user' || s?.source === 'ai_assistant' || String(s?.id || '').startsWith('custom-') || String(s?.id || '').startsWith('ai-'),
          );
          if (custom.length) acc[d.day] = custom;
          return acc;
        }, {})
        : {};
      const res = await generateItinerary(payload);
      const mergedDays = (res.itineraryDays || []).map((d) => {
        const extras = (customStopsByDay[d.day] || []).filter(
          (ex) => !(d.stops || []).some((s) => String(s.name || '').toLowerCase() === String(ex.name || '').toLowerCase()),
        );
        if (!extras.length) return d;
        const extraCost = extras.reduce((sum, s) => sum + (Number(s.estimatedCostInr) || 0), 0);
        return {
          ...d,
          stops: [...(d.stops || []), ...extras],
          estimatedDailyCostInr: Math.max(0, (Number(d.estimatedDailyCostInr) || 0) + extraCost),
        };
      });
      setPlan(res);
      setItineraryDays(mergedDays);
      setExploreData(res.explore || null);
      setExploreCategory('all');
      setSelectedMode(res.selectedTransportMode || res.comparison?.recommendations?.cheapest?.mode || '');
      setPackagePricing(res.packagePricing || null);
      setOptimization(res.optimization || null);
      setSelectedPackageId(res.packagePricing?.selectedPackageId || res.packagePricing?.lowestPackageId || '');
      setBudgetSummary(res.budgetSummary || null);
      setChecklistData(res.preDepartureChecklist || null);
      setActiveMapDay(0);
      setSelectedRouteIdx(0);
      if (res.origin) setFromLoc(res.origin);
      if (res.destination) setToLoc(res.destination);
      setLiveRouteData({
        origin: res.origin || null,
        destination: res.destination || null,
        waypoints: res.waypoints || [],
        route: res.route || null,
      });
      setRouteError('');
      if (res.origin && res.destination) {
        const wpSig = (res.waypoints || []).map((w) => `${w.lat},${w.lng}`).join('|');
        lastRouteSigRef.current = `${res.origin.lat},${res.origin.lng}=>${res.destination.lat},${res.destination.lng}|${wpSig}`;
      }
      setSavedId(null);
      if (!override.preserveTab) setTab('compare');
      const nextRouteItem = { from: res.origin?.name || srcText, to: res.destination?.name || dstText };
      setRecentRoutes((prev) => [
        nextRouteItem,
        ...prev.filter((r) => !(r.from.toLowerCase() === nextRouteItem.from.toLowerCase() && r.to.toLowerCase() === nextRouteItem.to.toLowerCase())),
      ].slice(0, 4));
      return res;
    } catch (err) {
      setError(err.message || t('itinerary:extra.planError'));
      return null;
    } finally {
      setLoading(false);
    }
  }, [
    fromText, toText, fromLoc, toLoc, waypoints, startDate, daysInput, travellers, travellerAges,
    budgetLimit, style, accommodationType, interests, selectedAddOnIds, checklistState,
    selectedMode, effectiveRouteDistanceKm, exploreData, plan?.explore, plan?.comparison?.modes,
    destSeason?.dailyRates, dynamicBudgetBounds, t,
  ]);

  // Load shared link, saved plan, or URL-passed route automatically
  useEffect(() => {
    const sharedToken = params.get('shared');
    const qFrom = params.get('from');
    const qTo = params.get('to');
    if (sharedToken) {
      getSharedItinerary(sharedToken)
        .then(async (doc) => {
          setFromText(doc.origin?.name || '');
          setFromLoc(doc.origin || null);
          setToText(doc.destination?.name || '');
          setToLoc(doc.destination || null);
          setDaysInput(String(doc.days || 3));
          const loadedCount = Number(doc.travellers || 2);
          setTravellers(String(loadedCount));
          const loadedAges = Array.isArray(doc.travellerAges) && doc.travellerAges.length === loadedCount
            ? doc.travellerAges.map((a) => String(a))
            : Array.from({ length: loadedCount }, () => '30');
          setTravellerAges(loadedAges);
          setBudgetLimit(doc.totalBudgetInr != null ? String(doc.totalBudgetInr) : '');
          setStyle(doc.travelStyle || 'balanced');
          if (doc.accommodationType) setAccommodationType(doc.accommodationType);
          if (doc.checklistState && typeof doc.checklistState === 'object') setChecklistState(doc.checklistState);
          const res = await generateItinerary({
            from: doc.origin,
            to: doc.destination,
            waypoints: doc.waypoints || [],
            startDate: doc.startDate || '',
            days: doc.days || 3,
            travellers: loadedCount,
            travellerAges: loadedAges.map(Number),
            budget: doc.totalBudgetInr,
            style: doc.travelStyle || 'balanced',
            accommodationType: doc.accommodationType || 'hotel',
            interests: doc.interests || [],
            checklistState: doc.checklistState || {},
          });
          setPlan(res);
          setItineraryDays(doc.itineraryDays?.length ? doc.itineraryDays : res.itineraryDays);
          setExploreData(res.explore);
          setChecklistData(res.preDepartureChecklist || null);
          setLiveRouteData({
            origin: res.origin || doc.origin || null,
            destination: res.destination || doc.destination || null,
            waypoints: res.waypoints || doc.waypoints || [],
            route: res.route || null,
          });
          if (res.origin) setFromLoc(res.origin);
          if (res.destination) setToLoc(res.destination);
          if (res.origin && res.destination) {
            lastRouteSigRef.current = `${res.origin.lat},${res.origin.lng}=>${res.destination.lat},${res.destination.lng}|`;
          }
          setSelectedMode(doc.preferredTransport || res.selectedTransportMode || res.comparison?.recommendations?.cheapest?.mode || '');
          setPackagePricing(res.packagePricing || null);
          setOptimization(res.optimization || null);
          setSelectedPackageId(res.packagePricing?.selectedPackageId || res.packagePricing?.lowestPackageId || '');
          setSelectedAddOnIds((doc.selectedAddOns || []).map((a) => a.id));
          setBudgetSummary(doc.budgetSummary || res.budgetSummary);
          setTab('itinerary');
        })
        .catch((err) => setError(err.message || t('itinerary:extra.sharedLoadError')))
        .finally(() => setLoading(false));
      return;
    }

    if (qTo && params.get('days') && params.get('travellers') && travellerAges.length > 0 && !travellerAges.some((a) => Boolean(travellerAgeError(a)))) {
      const originVal = qFrom || 'Delhi';
      Promise.resolve().then(() => runPlan({ fromText: originVal, toText: qTo, preserveTab: TAB_KEYS.includes(params.get('tab')) }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on initial deep link
  }, []);

  const syncLiveBudget = async ({
    mode = selectedMode,
    addOnIds = selectedAddOnIds,
    nextStyle = style,
    nextAccommodation = accommodationType,
    nextLimit = budgetLimit,
    nextStartDate = startDate,
    nextDays,
    nextDistanceKm,
    nextTravellers,
    nextAges,
  } = {}) => {
    if (!plan) return;
    if (pricingDebounceRef.current) {
      clearTimeout(pricingDebounceRef.current);
      pricingDebounceRef.current = null;
    }
    const seq = ++latestPricingRequestSeq;
    pricingAbortRef.current?.abort();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    pricingAbortRef.current = ctrl;
    const fallbackAlt = selectedRouteIdx > 0 ? plan.route?.alternatives?.[selectedRouteIdx - 1] : null;
    const distanceKm = nextDistanceKm ?? fallbackAlt?.distanceKm ?? plan.route?.distanceKm ?? 0;
    const effTrav = nextTravellers ?? (activeTravellerCount || plan.travellers || 2);
    const effDays = nextDays ?? plan.days ?? (Number(daysInput) || 3);
    const effStart = isValidIsoDate(nextStartDate) ? nextStartDate : '';
    const effEnd = effStart ? addDaysIso(effStart, effDays - 1) : '';
    const effAges = Array.isArray(nextAges) && nextAges.length === effTrav
      ? nextAges
      : (liveValidAges && liveValidAges.length === effTrav
        ? liveValidAges
        : (Array.isArray(plan.travellerAges) && plan.travellerAges.length === effTrav ? plan.travellerAges : undefined));
    try {
      setPricingError('');
      const next = await recalculateBudget({
        origin: plan.origin,
        destination: plan.destination,
        routeDistanceKm: distanceKm,
        days: effDays,
        startDate: effStart,
        endDate: effEnd,
        travellers: effTrav,
        ...(effAges ? { travellerAges: effAges } : {}),
        style: nextStyle,
        accommodationType: nextAccommodation,
        preferredTransport: mode || 'auto',
        selectedAddOnIds: addOnIds,
        interests,
        totalBudgetLimitInr: nextLimit ? Number(nextLimit) : null,
      }, ctrl ? { signal: ctrl.signal } : undefined);
      if (latestPricingRequestSeq === seq) {
        setBudgetSummary(next);
      }
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return;
      if (latestPricingRequestSeq === seq) {
        setPricingError(err?.message || 'Unable to recalculate budget right now. Please try again.');
      }
    }
  };

  const refreshPackagePricing = async ({
    nextStartDate = startDate,
    nextDays,
    nextTravellers,
    nextAges,
    nextStyle = style,
    nextAccommodation = accommodationType,
    nextInterests = interests,
    nextLimit = budgetLimit,
    addOnIds = selectedAddOnIds,
    nextPreferredTransport = 'auto',
  } = {}) => {
    if (!plan) return;
    if (pricingDebounceRef.current) {
      clearTimeout(pricingDebounceRef.current);
      pricingDebounceRef.current = null;
    }
    const seq = ++latestPricingRequestSeq;
    pricingAbortRef.current?.abort();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    pricingAbortRef.current = ctrl;
    const effTrav = nextTravellers ?? (activeTravellerCount || plan.travellers || 2);
    const effDays = nextDays ?? plan.days ?? (Number(daysInput) || 4);
    const effStart = isValidIsoDate(nextStartDate) ? nextStartDate : '';
    const effEnd = effStart ? addDaysIso(effStart, effDays - 1) : '';
    const effAges = Array.isArray(nextAges) && nextAges.length === effTrav
      ? nextAges
      : (liveValidAges && liveValidAges.length === effTrav
        ? liveValidAges
        : (Array.isArray(plan.travellerAges) && plan.travellerAges.length === effTrav ? plan.travellerAges : undefined));
    try {
      setPricingError('');
      const out = await getPackagePricing({
        origin: plan.origin,
        destination: plan.destination,
        startDate: effStart,
        endDate: effEnd,
        days: effDays,
        travellers: effTrav,
        ...(effAges ? { travellerAges: effAges } : {}),
        style: nextStyle,
        accommodationType: nextAccommodation,
        interests: nextInterests,
        selectedAddOnIds: addOnIds,
        budget: nextLimit ? Number(nextLimit) : null,
        preferredTransport: nextPreferredTransport,
      }, ctrl ? { signal: ctrl.signal } : undefined);
      if (latestPricingRequestSeq !== seq) return;
      if (out?.packagePricing) {
        setPackagePricing(out.packagePricing);
        setSelectedPackageId(out.packagePricing.selectedPackageId || out.packagePricing.lowestPackageId || '');
      }
      if (out?.optimization) {
        setOptimization(out.optimization);
      }
      if (out?.selectedTransportMode) {
        setSelectedMode(out.selectedTransportMode);
      }
      if (out?.comparison) {
        setPlan((prev) => (prev ? { ...prev, days: effDays, startDate: effStart, endDate: effEnd, comparison: out.comparison } : prev));
      }
      if (out?.budgetSummary) {
        setBudgetSummary(out.budgetSummary);
      }
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return;
      if (latestPricingRequestSeq === seq) {
        setPricingError(err?.message || 'Unable to refresh date-based pricing right now. Showing last verified values.');
      }
    }
  };

  const schedulePackagePricingRefresh = (opts = {}, delayMs = 250) => {
    if (!plan) return;
    if (pricingDebounceRef.current) {
      clearTimeout(pricingDebounceRef.current);
      pricingDebounceRef.current = null;
    }
    if (delayMs <= 0) {
      refreshPackagePricing(opts);
      return;
    }
    pricingDebounceRef.current = setTimeout(() => {
      pricingDebounceRef.current = null;
      refreshPackagePricing(opts);
    }, delayMs);
  };

  const handleBudgetLimitChange = (val) => {
    setBudgetLimit(val);
    const errMsg = budgetLimitError(val, dynamicBudgetBounds);
    if (errMsg) syncLiveBudget({ nextLimit: '' });
    else schedulePackagePricingRefresh({ nextLimit: val }, 280);
  };

  const handleSelectPackage = (pkg) => {
    if (!pkg) return;
    setSelectedPackageId(pkg.id);
    if (pkg.transportMode) {
      setSelectedMode(pkg.transportMode);
      syncLiveBudget({ mode: pkg.transportMode });
      refreshChecklist({ selectedTransportMode: pkg.transportMode });
    } else if (pkg.budgetSummary) {
      setBudgetSummary(pkg.budgetSummary);
    }
    toast.success(t('itinerary:extra.selectedPkgToast', { title: pkg.title }));
  };

  const handleSelectRoute = (idx) => {
    const safeIdx = Math.max(0, Number(idx) || 0);
    setSelectedRouteIdx(safeIdx);
    const baseRoute = effectiveLiveRoute.route || plan?.route;
    const picked = safeIdx === 0 ? baseRoute : baseRoute?.alternatives?.[safeIdx - 1];
    if (plan && picked?.distanceKm) {
      syncLiveBudget({ nextDistanceKm: picked.distanceKm });
    }
  };

  const refreshChecklist = async (overrides = {}, nextChecked = checklistState) => {
    if (!plan) return;
    const effTrav = overrides.travellers ?? (activeTravellerCount || plan.travellers || 2);
    const effAges = Array.isArray(overrides.travellerAges)
      ? overrides.travellerAges
      : (liveValidAges && liveValidAges.length === effTrav
        ? liveValidAges
        : (Array.isArray(plan.travellerAges) && plan.travellerAges.length === effTrav ? plan.travellerAges : undefined));
    try {
      const next = await buildChecklist({
        origin: plan.origin,
        destination: plan.destination,
        days: overrides.days ?? plan.days ?? (Number(daysInput) || 4),
        travellers: effTrav,
        ...(effAges ? { travellerAges: effAges } : {}),
        startDate: overrides.startDate ?? startDate,
        selectedTransportMode: overrides.selectedTransportMode ?? selectedMode,
        accommodationType: overrides.accommodationType ?? accommodationType,
        terrainTags: exploreData?.profile?.terrainTags || [],
        route: plan.route,
        weather: exploreData?.weather,
        savedState: nextChecked,
      });
      setChecklistData(next);
    } catch {
      // Non-fatal checklist refresh notice
    }
  };

  const handleToggleChecklistItem = (id, nextVal) => {
    const nextState = { ...checklistState, [id]: Boolean(nextVal) };
    setChecklistState(nextState);
    if (checklistData?.items) {
      const updatedItems = checklistData.items.map((it) => (it.id === id ? { ...it, checked: Boolean(nextVal) } : it));
      const done = updatedItems.filter((it) => it.checked).length;
      setChecklistData({
        ...checklistData,
        items: updatedItems,
        completedCount: done,
        completionPct: updatedItems.length ? Math.round((done / updatedItems.length) * 100) : 0,
      });
    }
  };

  const handleApplyAiModification = async (res) => {
    if (!res?.ok) return;
    const np = res.nextParams || {};
    if (np.days) setDaysInput(String(np.days));
    if (np.budget !== undefined) setBudgetLimit(np.budget != null ? String(np.budget) : '');
    if (np.style) setStyle(np.style);
    if (np.accommodationType) setAccommodationType(np.accommodationType);
    if (np.preferredTransport && np.preferredTransport !== 'balanced') setSelectedMode(np.preferredTransport);

    if (res.addedStop?.stop) {
      const targetDayNum = Math.min(Math.max(1, Number(res.addedStop.day) || 1), Math.max(1, itineraryDays.length));
      const addedCost = Number(res.addedStop.stop.estimatedCostInr) || 0;
      setItineraryDays((prev) => prev.map((d) => (
        d.day === targetDayNum
          ? {
            ...d,
            stops: [...(d.stops || []), res.addedStop.stop],
            estimatedDailyCostInr: Math.max(0, (Number(d.estimatedDailyCostInr) || 0) + addedCost),
          }
          : d
      )));
    }

    if (res.regenerateNeeded) {
      await runPlan({
        preserveTab: !np.focusTab,
        baseDays: itineraryDays,
        daysInput: String(np.days || daysInput),
        budget: np.budget !== undefined ? np.budget : budgetLimit,
        style: np.style || style,
        accommodationType: np.accommodationType || accommodationType,
        preferredTransport: np.preferredTransport || selectedMode,
      });
    } else if (np.preferredTransport && np.preferredTransport !== 'balanced' && np.preferredTransport !== selectedMode) {
      await syncLiveBudget({ mode: np.preferredTransport });
      await refreshChecklist({ selectedTransportMode: np.preferredTransport });
    }

    if (np.selectAltRouteIdx != null) {
      handleSelectRoute(np.selectAltRouteIdx);
    }

    if (np.focusTab && TAB_KEYS.includes(np.focusTab)) {
      setTab(np.focusTab);
    }
  };

  const handleSelectMode = (modeKey) => {
    setSelectedMode(modeKey);
    syncLiveBudget({ mode: modeKey });
    refreshChecklist({ selectedTransportMode: modeKey });
    toast.success(t('itinerary:extra.transportUpdatedToast'));
  };

  const handleToggleAddOn = (id) => {
    const nextIds = selectedAddOnIds.includes(id)
      ? selectedAddOnIds.filter((x) => x !== id)
      : [...selectedAddOnIds, id];
    setSelectedAddOnIds(nextIds);
    refreshPackagePricing({ addOnIds: nextIds });
  };

  const handleRegenerateDay = async (dayNumber) => {
    if (!plan) return;
    setRegenBusyDay(dayNumber);
    try {
      const res = await generateItinerary({
        from: plan.origin,
        to: plan.destination,
        waypoints: plan.waypoints || [],
        startDate,
        days: plan.days,
        travellers: activeTravellerCount || plan.travellers,
        travellerAges: liveValidAges || plan.travellerAges || activeAges.map(Number),
        budget: budgetLimit ? Number(budgetLimit) : null,
        style,
        preferredTransport: selectedMode,
        interests,
        selectedAddOnIds,
        regenerateDay: dayNumber,
      });
      const replacement = res.itineraryDays?.find((d) => d.day === dayNumber);
      if (replacement) {
        setItineraryDays((prev) => prev.map((d) => (d.day === dayNumber ? replacement : d)));
        toast.success(t('itinerary:extra.dayRegeneratedToast', { day: dayNumber }));
      }
    } catch (err) {
      toast.error(err.message || t('itinerary:extra.dayRegenerateFailed'));
    } finally {
      setRegenBusyDay(null);
    }
  };

  const handleFilterExploreCategory = async (category) => {
    if (!plan?.destination) return;
    setExploreCategory(category);
    exploreAbortRef.current?.abort();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    exploreAbortRef.current = ctrl;
    try {
      const out = await explorePlace({
        q: plan.destination.name,
        lat: plan.destination.lat,
        lng: plan.destination.lng,
        startDate,
        category,
        travellers: activeTravellerCount || plan.travellers,
        travellerAges: liveValidAges || plan.travellerAges || activeAges.map(Number),
      }, ctrl ? { signal: ctrl.signal } : undefined);
      setExploreData(out);
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return;
      toast.error(t('itinerary:extra.attractionsFailed'));
    }
  };

  const handleToggleFavourite = async () => {
    if (!plan?.destination) return;
    if (!user) {
      toast.error(t('itinerary:extra.loginFavourites'));
      navigate('/login?next=/plan');
      return;
    }
    const name = plan.destination.name;
    const isFav = favourites.some((f) => f.name?.toLowerCase() === name.toLowerCase());
    try {
      const updated = isFav
        ? await removeFavouriteDestination(name)
        : await addFavouriteDestination({
          name: plan.destination.name,
          state: plan.destination.state,
          country: plan.destination.country,
          slug: plan.destination.slug || '',
          lat: plan.destination.lat,
          lng: plan.destination.lng,
        });
      setFavourites(updated);
      toast.success(isFav ? t('itinerary:extra.removedFavouriteToast', { name }) : t('itinerary:extra.savedFavouriteToast', { name }));
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSaveItinerary = async () => {
    if (!plan) return;
    if (!user) {
      toast.error(t('itinerary:tab.loginToSave'));
      navigate('/login?next=/plan');
      return;
    }
    setSaving(true);
    try {
      const pickedAddOns = (plan.addOns?.items || []).filter((a) => selectedAddOnIds.includes(a.id)).map((a) => ({
        id: a.id,
        name: a.name,
        category: a.category,
        priceInr: a.estimatedTotalInr ?? a.unitPriceInr ?? 0,
        pricingType: a.pricingType || 'estimate',
        provider: a.provider || '',
        bookingUrl: a.bookingUrl || '',
      }));
      const payload = {
        title: `${plan.origin.name} → ${plan.destination.name} (${itineraryDays.length}D)`,
        origin: plan.origin,
        destination: plan.destination,
        waypoints: plan.waypoints || [],
        startDate,
        days: itineraryDays.length || plan.days,
        travellers: activeTravellerCount || plan.travellers,
        travellerAges: liveValidAges || plan.travellerAges || activeAges.map(Number),
        totalBudgetInr: budgetLimit ? Number(budgetLimit) : null,
        travelStyle: style,
        preferredTransport: selectedMode,
        accommodationType,
        interests,
        routeSummary: {
          distanceKm: plan.route?.distanceKm || 0,
          roadDurationText: plan.route?.durationText || '',
          source: plan.route?.source || '',
        },
        itineraryDays,
        selectedAddOns: pickedAddOns,
        budgetSummary,
        checklistState,
      };
      if (savedId) {
        await updateSavedItinerary(savedId, payload);
        toast.success(t('common:notifications.saved'));
      } else {
        const created = await saveItinerary(payload);
        setSavedId(created._id);
        toast.success(t('itinerary:tab.savedSuccess'));
      }
    } catch (err) {
      toast.error(err.message || t('common:states.errorFallback'));
    } finally {
      setSaving(false);
    }
  };

  const handleShareItinerary = async () => {
    if (!savedId) return;
    try {
      const res = await shareSavedItinerary(savedId);
      const url = `${window.location.origin}${res.path}`;
      await navigator.clipboard?.writeText(url).catch(() => { });
      toast.success(t('itinerary:tab.shareCopied'));
    } catch (err) {
      toast.error(err.message || t('common:notifications.copyFailed'));
    }
  };

  const swapLocations = () => {
    setFromText(toText);
    setFromLoc(toLoc);
    setToText(fromText);
    setToLoc(fromLoc);
  };

  const hasFromEndpoint = Boolean(fromLoc?.lat != null && fromLoc?.lng != null) || fromText.trim().length >= 2;
  const hasToEndpoint = Boolean(toLoc?.lat != null && toLoc?.lng != null) || toText.trim().length >= 2;
  const bothEndpointsReady = hasFromEndpoint && hasToEndpoint;
  const effectiveRouteLoading = bothEndpointsReady ? routeLoading : false;
  const effectiveRouteError = bothEndpointsReady ? routeError : '';
  const effectiveLiveRoute = bothEndpointsReady ? liveRouteData : { origin: fromLoc, destination: toLoc, waypoints: [], route: null };

  // Live road-route recalculation whenever pickup, destination, or waypoints change
  useEffect(() => {
    const fText = fromText.trim();
    const tText = toText.trim();

    if (!bothEndpointsReady) {
      routeAbortRef.current?.abort();
      lastRouteSigRef.current = '';
      return undefined;
    }

    if (loading) return undefined;

    const fromKey = fromLoc?.lat != null && fromLoc?.lng != null ? `${fromLoc.lat},${fromLoc.lng}` : `q:${fText.toLowerCase()}`;
    const toKey = toLoc?.lat != null && toLoc?.lng != null ? `${toLoc.lat},${toLoc.lng}` : `q:${tText.toLowerCase()}`;
    const wpInputs = waypoints
      .map((w) => w.loc || w.text?.trim())
      .filter((x) => (typeof x === 'string' ? x.length >= 2 : Boolean(x?.lat != null && x?.lng != null)));
    const wpSig = wpInputs.map((w) => (typeof w === 'string' ? `q:${w.toLowerCase()}` : `${w.lat},${w.lng}`)).join('|');
    const sig = `${fromKey}=>${toKey}|${wpSig}`;

    if (sig === lastRouteSigRef.current && routeRefreshSeq === 0) return undefined;

    const hasExactBoth = Boolean(fromLoc?.lat != null && toLoc?.lat != null);
    const delayMs = hasExactBoth ? 120 : 620;

    const timer = setTimeout(async () => {
      routeAbortRef.current?.abort();
      const controller = new AbortController();
      routeAbortRef.current = controller;
      setRouteLoading(true);
      setRouteError('');

      try {
        const res = await getRouteData({
          from: fText || fromLoc?.name || '',
          to: tText || toLoc?.name || '',
          fromLoc,
          toLoc,
          waypoints: wpInputs,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        const resolvedFrom = fromLoc?.lat != null && fromLoc?.lng != null
          ? { ...res.origin, ...fromLoc, name: fromLoc.name || res.origin?.name, label: fromLoc.label || res.origin?.label }
          : res.origin;
        const resolvedTo = toLoc?.lat != null && toLoc?.lng != null
          ? { ...res.destination, ...toLoc, name: toLoc.name || res.destination?.name, label: toLoc.label || res.destination?.label }
          : res.destination;

        const nextWpSig = (res.waypoints || []).map((w) => `${w.lat},${w.lng}`).join('|');
        const resolvedSig = resolvedFrom && resolvedTo
          ? `${resolvedFrom.lat},${resolvedFrom.lng}=>${resolvedTo.lat},${resolvedTo.lng}|${nextWpSig}`
          : sig;
        lastRouteSigRef.current = resolvedSig;

        setLiveRouteData({
          origin: resolvedFrom || null,
          destination: resolvedTo || null,
          waypoints: res.waypoints || [],
          route: res.route || null,
        });
        if (!fromLoc && resolvedFrom) setFromLoc(resolvedFrom);
        if (!toLoc && resolvedTo) setToLoc(resolvedTo);
      } catch (err) {
        if (controller.signal.aborted || err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError') return;
        setRouteError(err?.message || t('itinerary:extra.roadRouteFailed'));
      } finally {
        if (!controller.signal.aborted) setRouteLoading(false);
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [bothEndpointsReady, fromText, toText, fromLoc, toLoc, waypoints, loading, routeRefreshSeq, t]);

  useEffect(() => () => {
    routeAbortRef.current?.abort();
    if (pricingDebounceRef.current) clearTimeout(pricingDebounceRef.current);
  }, []);

  const handleMapPickLocation = useCallback(async (role, { lat, lng }) => {
    const seq = ++pinSeqRef.current[role];
    const fallbackName = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    const optimistic = {
      name: fallbackName,
      label: 'Resolving location…',
      lat,
      lng,
      source: 'map_pin',
    };

    if (role === 'origin') {
      setFromLoc(optimistic);
      setFromText(fallbackName);
    } else {
      setToLoc(optimistic);
      setToText(fallbackName);
    }
    setActiveMapDay(0);

    try {
      const loc = await reverseLocation(lat, lng);
      if (pinSeqRef.current[role] !== seq) return;
      const pinned = { ...loc, lat, lng, name: loc.name || fallbackName };
      if (role === 'origin') {
        setFromLoc(pinned);
        setFromText(pinned.name);
      } else {
        setToLoc(pinned);
        setToText(pinned.name);
      }
      setLiveRouteData((prev) => (
        role === 'origin' ? { ...prev, origin: pinned } : { ...prev, destination: pinned }
      ));
    } catch {
      // Keep valid pinned coordinates even if reverse-geocoding fails offline
    }
  }, []);

  const handleMapSelectLocation = useCallback((role, loc) => {
    if (!loc) return;
    setActiveMapDay(0);
    if (role === 'origin') {
      setFromText(loc.name);
      setFromLoc(loc);
    } else {
      setToText(loc.name);
      setToLoc(loc);
    }
  }, []);

  const handleDetectCurrentLocation = useCallback((role = 'origin') => {
    if (!navigator.geolocation) {
      const msgText = t('common:locationSearch.geoUnsupported');
      setRouteError(msgText);
      toast.error(msgText);
      return;
    }
    setMapLocating(true);
    setRouteError('');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = Number(pos.coords.latitude.toFixed(5));
          const lng = Number(pos.coords.longitude.toFixed(5));
          const loc = await reverseLocation(lat, lng);
          const pinned = { ...loc, lat, lng };
          if (role === 'origin') {
            setFromText(pinned.name);
            setFromLoc(pinned);
          } else {
            setToText(pinned.name);
            setToLoc(pinned);
          }
          toast.success(t('common:locationSearch.locationSet', { name: pinned.name }));
        } catch (err) {
          const msgText = err?.message || t('common:locationSearch.geoFailed');
          setRouteError(msgText);
          toast.error(msgText);
        } finally {
          setMapLocating(false);
        }
      },
      (err) => {
        setMapLocating(false);
        const msgText = err?.message || t('common:locationSearch.geoDenied');
        setRouteError(msgText);
        toast.error(msgText);
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  }, [t]);

  const handleApplySeasonDates = (suggestedIso) => {
    if (!suggestedIso) return;
    const safe = clampFutureDate(suggestedIso, todayInputDate());
    setStartDate(safe);
    if (plan) {
      refreshPackagePricing({ nextStartDate: safe });
      refreshChecklist({ startDate: safe });
    }
    toast.success(t('itinerary:season.datesAppliedToast', { date: safe }));
  };

  const handleApplyPriceSuggestion = (suggestion) => {
    const action = suggestion?.action;
    if (!action) return;
    if (action.type === 'apply_date' && action.startDate) {
      handleApplySeasonDates(action.startDate);
      return;
    }
    if (action.type === 'select_package' && action.packageId) {
      const match = (packagePricing?.packages || []).find((p) => p.id === action.packageId);
      if (match) handleSelectPackage(match);
      return;
    }
    if (action.type === 'set_accommodation' && action.accommodationType) {
      setAccommodationType(action.accommodationType);
      if (plan) {
        refreshPackagePricing({ nextAccommodation: action.accommodationType });
        refreshChecklist({ accommodationType: action.accommodationType });
      }
      toast.success(`Stay updated to ${action.accommodationType}`);
    }
  };

  const isFavouriteDest = Boolean(plan?.destination && favourites.some((f) => f.name?.toLowerCase() === plan.destination.name.toLowerCase()));

  return (
    <div className={embedded ? 'mt-6' : 'mx-auto w-full px-4 py-8 sm:px-6 lg:px-10 xl:px-14'}>
      {!embedded && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('itinerary:eyebrow')}</p>
              <h1 className="mt-1 text-3xl font-extrabold leading-tight text-ink sm:text-5xl">{t('itinerary:heroTitle')}</h1>
              <p className="mt-2 max-w-3xl text-sm text-subtle sm:text-base">{t('itinerary:heroSubtitle')}</p>
            </div>
          </div>

          <TravelModeSwitcher
            active="plan"
            className="mt-5"
            draftSnapshot={{
              from: fromText,
              to: toText,
              startDate,
              days: daysInput,
              travellers,
              travellerAges: activeAges,
              budget: budgetLimit,
              style,
              accommodationType,
              interests,
              selectedMode,
              checklistState,
            }}
          />
        </>
      )}

      {/* Route Builder Bar */}
      <form
        noValidate
        onSubmit={(e) => { e.preventDefault(); runPlan(); }}
        className={cx('rounded-[24px] sm:rounded-[28px] border border-line bg-white p-4 shadow-soft sm:p-6', !embedded && 'mt-6')}
      >
        <div className="grid gap-3 lg:grid-cols-[1fr_auto_1fr]">
          <div className="min-w-0">
            <LocationAutocomplete
              label={t('itinerary:form.fromLabel')}
              value={fromText}
              onChange={(v) => { setFromText(v); setFromLoc(null); setTouched((p) => ({ ...p, from: true })); }}
              onSelect={(loc) => { setFromText(loc.name); setFromLoc(loc); setTouched((p) => ({ ...p, from: true })); }}
              allowCurrentLocation
              placeholder={t('itinerary:form.fromPlaceholder')}
            />
            {fromErr && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{fromErr}</p>}
          </div>
          <div className="flex items-end justify-center pb-0.5">
            <button
              type="button"
              onClick={swapLocations}
              aria-label={t('itinerary:form.swap')}
              title={t('itinerary:form.swap')}
              className="grid size-11 place-items-center rounded-full border border-line bg-ivory text-ink transition hover:border-brand hover:bg-peach"
            >
              <ArrowLeftRight className="size-4" aria-hidden />
            </button>
          </div>
          <div className="min-w-0">
            <LocationAutocomplete
              label={t('itinerary:form.toLabel')}
              value={toText}
              onChange={(v) => { setToText(v); setToLoc(null); setTouched((p) => ({ ...p, to: true })); }}
              onSelect={(loc) => { setToText(loc.name); setToLoc(loc); setTouched((p) => ({ ...p, to: true })); }}
              placeholder={t('itinerary:form.toPlaceholder')}
            />
            {(toErr || sameEndpointErr) && (
              <p role="alert" className="mt-1 text-xs font-semibold text-danger">{toErr || sameEndpointErr}</p>
            )}
          </div>
        </div>

        {/* Optional Multi-city Waypoints */}
        {waypoints.length > 0 && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {waypoints.map((wp, idx) => {
              const wpErr = waypointStopError(wp.text, idx, { waypoints, fromText, toText, fromLoc, toLoc });
              return (
                <div key={idx} className="min-w-0">
                  <div className="flex items-end gap-2">
                    <LocationAutocomplete
                      className="min-w-0 flex-1"
                      label={t('common:map.stop', { n: idx + 1 })}
                      value={wp.text}
                      onChange={(v) => setWaypoints((prev) => prev.map((item, i) => (i === idx ? { text: v, loc: null } : item)))}
                      onSelect={(loc) => setWaypoints((prev) => prev.map((item, i) => (i === idx ? { text: loc.name, loc } : item)))}
                      placeholder={t('itinerary:form.waypointPlaceholder', { n: idx + 1 })}
                    />
                    <button
                      type="button"
                      onClick={() => setWaypoints((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`${t('common:remove')} ${t('common:map.stop', { n: idx + 1 })}`}
                      className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-ivory text-subtle hover:text-danger"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                  {wpErr && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{wpErr}</p>}
                </div>
              );
            })}
          </div>
        )}

        {visibleDestSeason && (
          <DestinationSeasonCard
            season={visibleDestSeason}
            onApplyDates={handleApplySeasonDates}
            appliedStartDate={startDate}
            className="mt-4"
          />
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
          <div className="min-w-0">
            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-xs font-extrabold uppercase tracking-wider text-subtle">
                <CalendarDays className="size-3.5 shrink-0 text-brand" aria-hidden />{t('itinerary:form.startDateLabel')}
              </span>
              <input
                type="date"
                min={today}
                value={startDate}
                aria-invalid={startDateErr ? true : undefined}
                onChange={(e) => {
                  const v = e.target.value;
                  const cleanDate = v && Number(v.slice(0, 4)) >= 1900 ? clampFutureDate(v, today) : v;
                  setStartDate(cleanDate);
                  if (plan && !startDateError(cleanDate, today)) {
                    schedulePackagePricingRefresh({ nextStartDate: cleanDate }, 180);
                    refreshChecklist({ startDate: cleanDate });
                  }
                }}
                onBlur={(e) => {
                  if (e.target.value && e.target.value < today) {
                    setStartDate(today);
                    if (plan) refreshPackagePricing({ nextStartDate: today });
                  }
                }}
                className={cx(
                  'h-11 w-full min-w-0 rounded-xl border bg-white px-3 text-base sm:text-sm font-semibold text-ink focus:outline-none',
                  startDateErr ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
                )}
              />
            </label>
            {startDateErr && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{startDateErr}</p>}
            {!startDateErr && derivedEndDate && (
              <p className="mt-1 text-[11px] font-semibold text-subtle">
                Return: {shortDate(derivedEndDate)} ({diffDaysIso(startDate, derivedEndDate) + 1}D)
              </p>
            )}
          </div>
          <div className="min-w-0">
            <label htmlFor="plan-days" className="mb-1 block text-xs font-extrabold uppercase tracking-wider text-subtle">
              {t('itinerary:form.daysLabel')}
            </label>
            <input
              id="plan-days"
              type="text"
              inputMode="numeric"
              value={daysInput}
              onChange={(e) => {
                const raw = e.target.value;
                setDaysInput(raw);
                setTouched((p) => ({ ...p, days: true }));
                if (plan && !tripDaysError(raw) && String(raw).trim()) {
                  schedulePackagePricingRefresh({ nextDays: Number(raw) }, 250);
                }
              }}
              aria-invalid={daysErr ? true : undefined}
              placeholder={`1–${TRIP_DAYS_MAX}`}
              className={cx(
                'h-11 w-full rounded-xl border bg-white px-3 text-base sm:text-sm font-semibold text-ink focus:outline-none',
                daysErr ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
              )}
            />
            {daysErr && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{daysErr}</p>}
          </div>
          <div className="min-w-0">
            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-xs font-extrabold uppercase tracking-wider text-subtle">
                <Users className="size-3.5 shrink-0 text-brand" aria-hidden />{t('itinerary:form.travellersLabel')}
              </span>
              <input
                type="number"
                min="1"
                max="20"
                step="1"
                placeholder="1–20"
                value={travellers}
                aria-invalid={travellersErr ? true : undefined}
                onChange={(e) => {
                  const val = e.target.value;
                  setTravellers(val);
                  setTouched((p) => ({ ...p, travellers: true }));
                  const n = Number(val);
                  if (Number.isInteger(n) && n >= 1 && n <= 20) {
                    const next = resizeTravellerAges(travellerAges, n);
                    setTravellerAges(next);
                    if (plan && next.every((a) => !travellerAgeError(a))) {
                      const nums = next.map(Number);
                      schedulePackagePricingRefresh({ nextTravellers: n, nextAges: nums }, 250);
                      refreshChecklist({ travellers: n, travellerAges: nums });
                    }
                  }
                }}
                className={cx(
                  'h-11 w-full rounded-xl border bg-white px-3 text-base sm:text-sm font-semibold text-ink focus:outline-none',
                  travellersErr ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
                )}
              />
            </label>
            {travellersErr && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{travellersErr}</p>}
          </div>
          <div className="min-w-0">
            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-xs font-extrabold uppercase tracking-wider text-subtle">
                <IndianRupee className="size-3.5 shrink-0 text-brand" aria-hidden />{t('itinerary:form.budgetLabel')}
              </span>
              <input
                type="number"
                min={dynamicBudgetBounds.minInr}
                max={dynamicBudgetBounds.maxInr || BUDGET_ABS_MAX_INR}
                step="500"
                placeholder={`Min ₹${dynamicBudgetBounds.minInr.toLocaleString('en-IN')}`}
                value={budgetLimit}
                aria-invalid={budgetErr ? true : undefined}
                onChange={(e) => {
                  const nextLimit = e.target.value;
                  setBudgetLimit(nextLimit);
                  if (plan && !budgetLimitError(nextLimit, dynamicBudgetBounds)) {
                    schedulePackagePricingRefresh({ nextLimit }, 280);
                  }
                }}
                className={cx(
                  'h-11 w-full rounded-xl border bg-white px-3 text-base sm:text-sm font-semibold text-ink focus:outline-none',
                  budgetErr ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
                )}
              />
            </label>
            <p data-testid="dynamic-budget-hint" className="mt-1 text-[11px] font-semibold leading-snug text-subtle">
              Min {money(dynamicBudgetBounds.minInr, 'INR')} · Max {money(dynamicBudgetBounds.maxInr, 'INR')}
            </p>
            {budgetErr && (
              <p role="alert" className="mt-1 text-xs font-semibold text-danger">{budgetErr}</p>
            )}
          </div>
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-extrabold uppercase tracking-wider text-subtle">{t('itinerary:form.styleLabel')}</span>
            <select
              value={style}
              onChange={(e) => {
                const nextVal = e.target.value;
                setStyle(nextVal);
                if (plan) {
                  refreshPackagePricing({ nextStyle: nextVal });
                }
              }}
              className="h-11 w-full rounded-xl border border-line bg-white px-3 text-base sm:text-sm font-semibold text-ink focus:border-brand focus:outline-none"
            >
              <option value="budget">{t('itinerary:form.styles.budget')}</option>
              <option value="balanced">{t('itinerary:form.styles.balanced')}</option>
              <option value="comfort">{t('itinerary:form.styles.comfort')}</option>
              <option value="luxury">{t('itinerary:form.styles.luxury')}</option>
            </select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 flex items-center gap-1 text-xs font-extrabold uppercase tracking-wider text-subtle">
              <BedDouble className="size-3.5 shrink-0 text-brand" aria-hidden />{t('itinerary:form.accommodationLabel', { defaultValue: 'Accommodation' })}
            </span>
            <select
              value={accommodationType}
              onChange={(e) => {
                const nextVal = e.target.value;
                setAccommodationType(nextVal);
                if (plan) {
                  refreshPackagePricing({ nextAccommodation: nextVal });
                  refreshChecklist({ accommodationType: nextVal });
                }
              }}
              className="h-11 w-full rounded-xl border border-line bg-white px-3 text-base sm:text-sm font-semibold text-ink focus:border-brand focus:outline-none"
            >
              <option value="hostel">{t('itinerary:form.accommodations.hostel', { defaultValue: 'Hostel / Backpacker' })}</option>
              <option value="hotel">{t('itinerary:form.accommodations.hotel', { defaultValue: '3-Star / Boutique Hotel' })}</option>
              <option value="homestay">{t('itinerary:form.accommodations.homestay', { defaultValue: 'Homestay / Heritage' })}</option>
              <option value="resort">{t('itinerary:form.accommodations.resort', { defaultValue: 'Resort / Luxury' })}</option>
            </select>
          </label>
        </div>

        {/* Individual Traveller Ages & Group Breakdown (Child <18, Adult 18–59, Senior Citizen 60+) */}
        {activeTravellerCount > 0 && (
          <TravellerAgesField
            inline
            inlineSurface="white"
            inlineLabelSize="xs"
            inlineCols={6}
            className="mt-3"
            count={activeTravellerCount}
            ages={activeAges}
            touched={touched.ages}
            onTouch={(idx) => setTouched((prev) => ({ ...prev, ages: { ...(prev.ages || {}), [idx]: true } }))}
            showAllErrors={submitted}
            idPrefix="traveller-age"
            testId="traveller-ages-section"
            onChange={(nextList) => {
              const resized = resizeTravellerAges(nextList, activeTravellerCount);
              setTravellerAges(resized);
              if (plan && resized.every((a) => !travellerAgeError(a))) {
                const nums = resized.map(Number);
                schedulePackagePricingRefresh({ nextTravellers: activeTravellerCount, nextAges: nums }, 250);
                refreshChecklist({ travellers: activeTravellerCount, travellerAges: nums });
              }
            }}
          />
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-extrabold text-subtle">{t('itinerary:form.interestsLabel')}:</span>
            {INTEREST_KEYS.map((key) => {
              const on = interests.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    const nextInterests = on ? interests.filter((x) => x !== key) : [...interests, key];
                    setInterests(nextInterests);
                    if (plan) refreshPackagePricing({ nextInterests });
                  }}
                  className={cx('min-h-8 rounded-full px-3 py-1.5 sm:py-1 text-xs font-bold transition', on ? 'bg-ink text-white' : 'bg-ivory text-ink ring-1 ring-line hover:ring-brand')}
                >
                  {t(`itinerary:form.interests.${key}`)}
                </button>
              );
            })}
            {waypoints.length < 3 && (
              <button
                type="button"
                onClick={() => setWaypoints((prev) => [...prev, { text: '', loc: null }])}
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-dashed border-brand px-3 py-1.5 sm:py-1 text-xs font-bold text-brand-ink hover:bg-peach/40"
              >
                <Plus className="size-3 shrink-0" aria-hidden />{t('itinerary:form.addStop')}
              </button>
            )}
          </div>
          <Button type="submit" size="lg" loading={loading} disabled={!planFormValid} className="w-full sm:w-auto">
            <Sparkles className="size-4 shrink-0" />{loading ? t('itinerary:form.planning') : t('itinerary:form.planBtn')}
          </Button>
        </div>

        {/* Example Routes + Recent Searches */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 font-extrabold text-subtle">
            <Route className="size-3.5 text-brand" aria-hidden />{t('itinerary:form.exampleCorridors')}
          </span>
          {SUGGESTED_EXAMPLES.map(([f, dest]) => (
            <button
              key={`${f}-${dest}`}
              type="button"
              onClick={() => {
                const dVal = daysInput || '4';
                const tVal = travellers || '2';
                const aVal = liveValidAges ? travellerAges : Array.from({ length: Number(tVal) || 2 }, () => '30');
                setFromText(f);
                setFromLoc(null);
                setToText(dest);
                setToLoc(null);
                if (!daysInput) setDaysInput(dVal);
                if (!travellers) { setTravellers(tVal); setTravellerAges(aVal); }
                runPlan({ fromText: f, toText: dest, daysInput: dVal, travellers: tVal, travellerAges: aVal });
              }}
              className="min-h-8 rounded-full bg-ivory px-3 py-1.5 sm:py-1 font-bold text-ink ring-1 ring-line hover:border-brand hover:text-brand-ink"
            >
              {f} → {dest}
            </button>
          ))}
          {recentRoutes.length > 0 && (
            <>
              <span className="inline-flex items-center gap-1 font-extrabold text-subtle sm:ml-2">
                <History className="size-3.5 shrink-0 text-brand" aria-hidden />{t('itinerary:form.recentRoutes')}
              </span>
              {recentRoutes.slice(0, 4).map((r) => (
                <button
                  key={`${r.from}-${r.to}`}
                  type="button"
                  onClick={() => { setFromText(r.from); setFromLoc(null); setToText(r.to); setToLoc(null); runPlan({ fromText: r.from, toText: r.to }); }}
                  className="min-h-8 rounded-full bg-sand/70 px-3 py-1.5 sm:py-1 font-bold text-ink hover:bg-peach"
                >
                  {r.from} → {r.to}
                </button>
              ))}
            </>
          )}
        </div>
      </form>

      {error && <Notice tone="danger" className="mt-6">{error}</Notice>}
      {pricingError && <Notice tone="warning" className="mt-4">{pricingError}</Notice>}

      {loading && (
        <div className="mt-8 space-y-4">
          <GridSkeleton count={3} />
        </div>
      )}

      {!loading && !plan && (
        <div className="mt-8 space-y-5">
          <Suspense fallback={<div className="h-[340px] animate-pulse rounded-[24px] bg-sand" />}>
            <DynamicRouteMap
              origin={fromLoc || effectiveLiveRoute.origin}
              destination={toLoc || effectiveLiveRoute.destination}
              waypoints={effectiveLiveRoute.waypoints?.length ? effectiveLiveRoute.waypoints : fallbackWaypointLocs}
              route={effectiveLiveRoute.route}
              onPickLocation={handleMapPickLocation}
              onSelectLocation={handleMapSelectLocation}
              onSwapLocations={swapLocations}
              onDetectCurrentLocation={handleDetectCurrentLocation}
              onRetryRoute={() => { lastRouteSigRef.current = ''; setRouteRefreshSeq((n) => n + 1); }}
              routeLoading={effectiveRouteLoading}
              routeError={effectiveRouteError}
              locating={mapLocating}
            />
          </Suspense>
          {!error && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-[24px] border border-line bg-white px-4 py-4 sm:px-5">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-peach text-brand-ink">
                  <Compass className="size-5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-extrabold text-ink">{t('itinerary:heroTitle')}</h2>
                  <p className="mt-0.5 text-xs text-subtle">{t('itinerary:heroSubtitle')}</p>
                </div>
              </div>
              <Button
                className="w-full sm:w-auto shrink-0"
                onClick={() => { setFromText('Indore'); setToText('Manali'); runPlan({ fromText: 'Indore', toText: 'Manali' }); }}
              >
                Indore → Manali
              </Button>
            </div>
          )}
        </div>
      )}

      {!loading && plan && (() => {
        const displayOrigin = fromLoc || effectiveLiveRoute.origin || plan.origin;
        const displayDest = toLoc || effectiveLiveRoute.destination || plan.destination;
        const displayRoute = effectiveLiveRoute.route || plan.route;
        const selectedAltCorridor = selectedRouteIdx > 0 ? displayRoute?.alternatives?.[selectedRouteIdx - 1] : null;
        const activeSummaryRoute = selectedAltCorridor
          ? {
            ...displayRoute,
            distanceKm: selectedAltCorridor.distanceKm,
            durationText: selectedAltCorridor.durationText,
            durationMinutes: selectedAltCorridor.durationMinutes,
            summary: selectedAltCorridor.summary || displayRoute.summary,
          }
          : displayRoute;
        const displayWaypoints = effectiveLiveRoute.waypoints?.length ? effectiveLiveRoute.waypoints : (plan.waypoints || []);
        const mapRouteDiverged = Boolean(
          plan.origin && plan.destination && displayOrigin && displayDest && (
            Math.hypot(Number(plan.origin.lat) - Number(displayOrigin.lat), Number(plan.origin.lng) - Number(displayOrigin.lng)) > 0.01
            || Math.hypot(Number(plan.destination.lat) - Number(displayDest.lat), Number(plan.destination.lng) - Number(displayDest.lng)) > 0.01
          ),
        );

        return (
          <div className="mt-8">
            {/* Status bar for live vs cached vs reference estimate */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-ivory/80 px-3.5 py-2.5 sm:px-4 text-xs font-semibold text-subtle">
              <span className="flex min-w-0 flex-wrap items-center gap-2 text-ink">
                <MapPin className="size-4 shrink-0 text-brand" aria-hidden />
                <strong>{displayOrigin?.name} → {displayDest?.name}</strong>
                {activeSummaryRoute?.distanceKm ? <span>({activeSummaryRoute.distanceKm} km · {activeSummaryRoute.durationText})</span> : null}
                {(mapRouteDiverged || agesDirtySincePlan) && (
                  <button
                    type="button"
                    onClick={() => runPlan({ preserveTab: true })}
                    className="inline-flex min-h-8 items-center gap-1 rounded-full bg-action px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-action-hover"
                  >
                    <RefreshCw className="size-3 shrink-0" aria-hidden />{agesDirtySincePlan ? t('itinerary:extra.syncUpdatedAges') : t('itinerary:extra.syncItineraryFares')}
                  </button>
                )}
              </span>
              {exploreData?.profile?.seasonDetails && (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="rounded-2xl sm:rounded-full bg-peach px-2.5 py-1 sm:py-0.5 font-bold text-brand-ink">
                    {exploreData.profile.seasonDetails.seasonLabel} · {exploreData.profile.seasonDetails.monthsLabel} ({exploreData.profile.seasonDetails.windowDatesLabel})
                  </span>
                </div>
              )}
            </div>

            {/* Conversational AI Roadmap Modifier (Text + Voice) */}
            <PlannerAiModifier
              planState={{
                from: displayOrigin?.name || fromText,
                to: displayDest?.name || toText,
                days: itineraryDays.length || plan.days,
                travellers: activeTravellerCount || plan.travellers || 2,
                travellerAges: liveValidAges || plan.travellerAges || [],
                travellerProfile: budgetSummary?.travellerProfile || plan.travellerProfile || null,
                budget: budgetLimit ? Number(budgetLimit) : null,
                style,
                accommodationType,
                preferredTransport: selectedMode || 'balanced',
                cheapestMode: plan.comparison?.recommendations?.cheapest?.mode || 'train',
                route: activeSummaryRoute,
                itineraryDays,
                exploreAttractions: exploreData?.attractions || [],
                exploreRestaurants: exploreData?.restaurants || [],
              }}
              lastReply={aiReply}
              onChangeLastReply={setAiReply}
              onApplyModification={handleApplyAiModification}
            />

            {/* Roadmap Highlights: Recommended Stays & Local Food */}
            {(exploreData?.stays?.length > 0 || exploreData?.restaurants?.length > 0 || budgetSummary) && (
              <div data-testid="roadmap-highlights-strip" className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="min-w-0 rounded-2xl border border-line bg-white p-4">
                  <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-brand-ink">
                    <IndianRupee className="size-3.5 shrink-0" aria-hidden />Estimated Trip Total
                  </p>
                  <p className="num mt-1.5 text-xl font-extrabold text-ink">
                    {money(budgetSummary?.totalGroupCostInr || 0, 'INR')}
                    <span className="ml-1.5 text-xs font-semibold text-subtle">
                      ({money(budgetSummary?.perPersonCostInr || 0, 'INR')}/person)
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-subtle">
                    {plan.days}D · {budgetSummary?.travellers || plan.travellers} traveller{(budgetSummary?.travellers || plan.travellers) > 1 ? 's' : ''}{budgetSummary?.travellerProfile?.summaryLabel ? ` (${budgetSummary.travellerProfile.summaryLabel})` : ''} · Stay: {accommodationType} ({style})
                  </p>
                  {budgetSummary?.perCategoryBreakdown?.length > 1 && (
                    <p className="mt-0.5 text-[11px] font-bold text-ink">
                      {budgetSummary.perCategoryBreakdown.map((c) => `${c.shortLabel}: ${money(c.avgPerPersonInr, 'INR')}/person`).join(' · ')}
                    </p>
                  )}
                  {budgetSummary?.travellerProfile?.accommodation?.roomsNeeded && (
                    <p className="mt-0.5 text-[11px] font-semibold text-brand-ink">
                      {budgetSummary.travellerProfile.accommodation.roomsNeeded} room{budgetSummary.travellerProfile.accommodation.roomsNeeded > 1 ? 's' : ''}
                      {budgetSummary.travellerProfile.accommodation.childExtraBeds > 0 ? ` + ${budgetSummary.travellerProfile.accommodation.childExtraBeds} child bed` : ''}
                      {' · '}{budgetSummary.travellerProfile.accommodation.guidance}
                    </p>
                  )}
                  {budgetSummary?.stayRecommendation?.mismatchWarning && (
                    <p className="mt-1 text-[11px] font-bold text-warning">
                      {budgetSummary.stayRecommendation.mismatchWarning}
                    </p>
                  )}
                </div>
                <div className="min-w-0 rounded-2xl border border-line bg-white p-4">
                  <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-brand-ink">
                    <BedDouble className="size-3.5 shrink-0" aria-hidden />{t('itinerary:summaryCards.recommendedStays')}
                  </p>
                  <p className="mt-1.5 text-xs font-bold text-ink">
                    {(exploreData?.stays || []).slice(0, 3).map((s) => `${s.name}${s.suitabilityBadge ? ` (${s.suitabilityBadge})` : ''}`).join(' · ') || t('itinerary:summaryCards.stayOptionsReady', { type: t(`itinerary:accommodation.${accommodationType}`, { defaultValue: accommodationType }) })}
                  </p>
                  <button type="button" onClick={() => setTab('explore')} className="mt-1.5 text-[11px] font-extrabold text-brand-ink hover:underline">
                    {t('itinerary:summaryCards.viewStayOptions')}
                  </button>
                </div>
                <div className="min-w-0 rounded-2xl border border-line bg-white p-4 sm:col-span-2 lg:col-span-1">
                  <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#0F766E]">
                    <Utensils className="size-3.5 shrink-0" aria-hidden />{t('itinerary:summaryCards.localFoodEats')}
                  </p>
                  <p className="mt-1.5 text-xs font-bold text-ink">
                    {(exploreData?.restaurants || []).slice(0, 3).map((r) => r.name).join(' · ') || t('itinerary:summaryCards.regionalSpecialties')}
                  </p>
                  <button type="button" onClick={() => setTab('itinerary')} className="mt-1.5 text-[11px] font-extrabold text-[#0F766E] hover:underline">
                    {t('itinerary:summaryCards.seeDailyMealPlan')}
                  </button>
                </div>
              </div>
            )}

            {/* Workspace Tabs */}
            <div role="tablist" aria-label={t('itinerary:pageTitle')} className="mb-6 flex flex-wrap gap-2 border-b border-line pb-3">
              {TAB_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={cx(
                    'inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-extrabold transition',
                    tab === key ? 'bg-ink text-white shadow-soft' : 'bg-white text-ink ring-1 ring-line hover:ring-brand',
                  )}
                >
                  {key === 'checklist' && <ClipboardCheck className="size-4 shrink-0 text-brand" aria-hidden />}
                  <span>{t(`itinerary:tabs.${key}`, { defaultValue: key === 'checklist' ? 'Pre-Departure Checklist' : key })}</span>
                </button>
              ))}
            </div>

            {(tab === 'compare' || tab === 'itinerary') && (
              <Suspense fallback={<div className="mb-6 h-[340px] animate-pulse rounded-[24px] bg-sand" />}>
                <DynamicRouteMap
                  className="mb-6"
                  origin={displayOrigin}
                  destination={displayDest}
                  waypoints={displayWaypoints}
                  route={displayRoute}
                  selectedRouteIdx={selectedRouteIdx}
                  onSelectRoute={handleSelectRoute}
                  attractions={tab === 'itinerary' ? (exploreData?.attractions || []) : []}
                  stays={tab === 'itinerary' ? (exploreData?.stays || []) : []}
                  restaurants={tab === 'itinerary' ? (exploreData?.restaurants || []) : []}
                  itineraryDays={tab === 'itinerary' ? itineraryDays : []}
                  activeDay={tab === 'itinerary' ? activeMapDay : 0}
                  onSelectDay={tab === 'itinerary' ? setActiveMapDay : undefined}
                  onPickLocation={handleMapPickLocation}
                  onSelectLocation={handleMapSelectLocation}
                  onSwapLocations={swapLocations}
                  onDetectCurrentLocation={handleDetectCurrentLocation}
                  onRetryRoute={() => { lastRouteSigRef.current = ''; setRouteRefreshSeq((n) => n + 1); }}
                  routeLoading={effectiveRouteLoading}
                  routeError={effectiveRouteError}
                  locating={mapLocating}
                />
              </Suspense>
            )}

            {tab === 'compare' && (
              <>
                <PricingSection
                  packagePricing={packagePricing}
                  selectedPackageId={selectedPackageId}
                  onSelectPackage={handleSelectPackage}
                  optimization={optimization}
                  onApplyOptimizedDate={handleApplySeasonDates}
                  onApplyPriceSuggestion={handleApplyPriceSuggestion}
                  travellerAges={liveValidAges || []}
                />
                <PlannerComparisonTab
                  comparison={plan.comparison}
                  route={activeSummaryRoute}
                  selectedMode={selectedMode}
                  onSelectMode={handleSelectMode}
                />
              </>
            )}

            {tab === 'itinerary' && (
              <PlannerItineraryTab
                origin={displayOrigin}
                destination={displayDest}
                waypoints={displayWaypoints}
                route={activeSummaryRoute}
                explore={exploreData}
                days={itineraryDays}
                setDays={setItineraryDays}
                itineraryTemplate={plan.itineraryTemplate || null}
                activeMapDay={activeMapDay}
                onSelectMapDay={setActiveMapDay}
                hideMap
                onRegenerateDay={handleRegenerateDay}
                onRegenerateAll={() => { setRegenBusyDay('all'); runPlan().finally(() => setRegenBusyDay(null)); }}
                onSaveItinerary={handleSaveItinerary}
                onShareItinerary={handleShareItinerary}
                saving={saving}
                savedId={savedId}
                regenBusyDay={regenBusyDay}
              />
            )}

            {tab === 'explore' && (
              <PlannerExploreTab
                explore={exploreData}
                isFavourite={isFavouriteDest}
                onToggleFavourite={handleToggleFavourite}
                onFilterCategory={handleFilterExploreCategory}
                categoryFilter={exploreCategory}
              />
            )}

            {tab === 'budget' && (
              <>
                <PricingSection
                  packagePricing={packagePricing}
                  selectedPackageId={selectedPackageId}
                  onSelectPackage={handleSelectPackage}
                  optimization={optimization}
                  onApplyOptimizedDate={handleApplySeasonDates}
                  onApplyPriceSuggestion={handleApplyPriceSuggestion}
                  travellerAges={liveValidAges || []}
                />
                <PlannerBudgetAndAddOnsTab
                  addOns={plan.addOns}
                  selectedAddOnIds={selectedAddOnIds}
                  onToggleAddOn={handleToggleAddOn}
                  budgetSummary={budgetSummary}
                  budgetLimit={budgetLimit}
                  budgetBounds={dynamicBudgetBounds}
                  budgetErr={budgetErr}
                  onChangeBudgetLimit={handleBudgetLimitChange}
                  style={style}
                  onChangeStyle={(val) => {
                    setStyle(val);
                    refreshPackagePricing({ nextStyle: val });
                  }}
                />
              </>
            )}

            {tab === 'checklist' && (
              <PlannerChecklistTab
                checklist={checklistData || plan.preDepartureChecklist}
                checkedState={checklistState}
                onToggleItem={handleToggleChecklistItem}
                onSavePlan={handleSaveItinerary}
                saving={saving}
                savedId={savedId}
              />
            )}
          </div>
        );
      })()}
    </div>
  );
}
