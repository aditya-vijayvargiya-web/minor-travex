/* Live catalogue: the real API behind the traveller screens. Function names and return shapes
   match the prototype's sample store (src/v01/data/store.js) so components are shared. */
import api, { registerMutationHook } from './api.js';
import { toTripParams } from './tripParams.js';

export { toTripParams, upcomingMonths } from './tripParams.js';

export const SORTS = [
  { value: 'departure', label: 'Soonest departure' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'duration', label: 'Shortest first' },
  { value: 'rating_desc', label: 'Highest rated' },
];

const MEM_CACHE = new Map();
const IN_FLIGHT = new Map();
const SWR_PREFIX = 'travex:swr:v1:';

function readSwr(cacheKey) {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(`${SWR_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.expiresAt <= Date.now()) {
      window.sessionStorage.removeItem(`${SWR_PREFIX}${cacheKey}`);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function writeSwr(cacheKey, data, ttlMs) {
  if (typeof window === 'undefined' || !window.sessionStorage || data === undefined || !ttlMs) return;
  try {
    window.sessionStorage.setItem(
      `${SWR_PREFIX}${cacheKey}`,
      JSON.stringify({ data, expiresAt: Date.now() + ttlMs }),
    );
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function setMemCache(cacheKey, data, ttlMs, { swrTtlMs = 0 } = {}) {
  if (data === undefined || ttlMs <= 0) return;
  if (MEM_CACHE.size > 100) {
    const oldestKey = MEM_CACHE.keys().next().value;
    if (oldestKey !== undefined) MEM_CACHE.delete(oldestKey);
  }
  MEM_CACHE.set(cacheKey, { data, expiresAt: Date.now() + ttlMs });
  if (swrTtlMs > 0) writeSwr(cacheKey, data, swrTtlMs);
}

function cachedGet(cacheKey, ttlMs, fetcher, { swrTtlMs = 0 } = {}) {
  const now = Date.now();
  const hit = MEM_CACHE.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return Promise.resolve(hit.data);
  }
  if (swrTtlMs > 0) {
    const swrHit = readSwr(cacheKey);
    if (swrHit !== null) {
      setMemCache(cacheKey, swrHit, Math.min(ttlMs, 60_000));
      return Promise.resolve(swrHit);
    }
  }
  if (IN_FLIGHT.has(cacheKey)) {
    return IN_FLIGHT.get(cacheKey);
  }
  const p = Promise.resolve()
    .then(fetcher)
    .then((data) => {
      setMemCache(cacheKey, data, ttlMs, { swrTtlMs });
      return data;
    })
    .finally(() => {
      IN_FLIGHT.delete(cacheKey);
    });
  IN_FLIGHT.set(cacheKey, p);
  return p;
}

export function clearCatalogCache() {
  MEM_CACHE.clear();
  IN_FLIGHT.clear();
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const keys = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(SWR_PREFIX)) keys.push(k);
      }
      for (const k of keys) window.sessionStorage.removeItem(k);
    } catch { /* ignore */ }
  }
}

registerMutationHook(clearCatalogCache);

export const listTrips = (filters) => {
  const params = toTripParams(filters);
  const sig = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return cachedGet(`trips:${sig}`, 30_000, () => api.get('/trips', { params }));
};
export const getTripMeta = () => cachedGet('trips:meta', 180_000, () => api.get('/trips/meta'), { swrTtlMs: 180_000 });
export const getTrip = (slug) => cachedGet(`trip:${slug}`, 20_000, () => api.get(`/trips/${encodeURIComponent(slug)}`));
export const getAuthCapabilities = () => cachedGet('auth:capabilities', 60_000, () => api.get('/auth/capabilities'));
export const getOrganisers = () => cachedGet('organisers', 120_000, () => api.get('/organisers'), { swrTtlMs: 90_000 });
export const getLandscapes = () => cachedGet('india:landscapes', 300_000, () => api.get('/india/landscapes'), { swrTtlMs: 180_000 });
export const getLandscape = (slug) => cachedGet(`india:landscape:${slug}`, 180_000, () => api.get(`/india/landscapes/${encodeURIComponent(slug)}`), { swrTtlMs: 120_000 });
export const getCities = () => cachedGet('india:cities', 180_000, () => api.get('/india/cities'), { swrTtlMs: 120_000 });
export const getPlace = (slug) => cachedGet(`india:place:${slug}`, 180_000, () => api.get(`/india/places/${encodeURIComponent(slug)}`), { swrTtlMs: 120_000 });
export const getPlaces = () => cachedGet('india:places', 300_000, () => api.get('/india/places'), { swrTtlMs: 300_000 });

export const getHomeBundle = () => cachedGet(
  'trips:home',
  30_000,
  async () => {
    const data = await api.get('/trips/home');
    if (data?.trips) setMemCache('trips:available=true&limit=6&optimize=false', data.trips, 30_000);
    if (Array.isArray(data?.landscapes)) setMemCache('india:landscapes', data.landscapes, 300_000, { swrTtlMs: 180_000 });
    if (Array.isArray(data?.cities)) setMemCache('india:cities', data.cities, 180_000, { swrTtlMs: 120_000 });
    if (Array.isArray(data?.organisers)) setMemCache('organisers', data.organisers, 120_000, { swrTtlMs: 90_000 });
    if (Array.isArray(data?.places)) setMemCache('india:places', data.places, 300_000, { swrTtlMs: 300_000 });
    return data;
  },
  { swrTtlMs: 45_000 },
);

export const getExploreBundle = () => cachedGet(
  'india:explore_bundle',
  180_000,
  async () => {
    const data = await api.get('/india/explore-bundle');
    if (Array.isArray(data?.landscapes)) setMemCache('india:landscapes', data.landscapes, 300_000, { swrTtlMs: 180_000 });
    if (Array.isArray(data?.cities)) setMemCache('india:cities', data.cities, 180_000, { swrTtlMs: 120_000 });
    if (Array.isArray(data?.chapters)) {
      for (const ch of data.chapters) {
        if (ch?.slug) setMemCache(`india:landscape:${ch.slug}`, ch, 180_000, { swrTtlMs: 120_000 });
      }
    }
    if (Array.isArray(data?.stories)) {
      for (const st of data.stories) {
        if (st?.slug) setMemCache(`india:place:${st.slug}`, st, 180_000, { swrTtlMs: 120_000 });
      }
    }
    return data;
  },
  { swrTtlMs: 120_000 },
);

export function prefetchTrip(slug) {
  if (!slug || typeof window === 'undefined') return;
  getTrip(slug).catch(() => {});
}

export function prefetchExploreBundle() {
  if (typeof window === 'undefined') return;
  getExploreBundle().catch(() => {});
}

export function prefetchTripMeta() {
  if (typeof window === 'undefined') return;
  getTripMeta().catch(() => {});
}
