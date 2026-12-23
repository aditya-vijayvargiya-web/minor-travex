/* Live catalogue: the real API behind the traveller screens. Function names and return shapes
   match the prototype's sample store (src/v01/data/store.js) so components are shared. */
import api from './api.js';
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

function cachedGet(cacheKey, ttlMs, fetcher) {
  const now = Date.now();
  const hit = MEM_CACHE.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return Promise.resolve(hit.data);
  }
  if (IN_FLIGHT.has(cacheKey)) {
    return IN_FLIGHT.get(cacheKey);
  }
  const p = Promise.resolve()
    .then(fetcher)
    .then((data) => {
      if (data !== undefined && ttlMs > 0) {
        if (MEM_CACHE.size > 80) {
          const oldestKey = MEM_CACHE.keys().next().value;
          if (oldestKey !== undefined) MEM_CACHE.delete(oldestKey);
        }
        MEM_CACHE.set(cacheKey, { data, expiresAt: Date.now() + ttlMs });
      }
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
}

export const listTrips = (filters) => {
  const params = toTripParams(filters);
  const sig = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return cachedGet(`trips:${sig}`, 20_000, () => api.get('/trips', { params }));
};
export const getTripMeta = () => cachedGet('trips:meta', 180_000, () => api.get('/trips/meta'));
export const getTrip = (slug) => cachedGet(`trip:${slug}`, 20_000, () => api.get(`/trips/${encodeURIComponent(slug)}`));
export const getAuthCapabilities = () => cachedGet('auth:capabilities', 60_000, () => api.get('/auth/capabilities'));
export const getOrganisers = () => cachedGet('organisers', 120_000, () => api.get('/organisers'));
export const getLandscapes = () => cachedGet('india:landscapes', 300_000, () => api.get('/india/landscapes'));
export const getLandscape = (slug) => cachedGet(`india:landscape:${slug}`, 180_000, () => api.get(`/india/landscapes/${encodeURIComponent(slug)}`));
export const getCities = () => cachedGet('india:cities', 180_000, () => api.get('/india/cities'));
export const getPlace = (slug) => cachedGet(`india:place:${slug}`, 180_000, () => api.get(`/india/places/${encodeURIComponent(slug)}`));
export const getPlaces = () => cachedGet('india:places', 300_000, () => api.get('/india/places'));

