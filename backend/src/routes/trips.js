const router = require('express').Router();
const { TripPackage, TripDeparture, Operator, Place, Landscape, ListingView, SearchLog, User } = require('../models');
const { asyncHandler } = require('../middleware/errorHandler');
const { optionalAuth } = require('../middleware/auth');
const { badRequest, notFoundErr } = require('../utils/http');
const { effectiveLang } = require('../utils/locale');
const { msg } = require('../locales/messages');

function parseTripDaysParam(raw, label, lang = 'en') {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const clean = String(raw).trim();
  if (!/^-?\d+$/.test(clean)) throw badRequest(msg(lang, 'misc.tripDaysWholeNumber', { label }));
  const n = Number(clean);
  if (n < 1 || n > 60) throw badRequest(msg(lang, 'misc.tripDaysRange', { label }));
  return n;
}
const { escapeRegex } = require('../utils/text');
const { isValidIsoDate, parseIsoDateToIstStart, parseIsoDateToIstEnd } = require('../utils/dateValidation');
const { queryTripCards, listCards, loadCatalogRowsLight, presentCard, presentDeparture, publicOperator, ratingSummary, placeLookup, resolveDirectorySlugs, withPlaces } = require('../services/trips');
const { expireStaleBookings } = require('../services/bookings');
const { wrapCached, getJson } = require('../services/cache');
const { normalizeLimit } = require('../utils/pagination');
const { analyzePackageDepartures } = require('../services/optimizer/availabilityOptimizer');
const { optimizeFilterResults } = require('../services/optimizer/filterOptimizer');

let publicSweepPromise = null;

async function expireStaleBookingsThrottled() {
  if (publicSweepPromise) {
    await publicSweepPromise;
    return;
  }
  publicSweepPromise = expireStaleBookings({ maxAgeMs: 30000 }).catch(() => {}).finally(() => {
    publicSweepPromise = null;
  });
  await publicSweepPromise;
}

// GET /api/trips?q=&destination=&category=&minPrice=&maxPrice=&from=&to=&minDays=&maxDays=&city=&travellers=&sort=&page=&limit=
router.get('/', optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { q, destination, category, city, sort } = req.query;
  const pkgQuery = {};
  const and = [];
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    and.push({ $or: [{ title: rx }, { destination: rx }, { region: rx }, { country: rx }, { summary: rx }, { highlights: rx }, { activities: rx }] });
  }
  if (destination) {
    const rx = new RegExp(escapeRegex(destination), 'i');
    and.push({ $or: [{ destination: rx }, { region: rx }, { country: rx }] });
  }
  if (category) pkgQuery.categories = { $in: String(category).split(',') };
  if (city) pkgQuery.startLocation = new RegExp(escapeRegex(city), 'i');
  const minDays = parseTripDaysParam(req.query.minDays, msg(lang, 'misc.minTripLabel'), lang);
  const maxDays = parseTripDaysParam(req.query.maxDays, msg(lang, 'misc.maxTripLabel'), lang);
  if (minDays !== null && maxDays !== null && minDays > maxDays) {
    throw badRequest(msg(lang, 'misc.minTripExceedsMax'));
  }
  if (minDays !== null) pkgQuery.durationDays = { ...(pkgQuery.durationDays || {}), $gte: minDays };
  if (maxDays !== null) pkgQuery.durationDays = { ...(pkgQuery.durationDays || {}), $lte: maxDays };
  // Directory filters by slug
  const slugs = (v) => String(v).split(',').map((x) => x.trim()).filter(Boolean);
  const hasSlugFilters = Boolean(req.query.place || req.query.departureCity || req.query.landscape);
  if (req.query.slugs) and.push({ slug: { $in: slugs(req.query.slugs).slice(0, 10) } });

  const fromRaw = req.query.from ? String(req.query.from).trim() : '';
  const toRaw = req.query.to ? String(req.query.to).trim() : '';
  const returnRaw = req.query.returnDate ? String(req.query.returnDate).trim() : '';
  if (fromRaw && !isValidIsoDate(fromRaw)) throw badRequest('Departure start filter date must be a valid YYYY-MM-DD date');
  if (toRaw && !isValidIsoDate(toRaw)) throw badRequest('Departure end filter date must be a valid YYYY-MM-DD date');
  if (returnRaw && !isValidIsoDate(returnRaw)) throw badRequest('Return filter date must be a valid YYYY-MM-DD date');
  if (fromRaw && toRaw && toRaw < fromRaw) throw badRequest('End date cannot be earlier than start date');
  if (fromRaw && returnRaw && returnRaw < fromRaw) throw badRequest('Return date cannot be earlier than start date');
  const from = fromRaw ? parseIsoDateToIstStart(fromRaw) : null;
  const to = toRaw ? parseIsoDateToIstEnd(toRaw) : null;
  const returnDate = returnRaw ? parseIsoDateToIstEnd(returnRaw) : null;

  let minPrice = null;
  if (req.query.minPrice !== undefined && String(req.query.minPrice).trim() !== '') {
    minPrice = Number(req.query.minPrice);
    if (!Number.isFinite(minPrice) || minPrice < 0) throw badRequest('Minimum price must be a non-negative number');
  }
  let maxPrice = null;
  if (req.query.maxPrice !== undefined && String(req.query.maxPrice).trim() !== '') {
    maxPrice = Number(req.query.maxPrice);
    if (!Number.isFinite(maxPrice) || maxPrice < 0) throw badRequest('Maximum price must be a non-negative number');
  }
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    throw badRequest('Minimum price cannot exceed maximum price');
  }

  let travellers = 1;
  if (req.query.travellers !== undefined && String(req.query.travellers).trim() !== '') {
    const rawTrav = Number(req.query.travellers);
    if (!Number.isInteger(rawTrav) || rawTrav < 1 || rawTrav > 20) {
      throw badRequest('Travellers must be a whole number between 1 and 20');
    }
    travellers = rawTrav;
  }
  const limit = normalizeLimit(req.query.limit, 60, 100);
  const page = Math.max(1, Number(req.query.page) || 1);
  const cursor = req.query.cursor ? String(req.query.cursor) : null;

  const wantsOptimization = req.query.optimize !== 'false';
  const fetchPayload = async () => {
    const resolvedQuery = { ...pkgQuery };
    const resolvedAnd = [...and];
    if (hasSlugFilters) {
      const { placeIds, depCityIds, landscapePlaceIds } = await resolveDirectorySlugs({
        place: req.query.place,
        departureCity: req.query.departureCity,
        landscape: req.query.landscape,
      });
      if (placeIds) resolvedAnd.push({ $or: [{ destinationRefs: { $in: placeIds } }, { departureCityRefs: { $in: placeIds } }] });
      if (depCityIds) resolvedAnd.push({ departureCityRefs: { $in: depCityIds } });
      if (landscapePlaceIds) resolvedAnd.push({ destinationRefs: { $in: landscapePlaceIds } });
    }
    if (resolvedAnd.length) resolvedQuery.$and = resolvedAnd;

    const [result, optimization] = await Promise.all([
      queryTripCards(resolvedQuery, {
        from,
        to,
        returnDate,
        travellers,
        minPrice,
        maxPrice,
        availableOnly: req.query.available === 'true',
        sort: String(sort || 'departure'),
        page,
        limit,
        cursor,
        lang,
      }),
      wantsOptimization
        ? optimizeFilterResults({
          mode: 'catalog',
          filters: {
            q: q ? String(q).trim() : '',
            destination: destination ? String(destination).trim() : '',
            place: req.query.place ? String(req.query.place).trim() : '',
            departureCity: req.query.departureCity ? String(req.query.departureCity).trim() : '',
            city: city ? String(city).trim() : '',
            landscape: req.query.landscape ? String(req.query.landscape).trim() : '',
            category: category ? String(category).trim() : '',
            minPrice,
            maxPrice,
            minDays,
            maxDays,
            travellers,
            from: fromRaw,
            to: toRaw,
            returnDate: returnRaw,
            availableOnly: req.query.available === 'true',
            sort: String(sort || 'departure'),
          },
        }).catch(() => null)
        : Promise.resolve(null),
    ]);
    return {
      ...result,
      ...(optimization ? { optimization } : {}),
    };
  };

  const canUseServerCache = process.env.NODE_ENV !== 'test';
  const isAnonymousRequest = !req.user && !req.headers.cookie?.includes('token=') && !req.headers.authorization;
  const canonicalKeys = [
    'available', 'category', 'city', 'cursor', 'departureCity', 'destination',
    'from', 'landscape', 'limit', 'maxDays', 'maxPrice', 'minDays', 'minPrice',
    'optimize', 'page', 'place', 'q', 'returnDate', 'slugs', 'sort', 'to', 'travellers',
  ];
  const cacheSig = canUseServerCache
    ? canonicalKeys
      .map((k) => [k, String(req.query[k] ?? '').trim()])
      .filter(([, v]) => v !== '')
      .map(([k, v]) => `${k}=${v}`)
      .join('&')
    : '';
  const data = canUseServerCache
    ? await wrapCached(`trips:list:${lang}:${cacheSig}`, { ttlSec: 120, staleTtlSec: 900, fetcher: fetchPayload })
    : await fetchPayload();

  if (q || destination || req.query.place || city || req.query.departureCity) {
    SearchLog.create({
      query: String(q || '').slice(0, 200),
      destination: String(destination || req.query.place || q || '').slice(0, 120),
      pickupCity: String(city || req.query.departureCity || '').slice(0, 120),
      category: String(category || '').slice(0, 60),
      resultCount: data.total,
      source: 'search',
      user: req.user?._id || null,
    }).catch(() => { });
  }

  if (canUseServerCache && isAnonymousRequest) {
    res.set('Cache-Control', 'public, max-age=15, s-maxage=60, stale-while-revalidate=180');
  } else {
    res.set('Cache-Control', 'private, no-store');
  }

  res.json({
    success: true,
    data,
  });
}));

// GET /api/trips/meta — facets for filters and the destinations page (Redis/L1 cached).
async function getTripsMetaData() {
  const ttlSec = Math.max(10, Number(process.env.CACHE_TTL_TRIPS_META_SEC) || 300);
  return wrapCached('trips:meta', {
    ttlSec,
    staleTtlSec: 1800,
    fetcher: async () => {
      const rows = await loadCatalogRowsLight({});
      const destinations = new Map();
      const cities = new Set();
      const categories = new Map();
      for (const { card } of rows) {
        const key = card.destination;
        if (key) {
          const cur = destinations.get(key) || { name: key, region: card.region, country: card.country, tripCount: 0, image: card.coverImage, priceFrom: null };
          cur.tripCount += 1;
          if (card.priceFrom != null) cur.priceFrom = cur.priceFrom == null ? card.priceFrom : Math.min(cur.priceFrom, card.priceFrom);
          destinations.set(key, cur);
        }
        if (card.startLocation) cities.add(card.startLocation);
        for (const c of card.categories || []) categories.set(c, (categories.get(c) || 0) + 1);
      }
      const placeFacet = (key) => {
        const m = new Map();
        for (const { card } of rows) for (const p of card.places[key]) m.set(p.slug, { slug: p.slug, name: p.name, tripCount: (m.get(p.slug)?.tripCount || 0) + 1 });
        return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
      };
      const prices = rows.map((r) => r.card.priceFrom).filter((p) => p != null);
      return {
        destinations: [...destinations.values()].sort((a, b) => b.tripCount - a.tripCount),
        cities: [...cities].sort(),
        categories: [...categories.entries()].map(([name, count]) => ({ name, count })),
        priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
        totalTrips: rows.length,
        places: { destinations: placeFacet('destinations'), departureCities: placeFacet('departureCities') },
        landscapes: [...new Set(rows.flatMap((r) => r.card.landscapes))].sort(),
      };
    },
  });
}

router.get('/meta', asyncHandler(async (req, res) => {
  const data = await getTripsMetaData();
  res.set('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
  res.json({ success: true, data });
}));

// GET /api/trips/home — single cached bootstrap payload for HomePage (avoids 5 cold-start requests).
async function getHomeBundleData(lang = 'en') {
  const compute = async () => {
    const indiaRouter = require('./india');
    const organisersRouter = require('./organisers');
    const [trips, landscapes, cities, organisers, places] = await Promise.all([
      wrapCached(`trips:list:${lang}:available=true&limit=6&optimize=false`, {
        ttlSec: 120,
        staleTtlSec: 900,
        fetcher: () => queryTripCards({}, { availableOnly: true, sort: 'departure', page: 1, limit: 6, lang }),
      }),
      indiaRouter.getLandscapesData(),
      indiaRouter.getCitiesData(),
      organisersRouter.getOrganisersListData(),
      indiaRouter.getPlacesSummaryData(),
    ]);
    return { trips, landscapes, cities, organisers, places };
  };
  return process.env.NODE_ENV === 'test'
    ? compute()
    : wrapCached(`trips:home:${lang}`, { ttlSec: 120, staleTtlSec: 900, fetcher: compute });
}

router.get('/home', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const data = await getHomeBundleData(lang);
  res.set('Cache-Control', 'public, max-age=20, s-maxage=60, stale-while-revalidate=180');
  res.json({ success: true, data });
}));

// GET /api/trips/:slug — full detail. Owners and admins can preview unpublished packages.
router.get('/:slug', optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const reqSeats = Number.isInteger(Number(req.query.travellers)) && Number(req.query.travellers) >= 1 && Number(req.query.travellers) <= 20
    ? Number(req.query.travellers)
    : 1;
  const isPrivilegedRole = Boolean(req.user && (req.user.role === 'admin' || req.user.role === 'operator'));
  const cacheKey = `trips:slug:${req.params.slug}:seats${reqSeats}`;
  const isBotUa = /bot|crawl|spider|slurp|preview|monitor|lighthouse/i.test(req.get('user-agent') || '');

  const recordSideEffects = (pkgId, operatorId, isPublic) => {
    if (isPublic && !isPrivilegedRole && !isBotUa && pkgId && operatorId) {
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      ListingView.updateOne({ package: pkgId, day }, { $inc: { count: 1 }, $setOnInsert: { operator: operatorId } }, { upsert: true }).catch(() => { });
    }
    if (isPublic && req.user && pkgId) {
      User.updateOne({ _id: req.user._id }, { $pull: { recentlyViewed: { package: pkgId } } })
        .then(() => User.updateOne(
          { _id: req.user._id },
          { $push: { recentlyViewed: { $each: [{ package: pkgId, viewedAt: new Date() }], $position: 0, $slice: 20 } } },
        ))
        .catch(() => { });
    }
  };

  if (process.env.NODE_ENV !== 'test' && !isPrivilegedRole) {
    const cached = await getJson(cacheKey);
    if (cached) {
      recordSideEffects(cached._id, cached.operator?._id, true);
      if (!req.user) {
        res.set('Cache-Control', 'public, max-age=30');
      }
      return res.json({ success: true, data: cached });
    }
  }

  const pkg = await TripPackage.findOne({ slug: req.params.slug }).lean();
  if (!pkg) throw notFoundErr(msg(lang, 'discover.tripNotFound'));
  const operator = await Operator.findById(pkg.operator).lean();
  const isOwner = req.user && operator && String(operator.owner) === String(req.user._id);
  const isAdmin = req.user && req.user.role === 'admin';
  const isPublic = pkg.status === 'published' && operator && operator.status === 'approved';
  if (!isPublic && !isOwner && !isAdmin) throw notFoundErr(msg(lang, 'discover.tripNotFound'));

  // Organiser insights: one public page view. Owners, admins and obvious bots aren't counted.
  // Fire-and-forget so a counting problem never breaks the page.
  if (isPublic && !isOwner && !isAdmin && !isBotUa) {
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    ListingView.updateOne({ package: pkg._id, day }, { $inc: { count: 1 }, $setOnInsert: { operator: pkg.operator } }, { upsert: true }).catch(() => { });
  }

  if (isPublic && req.user) {
    User.updateOne({ _id: req.user._id }, { $pull: { recentlyViewed: { package: pkg._id } } })
      .then(() => User.updateOne(
        { _id: req.user._id },
        { $push: { recentlyViewed: { $each: [{ package: pkg._id, viewedAt: new Date() }], $position: 0, $slice: 20 } } }
      ))
      .catch(() => { });
  }

  const buildPayload = async () => {
    const [, deps, reviews, placesMap, similarRows] = await Promise.all([
      expireStaleBookingsThrottled(),
      TripDeparture.find({ package: pkg._id, status: { $ne: 'cancelled' }, startDate: { $gte: new Date() } }).sort({ startDate: 1 }).lean(),
      ratingSummary(pkg._id),
      placeLookup([pkg]),
      isPublic
        ? listCards({ _id: { $ne: pkg._id }, $or: [{ categories: { $in: pkg.categories || [] } }, { region: pkg.region || '__none__' }] }, { limit: 4 })
        : Promise.resolve([]),
    ]);

    const similar = similarRows.map((r) => r.card).slice(0, 4);
    const card = withPlaces(presentCard(pkg, deps, operator, { average: reviews.average, count: reviews.count }), pkg, placesMap);
    const presentedDeps = deps.map(presentDeparture);
    const optimization = analyzePackageDepartures(presentedDeps, { requestedSeats: reqSeats });
    return {
      ...pkg,
      ...card,
      preview: !isPublic,
      departures: presentedDeps,
      optimization,
      operator: {
        ...publicOperator(operator),
        description: operator.description,
        contactEmail: operator.contactEmail,
        contactPhone: operator.contactPhone,
        instagram: operator.instagram,
        website: operator.website,
        foundedYear: operator.foundedYear,
        memberSince: operator.createdAt,
      },
      reviews,
      similar,
    };
  };

  const canCacheDetail = process.env.NODE_ENV !== 'test' && isPublic && !isOwner && !isAdmin;
  const payload = canCacheDetail
    ? await wrapCached(cacheKey, { ttlSec: 30, fetcher: buildPayload })
    : await buildPayload();

  if (isPublic && !req.user) {
    res.set('Cache-Control', 'public, max-age=30');
  }
  res.json({
    success: true,
    data: payload,
  });
}));

router.getTripsMetaData = getTripsMetaData;
router.getHomeBundleData = getHomeBundleData;

module.exports = router;
