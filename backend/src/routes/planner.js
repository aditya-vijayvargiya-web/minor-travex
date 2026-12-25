const crypto = require('crypto');
const router = require('express').Router();
const { User, SavedItinerary, ItineraryTemplate, TravelActivity } = require('../models');
const { verifyToken, optionalAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, notFoundErr, conflict } = require('../utils/http');
const { rateLimit } = require('../middleware/rateLimit');
const { getProviderStatuses } = require('../services/providers/status');
const { resolveLocation } = require('../services/providers/geocoding');
const { computeRoute } = require('../services/providers/routing');
const { convertCurrency } = require('../services/providers/currencyAndHolidays');
const { getDestinationWeather } = require('../services/discovery/weather');
const { exploreDestination } = require('../services/planner/exploreService');
const { getDestinationSeasonAdvice } = require('../services/planner/seasonAdvisor');
const { compareRouteModes } = require('../services/planner/comparisonService');
const { getDynamicAddOns } = require('../services/planner/addonsService');
const { buildDayList } = require('../services/planner/itineraryService');
const { calculateTripBudget } = require('../services/planner/budgetService');
const { computeRoutePackagePricing } = require('../services/planner/packagePricingService');
const { buildPreDepartureChecklist } = require('../services/planner/checklistService');
const { applyRoadmapModification } = require('../services/planner/modifyService');
const { buildTravellerProfile } = require('../services/planner/travellerProfile');
const { BUDGET_ABS_MAX_INR, computeDynamicBudgetBounds } = require('../services/planner/budgetBounds');
const { addDaysIso, diffDaysIso, validateDateRange } = require('../utils/dateValidation');
const { dedupeIds, dedupeWaypoints } = require('../services/optimizer/dataHygieneService');
const { optimizeTripPlan } = require('../services/optimizer/tripOptimizer');
const { effectiveLang } = require('../utils/locale');
const { msg } = require('../locales/messages');

const plannerLimiter = rateLimit({ windowMs: 60000, max: 60, name: 'planner', store: 'fast' });
const VALID_STYLES = ['budget', 'balanced', 'comfort', 'luxury'];
const VALID_ACCOMMODATIONS = ['hostel', 'hotel', 'homestay', 'resort'];
const VALID_TRANSPORT_MODES = ['auto', 'balanced', 'flight', 'train', 'bus', 'cab', 'self_drive'];

function parseTravellersCount(raw, lang = 'en', fallback = 2) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 20) {
    throw badRequest(msg(lang, 'plannerExtra.travellersRange'));
  }
  return n;
}

function parseDaysStrict(raw, lang = 'en', fallback = 3) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 30) {
    throw badRequest(msg(lang, 'planner.invalidDays', { max: 30 }));
  }
  return n;
}

function parseOptionalBudget(raw, lang = 'en', { requireMin1000 = false } = {}) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > BUDGET_ABS_MAX_INR) {
    throw badRequest(
      !Number.isFinite(n) || n <= 0
        ? msg(lang, 'auth.budgetPositive')
        : msg(lang, 'plannerExtra.budgetCapMax', { max: BUDGET_ABS_MAX_INR.toLocaleString('en-IN') }),
    );
  }
  if (requireMin1000 && n < 1000) {
    throw badRequest(msg(lang, 'plannerExtra.minRealisticStart'));
  }
  return Math.round(n);
}

function assertValidAddOnPayload(list) {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    for (const k of ['priceInr', 'estimatedTotalInr', 'unitPriceInr']) {
      if (item[k] !== undefined && item[k] !== null && item[k] !== '') {
        const val = Number(item[k]);
        if (!Number.isFinite(val) || val < 0) {
          throw badRequest('Invalid negative or non-numeric add-on price detected');
        }
      }
    }
  }
}

function parsePlannerDates(daysRaw, startDateRaw, endDateRaw, { requireFuture = false, lang = 'en' } = {}) {
  const s = String(startDateRaw ?? '').trim();
  const e = String(endDateRaw ?? '').trim();
  const rangeCheck = validateDateRange({ startDate: s, endDate: e, requireFuture, allowSameDay: true, maxDays: 30 });
  if (!rangeCheck.ok) {
    throw badRequest(rangeCheck.message);
  }
  const hasDays = daysRaw !== undefined && daysRaw !== null && String(daysRaw).trim() !== '';
  let nDays = null;
  if (hasDays) {
    nDays = parseDaysStrict(daysRaw, lang);
    if (s && e) {
      const span = diffDaysIso(s, e) + 1;
      if (span !== nDays) {
        throw badRequest(`Trip days (${nDays}) do not match the selected date range (${span} day${span > 1 ? 's' : ''})`);
      }
    }
  } else if (s && e) {
    nDays = rangeCheck.days;
  } else {
    nDays = 3;
  }
  const finalEndDate = e || (s ? addDaysIso(s, nDays - 1) : '');
  return { nDays, startDate: s, endDate: finalEndDate };
}

function parseCoordPair(latRaw, lngRaw, label = 'Location') {
  const hasLat = latRaw !== undefined && latRaw !== null && String(latRaw).trim() !== '';
  const hasLng = lngRaw !== undefined && lngRaw !== null && String(lngRaw).trim() !== '';
  if (!hasLat && !hasLng) return { lat: null, lng: null };
  if (hasLat !== hasLng) throw badRequest(`${label}: provide both latitude and longitude`);
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw badRequest(`${label}: coordinates must be valid (latitude -90 to 90, longitude -180 to 180)`);
  }
  return { lat, lng };
}

function geodesicKmBetween(a, b) {
  if (!a || !b || !Number.isFinite(Number(a.lat)) || !Number.isFinite(Number(a.lng)) || !Number.isFinite(Number(b.lat)) || !Number.isFinite(Number(b.lng))) {
    return 0;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(Number(b.lat) - Number(a.lat));
  const dLng = toRad(Number(b.lng) - Number(a.lng));
  const lat1 = toRad(Number(a.lat));
  const lat2 = toRad(Number(b.lat));
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const straight = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.max(0, Math.round(straight * 1.25));
}

function sanitizeInterests(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))].slice(0, 10);
}

async function recordUserSearch(user, origin, destination) {
  if (!user?._id || !origin?.name || !destination?.name) return;
  try {
    await User.updateOne(
      { _id: user._id },
      {
        $push: {
          recentSearches: {
            $each: [{ fromName: origin.name, toName: destination.name, searchedAt: new Date() }],
            $position: 0,
            $slice: 10,
          },
        },
      },
    );
  } catch {
    // Non-critical preference log failure
  }
}

router.get('/providers', (req, res) => {
  res.json({ success: true, data: getProviderStatuses() });
});

router.get('/season', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const q = String(req.query.q || '').trim();
  if (q.length < 2) {
    throw badRequest(msg(lang, 'planner.missingDestination'));
  }
  const state = String(req.query.state || '').trim();
  const days = parseDaysStrict(req.query.days, lang, 4);
  const advice = await getDestinationSeasonAdvice({
    destination: state ? { name: q, state } : q,
    days,
    lang,
  });
  res.json({ success: true, data: advice });
}));

router.get('/explore', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const q = String(req.query.q || '').trim();
  const { lat, lng, startDate = '', endDate = '', category = 'all', travellers, travellerAges } = req.query;
  if (q.length < 2 && (lat == null || lng == null)) {
    throw badRequest(msg(lang, 'planner.missingDestination'));
  }
  const coords = parseCoordPair(lat, lng, 'Destination');
  const dateCheck = validateDateRange({ startDate, endDate, requireFuture: false, allowSameDay: true, maxDays: 30 });
  if (!dateCheck.ok) throw badRequest(dateCheck.message);
  const nTrav = parseTravellersCount(travellers, lang, 2);
  const travellerProfile = travellerAges
    ? buildTravellerProfile({ travellers: nTrav, travellerAges, lang })
    : null;
  const out = await exploreDestination({
    query: q,
    lat: coords.lat,
    lng: coords.lng,
    startDate: dateCheck.startDate,
    endDate: dateCheck.endDate,
    categoryFilter: category,
    travellerProfile,
    lang,
  });
  if (!out.found) throw notFoundErr(out.reason || msg(lang, 'planner.destinationUnresolved', { destination: q }));
  res.json({ success: true, data: out });
}));

router.post('/compare', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { from, to, waypoints = [], startDate = '', travellers = 2, travellerAges = undefined, preference = 'balanced', sortBy = 'best', filters = {} } = req.body || {};
  if (!from || !to) throw badRequest(msg(lang, 'planner.missingOriginOrDestination'));
  const dateCheck = validateDateRange({ startDate, requireFuture: true, allowSameDay: true, maxDays: 30 });
  if (!dateCheck.ok) throw badRequest(dateCheck.message);
  const rawTrav = parseTravellersCount(travellers, lang, 2);
  const travellerProfile = buildTravellerProfile({ travellers: rawTrav, travellerAges, lang });
  const cleanFilters = {};
  if (filters && typeof filters === 'object') {
    if (filters.directOnly) cleanFilters.directOnly = Boolean(filters.directOnly);
    if (filters.maxCost !== undefined && filters.maxCost !== null && filters.maxCost !== '') {
      const mc = Number(filters.maxCost);
      if (!Number.isFinite(mc) || mc < 0) throw badRequest('Maximum cost filter must be a non-negative number');
      cleanFilters.maxCost = mc;
    }
    if (filters.maxHours !== undefined && filters.maxHours !== null && filters.maxHours !== '') {
      const mh = Number(filters.maxHours);
      if (!Number.isFinite(mh) || mh <= 0 || mh > 240) throw badRequest('Maximum hours filter must be between 1 and 240');
      cleanFilters.maxHours = mh;
    }
  }
  const wpInputs = Array.isArray(waypoints) ? waypoints.slice(0, 4) : [];

  const [origin, destination, ...wps] = await Promise.all([
    resolveLocation(from, { lang }),
    resolveLocation(to, { lang }),
    ...wpInputs.map((w) => resolveLocation(w, { lang })),
  ]);
  if (!origin || !destination) throw badRequest(msg(lang, 'planner.routeLocationsUnresolved'));

  const validWaypoints = wps.filter(Boolean);
  const route = await computeRoute([origin, ...validWaypoints, destination], {
    includeAlternatives: validWaypoints.length === 0,
    lang,
  });
  const [comparison, weather] = await Promise.all([
    compareRouteModes({ origin, destination, route, startDate: dateCheck.startDate, travellers: rawTrav, travellerProfile, preference, sortBy, filters: cleanFilters, lang }),
    getDestinationWeather(destination, { startDate: dateCheck.startDate, lang }),
  ]);

  recordUserSearch(req.user, origin, destination);
  res.json({
    success: true,
    data: { origin, destination, waypoints: validWaypoints, route, comparison, weather, travellerProfile },
  });
}));

router.post('/itinerary', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const {
    from,
    to,
    waypoints = [],
    startDate: rawStartDate = '',
    endDate: rawEndDate = '',
    days: rawDays,
    travellers = 2,
    travellerAges = undefined,
    budget = null,
    style = 'balanced',
    accommodationType = 'hotel',
    preferredTransport = 'balanced',
    interests: rawInterests = [],
    selectedAddOnIds = [],
    checklistState = {},
    regenerateDay = null,
  } = req.body || {};

  if (!from || !to) throw badRequest(msg(lang, 'planner.missingOriginOrDestination'));
  const { nDays, startDate, endDate } = parsePlannerDates(rawDays, rawStartDate, rawEndDate, { requireFuture: true, lang });
  const nTrav = parseTravellersCount(travellers, lang, 2);
  const travellerProfile = buildTravellerProfile({ travellers: nTrav, travellerAges, lang });
  const cleanBudget = parseOptionalBudget(budget, lang, { requireMin1000: true });
  if (style && !VALID_STYLES.includes(style)) {
    throw badRequest(msg(lang, 'plannerExtra.invalidStyle'));
  }
  if (accommodationType && !VALID_ACCOMMODATIONS.includes(accommodationType)) {
    throw badRequest(msg(lang, 'plannerExtra.invalidAccommodation'));
  }
  if (preferredTransport && !VALID_TRANSPORT_MODES.includes(preferredTransport)) {
    throw badRequest('Invalid transport mode preference');
  }
  const interests = sanitizeInterests(rawInterests);

  const wpInputs = Array.isArray(waypoints) ? dedupeWaypoints(waypoints, { originName: typeof from === 'string' ? from : from?.name, destName: typeof to === 'string' ? to : to?.name, maxItems: 4 }).items : [];
  const dedupedAddOnIds = dedupeIds(selectedAddOnIds, 30);
  const dataQualityNotices = [];
  if (Array.isArray(waypoints) && wpInputs.length < waypoints.length) {
    dataQualityNotices.push('Removed duplicate or endpoint-matching waypoint stop(s).');
  }
  if (dedupedAddOnIds.removed > 0) {
    dataQualityNotices.push(`Removed ${dedupedAddOnIds.removed} duplicate add-on selection(s).`);
  }
  const [origin, destination, ...wps] = await Promise.all([
    resolveLocation(from, { lang }),
    resolveLocation(to, { lang }),
    ...wpInputs.map((w) => resolveLocation(w, { lang })),
  ]);

  if (!origin || !destination) throw badRequest(msg(lang, 'planner.routeLocationsUnresolved'));
  if (Math.hypot(Number(origin.lat) - Number(destination.lat), Number(origin.lng) - Number(destination.lng)) < 0.005) {
    throw badRequest(msg(lang, 'plannerExtra.distinctOriginDest'));
  }

  const validWaypoints = wps.filter(Boolean);
  const { catalogCache } = require('../services/cache/catalogCache');
  const normDestKey = destination.name.toLowerCase();
  const normStateKey = String(destination.state || '').toLowerCase();
  const templateKeys = [normDestKey, normStateKey].filter(Boolean);

  // Run route computation, destination exploration, and cached reference loads concurrently.
  const [route, exploreData, itineraryTemplate, activities] = await Promise.all([
    computeRoute([origin, ...validWaypoints, destination], {
      includeAlternatives: validWaypoints.length === 0,
      lang,
    }),
    exploreDestination({
      query: destination.name,
      state: destination.state || '',
      country: destination.country || '',
      countryCode: destination.countryCode || '',
      lat: destination.lat,
      lng: destination.lng,
      startDate,
      endDate,
      days: nDays,
      travellerProfile,
      lang,
    }),
    templateKeys.length
      ? catalogCache.wrap(`planner:tpl:${templateKeys.join('|')}`, () => ItineraryTemplate.findOne({
        normalizedCity: { $in: templateKeys },
      }).lean().catch(() => null), { ttlMs: 180_000 })
      : Promise.resolve(null),
    catalogCache.wrap('planner:activities', () => TravelActivity.find({}).lean().catch(() => []), { ttlMs: 180_000 }),
  ]);

  const [comparison, addOns] = await Promise.all([
    compareRouteModes({
      origin,
      destination,
      route,
      startDate,
      travellers: nTrav,
      travellerProfile,
      preference: style,
      lang,
    }),
    getDynamicAddOns({
      location: destination,
      exploreData,
      days: nDays,
      travellers: nTrav,
      travellerProfile,
      style,
      accommodationType,
      interests,
      startDate,
      endDate,
      lang,
    }),
  ]);

  const hasExplicitMode = ['flight', 'train', 'bus', 'cab', 'self_drive'].includes(preferredTransport);
  const cheapestModeKey = comparison.recommendations?.cheapest?.mode;
  let chosenTransport = (hasExplicitMode ? comparison.modes.find((m) => m.mode === preferredTransport && m.available) : null)
    || comparison.modes.find((m) => m.mode === cheapestModeKey && m.available)
    || comparison.modes.find((m) => m.mode === comparison.recommendations?.bestBalanced?.mode && m.available)
    || comparison.modes.find((m) => m.available)
    || null;

  const chosenAddOns = addOns.items.filter((a) => dedupedAddOnIds.items.includes(a.id));

  const budgetBounds = computeDynamicBudgetBounds({
    origin: origin.name,
    destination: destination.name,
    routeDistanceKm: route.distanceKm || 0,
    days: nDays,
    travellers: nTrav,
    travellerAges: travellerProfile.ages,
    transportMode: hasExplicitMode ? preferredTransport : 'auto',
    accommodationType,
    style,
    interests,
    destDailyRates: exploreData.profile?.estimatedDailyBudgetInr,
    comparisonModes: comparison.modes,
  });

  if (cleanBudget !== null && (cleanBudget < budgetBounds.minInr || cleanBudget > budgetBounds.maxInr)) {
    if (cleanBudget < budgetBounds.minInr) {
      throw badRequest(msg(lang, 'plannerExtra.minRealisticBounds', { reason: budgetBounds.reason, amount: budgetBounds.minInr.toLocaleString('en-IN') }));
    }
    throw badRequest(msg(lang, 'plannerExtra.maxRealisticBounds', { reason: budgetBounds.reason, amount: budgetBounds.maxInr.toLocaleString('en-IN') }));
  }

  const packagePricing = await computeRoutePackagePricing({
    origin,
    destination,
    route,
    comparison,
    exploreData,
    startDate,
    days: nDays,
    travellers: nTrav,
    travellerAges: travellerProfile.ages,
    travellerProfile,
    style,
    accommodationType,
    interests,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    lang,
  });

  if (!hasExplicitMode && packagePricing.selectedPackage?.transportMode) {
    const pkgTransport = comparison.modes.find((m) => m.mode === packagePricing.selectedPackage.transportMode && m.available);
    if (pkgTransport) chosenTransport = pkgTransport;
  }

  const itineraryDays = buildDayList({
    origin,
    destination,
    waypoints: validWaypoints,
    route,
    exploreData,
    days: nDays,
    travellers: nTrav,
    travellerProfile,
    style,
    interests,
    startDate,
    regenerateDay,
    itineraryTemplate,
    activities,
    lang,
  });

  const budgetSummary = calculateTripBudget({
    routeDistanceKm: route.distanceKm,
    days: nDays,
    travellers: nTrav,
    travellerProfile,
    style,
    accommodationType,
    transportModeData: chosenTransport,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    dailyRates: exploreData.profile?.estimatedDailyBudgetInr,
    startDate,
    exploreData,
    countryCode: destination.countryCode || 'IN',
    interests,
    lang,
  });

  const preDepartureChecklist = buildPreDepartureChecklist({
    origin,
    destination,
    days: nDays,
    travellers: nTrav,
    travellerProfile,
    startDate,
    selectedTransportMode: chosenTransport?.mode || '',
    accommodationType,
    terrainTags: exploreData.profile?.terrainTags || [],
    route,
    weather: exploreData.weather,
    savedState: checklistState,
    lang,
  });

  const optimization = optimizeTripPlan({
    routeDistanceKm: route.distanceKm,
    days: nDays,
    travellers: nTrav,
    travellerProfile,
    style,
    accommodationType,
    transportModeData: chosenTransport,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    dailyRates: exploreData.profile?.estimatedDailyBudgetInr,
    startDate,
    exploreData,
    countryCode: destination.countryCode || 'IN',
    interests,
    packagePricing,
    budgetSummary,
    dataQualityNotices,
    autoApplied: dataQualityNotices.length ? ['Input lists and waypoints automatically cleaned and deduplicated'] : [],
    lang,
  });

  recordUserSearch(req.user, origin, destination);

  res.json({
    success: true,
    data: {
      origin,
      destination,
      waypoints: validWaypoints,
      days: nDays,
      travellers: nTrav,
      travellerAges: travellerProfile.ages,
      travellerProfile,
      startDate,
      endDate,
      style,
      accommodationType,
      route,
      explore: exploreData,
      comparison,
      selectedTransportMode: chosenTransport?.mode || null,
      packagePricing,
      addOns,
      itineraryDays,
      itineraryTemplate: itineraryTemplate
        ? {
          templateId: itineraryTemplate.templateId,
          destinationCity: itineraryTemplate.destinationCity,
          suggestedDays: itineraryTemplate.suggestedDays,
          interestTags: itineraryTemplate.interestTags || [],
          dayPlanTemplate: itineraryTemplate.dayPlanTemplate,
          validationNote: itineraryTemplate.validationNote,
          isConfirmedSchedule: false,
          dataSource: itineraryTemplate.dataSource || 'starter_curated',
          verificationStatus: itineraryTemplate.verificationStatus || 'illustrative_template',
        }
        : null,
      budgetSummary,
      budgetBounds,
      preDepartureChecklist,
      optimization,
      providers: getProviderStatuses(),
    },
  });
}));

router.post('/checklist', plannerLimiter, optionalAuth, (req, res) => {
  const lang = effectiveLang(req);
  const b = req.body || {};
  const { nDays, startDate } = parsePlannerDates(b.days, b.startDate, '', { requireFuture: false, lang });
  const nTrav = parseTravellersCount(b.travellers, lang, 2);
  const checklist = buildPreDepartureChecklist({
    origin: b.origin || null,
    destination: b.destination || null,
    days: nDays,
    travellers: nTrav,
    travellerAges: b.travellerAges,
    startDate,
    selectedTransportMode: b.selectedTransportMode || '',
    accommodationType: VALID_ACCOMMODATIONS.includes(b.accommodationType) ? b.accommodationType : 'hotel',
    terrainTags: Array.isArray(b.terrainTags) ? b.terrainTags : [],
    route: b.route || null,
    weather: b.weather || null,
    savedState: b.savedState && typeof b.savedState === 'object' ? b.savedState : {},
    lang,
  });
  res.json({ success: true, data: checklist });
});

router.post('/modify', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { instruction, state = {} } = req.body || {};
  if (!instruction || String(instruction).trim().length < 2) {
    throw badRequest(msg(lang, 'plannerExtra.modifyInstructionRequired'));
  }
  const result = await applyRoadmapModification({ instruction, state, lang });
  res.json({ success: true, data: result });
}));

router.get('/addons', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const destinationName = String(req.query.destination || '').trim();
  if (destinationName.length < 2) throw badRequest(msg(lang, 'planner.missingDestination'));
  const { nDays: days, startDate, endDate } = parsePlannerDates(req.query.days, req.query.startDate, req.query.endDate, { requireFuture: false, lang });
  const travellers = parseTravellersCount(req.query.travellers, lang, 2);
  const travellerAges = req.query.travellerAges;
  const travellerProfile = buildTravellerProfile({ travellers, travellerAges, lang });
  const style = String(req.query.style || 'balanced').trim();
  if (!VALID_STYLES.includes(style)) throw badRequest(msg(lang, 'plannerExtra.invalidStyle'));
  const accommodationType = String(req.query.accommodationType || '').trim();
  if (accommodationType && !VALID_ACCOMMODATIONS.includes(accommodationType)) throw badRequest(msg(lang, 'plannerExtra.invalidAccommodation'));
  const interests = sanitizeInterests(String(req.query.interests || '').split(','));

  const exploreData = await exploreDestination({ query: destinationName, travellerProfile, startDate, endDate, days, lang });
  if (!exploreData.found) throw notFoundErr(exploreData.reason || msg(lang, 'planner.destinationUnresolved', { destination: destinationName }));
  const out = await getDynamicAddOns({
    location: exploreData.location,
    exploreData,
    days,
    travellers,
    travellerProfile,
    style,
    accommodationType,
    interests,
    startDate,
    endDate,
    lang,
  });
  res.json({ success: true, data: out });
}));

router.post('/budget', optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const {
    origin = null,
    destination = null,
    routeDistanceKm = 0,
    days: rawDays = 3,
    travellers: rawTrav = 2,
    travellerAges = undefined,
    style = 'balanced',
    accommodationType = '',
    transportModeData = null,
    preferredTransport = '',
    selectedAddOns = [],
    selectedAddOnIds = [],
    totalBudgetLimitInr = null,
    startDate: rawStartDate = '',
    endDate: rawEndDate = '',
    interests: rawInterests = [],
  } = req.body || {};

  // Reject any tampered negative/non-numeric client add-on prices outright; never trust client prices.
  assertValidAddOnPayload(selectedAddOns);

  const cleanDist = routeDistanceKm === '' || routeDistanceKm == null ? 0 : Number(routeDistanceKm);
  if (!Number.isFinite(cleanDist) || cleanDist < 0 || cleanDist > 20000) {
    throw badRequest('Route distance must be a valid non-negative number');
  }
  const { nDays, startDate, endDate } = parsePlannerDates(rawDays, rawStartDate, rawEndDate, { requireFuture: false, lang });
  const nTrav = parseTravellersCount(rawTrav, lang, 2);
  const travellerProfile = buildTravellerProfile({ travellers: nTrav, travellerAges, lang });
  if (!VALID_STYLES.includes(style)) throw badRequest(msg(lang, 'plannerExtra.invalidStyle'));
  if (accommodationType && !VALID_ACCOMMODATIONS.includes(accommodationType)) throw badRequest(msg(lang, 'plannerExtra.invalidAccommodation'));
  const cleanBudget = parseOptionalBudget(totalBudgetLimitInr, lang);
  const interests = sanitizeInterests(rawInterests);

  const requestedMode = String(preferredTransport || transportModeData?.mode || 'auto').trim().toLowerCase();
  if (!VALID_TRANSPORT_MODES.includes(requestedMode)) {
    throw badRequest('Invalid transport mode');
  }

  // Recompute transport mode fares server-side (zero reliance on client-supplied fares)
  let effOrigin = null;
  let effDest = null;
  let effExplore = null;
  let authoritativeAddOns = [];
  if (destination && (typeof destination === 'string' || destination.name)) {
    const destName = typeof destination === 'string' ? destination : destination.name;
    const origName = typeof origin === 'string' ? origin : (origin?.name || '');
    const [resolvedOrig, resolvedDest] = await Promise.all([
      origName ? resolveLocation(origName, { lang }) : Promise.resolve(null),
      resolveLocation(destName, { lang }),
    ]);
    effOrigin = resolvedOrig;
    effDest = resolvedDest;
    if (effDest) {
      effExplore = await exploreDestination({
        query: effDest.name,
        state: effDest.state || '',
        country: effDest.country || '',
        countryCode: effDest.countryCode || '',
        lat: effDest.lat,
        lng: effDest.lng,
        startDate,
        endDate,
        days: nDays,
        travellerProfile,
        lang,
      }).catch(() => null);
      const requestedIds = [
        ...(Array.isArray(selectedAddOnIds) ? selectedAddOnIds : []),
        ...(Array.isArray(selectedAddOns) ? selectedAddOns.map((a) => a?.id).filter(Boolean) : []),
      ];
      if (requestedIds.length && effExplore?.found) {
        const srvAddOns = await getDynamicAddOns({
          location: effDest,
          exploreData: effExplore,
          days: nDays,
          travellers: nTrav,
          travellerProfile,
          style,
          accommodationType,
          interests,
          startDate,
          endDate,
          lang,
        }).catch(() => ({ items: [] }));
        authoritativeAddOns = (srvAddOns.items || []).filter((a) => requestedIds.includes(a.id));
      }
    }
  }

  const effDistKm = cleanDist > 0 ? cleanDist : (effOrigin && effDest ? geodesicKmBetween(effOrigin, effDest) : 0);
  let serverTransportMode = null;
  let serverComparisonModes = null;
  if (effDistKm > 15 || (effOrigin && effDest)) {
    const cmp = await compareRouteModes({
      origin: effOrigin || { name: 'Origin' },
      destination: effDest || { name: 'Destination' },
      route: { distanceKm: Math.max(20, effDistKm), straightLineKm: Math.max(15, Math.round(effDistKm / 1.25)) },
      startDate,
      travellers: nTrav,
      travellerProfile,
      preference: style,
      allowLiveApis: false,
      lang,
    });
    serverComparisonModes = cmp.modes;
    serverTransportMode = (requestedMode !== 'auto' && requestedMode !== 'balanced'
      ? cmp.modes.find((m) => m.mode === requestedMode && m.available)
      : null)
      || cmp.modes.find((m) => m.mode === cmp.recommendations?.cheapest?.mode && m.available)
      || cmp.modes.find((m) => m.available)
      || null;
  }

  const summary = calculateTripBudget({
    routeDistanceKm: effDistKm,
    days: nDays,
    travellers: nTrav,
    travellerProfile,
    style,
    accommodationType,
    transportModeData: serverTransportMode,
    selectedAddOns: authoritativeAddOns,
    totalBudgetLimitInr: cleanBudget,
    dailyRates: effExplore?.profile?.estimatedDailyBudgetInr,
    startDate,
    exploreData: effExplore,
    countryCode: effDest?.countryCode || 'IN',
    interests,
    lang,
  });
  const budgetBounds = computeDynamicBudgetBounds({
    origin: effOrigin?.name || '',
    destination: effDest?.name || '',
    routeDistanceKm: effDistKm,
    days: nDays,
    travellers: nTrav,
    travellerAges: travellerProfile.ages,
    transportMode: requestedMode === 'balanced' ? 'auto' : requestedMode,
    accommodationType: accommodationType || 'hotel',
    style,
    interests,
    destDailyRates: effExplore?.profile?.estimatedDailyBudgetInr,
    comparisonModes: serverComparisonModes,
  });
  res.json({ success: true, data: { ...summary, budgetBounds } });
}));

router.post('/package-pricing', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const {
    origin = null,
    destination = null,
    addOns = null,
    startDate: rawStartDate = '',
    endDate: rawEndDate = '',
    days = 4,
    travellers = 2,
    travellerAges = undefined,
    style = 'balanced',
    accommodationType = 'hotel',
    interests: rawInterests = [],
    selectedAddOnIds = [],
    budget = null,
    preferredTransport = 'auto',
  } = req.body || {};

  // Never trust client-supplied add-on prices, route distances, or daily rate tables.
  assertValidAddOnPayload(addOns?.items);
  if (!origin?.name || !destination?.name) {
    throw badRequest(msg(lang, 'planner.missingOriginOrDestination'));
  }

  const { nDays, startDate, endDate } = parsePlannerDates(days, rawStartDate, rawEndDate, { requireFuture: true, lang });
  const rawTrav = parseTravellersCount(travellers, lang, 2);
  const travellerProfile = buildTravellerProfile({ travellers: rawTrav, travellerAges, lang });
  if (!VALID_STYLES.includes(style)) throw badRequest(msg(lang, 'plannerExtra.invalidStyle'));
  if (accommodationType && !VALID_ACCOMMODATIONS.includes(accommodationType)) throw badRequest(msg(lang, 'plannerExtra.invalidAccommodation'));
  if (preferredTransport && !VALID_TRANSPORT_MODES.includes(preferredTransport)) throw badRequest('Invalid transport mode preference');
  const cleanBudget = parseOptionalBudget(budget, lang);
  const interests = sanitizeInterests(rawInterests);

  const [resolvedOrigin, resolvedDest] = await Promise.all([
    resolveLocation(origin.name, { lang }),
    resolveLocation(destination.name, { lang }),
  ]);
  if (!resolvedOrigin || !resolvedDest) {
    throw badRequest(msg(lang, 'planner.routeLocationsUnresolved'));
  }

  const effRoute = await computeRoute([resolvedOrigin, resolvedDest], { includeAlternatives: false, lang });
  const [effExplore, effComparison] = await Promise.all([
    exploreDestination({
      query: resolvedDest.name,
      state: resolvedDest.state || '',
      country: resolvedDest.country || '',
      countryCode: resolvedDest.countryCode || '',
      lat: resolvedDest.lat,
      lng: resolvedDest.lng,
      startDate,
      endDate,
      days: nDays,
      travellerProfile,
      lang,
    }),
    compareRouteModes({
      origin: resolvedOrigin,
      destination: resolvedDest,
      route: effRoute,
      startDate,
      travellers: rawTrav,
      travellerProfile,
      preference: style,
      lang,
    }),
  ]);

  let chosenAddOns = [];
  const requestedAddOnIds = dedupeIds(selectedAddOnIds, 30).items;
  if (requestedAddOnIds.length) {
    const serverAddOns = await getDynamicAddOns({
      location: resolvedDest,
      exploreData: effExplore,
      days: nDays,
      travellers: rawTrav,
      travellerProfile,
      style,
      accommodationType,
      interests,
      startDate,
      endDate,
      lang,
    });
    chosenAddOns = (serverAddOns.items || []).filter((a) => requestedAddOnIds.includes(a.id));
  }

  const packagePricing = await computeRoutePackagePricing({
    origin: resolvedOrigin,
    destination: resolvedDest,
    route: effRoute,
    comparison: effComparison,
    exploreData: effExplore,
    startDate,
    days: nDays,
    travellers: rawTrav,
    travellerAges: travellerProfile.ages,
    travellerProfile,
    style,
    accommodationType,
    interests,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    lang,
  });

  const hasExplicit = ['flight', 'train', 'bus', 'cab', 'self_drive'].includes(preferredTransport);
  const targetModeKey = (hasExplicit && effComparison.modes.find((m) => m.mode === preferredTransport && m.available)?.mode)
    || packagePricing.selectedPackage?.transportMode
    || effComparison.recommendations?.cheapest?.mode
    || effComparison.modes.find((m) => m.available)?.mode
    || null;
  const modeObj = effComparison.modes.find((m) => m.mode === targetModeKey && m.available) || null;

  const budgetSummary = calculateTripBudget({
    routeDistanceKm: effRoute.distanceKm || 0,
    days: nDays,
    travellers: rawTrav,
    travellerProfile,
    style,
    accommodationType,
    transportModeData: modeObj,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    dailyRates: effExplore?.profile?.estimatedDailyBudgetInr,
    startDate,
    exploreData: effExplore,
    countryCode: resolvedDest.countryCode || 'IN',
    interests,
    lang,
  });

  const optimization = optimizeTripPlan({
    routeDistanceKm: effRoute.distanceKm || 0,
    days: nDays,
    travellers: rawTrav,
    travellerProfile,
    style,
    accommodationType,
    transportModeData: modeObj,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    dailyRates: effExplore?.profile?.estimatedDailyBudgetInr,
    startDate,
    exploreData: effExplore,
    countryCode: resolvedDest.countryCode || 'IN',
    interests,
    packagePricing,
    budgetSummary,
    lang,
  });

  res.json({
    success: true,
    data: {
      comparison: effComparison,
      packagePricing,
      budgetSummary,
      selectedTransportMode: modeObj?.mode || '',
      datePricing: budgetSummary.datePricing,
      optimization,
    },
  });
}));

router.post('/optimize', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const {
    origin = null,
    destination = null,
    from = '',
    to = '',
    startDate: rawStartDate = '',
    endDate: rawEndDate = '',
    days = 4,
    travellers = 2,
    travellerAges = undefined,
    style = 'balanced',
    accommodationType = 'hotel',
    interests: rawInterests = [],
    selectedAddOnIds = [],
    budget = null,
    preferredTransport = 'auto',
  } = req.body || {};

  const fromName = typeof origin === 'string' ? origin : (origin?.name || from);
  const toName = typeof destination === 'string' ? destination : (destination?.name || to);
  if (!fromName || !toName) throw badRequest(msg(lang, 'planner.missingOriginOrDestination'));
  const { nDays, startDate, endDate } = parsePlannerDates(days, rawStartDate, rawEndDate, { requireFuture: false, lang });
  const rawTrav = parseTravellersCount(travellers, lang, 2);
  const travellerProfile = buildTravellerProfile({ travellers: rawTrav, travellerAges, lang });
  if (!VALID_STYLES.includes(style)) throw badRequest(msg(lang, 'plannerExtra.invalidStyle'));
  if (accommodationType && !VALID_ACCOMMODATIONS.includes(accommodationType)) throw badRequest(msg(lang, 'plannerExtra.invalidAccommodation'));
  if (preferredTransport && !VALID_TRANSPORT_MODES.includes(preferredTransport)) throw badRequest('Invalid transport mode preference');
  const cleanBudget = parseOptionalBudget(budget, lang);
  const interests = sanitizeInterests(rawInterests);

  const [resolvedOrigin, resolvedDest] = await Promise.all([
    resolveLocation(fromName, { lang }),
    resolveLocation(toName, { lang }),
  ]);
  if (!resolvedOrigin || !resolvedDest) throw badRequest(msg(lang, 'planner.routeLocationsUnresolved'));

  const effRoute = await computeRoute([resolvedOrigin, resolvedDest], { includeAlternatives: false, lang });
  const [effExplore, effComparison] = await Promise.all([
    exploreDestination({
      query: resolvedDest.name,
      state: resolvedDest.state || '',
      country: resolvedDest.country || '',
      countryCode: resolvedDest.countryCode || '',
      lat: resolvedDest.lat,
      lng: resolvedDest.lng,
      startDate,
      endDate,
      days: nDays,
      travellerProfile,
      lang,
    }),
    compareRouteModes({
      origin: resolvedOrigin,
      destination: resolvedDest,
      route: effRoute,
      startDate,
      travellers: rawTrav,
      travellerProfile,
      preference: style,
      allowLiveApis: false,
      lang,
    }),
  ]);

  const dedupedIds = dedupeIds(selectedAddOnIds, 30).items;
  let chosenAddOns = [];
  if (dedupedIds.length) {
    const serverAddOns = await getDynamicAddOns({
      location: resolvedDest,
      exploreData: effExplore,
      days: nDays,
      travellers: rawTrav,
      travellerProfile,
      style,
      accommodationType,
      interests,
      startDate,
      endDate,
      lang,
    });
    chosenAddOns = (serverAddOns.items || []).filter((a) => dedupedIds.includes(a.id));
  }

  const packagePricing = await computeRoutePackagePricing({
    origin: resolvedOrigin,
    destination: resolvedDest,
    route: effRoute,
    comparison: effComparison,
    exploreData: effExplore,
    startDate,
    days: nDays,
    travellers: rawTrav,
    travellerAges: travellerProfile.ages,
    travellerProfile,
    style,
    accommodationType,
    interests,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    lang,
  });

  const hasExplicit = ['flight', 'train', 'bus', 'cab', 'self_drive'].includes(preferredTransport);
  const modeObj = (hasExplicit && effComparison.modes.find((m) => m.mode === preferredTransport && m.available))
    || effComparison.modes.find((m) => m.mode === packagePricing.selectedPackage?.transportMode && m.available)
    || effComparison.modes.find((m) => m.mode === effComparison.recommendations?.cheapest?.mode && m.available)
    || effComparison.modes.find((m) => m.available)
    || null;

  const budgetSummary = calculateTripBudget({
    routeDistanceKm: effRoute.distanceKm || 0,
    days: nDays,
    travellers: rawTrav,
    travellerProfile,
    style,
    accommodationType,
    transportModeData: modeObj,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    dailyRates: effExplore?.profile?.estimatedDailyBudgetInr,
    startDate,
    exploreData: effExplore,
    countryCode: resolvedDest.countryCode || 'IN',
    interests,
    lang,
  });

  const optimization = optimizeTripPlan({
    routeDistanceKm: effRoute.distanceKm || 0,
    days: nDays,
    travellers: rawTrav,
    travellerProfile,
    style,
    accommodationType,
    transportModeData: modeObj,
    selectedAddOns: chosenAddOns,
    totalBudgetLimitInr: cleanBudget,
    dailyRates: effExplore?.profile?.estimatedDailyBudgetInr,
    startDate,
    exploreData: effExplore,
    countryCode: resolvedDest.countryCode || 'IN',
    interests,
    packagePricing,
    budgetSummary,
    lang,
  });

  res.json({ success: true, data: { optimization, packagePricing, budgetSummary } });
}));

router.get('/currency', plannerLimiter, asyncHandler(async (req, res) => {
  const rawAmt = req.query.amount !== undefined ? String(req.query.amount).trim() : '1000';
  const amount = rawAmt === '' ? NaN : Number(rawAmt);
  if (!Number.isFinite(amount) || amount < 0) {
    throw badRequest('Currency conversion amount must be a non-negative number');
  }
  const from = String(req.query.from || 'INR').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  const to = String(req.query.to || 'USD').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  if (from.length !== 3 || to.length !== 3) {
    throw badRequest('Currency codes must be valid 3-letter ISO codes');
  }
  const out = await convertCurrency(amount, from, to);
  res.json({ success: true, data: out });
}));

// Authenticated user's saved itineraries, favourite destinations, and recent searches
router.get('/saved', verifyToken, asyncHandler(async (req, res) => {
  const [itineraries, user] = await Promise.all([
    SavedItinerary.find({ user: req.user._id }).sort({ updatedAt: -1 }).limit(40).lean(),
    User.findById(req.user._id).select('+favouriteDestinations +recentSearches').lean(),
  ]);
  res.json({
    success: true,
    data: {
      itineraries,
      favouriteDestinations: user?.favouriteDestinations || [],
      recentSearches: user?.recentSearches || [],
    },
  });
}));

async function recomputeItineraryBudgetServerSide({
  origin,
  destination,
  days,
  travellers,
  travellerProfile,
  style,
  accommodationType,
  preferredTransport,
  interests,
  startDate,
  totalBudgetInr,
  routeDistanceKm,
  lang,
}) {
  const distKm = Math.max(0, Number(routeDistanceKm) || geodesicKmBetween(origin, destination));
  let modeObj = null;
  if (distKm > 15) {
    const cmp = await compareRouteModes({
      origin,
      destination,
      route: { distanceKm: distKm, straightLineKm: Math.max(10, Math.round(distKm / 1.25)) },
      startDate,
      travellers,
      travellerProfile,
      preference: style,
      allowLiveApis: false,
      lang,
    });
    const pref = String(preferredTransport || 'auto').toLowerCase();
    modeObj = (['flight', 'train', 'bus', 'cab', 'self_drive'].includes(pref)
      ? cmp.modes.find((m) => m.mode === pref && m.available)
      : null)
      || cmp.modes.find((m) => m.mode === cmp.recommendations?.cheapest?.mode && m.available)
      || cmp.modes.find((m) => m.available)
      || null;
  }
  return calculateTripBudget({
    routeDistanceKm: distKm,
    days,
    travellers,
    travellerProfile,
    style,
    accommodationType,
    transportModeData: modeObj,
    selectedAddOns: [],
    totalBudgetLimitInr: totalBudgetInr,
    startDate,
    countryCode: destination?.countryCode || 'IN',
    interests,
    lang,
  });
}

router.post('/itineraries', verifyToken, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const body = req.body || {};
  if (!body.origin?.name || !body.destination?.name) {
    throw badRequest(msg(lang, 'plannerExtra.originDestSaveRequired'));
  }
  assertValidAddOnPayload(body.selectedAddOns);
  const existingCount = await SavedItinerary.countDocuments({ user: req.user._id });
  if (existingCount >= 50) throw conflict(msg(lang, 'plannerExtra.maxItineraries'));

  const { nDays: days, startDate, endDate } = parsePlannerDates(body.days, body.startDate, body.endDate, { requireFuture: false, lang });
  const travellers = parseTravellersCount(body.travellers, lang, 2);
  const travellerProfile = buildTravellerProfile({ travellers, travellerAges: body.travellerAges, lang });
  const totalBudgetInr = parseOptionalBudget(body.totalBudgetInr, lang);
  const travelStyle = body.travelStyle ? String(body.travelStyle) : 'balanced';
  if (!VALID_STYLES.includes(travelStyle)) throw badRequest(msg(lang, 'plannerExtra.invalidStyle'));
  const accommodationType = body.accommodationType ? String(body.accommodationType) : 'hotel';
  if (!VALID_ACCOMMODATIONS.includes(accommodationType)) throw badRequest(msg(lang, 'plannerExtra.invalidAccommodation'));
  const preferredTransport = VALID_TRANSPORT_MODES.includes(body.preferredTransport) ? body.preferredTransport : 'balanced';
  const interests = sanitizeInterests(body.interests);
  const title = String(body.title || `${body.origin.name} → ${body.destination.name} (${days}D)`).trim().slice(0, 160);

  const safeDistKm = Number.isFinite(Number(body.routeSummary?.distanceKm)) && Number(body.routeSummary.distanceKm) >= 0
    ? Math.min(20000, Number(body.routeSummary.distanceKm))
    : geodesicKmBetween(body.origin, body.destination);

  // Recompute budget summary server-side — never persist tampered client totals.
  const serverBudgetSummary = await recomputeItineraryBudgetServerSide({
    origin: body.origin,
    destination: body.destination,
    days,
    travellers,
    travellerProfile,
    style: travelStyle,
    accommodationType,
    preferredTransport,
    interests,
    startDate,
    totalBudgetInr,
    routeDistanceKm: safeDistKm,
    lang,
  });

  const safeAddOns = Array.isArray(body.selectedAddOns)
    ? body.selectedAddOns.slice(0, 25).filter((a) => a && a.id && a.name).map((a) => ({
      id: String(a.id).slice(0, 80),
      name: String(a.name).slice(0, 160),
      category: String(a.category || 'activities').slice(0, 40),
      priceInr: Math.max(0, Number(a.priceInr ?? a.estimatedTotalInr) || 0),
      pricingType: 'estimate',
      provider: String(a.provider || '').slice(0, 100),
      bookingUrl: String(a.bookingUrl || '').slice(0, 500),
    }))
    : [];

  const doc = await SavedItinerary.create({
    user: req.user._id,
    title,
    origin: body.origin,
    destination: body.destination,
    waypoints: Array.isArray(body.waypoints) ? body.waypoints.slice(0, 4) : [],
    startDate,
    endDate,
    days,
    travellers,
    travellerAges: travellerProfile.ages,
    travellerProfile,
    totalBudgetInr,
    travelStyle,
    preferredTransport,
    accommodationType,
    interests,
    routeSummary: {
      distanceKm: safeDistKm,
      roadDurationText: String(body.routeSummary?.roadDurationText || '').slice(0, 80),
      source: String(body.routeSummary?.source || '').slice(0, 40),
    },
    itineraryDays: Array.isArray(body.itineraryDays) ? body.itineraryDays.slice(0, 30) : [],
    selectedAddOns: safeAddOns,
    budgetSummary: serverBudgetSummary,
    checklistState: body.checklistState && typeof body.checklistState === 'object' ? body.checklistState : {},
    notes: String(body.notes || '').slice(0, 1000),
  });
  res.status(201).json({ success: true, data: doc });
}));

router.put('/itineraries/:id', verifyToken, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const doc = await SavedItinerary.findOne({ _id: req.params.id, user: req.user._id });
  if (!doc) throw notFoundErr(msg(lang, 'plannerExtra.itineraryNotFound'));
  const body = req.body || {};
  assertValidAddOnPayload(body.selectedAddOns);
  if (body.title !== undefined) doc.title = String(body.title).trim().slice(0, 160) || doc.title;
  if (Array.isArray(body.itineraryDays)) doc.itineraryDays = body.itineraryDays.slice(0, 30);
  if (Array.isArray(body.selectedAddOns)) {
    doc.selectedAddOns = body.selectedAddOns.slice(0, 25).filter((a) => a && a.id && a.name).map((a) => ({
      id: String(a.id).slice(0, 80),
      name: String(a.name).slice(0, 160),
      category: String(a.category || 'activities').slice(0, 40),
      priceInr: Math.max(0, Number(a.priceInr ?? a.estimatedTotalInr) || 0),
      pricingType: 'estimate',
      provider: String(a.provider || '').slice(0, 100),
      bookingUrl: String(a.bookingUrl || '').slice(0, 500),
    }));
  }
  if (body.startDate !== undefined || body.endDate !== undefined || body.days !== undefined) {
    const { nDays, startDate, endDate } = parsePlannerDates(
      body.days !== undefined ? body.days : doc.days,
      body.startDate !== undefined ? body.startDate : doc.startDate,
      body.endDate !== undefined ? body.endDate : doc.endDate,
      { requireFuture: false, lang },
    );
    doc.days = nDays;
    doc.startDate = startDate;
    doc.endDate = endDate;
  }
  if (body.checklistState && typeof body.checklistState === 'object') doc.checklistState = body.checklistState;
  if (body.accommodationType !== undefined) {
    const accomm = String(body.accommodationType || 'hotel');
    if (!VALID_ACCOMMODATIONS.includes(accomm)) throw badRequest(msg(lang, 'plannerExtra.invalidAccommodation'));
    doc.accommodationType = accomm;
  }
  if (body.travelStyle !== undefined) {
    const st = String(body.travelStyle || 'balanced');
    if (!VALID_STYLES.includes(st)) throw badRequest(msg(lang, 'plannerExtra.invalidStyle'));
    doc.travelStyle = st;
  }
  if (body.travellerAges !== undefined || body.travellers !== undefined) {
    const travCount = parseTravellersCount(body.travellers !== undefined ? body.travellers : doc.travellers, lang, doc.travellers || 2);
    const tp = buildTravellerProfile({ travellers: travCount, travellerAges: body.travellerAges !== undefined ? body.travellerAges : doc.travellerAges, lang });
    doc.travellers = tp.total;
    doc.travellerAges = tp.ages;
    doc.travellerProfile = tp;
  }
  if (body.notes !== undefined) doc.notes = String(body.notes || '').slice(0, 1000);
  if (body.totalBudgetInr !== undefined) doc.totalBudgetInr = parseOptionalBudget(body.totalBudgetInr, lang);
  doc.budgetSummary = await recomputeItineraryBudgetServerSide({
    origin: doc.origin,
    destination: doc.destination,
    days: doc.days,
    travellers: doc.travellers,
    travellerProfile: doc.travellerProfile,
    style: doc.travelStyle,
    accommodationType: doc.accommodationType,
    preferredTransport: doc.preferredTransport,
    interests: doc.interests,
    startDate: doc.startDate,
    totalBudgetInr: doc.totalBudgetInr,
    routeDistanceKm: doc.routeSummary?.distanceKm || 0,
    lang,
  });
  await doc.save();
  res.json({ success: true, data: doc });
}));

router.delete('/itineraries/:id', verifyToken, asyncHandler(async (req, res) => {
  const deleted = await SavedItinerary.findOneAndDelete({ _id: req.params.id, user: req.user._id });
  if (!deleted) throw notFoundErr(msg(effectiveLang(req), 'plannerExtra.itineraryNotFound'));
  res.json({ success: true, data: { deleted: true } });
}));

router.post('/itineraries/:id/share', verifyToken, asyncHandler(async (req, res) => {
  const doc = await SavedItinerary.findOne({ _id: req.params.id, user: req.user._id });
  if (!doc) throw notFoundErr(msg(effectiveLang(req), 'plannerExtra.itineraryNotFound'));
  if (!doc.shareToken) {
    doc.shareToken = crypto.randomBytes(12).toString('hex');
    await doc.save();
  }
  res.json({ success: true, data: { shareToken: doc.shareToken, path: `/plan?shared=${doc.shareToken}` } });
}));

router.get('/itineraries/shared/:token', asyncHandler(async (req, res) => {
  const doc = await SavedItinerary.findOne({ shareToken: String(req.params.token || '').trim() }).lean();
  if (!doc) throw notFoundErr(msg(effectiveLang(req), 'plannerExtra.sharedItineraryNotFound'));
  const { user: _owner, ...safeDoc } = doc;
  res.json({ success: true, data: safeDoc });
}));

router.post('/favourites', verifyToken, asyncHandler(async (req, res) => {
  const { name, state = '', country = '', slug = '', lat = null, lng = null } = req.body || {};
  const cleanName = String(name || '').trim().slice(0, 120);
  if (cleanName.length < 2) throw badRequest(msg(effectiveLang(req), 'plannerExtra.destNameRequired'));
  const coords = parseCoordPair(lat, lng, 'Favourite destination');
  await User.updateOne(
    { _id: req.user._id },
    { $pull: { favouriteDestinations: { name: cleanName } } },
  );
  const updated = await User.findByIdAndUpdate(
    req.user._id,
    {
      $push: {
        favouriteDestinations: {
          $each: [{ name: cleanName, state: String(state || '').trim().slice(0, 100), country: String(country || '').trim().slice(0, 100), slug: String(slug || '').trim().slice(0, 120), lat: coords.lat, lng: coords.lng, savedAt: new Date() }],
          $position: 0,
          $slice: 30,
        },
      },
    },
    { returnDocument: 'after' },
  ).select('+favouriteDestinations').lean();
  res.json({ success: true, data: updated?.favouriteDestinations || [] });
}));

router.delete('/favourites/:name', verifyToken, asyncHandler(async (req, res) => {
  const cleanName = decodeURIComponent(String(req.params.name || '')).trim();
  const updated = await User.findByIdAndUpdate(
    req.user._id,
    { $pull: { favouriteDestinations: { name: cleanName } } },
    { returnDocument: 'after' },
  ).select('+favouriteDestinations').lean();
  res.json({ success: true, data: updated?.favouriteDestinations || [] });
}));

module.exports = router;
