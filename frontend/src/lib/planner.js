/* Client API helpers for TraveX's dynamic route, explore, comparison, itinerary, add-ons,
   budget, currency, and saved-plans backend endpoints. */
import api from './api';
import { readRecentRoutes, pushRecentRoute, clearRecentRoutes } from './plannerStorage';

export { readRecentRoutes, pushRecentRoute, clearRecentRoutes };

const sigCfg = (opts, extra = {}) => ({
  ...extra,
  ...(opts?.signal ? { signal: opts.signal } : {}),
});

export const autocompleteLocations = (q, { limit = 8, external = true, signal } = {}) =>
  api.get('/locations/autocomplete', { params: { q, limit, ...(external ? {} : { external: 0 }) }, ...(signal ? { signal } : {}) });

export const reverseLocation = (lat, lng, opts) =>
  api.get('/locations/reverse', sigCfg(opts, { params: { lat, lng } }));

export const getRouteData = ({ from, to, fromLoc, toLoc, waypoints = [], signal } = {}) => {
  const params = {
    from: from || fromLoc?.name || '',
    to: to || toLoc?.name || '',
  };
  if (fromLoc && Number.isFinite(Number(fromLoc.lat)) && Number.isFinite(Number(fromLoc.lng))) {
    params.fromLat = Number(fromLoc.lat);
    params.fromLng = Number(fromLoc.lng);
  }
  if (toLoc && Number.isFinite(Number(toLoc.lat)) && Number.isFinite(Number(toLoc.lng))) {
    params.toLat = Number(toLoc.lat);
    params.toLng = Number(toLoc.lng);
  }
  if (waypoints.length) {
    params.waypoints = waypoints
      .map((w) => (typeof w === 'string' ? w : (w?.lat != null && w?.lng != null ? `${w.lat},${w.lng}` : w?.name || '')))
      .filter(Boolean)
      .join('|');
  }
  return api.get('/locations/route', { params, ...(signal ? { signal } : {}) });
};

export const getProvidersStatus = (opts) => api.get('/planner/providers', sigCfg(opts));

export const getDestinationSeason = ({ q, state = '', days = 4 }, opts) =>
  api.get('/planner/season', sigCfg(opts, {
    params: { q, ...(state ? { state } : {}), days },
  }));

export const explorePlace = ({ q, lat, lng, startDate, endDate, category = 'all', travellers, travellerAges } = {}, opts) =>
  api.get('/planner/explore', sigCfg(opts, {
    params: {
      ...(q ? { q } : {}),
      ...(lat != null && lng != null ? { lat, lng } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      ...(category && category !== 'all' ? { category } : {}),
      ...(travellers ? { travellers } : {}),
      ...(Array.isArray(travellerAges) && travellerAges.length ? { travellerAges: travellerAges.join(',') } : {}),
    },
  }));

export const compareRoute = (payload, opts) => api.post('/planner/compare', payload, sigCfg(opts));
export const generateItinerary = (payload, opts) => api.post('/planner/itinerary', payload, sigCfg(opts));
export const modifyRoadmap = (payload, opts) => api.post('/planner/modify', payload, sigCfg(opts));
export const buildChecklist = (payload, opts) => api.post('/planner/checklist', payload, sigCfg(opts));
export const getAddOns = (params, opts) => api.get('/planner/addons', sigCfg(opts, { params }));
export const getPackagePricing = (payload, opts) => api.post('/planner/package-pricing', payload, sigCfg(opts));
export const optimizeTrip = (payload, opts) => api.post('/planner/optimize', payload, sigCfg(opts));
export const recalculateBudget = (payload, opts) => api.post('/planner/budget', payload, sigCfg(opts));
export const convertCurrency = (amount, from = 'INR', to = 'USD', opts) =>
  api.get('/planner/currency', sigCfg(opts, { params: { amount, from, to } }));

export const getSavedPlans = () => api.get('/planner/saved');
export const saveItinerary = (payload) => api.post('/planner/itineraries', payload);
export const updateSavedItinerary = (id, payload) => api.put(`/planner/itineraries/${id}`, payload);
export const deleteSavedItinerary = (id) => api.delete(`/planner/itineraries/${id}`);
export const shareSavedItinerary = (id) => api.post(`/planner/itineraries/${id}/share`, {});
export const getSharedItinerary = (token) => api.get(`/planner/itineraries/shared/${encodeURIComponent(token)}`);

export const addFavouriteDestination = (place) => api.post('/planner/favourites', place);
export const removeFavouriteDestination = (name) =>
  api.delete(`/planner/favourites/${encodeURIComponent(name)}`);
