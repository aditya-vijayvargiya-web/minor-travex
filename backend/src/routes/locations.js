const router = require('express').Router();
const { Place } = require('../models');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest } = require('../utils/http');
const { escapeRegex } = require('../utils/text');
const { isSet, cleanEnv } = require('../config/sentinel');
const { rateLimit } = require('../middleware/rateLimit');
const { searchLocations, resolveLocation, reverseGeocode, getGeocodingProviders } = require('../services/providers/geocoding');
const { computeRoute, getRoutingProviders } = require('../services/providers/routing');
const { getPoiProviders } = require('../services/providers/attractions');
const { fetchGooglePlacePhotoBuffer } = require('../services/providers/media');
const { DEFAULT_USER_AGENT } = require('../services/providers/httpClient');
const { effectiveLang } = require('../utils/locale');
const { reqMsg } = require('../locales/messages');

const ALLOWED_WIKI_IMAGE_HOSTS = new Set(['thumb.wikimedia.org', 'upload.wikimedia.org']);
const WIKI_IMAGE_CACHE = new Map();
const WIKI_IMAGE_INFLIGHT = new Map();
const MAX_WIKI_CACHE_ENTRIES = 180;
const WIKI_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function parseSafeWikimediaImageUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || s.length > 1200) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
    if (!ALLOWED_WIKI_IMAGE_HOSTS.has(u.hostname)) return null;
    if (!u.pathname.startsWith('/wikipedia/commons/')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

async function fetchWikimediaImageUncached(safeUrl, attempt = 0) {
  const res = await fetch(safeUrl, {
    headers: { 'User-Agent': DEFAULT_USER_AGENT },
    signal: AbortSignal.timeout(8000),
  });
  if ((res.status === 429 || res.status === 503) && attempt === 0) {
    await new Promise((r) => setTimeout(r, 650));
    return fetchWikimediaImageUncached(safeUrl, 1);
  }
  if (!res.ok) return null;
  const contentType = res.headers.get('content-type') || 'image/jpeg';
  if (!/^image\/(jpeg|jpg|png|webp)/i.test(contentType)) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > 8 * 1024 * 1024) return null;
  const entry = { buffer: buf, contentType, expiresAt: Date.now() + WIKI_CACHE_TTL_MS };
  if (WIKI_IMAGE_CACHE.size >= MAX_WIKI_CACHE_ENTRIES) {
    const oldestKey = WIKI_IMAGE_CACHE.keys().next().value;
    if (oldestKey) WIKI_IMAGE_CACHE.delete(oldestKey);
  }
  WIKI_IMAGE_CACHE.set(safeUrl, entry);
  return entry;
}

async function fetchWikimediaImageWithCache(safeUrl) {
  const cached = WIKI_IMAGE_CACHE.get(safeUrl);
  if (cached && cached.expiresAt > Date.now()) {
    // Refresh insertion order for lightweight LRU behavior
    WIKI_IMAGE_CACHE.delete(safeUrl);
    WIKI_IMAGE_CACHE.set(safeUrl, cached);
    return cached;
  }
  WIKI_IMAGE_CACHE.delete(safeUrl);

  if (WIKI_IMAGE_INFLIGHT.has(safeUrl)) {
    return WIKI_IMAGE_INFLIGHT.get(safeUrl);
  }
  const p = fetchWikimediaImageUncached(safeUrl).finally(() => {
    WIKI_IMAGE_INFLIGHT.delete(safeUrl);
  });
  WIKI_IMAGE_INFLIGHT.set(safeUrl, p);
  return p;
}
const { msg } = require('../locales/messages');

const geoLimiter = rateLimit({ windowMs: 60000, max: 60, name: 'locations', store: 'fast' });

router.get('/', asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const kind = ['city', 'destination'].includes(req.query.kind) ? req.query.kind : null;
  const filter = { contentStatus: 'published' };
  if (kind) filter.kind = kind;
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ name: rx }, { state: rx }, { aliases: rx }];
  }
  const places = await Place.find(filter, 'slug name kind placeType state country coordinates aliases featured')
    .sort({ featured: -1, order: 1, name: 1 })
    .limit(50)
    .lean();
  res.json({ success: true, data: places });
}));

router.get('/autocomplete', geoLimiter, asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const limit = Math.min(12, Math.max(1, Number(req.query.limit) || 8));
  const includeExternal = req.query.external !== '0';
  const result = await searchLocations(q, { limit, includeExternal, lang: effectiveLang(req) });
  res.json({ success: true, data: result });
}));

router.get('/reverse', geoLimiter, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { lat, lng } = req.query;
  const out = await reverseGeocode(lat, lng, { lang });
  if (!out.ok) throw badRequest(out.error || msg(lang, 'planner.routeLocationsUnresolved'));
  res.json({ success: true, data: out.location });
}));

function parseCoordPair(latRaw, lngRaw, nameRaw) {
  if (latRaw == null && lngRaw == null) return null;
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { invalid: true };
  }
  const cleanName = String(nameRaw || '').trim();
  return {
    name: cleanName || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    label: cleanName || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    lat,
    lng,
    source: 'user_coords',
  };
}

router.get('/route', geoLimiter, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const fromRaw = String(req.query.from || '').trim();
  const toRaw = String(req.query.to || '').trim();
  const fromCoords = parseCoordPair(req.query.fromLat, req.query.fromLng, fromRaw);
  const toCoords = parseCoordPair(req.query.toLat, req.query.toLng, toRaw);

  if (fromCoords?.invalid || toCoords?.invalid) {
    throw badRequest(msg(lang, 'planner.routeLocationsUnresolved'));
  }
  if ((!fromRaw && !fromCoords) || (!toRaw && !toCoords)) {
    throw badRequest(msg(lang, 'planner.missingOriginOrDestination'));
  }

  const waypointList = req.query.waypoints
    ? String(req.query.waypoints).split('|').map((s) => s.trim()).filter(Boolean).slice(0, 4)
    : [];

  const resolved = await Promise.all([
    fromCoords ? resolveLocation(fromCoords, { lang }) : resolveLocation(fromRaw, { lang }),
    ...waypointList.map((w) => resolveLocation(w, { lang })),
    toCoords ? resolveLocation(toCoords, { lang }) : resolveLocation(toRaw, { lang }),
  ]);

  const origin = resolved[0];
  const destination = resolved[resolved.length - 1];
  const waypoints = resolved.slice(1, -1).filter(Boolean);

  if (!origin || !destination) throw badRequest(msg(lang, 'planner.routeLocationsUnresolved'));

  const route = await computeRoute([origin, ...waypoints, destination], {
    includeAlternatives: req.query.alternatives !== '0',
  });
  res.json({
    success: true,
    data: { origin, destination, waypoints, route },
  });
}));

// Exposes only non-secret map display configuration and active adapter inventory.
router.get('/config', (req, res) => {
  const raw = (process.env.MAP_PROVIDER || 'leaflet').toLowerCase();
  const requestedProvider = ['leaflet', 'google', 'mapbox'].includes(raw) ? raw : 'leaflet';
  const googleMapsConfigured = isSet(process.env.GOOGLE_MAPS_API_KEY);
  const mapboxConfigured = isSet(process.env.MAPBOX_ACCESS_TOKEN);
  const graphHopperConfigured = isSet(process.env.GRAPHHOPPER_API_KEY);
  const openTripMapConfigured = isSet(process.env.OPENTRIPMAP_API_KEY);
  const geocodingProviders = getGeocodingProviders();
  const routingProviders = getRoutingProviders();
  const poiProviders = getPoiProviders();
  res.json({
    success: true,
    data: {
      provider: 'leaflet',
      renderer: 'leaflet',
      requestedProvider,
      supportedProviders: [...new Set([
        'leaflet',
        ...geocodingProviders,
        ...routingProviders,
        ...poiProviders,
      ])],
      availableByCapability: {
        mapRenderer: ['leaflet'],
        geocoding: geocodingProviders,
        routing: routingProviders,
        pois: poiProviders,
      },
      fallback: 'leaflet',
      googleMapsConfigured,
      mapboxConfigured,
      graphHopperConfigured,
      openTripMapConfigured,
      mapboxPublicToken: requestedProvider === 'mapbox' && cleanEnv(process.env.MAPBOX_ACCESS_TOKEN).startsWith('pk.')
        ? cleanEnv(process.env.MAPBOX_ACCESS_TOKEN)
        : '',
    },
  });
});

router.get('/photo', geoLimiter, asyncHandler(async (req, res) => {
  const ref = String(req.query.ref || '').trim();
  if (!ref || !/^[A-Za-z0-9_-]{12,512}$/.test(ref)) {
    res.status(400).json({ success: false, error: reqMsg(req, 'misc.invalidPhotoRef') });
    return;
  }
  const width = Math.min(1600, Math.max(300, Number(req.query.w) || 960));
  const out = await fetchGooglePlacePhotoBuffer(ref, { maxWidth: width });
  if (!out) {
    res.status(404).end();
    return;
  }
  res.set({
    'Content-Type': out.contentType,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(out.buffer);
}));

router.get('/wikimedia-thumb', asyncHandler(async (req, res) => {
  const safeUrl = parseSafeWikimediaImageUrl(req.query.url);
  if (!safeUrl) {
    res.status(400).json({ success: false, error: reqMsg(req, 'misc.invalidWikimediaUrl') });
    return;
  }
  const entry = await fetchWikimediaImageWithCache(safeUrl).catch(() => null);
  if (!entry) {
    res.status(404).end();
    return;
  }
  res.set({
    'Content-Type': entry.contentType,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(entry.buffer);
}));

module.exports = router;
