const mongoose = require('mongoose');
const { Operator, TripPackage, TripDeparture, Review, Place, Landscape } = require('../models');
const { encodeCursor, decodeCursor } = require('../utils/pagination');
const { badRequest } = require('../utils/http');
const { msg } = require('../locales/messages');
const { catalogCache } = require('./cache/catalogCache');

// The public "Verified" badge needs both an admin-reviewed verification and listing approval.
const isVerified = (op) => Boolean(op && op.verifiedAt && op.status === 'approved');

const publicOperator = (op) => op && ({
  _id: op._id,
  businessName: op.businessName,
  slug: op.slug,
  location: op.location,
  logoUrl: op.logoUrl,
  verified: isVerified(op),
  isDemo: op.isDemo,
});

const upcomingFilter = () => ({ status: { $ne: 'cancelled' }, startDate: { $gte: new Date() } });

const isBookableAt = (d, now = new Date()) => {
  const deadline = d.bookingDeadline || d.startDate;
  return d.status === 'open' && d.seatsAvailable > 0 && new Date(deadline) >= now && new Date(d.startDate) >= now;
};

const isBookable = (d) => isBookableAt(d);

// Public availability state of a departure, derived from stored fields only.
function availabilityOf(d, now = new Date()) {
  if (d.status === 'cancelled') return 'cancelled';
  if (d.status === 'completed') return 'completed';
  if (new Date(d.startDate) < now) return 'departed';
  if (d.status === 'closed') return 'closed';
  if (new Date(d.bookingDeadline || d.startDate) < now) return 'booking_closed';
  if (d.seatsAvailable <= 0) return 'sold_out';
  return 'available';
}

const presentDeparture = (d) => ({
  _id: d._id,
  startDate: d.startDate,
  endDate: d.endDate,
  price: d.price,
  totalCapacity: d.totalCapacity,
  seatsAvailable: d.seatsAvailable,
  bookingDeadline: d.bookingDeadline,
  pickupPoint: d.pickupPoint,
  reportingTime: d.reportingTime,
  driverName: d.driverName || '',
  driverPhone: d.driverPhone || '',
  vehicleModel: d.vehicleModel || '',
  vehicleNumber: d.vehicleNumber || '',
  completedAt: d.completedAt || null,
  status: d.status,
  isBookable: isBookable(d),
  availability: availabilityOf(d),
});

// Card shape used in listings.
function presentCard(pkg, departures, operator, rating = null) {
  const bookable = departures.filter(isBookable);
  const next = bookable[0] || null;
  const prices = bookable.map((d) => d.price);
  return {
    _id: pkg._id,
    slug: pkg.slug,
    title: pkg.title,
    destination: pkg.destination,
    region: pkg.region,
    country: pkg.country,
    startLocation: pkg.startLocation,
    categories: pkg.categories,
    activities: pkg.activities || [],
    durationDays: pkg.durationDays,
    durationNights: pkg.durationNights,
    coverImage: pkg.coverImage,
    coverAlt: pkg.media?.[0]?.caption || pkg.media?.[0]?.attractionName || '',
    coverMedia: pkg.media?.[0] || null,
    summary: pkg.summary,
    currency: pkg.currency,
    priceFrom: prices.length ? Math.min(...prices) : pkg.basePrice,
    nextDeparture: next ? presentDeparture(next) : null,
    departureCount: bookable.length,
    seatsLeftNext: next ? next.seatsAvailable : null,
    rating: rating || { average: null, count: 0 },
    coordinates: pkg.coordinates || null,
    pickupCoordinates: pkg.pickupCoordinates || null,
    operator: publicOperator(operator),
    isDemo: pkg.isDemo,
  };
}

const CARD_PKG_PROJECTION = '_id operator slug title destination region country startLocation destinationRefs departureCityRefs categories activities durationDays durationNights coverImage media summary currency basePrice coordinates pickupCoordinates isDemo createdAt';
const SEARCH_PKG_PROJECTION = `${CARD_PKG_PROJECTION} overview highlights inclusions accommodation itinerary`;

async function approvedOperatorMap(filter = {}) {
  const isDefault = !filter || Object.keys(filter).length === 0;
  const load = async () => {
    const ops = await Operator.find(
      { status: 'approved', ...filter },
      '_id businessName slug location logoUrl verifiedAt status isDemo',
    ).lean();
    return new Map(ops.map((o) => [String(o._id), o]));
  };
  return isDefault ? catalogCache.wrap('trips:approvedOps', load, { ttlMs: 180_000 }) : load();
}

async function loadDirectorySummary() {
  return catalogCache.wrap('trips:directorySummary', async () => {
    const [places, landscapes] = await Promise.all([
      Place.find({ contentStatus: 'published' }, 'slug name kind landscapes').lean(),
      Landscape.find({ contentStatus: 'published' }, 'slug').lean(),
    ]);
    return {
      places: new Map(places.map((p) => [String(p._id), p])),
      landscapes: new Map(landscapes.map((l) => [String(l._id), l.slug])),
    };
  }, { ttlMs: 300_000 });
}

async function loadDirectoryLookup() {
  return catalogCache.wrap('trips:directory', async () => {
    const [places, landscapes] = await Promise.all([
      Place.find({ contentStatus: 'published' }, 'slug name kind placeType state coordinates theme landscapes assets').lean(),
      Landscape.find({ contentStatus: 'published' }, 'slug').lean(),
    ]);
    const placeMap = new Map(places.map((p) => [String(p._id), p]));
    const landscapeMap = new Map(landscapes.map((l) => [String(l._id), l.slug]));
    const placeBySlug = new Map(places.map((p) => [p.slug, p]));
    const landscapeBySlug = new Map(landscapes.map((l) => [l.slug, l._id]));
    const placesByLandscapeId = new Map();
    for (const p of places) {
      for (const lid of p.landscapes || []) {
        const key = String(lid);
        if (!placesByLandscapeId.has(key)) placesByLandscapeId.set(key, []);
        placesByLandscapeId.get(key).push(p._id);
      }
    }
    return { places: placeMap, landscapes: landscapeMap, placeBySlug, landscapeBySlug, placesByLandscapeId };
  }, { ttlMs: 300_000 });
}

async function resolveDirectorySlugs({ place, departureCity, landscape } = {}) {
  if (!place && !departureCity && !landscape) {
    return { placeIds: null, depCityIds: null, landscapePlaceIds: null };
  }
  const dir = await loadDirectoryLookup();
  const slugs = (v) => String(v).split(',').map((x) => x.trim()).filter(Boolean);
  const placeIds = place
    ? slugs(place).map((s) => dir.placeBySlug.get(s)?._id).filter(Boolean)
    : null;
  const depCityIds = departureCity
    ? slugs(departureCity)
      .map((s) => dir.placeBySlug.get(s))
      .filter((p) => p && p.kind === 'city')
      .map((p) => p._id)
    : null;
  const landscapePlaceIds = landscape
    ? slugs(landscape).flatMap((s) => {
      const lid = dir.landscapeBySlug.get(s);
      return lid ? (dir.placesByLandscapeId.get(String(lid)) || []) : [];
    })
    : null;
  return { placeIds, depCityIds, landscapePlaceIds };
}

async function departuresByPackage(packageIds) {
  if (!packageIds.length) return new Map();
  const deps = await TripDeparture.find(
    { package: { $in: packageIds }, ...upcomingFilter() },
    'package startDate endDate price totalCapacity seatsAvailable bookingDeadline pickupPoint reportingTime status completedAt driverName driverPhone vehicleModel vehicleNumber',
  ).sort({ startDate: 1 }).lean();
  const map = new Map();
  for (const d of deps) {
    const k = String(d.package);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(d);
  }
  return map;
}

// Public summary of a linked place (India content directory), as shown on cards.
const placeOut = (p) => {
  const firstPhoto = (p.assets || []).find((a) => a.kind === 'photo' && a.status === 'available' && a.url) || null;
  return {
    slug: p.slug,
    name: p.name,
    kind: p.kind,
    placeType: p.placeType,
    state: p.state,
    coordinates: p.coordinates || null,
    theme: p.theme?.palette ? { name: p.theme.name, palette: p.theme.palette } : undefined,
    imageUrl: firstPhoto ? firstPhoto.url : '',
    imageMeta: firstPhoto ? {
      url: firstPhoto.url,
      alt: firstPhoto.alt || '',
      credit: firstPhoto.credit || '',
      licence: firstPhoto.licence || '',
      sourceUrl: firstPhoto.sourceUrl || '',
    } : null,
  };
};

// Resolves TripPackage.destinationRefs / departureCityRefs from the cached directory lookup.
async function placeLookup(pkgs) {
  const hasAnyRef = pkgs.some((p) => (p.destinationRefs?.length || p.departureCityRefs?.length));
  if (!hasAnyRef) return { places: new Map(), landscapes: new Map() };
  const dir = await loadDirectoryLookup();
  return { places: dir.places, landscapes: dir.landscapes };
}

function withPlaces(card, pkg, lookup) {
  const resolve = (ids) => (ids || []).map((id) => lookup.places.get(String(id))).filter(Boolean);
  const dest = resolve(pkg.destinationRefs);
  const depCities = resolve(pkg.departureCityRefs);
  const coordinates = card.coordinates?.lat != null ? card.coordinates : dest.find((p) => p.coordinates?.lat != null)?.coordinates || null;
  const pickupCoordinates = card.pickupCoordinates?.lat != null ? card.pickupCoordinates : depCities.find((p) => p.coordinates?.lat != null)?.coordinates || null;
  return {
    ...card,
    coordinates,
    pickupCoordinates,
    places: { destinations: dest.map(placeOut), departureCities: depCities.map(placeOut) },
    landscapes: [...new Set(dest.flatMap((p) => (p.landscapes || []).map((id) => lookup.landscapes.get(String(id))).filter(Boolean)))],
  };
}

async function ratingsByPackage(packageIds) {
  if (!packageIds.length) return new Map();
  const agg = await Review.aggregate([
    { $match: { package: { $in: packageIds }, hidden: false } },
    { $group: { _id: '$package', average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  return new Map(agg.map((r) => [String(r._id), { average: Math.round(r.average * 10) / 10, count: r.count }]));
}

async function loadCatalogRowsLight(pkgQuery = {}) {
  const isDefault = !pkgQuery || Object.keys(pkgQuery).length === 0;
  const load = async () => {
    const [opMap, dir] = await Promise.all([approvedOperatorMap(), loadDirectorySummary()]);
    const opIds = [...opMap.keys()];
    if (!opIds.length) return [];
    const pkgs = await TripPackage.find(
      {
        $and: [
          pkgQuery && Object.keys(pkgQuery).length ? pkgQuery : {},
          { status: 'published', approvalStatus: { $ne: 'rejected' }, operator: { $in: opIds } },
        ],
      },
      'slug title destination region country startLocation categories activities durationDays durationNights coverImage summary currency basePrice operator destinationRefs departureCityRefs isDemo',
    ).sort({ createdAt: -1 }).lean();
    if (!pkgs.length) return [];
    const pkgIds = pkgs.map((p) => p._id);
    const deps = await TripDeparture.find(
      { package: { $in: pkgIds }, ...upcomingFilter() },
      'package startDate endDate price totalCapacity seatsAvailable bookingDeadline status',
    ).sort({ startDate: 1 }).lean();
    const depMap = new Map();
    for (const d of deps) {
      const k = String(d.package);
      if (!depMap.has(k)) depMap.set(k, []);
      depMap.get(k).push(d);
    }
    return pkgs.map((p) => {
      const pkgDeps = depMap.get(String(p._id)) || [];
      const dest = (p.destinationRefs || []).map((id) => dir.places.get(String(id))).filter(Boolean);
      const depCities = (p.departureCityRefs || []).map((id) => dir.places.get(String(id))).filter(Boolean);
      const card = presentCard(p, pkgDeps, opMap.get(String(p.operator)));
      return {
        card: {
          ...card,
          places: {
            destinations: dest.map((d) => ({ slug: d.slug, name: d.name, kind: d.kind })),
            departureCities: depCities.map((d) => ({ slug: d.slug, name: d.name, kind: d.kind })),
          },
          landscapes: [...new Set(dest.flatMap((d) => (d.landscapes || []).map((id) => dir.landscapes.get(String(id))).filter(Boolean)))],
        },
        deps: pkgDeps,
        pkg: p,
      };
    });
  };
  return isDefault ? catalogCache.wrap('trips:catalogLight', load, { ttlMs: 180_000 }) : load();
}

async function listCards(pkgQuery = {}, { limit, fields = 'cards' } = {}) {
  const isDefaultAll = (!pkgQuery || Object.keys(pkgQuery).length === 0) && !limit;
  const projection = fields === 'search' ? SEARCH_PKG_PROJECTION : CARD_PKG_PROJECTION;
  const load = async () => {
    const opMap = await approvedOperatorMap();
    const opIds = [...opMap.keys()];
    if (!opIds.length) return [];
    const q = TripPackage.find(
      {
        $and: [
          pkgQuery && Object.keys(pkgQuery).length ? pkgQuery : {},
          { status: 'published', approvalStatus: { $ne: 'rejected' }, operator: { $in: opIds } },
        ],
      },
      projection,
    ).sort({ createdAt: -1 });
    if (limit && Number.isFinite(Number(limit))) {
      q.limit(Number(limit));
    }
    const pkgs = await q.lean();
    if (!pkgs.length) return [];
    const pkgIds = pkgs.map((p) => p._id);
    const [depMap, lookup, ratingMap] = await Promise.all([
      departuresByPackage(pkgIds),
      placeLookup(pkgs),
      ratingsByPackage(pkgIds),
    ]);
    return pkgs.map((p) => ({
      card: withPlaces(presentCard(p, depMap.get(String(p._id)) || [], opMap.get(String(p.operator)), ratingMap.get(String(p._id))), p, lookup),
      deps: depMap.get(String(p._id)) || [],
      pkg: p,
    }));
  };
  return isDefaultAll
    ? catalogCache.wrap(`trips:listAll:${fields}`, load, { ttlMs: 180_000 })
    : load();
}

/* Database-level MongoDB aggregation pipeline for filtered, sorted, cursor/page paginated trip cards.
   Replaces JS-side filtering, JS-side sorting, and arbitrary 500-document truncation. */
async function queryTripCards(pkgQuery = {}, {
  from = null,
  to = null,
  returnDate = null,
  travellers = 1,
  minPrice = null,
  maxPrice = null,
  availableOnly = false,
  sort = 'departure',
  page = 1,
  limit = 60,
  cursor = null,
  lang = 'en',
} = {}) {
  const now = new Date();
  const sortKey = ['price_asc', 'price_desc', 'departure', 'duration', 'rating_desc'].includes(sort) ? sort : 'departure';
  const dir = (sortKey === 'price_desc' || sortKey === 'rating_desc') ? -1 : 1;

  const parsedCursor = decodeCursor(cursor);
  if (parsedCursor) {
    if (parsedCursor.s !== sortKey || !mongoose.isValidObjectId(parsedCursor.id) || typeof parsedCursor.v !== 'number') {
      throw badRequest(msg(lang, 'misc.invalidPaginationCursor'));
    }
  }

  const opMap = await approvedOperatorMap();
  const approvedOpIds = [...opMap.values()].map((o) => o._id);
  if (!approvedOpIds.length) {
    return { items: [], total: 0, page: parsedCursor ? null : page, limit, totalPages: 1, hasMore: false, nextCursor: null, priceStats: null };
  }

  const basePkgMatch = {
    $and: [
      pkgQuery && Object.keys(pkgQuery).length ? pkgQuery : {},
      { status: 'published', approvalStatus: { $ne: 'rejected' }, operator: { $in: approvedOpIds } },
    ],
  };

  const depPipelineMatch = {
    status: 'open',
    seatsAvailable: { $gte: travellers > 1 ? travellers : 1 },
    startDate: {
      $gte: from && from > now ? from : now,
      ...(to ? { $lte: to } : {}),
    },
    ...(returnDate ? { endDate: { $lte: returnDate } } : {}),
    $or: [
      { bookingDeadline: null },
      { bookingDeadline: { $gte: now } },
    ],
  };

  const hasDepFilter = Boolean(from || to || returnDate || travellers > 1);
  const lightPkgProjection = {
    slug: 1,
    title: 1,
    durationDays: 1,
    basePrice: 1,
    operator: 1,
  };

  const appendSortAndFacetStages = (targetPipeline) => {
    if (sortKey === 'rating_desc') {
      targetPipeline.push({
        $lookup: {
          from: Review.collection.name,
          let: { pkgId: '$_id' },
          pipeline: [
            { $match: { $expr: { $and: [{ $eq: ['$package', '$$pkgId'] }, { $eq: ['$hidden', false] }] } } },
            { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
          ],
          as: 'ratingDocs',
        },
      });
      targetPipeline.push({
        $addFields: {
          _ratingDoc: { $arrayElemAt: ['$ratingDocs', 0] },
        },
      });
      targetPipeline.push({
        $addFields: {
          _sortVal: {
            $add: [
              { $multiply: [{ $ifNull: ['$_ratingDoc.average', -1] }, 1000000] },
              { $ifNull: ['$_ratingDoc.count', 0] },
            ],
          },
        },
      });
    } else if (sortKey === 'price_asc') {
      targetPipeline.push({ $addFields: { _sortVal: { $ifNull: ['$priceFrom', 1000000000000] } } });
    } else if (sortKey === 'price_desc') {
      targetPipeline.push({ $addFields: { _sortVal: { $ifNull: ['$priceFrom', -1] } } });
    } else if (sortKey === 'duration') {
      targetPipeline.push({ $addFields: { _sortVal: { $ifNull: ['$durationDays', 0] } } });
    } else {
      targetPipeline.push({
        $addFields: {
          _sortVal: {
            $cond: [
              { $ne: ['$nextStartDate', null] },
              { $toLong: '$nextStartDate' },
              32503680000000,
            ],
          },
        },
      });
    }

    const pageStages = [{ $sort: { _sortVal: dir, _id: dir } }];
    if (parsedCursor) {
      const oid = new mongoose.Types.ObjectId(parsedCursor.id);
      const cmp = dir === 1 ? '$gt' : '$lt';
      pageStages.push({
        $match: {
          $or: [
            { _sortVal: { [cmp]: parsedCursor.v } },
            { _sortVal: parsedCursor.v, _id: { [cmp]: oid } },
          ],
        },
      });
    } else if (page > 1) {
      pageStages.push({ $skip: (page - 1) * limit });
    }
    pageStages.push({ $limit: limit + 1 });
    return pageStages;
  };

  let facetRes;
  if ((hasDepFilter || availableOnly) && sortKey !== 'duration') {
    // Fast path: 1 indexed TripDeparture aggregation; hydrate TripPackage + TripDeparture ONLY for paginated winners.
    const isUnfilteredPkgQuery = !pkgQuery || Object.keys(pkgQuery).length === 0;
    const candidateIds = isUnfilteredPkgQuery
      ? await catalogCache.wrap('trips:publishedPkgIds', async () => (
        (await TripPackage.find(basePkgMatch, '_id').lean()).map((d) => d._id)
      ), { ttlMs: 180_000 })
      : (await TripPackage.find(basePkgMatch, '_id').lean()).map((d) => d._id);
    if (!candidateIds.length) {
      return { items: [], total: 0, page: parsedCursor ? null : page, limit, totalPages: 1, hasMore: false, nextCursor: null, priceStats: null };
    }
    const depPipeline = [
      { $match: { package: { $in: candidateIds }, ...depPipelineMatch } },
      { $sort: { package: 1, startDate: 1 } },
      {
        $group: {
          _id: '$package',
          nextDepId: { $first: '$_id' },
          nextStartDate: { $first: '$startDate' },
          nextSeatsAvailable: { $first: '$seatsAvailable' },
          departureCount: { $sum: 1 },
          priceFrom: { $min: '$price' },
        },
      },
      {
        $addFields: {
          seatsLeftNext: '$nextSeatsAvailable',
        },
      },
    ];
    const priceMatch = [];
    if (minPrice != null && Number.isFinite(minPrice)) priceMatch.push({ priceFrom: { $ne: null, $gte: minPrice } });
    if (maxPrice != null && Number.isFinite(maxPrice)) priceMatch.push({ priceFrom: { $ne: null, $lte: maxPrice } });
    const priceFilterStages = priceMatch.length
      ? [{ $match: priceMatch.length === 1 ? priceMatch[0] : { $and: priceMatch } }]
      : [];
    const pageStages = appendSortAndFacetStages(depPipeline);
    pageStages.push({
      $project: {
        _id: 1,
        nextDepId: 1,
        departureCount: 1,
        priceFrom: 1,
        seatsLeftNext: 1,
        _sortVal: 1,
        _ratingDoc: 1,
      },
    });
    depPipeline.push({
      $facet: {
        total: [...priceFilterStages, { $count: 'count' }],
        items: [...priceFilterStages, ...pageStages],
        priceBounds: [
          { $match: { departureCount: { $gt: 0 }, priceFrom: { $ne: null, $gt: 0 } } },
          { $sort: { priceFrom: 1, _id: 1 } },
          {
            $group: {
              _id: null,
              minAvailablePrice: { $min: '$priceFrom' },
              maxAvailablePrice: { $max: '$priceFrom' },
              cheapestPkgId: { $first: '$_id' },
              availableCount: { $sum: 1 },
            },
          },
        ],
      },
    });
    [facetRes] = await TripDeparture.aggregate(depPipeline);
  } else {
    const pipeline = [
      { $match: basePkgMatch },
      { $project: lightPkgProjection },
      {
        $lookup: {
          from: TripDeparture.collection.name,
          localField: '_id',
          foreignField: 'package',
          pipeline: [
            { $match: depPipelineMatch },
            { $sort: { startDate: 1 } },
            {
              $group: {
                _id: null,
                nextDepId: { $first: '$_id' },
                nextStartDate: { $first: '$startDate' },
                nextSeatsAvailable: { $first: '$seatsAvailable' },
                departureCount: { $sum: 1 },
                computedMinDepPrice: { $min: '$price' },
              },
            },
          ],
          as: 'depSummaries',
        },
      },
    ];

    if (hasDepFilter) {
      pipeline.push({ $match: { 'depSummaries.0': { $exists: true } } });
    }

    pipeline.push({
      $addFields: {
        _depSum: { $arrayElemAt: ['$depSummaries', 0] },
      },
    });

    pipeline.push({
      $addFields: {
        nextDepId: { $ifNull: ['$_depSum.nextDepId', null] },
        nextStartDate: { $ifNull: ['$_depSum.nextStartDate', null] },
        departureCount: { $ifNull: ['$_depSum.departureCount', 0] },
        priceFrom: {
          $cond: [
            { $gt: [{ $ifNull: ['$_depSum.departureCount', 0] }, 0] },
            '$_depSum.computedMinDepPrice',
            '$basePrice',
          ],
        },
        seatsLeftNext: { $ifNull: ['$_depSum.nextSeatsAvailable', null] },
      },
    });

    const postMatch = [];
    if (minPrice != null && Number.isFinite(minPrice)) {
      postMatch.push({ priceFrom: { $ne: null, $gte: minPrice } });
    }
    if (maxPrice != null && Number.isFinite(maxPrice)) {
      postMatch.push({ priceFrom: { $ne: null, $lte: maxPrice } });
    }
    if (availableOnly) {
      postMatch.push({ nextDepId: { $ne: null } });
    }
    const postFilterStages = postMatch.length
      ? [{ $match: postMatch.length === 1 ? postMatch[0] : { $and: postMatch } }]
      : [];

    const pageStages = appendSortAndFacetStages(pipeline);
    pageStages.push({
      $project: {
        _id: 1,
        nextDepId: 1,
        departureCount: 1,
        priceFrom: 1,
        seatsLeftNext: 1,
        _sortVal: 1,
        _ratingDoc: 1,
      },
    });
    pipeline.push({
      $facet: {
        total: [...postFilterStages, { $count: 'count' }],
        items: [...postFilterStages, ...pageStages],
        priceBounds: [
          { $match: { departureCount: { $gt: 0 }, priceFrom: { $ne: null, $gt: 0 } } },
          { $sort: { priceFrom: 1, _id: 1 } },
          {
            $group: {
              _id: null,
              minAvailablePrice: { $min: '$priceFrom' },
              maxAvailablePrice: { $max: '$priceFrom' },
              cheapestPkgId: { $first: '$_id' },
              cheapestSlug: { $first: '$slug' },
              cheapestTitle: { $first: '$title' },
              availableCount: { $sum: 1 },
            },
          },
        ],
      },
    });

    [facetRes] = await TripPackage.aggregate(pipeline);
  }
  const total = facetRes?.total?.[0]?.count || 0;
  const rawRows = facetRes?.items || [];
  const rawBounds = facetRes?.priceBounds?.[0] || null;
  const hasMore = rawRows.length > limit;
  const rows = hasMore ? rawRows.slice(0, limit) : rawRows;

  const rowIds = rows.map((r) => r._id);
  const nextDepIds = rows.map((r) => r.nextDepId).filter(Boolean);
  const [hydratedPkgs, hydratedDeps, deferredRatings, lookup] = rows.length
    ? await Promise.all([
      TripPackage.find({ _id: { $in: rowIds } }, CARD_PKG_PROJECTION).lean(),
      nextDepIds.length
        ? TripDeparture.find(
          { _id: { $in: nextDepIds } },
          'package startDate endDate price totalCapacity seatsAvailable bookingDeadline pickupPoint reportingTime status completedAt driverName driverPhone vehicleModel vehicleNumber',
        ).lean()
        : Promise.resolve([]),
      sortKey === 'rating_desc' ? Promise.resolve(null) : ratingsByPackage(rowIds),
      loadDirectoryLookup(),
    ])
    : [[], [], null, { places: new Map(), landscapes: new Map() }];

  const pkgById = new Map(hydratedPkgs.map((p) => [String(p._id), p]));
  const depById = new Map(hydratedDeps.map((d) => [String(d._id), d]));

  let priceStats = null;
  if (rawBounds && rawBounds.minAvailablePrice != null) {
    let cheapestSlug = rawBounds.cheapestSlug || '';
    let cheapestTitle = rawBounds.cheapestTitle || '';
    if ((!cheapestSlug || !cheapestTitle) && rawBounds.cheapestPkgId) {
      const hit = pkgById.get(String(rawBounds.cheapestPkgId));
      if (hit) {
        cheapestSlug = hit.slug;
        cheapestTitle = hit.title;
      } else {
        const cPkg = await TripPackage.findById(rawBounds.cheapestPkgId, 'slug title').lean();
        if (cPkg) {
          cheapestSlug = cPkg.slug;
          cheapestTitle = cPkg.title;
        }
      }
    }
    priceStats = {
      minAvailablePrice: rawBounds.minAvailablePrice,
      maxAvailablePrice: rawBounds.maxAvailablePrice,
      cheapestPackageSlug: cheapestSlug,
      cheapestPackageTitle: cheapestTitle,
      availableCount: rawBounds.availableCount || 0,
    };
  }

  const items = rows.map((row) => {
    const pkg = pkgById.get(String(row._id)) || row;
    const nextDep = row.nextDepId ? depById.get(String(row.nextDepId)) || null : null;
    const rating = sortKey === 'rating_desc'
      ? (row._ratingDoc
        ? { average: Math.round(row._ratingDoc.average * 10) / 10, count: row._ratingDoc.count }
        : { average: null, count: 0 })
      : (deferredRatings?.get(String(row._id)) || { average: null, count: 0 });
    const card = {
      _id: pkg._id,
      slug: pkg.slug,
      title: pkg.title,
      destination: pkg.destination,
      region: pkg.region,
      country: pkg.country,
      startLocation: pkg.startLocation,
      categories: pkg.categories,
      activities: pkg.activities || [],
      durationDays: pkg.durationDays,
      durationNights: pkg.durationNights,
      coverImage: pkg.coverImage,
      coverAlt: pkg.media?.[0]?.caption || pkg.media?.[0]?.attractionName || '',
      coverMedia: pkg.media?.[0] || null,
      summary: pkg.summary,
      currency: pkg.currency,
      priceFrom: row.priceFrom,
      nextDeparture: nextDep ? presentDeparture(nextDep) : null,
      departureCount: row.departureCount,
      seatsLeftNext: row.seatsLeftNext,
      rating,
      coordinates: pkg.coordinates || null,
      pickupCoordinates: pkg.pickupCoordinates || null,
      operator: publicOperator(opMap.get(String(pkg.operator))),
      isDemo: pkg.isDemo,
    };
    return withPlaces(card, pkg, lookup);
  });

  const last = rows.length ? rows[rows.length - 1] : null;
  const nextCursor = hasMore && last
    ? encodeCursor({ s: sortKey, v: Number(last._sortVal), id: String(last._id) })
    : null;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    items,
    total,
    page: parsedCursor ? null : page,
    limit,
    totalPages,
    hasMore,
    nextCursor,
    priceStats,
  };
}

async function ratingSummary(packageId) {
  const reviews = await Review.find({ package: packageId, hidden: false }).populate('user', 'name').sort({ createdAt: -1 }).lean();
  const avg = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : null;
  return {
    average: avg ? Math.round(avg * 10) / 10 : null,
    count: reviews.length,
    items: reviews.map((r) => ({ _id: r._id, rating: r.rating, comment: r.comment, createdAt: r.createdAt, author: r.user ? r.user.name.split(' ')[0] : 'Traveller' })),
  };
}

module.exports = {
  isVerified,
  placeLookup,
  resolveDirectorySlugs,
  withPlaces,
  availabilityOf,
  publicOperator,
  presentCard,
  presentDeparture,
  isBookable,
  isBookableAt,
  listCards,
  loadCatalogRowsLight,
  queryTripCards,
  departuresByPackage,
  approvedOperatorMap,
  ratingSummary,
  upcomingFilter,
};
