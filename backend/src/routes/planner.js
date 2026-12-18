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
const { effectiveLang } = require('../utils/locale');
const { msg } = require('../locales/messages');

const plannerLimiter = rateLimit({ windowMs: 60000, max: 60, name: 'planner' });

function parseDaysCount(daysRaw, startDate, endDate, lang = 'en') {
  if (daysRaw !== undefined && daysRaw !== null && daysRaw !== '') {
    const n = Number(daysRaw);
    if (!Number.isInteger(n) || n < 1 || n > 30) {
      throw badRequest(msg(lang, 'planner.invalidDays', { max: 30 }));
    }
    return n;
  }
  if (startDate && endDate) {
    const s = new Date(startDate);
    const e = new Date(endDate);
    if (Number.isFinite(s.getTime()) && Number.isFinite(e.getTime()) && e >= s) {
      return Math.min(30, Math.max(1, Math.round((e - s) / 86400000) + 1));
    }
  }
  return 3;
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
  const days = Math.max(1, Math.min(30, Number(req.query.days) || 4));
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
  const travellerProfile = travellerAges
    ? buildTravellerProfile({ travellers: Number(travellers) || undefined, travellerAges, lang })
    : null;
  const out = await exploreDestination({ query: q, lat, lng, startDate, endDate, categoryFilter: category, travellerProfile, lang });
  if (!out.found) throw notFoundErr(out.reason || msg(lang, 'planner.destinationUnresolved', { destination: q }));
  res.json({ success: true, data: out });
}));

router.post('/compare', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { from, to, waypoints = [], startDate = '', travellers = 2, travellerAges = undefined, preference = 'balanced', sortBy = 'best', filters = {} } = req.body || {};
  if (!from || !to) throw badRequest(msg(lang, 'planner.missingOriginOrDestination'));
  const rawTrav = Number(travellers) || 2;
  const travellerProfile = buildTravellerProfile({ travellers: rawTrav, travellerAges, lang });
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
    compareRouteModes({ origin, destination, route, startDate, travellers: rawTrav, travellerProfile, preference, sortBy, filters, lang }),
    getDestinationWeather(destination, { startDate, lang }),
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
    startDate = '',
    endDate = '',
    days: rawDays,
    travellers = 2,
    travellerAges = undefined,
    budget = null,
    style = 'balanced',
    accommodationType = 'hotel',
    preferredTransport = 'balanced',
    interests = [],
    selectedAddOnIds = [],
    checklistState = {},
    regenerateDay = null,
  } = req.body || {};

  if (!from || !to) throw badRequest(msg(lang, 'planner.missingOriginOrDestination'));
  const nDays = parseDaysCount(rawDays, startDate, endDate, lang);
  const rawTrav = travellers === undefined || travellers === null || travellers === '' ? 2 : Number(travellers);
  if (!Number.isInteger(rawTrav) || rawTrav < 1 || rawTrav > 20) {
    throw badRequest(msg(lang, 'plannerExtra.travellersRange'));
  }
  const nTrav = rawTrav;
  const travellerProfile = buildTravellerProfile({ travellers: nTrav, travellerAges, lang });
  if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(startDate).trim())) {
    throw badRequest(msg(lang, 'plannerExtra.startDateFormat'));
  }
  const cleanBudget = budget !== null && budget !== '' ? Number(budget) : null;
  if (cleanBudget !== null && (!Number.isFinite(cleanBudget) || cleanBudget <= 0 || cleanBudget > BUDGET_ABS_MAX_INR)) {
    throw badRequest(
      cleanBudget <= 0
        ? msg(lang, 'auth.budgetPositive')
        : msg(lang, 'plannerExtra.budgetCapMax', { max: BUDGET_ABS_MAX_INR.toLocaleString('en-IN') }),
    );
  }
  if (cleanBudget !== null && cleanBudget < 1000) {
    throw badRequest(msg(lang, 'plannerExtra.minRealisticStart'));
  }
  if (style && !['budget', 'balanced', 'comfort', 'luxury'].includes(style)) {
    throw badRequest(msg(lang, 'plannerExtra.invalidStyle'));
  }
  if (accommodationType && !['hostel', 'hotel', 'homestay', 'resort'].includes(accommodationType)) {
    throw badRequest(msg(lang, 'plannerExtra.invalidAccommodation'));
  }

  const wpInputs = Array.isArray(waypoints) ? waypoints.slice(0, 4) : [];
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
  const route = await computeRoute([origin, ...validWaypoints, destination], {
    includeAlternatives: validWaypoints.length === 0,
    lang,
  });

  const [exploreData, comparison, itineraryTemplate, activities] = await Promise.all([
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
    ItineraryTemplate.findOne({
      normalizedCity: { $in: [destination.name.toLowerCase(), String(destination.state || '').toLowerCase()].filter(Boolean) },
    }).lean().catch(() => null),
    TravelActivity.find({}).lean().catch(() => []),
  ]);

  const addOns = await getDynamicAddOns({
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
  });

  const hasExplicitMode = ['flight', 'train', 'bus', 'cab', 'self_drive'].includes(preferredTransport);
  const cheapestModeKey = comparison.recommendations?.cheapest?.mode;
  let chosenTransport = (hasExplicitMode ? comparison.modes.find((m) => m.mode === preferredTransport && m.available) : null)
    || comparison.modes.find((m) => m.mode === cheapestModeKey && m.available)
    || comparison.modes.find((m) => m.mode === comparison.recommendations?.bestBalanced?.mode && m.available)
    || comparison.modes.find((m) => m.available)
    || null;

  const chosenAddOns = addOns.items.filter((a) => Array.isArray(selectedAddOnIds) && selectedAddOnIds.includes(a.id));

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
      providers: getProviderStatuses(),
    },
  });
}));

router.post('/checklist', plannerLimiter, optionalAuth, (req, res) => {
  const lang = effectiveLang(req);
  const b = req.body || {};
  const checklist = buildPreDepartureChecklist({
    origin: b.origin || null,
    destination: b.destination || null,
    days: b.days || 4,
    travellers: b.travellers || 2,
    travellerAges: b.travellerAges,
    startDate: b.startDate || '',
    selectedTransportMode: b.selectedTransportMode || '',
    accommodationType: b.accommodationType || 'hotel',
    terrainTags: Array.isArray(b.terrainTags) ? b.terrainTags : [],
    route: b.route || null,
    weather: b.weather || null,
    savedState: b.savedState || {},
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
  const days = Math.max(1, Math.min(30, Number(req.query.days) || 3));
  const travellers = Math.max(1, Math.min(20, Number(req.query.travellers) || 2));
  const travellerAges = req.query.travellerAges;
  const travellerProfile = buildTravellerProfile({ travellers, travellerAges, lang });
  const style = String(req.query.style || 'balanced').trim();
  const accommodationType = String(req.query.accommodationType || '').trim();
  const interests = String(req.query.interests || '').split(',').map((s) => s.trim()).filter(Boolean);

  const exploreData = await exploreDestination({ query: destinationName, travellerProfile, lang });
  if (!exploreData.found) throw notFoundErr(exploreData.reason || msg(lang, 'planner.destinationUnresolved', { destination: destinationName }));
  const { startDate = '', endDate = '' } = req.query;
  const out = await getDynamicAddOns({
    location: exploreData.location,
    exploreData,
    days,
    travellers,
    travellerProfile,
    style,
    accommodationType,
    interests,
    startDate: String(startDate || ''),
    endDate: String(endDate || ''),
    lang,
  });
  res.json({ success: true, data: out });
}));

router.post('/budget', optionalAuth, (req, res) => {
  const lang = effectiveLang(req);
  const {
    routeDistanceKm = 0,
    days = 3,
    travellers = 2,
    travellerAges = undefined,
    style = 'balanced',
    accommodationType = '',
    transportModeData = null,
    selectedAddOns = [],
    totalBudgetLimitInr = null,
    dailyRates,
  } = req.body || {};
  const summary = calculateTripBudget({
    routeDistanceKm,
    days,
    travellers,
    travellerAges,
    style,
    accommodationType,
    transportModeData,
    selectedAddOns,
    totalBudgetLimitInr,
    dailyRates,
    lang,
  });
  const budgetBounds = computeDynamicBudgetBounds({
    routeDistanceKm,
    days,
    travellers,
    travellerAges,
    transportMode: transportModeData?.mode || 'auto',
    accommodationType: accommodationType || 'hotel',
    style,
    destDailyRates: dailyRates,
  });
  res.json({ success: true, data: { ...summary, budgetBounds } });
});

router.post('/package-pricing', plannerLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const {
    origin = null,
    destination = null,
    route = null,
    comparison = null,
    explore = null,
    addOns = null,
    startDate = '',
    days = 4,
    travellers = 2,
    travellerAges = undefined,
    style = 'balanced',
    accommodationType = 'hotel',
    interests = [],
    selectedAddOnIds = [],
    budget = null,
    preferredTransport = 'auto',
  } = req.body || {};

  if (!origin?.name || !destination?.name) {
    throw badRequest(msg(lang, 'planner.missingOriginOrDestination'));
  }

  const nDays = parseDaysCount(days, startDate, '', lang);
  const rawTrav = travellers === undefined || travellers === null || travellers === '' ? 2 : Number(travellers);
  if (!Number.isInteger(rawTrav) || rawTrav < 1 || rawTrav > 20) {
    throw badRequest(msg(lang, 'plannerExtra.travellersRange'));
  }
  const travellerProfile = buildTravellerProfile({ travellers: rawTrav, travellerAges, lang });
  const effRoute = route || { distanceKm: comparison?.distanceKm || 300, durationMinutes: 360 };
  const effComparison = await compareRouteModes({
    origin,
    destination,
    route: effRoute,
    startDate,
    travellers: rawTrav,
    travellerProfile,
    preference: style,
    lang,
  });
  const chosenAddOns = (addOns?.items || []).filter((a) => Array.isArray(selectedAddOnIds) && selectedAddOnIds.includes(a.id));
  const cleanBudget = budget !== null && budget !== '' ? Number(budget) : null;

  const packagePricing = await computeRoutePackagePricing({
    origin,
    destination,
    route: effRoute,
    comparison: effComparison,
    exploreData: explore,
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
    dailyRates: explore?.profile?.estimatedDailyBudgetInr,
    lang,
  });

  res.json({
    success: true,
    data: {
      comparison: effComparison,
      packagePricing,
      budgetSummary,
      selectedTransportMode: modeObj?.mode || '',
    },
  });
}));

router.get('/currency', plannerLimiter, asyncHandler(async (req, res) => {
  const amount = req.query.amount !== undefined ? Number(req.query.amount) : 1000;
  const from = String(req.query.from || 'INR').toUpperCase();
  const to = String(req.query.to || 'USD').toUpperCase();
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

router.post('/itineraries', verifyToken, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const body = req.body || {};
  if (!body.origin?.name || !body.destination?.name) {
    throw badRequest(msg(lang, 'plannerExtra.originDestSaveRequired'));
  }
  const existingCount = await SavedItinerary.countDocuments({ user: req.user._id });
  if (existingCount >= 50) throw conflict(msg(lang, 'plannerExtra.maxItineraries'));

  const days = Math.max(1, Math.min(30, Number(body.days) || 3));
  const travellers = Math.max(1, Math.min(20, Number(body.travellers) || 2));
  const travellerProfile = buildTravellerProfile({ travellers, travellerAges: body.travellerAges, lang });
  const title = String(body.title || `${body.origin.name} → ${body.destination.name} (${days}D)`).trim().slice(0, 160);

  const doc = await SavedItinerary.create({
    user: req.user._id,
    title,
    origin: body.origin,
    destination: body.destination,
    waypoints: Array.isArray(body.waypoints) ? body.waypoints.slice(0, 4) : [],
    startDate: String(body.startDate || '').slice(0, 20),
    endDate: String(body.endDate || '').slice(0, 20),
    days,
    travellers,
    travellerAges: travellerProfile.ages,
    travellerProfile,
    totalBudgetInr: body.totalBudgetInr != null ? Number(body.totalBudgetInr) : null,
    travelStyle: ['budget', 'balanced', 'comfort', 'luxury'].includes(body.travelStyle) ? body.travelStyle : 'balanced',
    preferredTransport: String(body.preferredTransport || 'balanced').slice(0, 40),
    accommodationType: String(body.accommodationType || 'hotel').slice(0, 40),
    interests: Array.isArray(body.interests) ? body.interests.slice(0, 10) : [],
    routeSummary: body.routeSummary || {},
    itineraryDays: Array.isArray(body.itineraryDays) ? body.itineraryDays.slice(0, 30) : [],
    selectedAddOns: Array.isArray(body.selectedAddOns) ? body.selectedAddOns.slice(0, 25) : [],
    budgetSummary: body.budgetSummary || null,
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
  if (body.title !== undefined) doc.title = String(body.title).trim().slice(0, 160) || doc.title;
  if (Array.isArray(body.itineraryDays)) doc.itineraryDays = body.itineraryDays.slice(0, 30);
  if (Array.isArray(body.selectedAddOns)) doc.selectedAddOns = body.selectedAddOns.slice(0, 25);
  if (body.budgetSummary !== undefined) doc.budgetSummary = body.budgetSummary;
  if (body.checklistState && typeof body.checklistState === 'object') doc.checklistState = body.checklistState;
  if (body.accommodationType !== undefined) doc.accommodationType = String(body.accommodationType || 'hotel').slice(0, 40);
  if (body.travellerAges !== undefined) {
    const travCount = Number(body.travellers) || doc.travellers || 2;
    const tp = buildTravellerProfile({ travellers: travCount, travellerAges: body.travellerAges, lang });
    doc.travellers = tp.total;
    doc.travellerAges = tp.ages;
    doc.travellerProfile = tp;
  }
  if (body.notes !== undefined) doc.notes = String(body.notes || '').slice(0, 1000);
  if (body.totalBudgetInr !== undefined) doc.totalBudgetInr = body.totalBudgetInr != null ? Number(body.totalBudgetInr) : null;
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
  await User.updateOne(
    { _id: req.user._id },
    { $pull: { favouriteDestinations: { name: cleanName } } },
  );
  const updated = await User.findByIdAndUpdate(
    req.user._id,
    {
      $push: {
        favouriteDestinations: {
          $each: [{ name: cleanName, state, country, slug, lat, lng, savedAt: new Date() }],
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
