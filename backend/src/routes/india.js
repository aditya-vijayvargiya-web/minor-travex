// Public, read-only India content directory: landscapes, cities, destinations, and the real
// published packages linked to them. Related packages are derived at request time from
// TripPackage.destinationRefs / departureCityRefs, so they can never point at a stale listing.
const router = require('express').Router();
const { Landscape, Place, Operator, TripPackage } = require('../models');
const { asyncHandler } = require('../middleware/errorHandler');
const { notFoundErr } = require('../utils/http');
const { listCards } = require('../services/trips');
const { wrapCached } = require('../services/cache');
const { reqMsg } = require('../locales/messages');

const PUBLISHED = { contentStatus: 'published' };
const PLACE_SUMMARY = 'slug name kind placeType state country featured intro theme landmarks experiences assets';
const indiaTtl = () => Math.max(10, Number(process.env.CACHE_TTL_INDIA_PLACES_SEC) || 300);

router.use((req, res, next) => {
  res.set('Cache-Control', 'public, max-age=120, s-maxage=300, stale-while-revalidate=600');
  next();
});

const toImageMeta = (a) => (a && a.status === 'available' && a.url
  ? { url: a.url, alt: a.alt || '', credit: a.credit || '', licence: a.licence || '', sourceUrl: a.sourceUrl || '' }
  : null);

const photoAssetsOf = (assets) => (assets || []).filter((a) => a.kind === 'photo' && a.status === 'available' && a.url);

const landmarkOut = (m) => {
  const imageMeta = toImageMeta(m.asset);
  return {
    slug: m.slug,
    name: m.name,
    kind: m.kind,
    description: m.description,
    asset: m.asset || null,
    imageUrl: imageMeta?.url || '',
    imageMeta,
  };
};

const landscapeOut = (l) => {
  const photos = photoAssetsOf(l.assets);
  const imageMeta = toImageMeta(photos[0]);
  return {
    slug: l.slug,
    name: l.name,
    order: l.order,
    tagline: l.tagline,
    intro: l.intro,
    palette: l.palette,
    assets: l.assets,
    imageUrl: imageMeta?.url || '',
    imageMeta,
    gallery: photos.map(toImageMeta).filter(Boolean),
  };
};

const placeOut = (p) => {
  const photos = photoAssetsOf(p.assets);
  const imageMeta = toImageMeta(photos[0]);
  return {
    slug: p.slug,
    name: p.name,
    kind: p.kind,
    placeType: p.placeType,
    state: p.state,
    country: p.country,
    featured: p.featured,
    intro: p.intro,
    theme: p.theme,
    experiences: p.experiences,
    assets: p.assets,
    imageUrl: imageMeta?.url || '',
    imageMeta,
    gallery: photos.map(toImageMeta).filter(Boolean),
    landmarks: (p.landmarks || []).map(landmarkOut),
  };
};

const hasAny = (ids, set) => (ids || []).some((id) => set.has(String(id)));

// Published, bookable-or-not cards for packages linked to any of `placeIds`.
async function tripsFor(placeIds, field = 'destinationRefs') {
  if (!placeIds.length) return [];
  const rows = await listCards({ [field]: { $in: placeIds } });
  return rows.map((r) => r.card);
}

// GET /api/india/places: every published place (summary), for search suggestions.
async function getPlacesSummaryData() {
  return wrapCached('india:places', {
    ttlSec: indiaTtl(),
    staleTtlSec: 1800,
    fetcher: async () => {
      const places = await Place.find(PUBLISHED, 'slug name kind placeType state featured aliases theme landscapes').sort({ featured: -1, order: 1, name: 1 }).populate('landscapes', 'slug').lean();
      return places.map((p) => ({
        slug: p.slug,
        name: p.name,
        kind: p.kind,
        placeType: p.placeType,
        state: p.state,
        featured: p.featured,
        aliases: p.aliases || [],
        theme: p.theme,
        landscapes: (p.landscapes || []).filter(Boolean).map((l) => l.slug),
      }));
    },
  });
}

router.get('/places', asyncHandler(async (req, res) => {
  const data = await getPlacesSummaryData();
  res.json({ success: true, data });
}));

async function loadPublishedPackageRefs(extraFilter = {}, projection = '_id destinationRefs departureCityRefs') {
  const approvedOps = await Operator.find({ status: 'approved' }, '_id').lean();
  const opIds = approvedOps.map((o) => o._id);
  if (!opIds.length) return [];
  return TripPackage.find(
    {
      status: 'published',
      approvalStatus: { $ne: 'rejected' },
      operator: { $in: opIds },
      ...extraFilter,
    },
    projection,
  ).lean();
}

// GET /api/india/landscapes: the six themes with honest counts (derived live to prevent stale trip counts).
async function getLandscapesData() {
  const compute = async () => {
    const [landscapes, places, pkgs] = await Promise.all([
      Landscape.find(PUBLISHED).sort({ order: 1 }).lean(),
      Place.find(PUBLISHED, '_id landscapes').lean(),
      loadPublishedPackageRefs({ 'destinationRefs.0': { $exists: true } }, '_id destinationRefs'),
    ]);
    return landscapes.map((l) => {
      const ids = new Set(places.filter((p) => hasAny(p.landscapes, new Set([String(l._id)]))).map((p) => String(p._id)));
      return { ...landscapeOut(l), placeCount: ids.size, tripCount: pkgs.filter((p) => hasAny(p.destinationRefs, ids)).length };
    });
  };
  return process.env.NODE_ENV === 'test'
    ? compute()
    : wrapCached('india:landscapes', { ttlSec: indiaTtl(), staleTtlSec: 1800, fetcher: compute });
}

router.get('/landscapes', asyncHandler(async (req, res) => {
  const data = await getLandscapesData();
  res.json({ success: true, data });
}));

// GET /api/india/landscapes/:slug: one theme, its places and real live trips there.
router.get('/landscapes/:slug', asyncHandler(async (req, res) => {
  const slug = String(req.params.slug || '').trim();
  const compute = async () => {
    const l = await Landscape.findOne({ slug, ...PUBLISHED }).lean();
    if (!l) throw notFoundErr(reqMsg(req, 'misc.landscapeNotFound'));
    const places = await Place.find({ landscapes: l._id, ...PUBLISHED }, PLACE_SUMMARY).sort({ featured: -1, order: 1, name: 1 }).lean();
    const trips = await tripsFor(places.map((p) => p._id));
    return { ...landscapeOut(l), places: places.map(placeOut), trips };
  };
  const data = process.env.NODE_ENV === 'test'
    ? await compute()
    : await wrapCached(`india:landscape:${slug}`, { ttlSec: indiaTtl(), fetcher: compute });
  res.json({ success: true, data });
}));

// GET /api/india/cities: the curated city directory with live trip counts.
async function getCitiesData() {
  const compute = async () => {
    const cities = await Place.find({ kind: 'city', featured: true, ...PUBLISHED }, PLACE_SUMMARY).sort({ order: 1 }).lean();
    const cityIds = cities.map((c) => c._id);
    const pkgs = cityIds.length
      ? await loadPublishedPackageRefs(
        { $or: [{ destinationRefs: { $in: cityIds } }, { departureCityRefs: { $in: cityIds } }] },
        'destinationRefs departureCityRefs',
      )
      : [];
    const count = (field, id) => pkgs.filter((p) => hasAny(p[field], new Set([String(id)]))).length;
    return cities.map((c) => ({ ...placeOut(c), tripCounts: { to: count('destinationRefs', c._id), from: count('departureCityRefs', c._id) } }));
  };
  return process.env.NODE_ENV === 'test'
    ? compute()
    : wrapCached('india:cities', { ttlSec: indiaTtl(), staleTtlSec: 1800, fetcher: compute });
}

router.get('/cities', asyncHandler(async (req, res) => {
  const data = await getCitiesData();
  res.json({ success: true, data });
}));

const FEATURED_STORY_SLUGS = ['jaipur', 'varanasi', 'delhi', 'mumbai'];

// GET /api/india/explore-bundle: single cached payload for Explore India page (avoids 13+ round-trips).
async function getExploreBundleData() {
  const compute = async () => {
    const [rawLandscapes, allPlaces, allCards] = await Promise.all([
      Landscape.find(PUBLISHED).sort({ order: 1 }).lean(),
      Place.find(PUBLISHED, `${PLACE_SUMMARY} aliases highlights nearby order`).sort({ featured: -1, order: 1, name: 1 }).lean(),
      listCards({}),
    ]);

    const landscapeById = new Map(rawLandscapes.map((l) => [String(l._id), l]));
    const placeById = new Map(allPlaces.map((p) => [String(p._id), p]));
    const placeBySlug = new Map(allPlaces.map((p) => [p.slug, p]));

    const cardsForPlaceIds = (idSet, field = 'destinationRefs') => (
      allCards
        .filter((r) => (r.pkg?.[field] || []).some((id) => idSet.has(String(id))))
        .map((r) => r.card)
    );

    const landscapes = [];
    const chapters = [];
    for (const l of rawLandscapes) {
      const lid = String(l._id);
      const lPlaces = allPlaces.filter((p) => (p.landscapes || []).some((id) => String(id) === lid));
      const lPlaceIds = new Set(lPlaces.map((p) => String(p._id)));
      const trips = cardsForPlaceIds(lPlaceIds, 'destinationRefs');
      const base = landscapeOut(l);
      landscapes.push({ ...base, placeCount: lPlaceIds.size, tripCount: trips.length });
      chapters.push({ ...base, places: lPlaces.map(placeOut), trips });
    }

    const cities = allPlaces
      .filter((p) => p.kind === 'city' && p.featured)
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map((c) => {
        const cid = new Set([String(c._id)]);
        return {
          ...placeOut(c),
          tripCounts: {
            to: cardsForPlaceIds(cid, 'destinationRefs').length,
            from: cardsForPlaceIds(cid, 'departureCityRefs').length,
          },
        };
      });

    const stories = FEATURED_STORY_SLUGS
      .map((slug) => placeBySlug.get(slug))
      .filter(Boolean)
      .map((p) => {
        const nearbyDocs = (p.nearby || []).map((id) => placeById.get(String(id))).filter(Boolean);
        const to = cardsForPlaceIds(new Set([String(p._id)]), 'destinationRefs');
        const from = p.kind === 'city' ? cardsForPlaceIds(new Set([String(p._id)]), 'departureCityRefs') : [];
        const nearbyTrips = nearbyDocs.length
          ? cardsForPlaceIds(new Set(nearbyDocs.map((n) => String(n._id))), 'destinationRefs')
          : [];
        const seen = new Set(to.map((tr) => String(tr._id)));
        return {
          ...placeOut(p),
          aliases: p.aliases,
          highlights: p.highlights,
          landscapes: (p.landscapes || [])
            .map((id) => landscapeById.get(String(id)))
            .filter(Boolean)
            .map((l) => ({ slug: l.slug, name: l.name, palette: l.palette })),
          nearby: nearbyDocs.map(placeOut),
          relatedPackages: {
            to,
            from,
            nearby: nearbyTrips.filter((tr) => !seen.has(String(tr._id))),
          },
        };
      });

    return { landscapes, chapters, cities, stories };
  };

  return process.env.NODE_ENV === 'test'
    ? compute()
    : wrapCached('india:explore_bundle', { ttlSec: indiaTtl(), staleTtlSec: 1800, fetcher: compute });
}

router.get('/explore-bundle', asyncHandler(async (req, res) => {
  const data = await getExploreBundleData();
  res.json({ success: true, data });
}));

// GET /api/india/places/:slug: a city or destination with landmarks, nearby places and live related trips.
router.get('/places/:slug', asyncHandler(async (req, res) => {
  const slug = String(req.params.slug || '').trim();
  const compute = async () => {
    const p = await Place.findOne({ slug, ...PUBLISHED })
      .populate({ path: 'landscapes', match: PUBLISHED, select: 'slug name palette' })
      .populate({ path: 'nearby', match: PUBLISHED, select: PLACE_SUMMARY })
      .lean();
    if (!p) throw notFoundErr(reqMsg(req, 'misc.placeNotFound'));
    const nearby = (p.nearby || []).filter(Boolean);
    const [to, from, nearbyTrips] = await Promise.all([
      tripsFor([p._id], 'destinationRefs'),
      p.kind === 'city' ? tripsFor([p._id], 'departureCityRefs') : [],
      tripsFor(nearby.map((n) => n._id), 'destinationRefs'),
    ]);
    const seen = new Set(to.map((t) => String(t._id)));
    return {
      ...placeOut(p),
      aliases: p.aliases,
      highlights: p.highlights,
      landscapes: (p.landscapes || []).filter(Boolean).map((l) => ({ slug: l.slug, name: l.name, palette: l.palette })),
      nearby: nearby.map(placeOut),
      relatedPackages: {
        to, // trips that go to this place
        from, // trips that depart from this city
        nearby: nearbyTrips.filter((t) => !seen.has(String(t._id))), // trips to nearby places
      },
    };
  };
  const data = process.env.NODE_ENV === 'test'
    ? await compute()
    : await wrapCached(`india:place:${slug}`, { ttlSec: indiaTtl(), fetcher: compute });
  res.json({ success: true, data });
}));

router.getPlacesSummaryData = getPlacesSummaryData;
router.getLandscapesData = getLandscapesData;
router.getCitiesData = getCitiesData;
router.getExploreBundleData = getExploreBundleData;

module.exports = router;
