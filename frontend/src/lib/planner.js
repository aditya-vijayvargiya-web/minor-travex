/* Client API helpers for TraveX's dynamic route, explore, comparison, itinerary, add-ons,
   budget, currency, and saved-plans backend endpoints. */
import api from './api';
import { readRecentRoutes, pushRecentRoute, clearRecentRoutes } from './plannerStorage';

export { readRecentRoutes, pushRecentRoute, clearRecentRoutes };

export const autocompleteLocations = (q, { limit = 8, external = true } = {}) =>
  api.get('/locations/autocomplete', { params: { q, limit, ...(external ? {} : { external: 0 }) } });

export const reverseLocation = (lat, lng) =>
  api.get('/locations/reverse', { params: { lat, lng } });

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

export const getProvidersStatus = () => api.get('/planner/providers');

export const getDestinationSeason = ({ q, state = '', days = 4 }) =>
  api.get('/planner/season', {
    params: { q, ...(state ? { state } : {}), days },
  });

export const explorePlace = ({ q, lat, lng, startDate, endDate, category = 'all', travellers, travellerAges } = {}) =>
  api.get('/planner/explore', {
    params: {
      ...(q ? { q } : {}),
      ...(lat != null && lng != null ? { lat, lng } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      ...(category && category !== 'all' ? { category } : {}),
      ...(travellers ? { travellers } : {}),
      ...(Array.isArray(travellerAges) && travellerAges.length ? { travellerAges: travellerAges.join(',') } : {}),
    },
  });

export const compareRoute = (payload) => api.post('/planner/compare', payload);
export const generateItinerary = (payload) => api.post('/planner/itinerary', payload);
export const modifyRoadmap = (payload) => api.post('/planner/modify', payload);
export const buildChecklist = (payload) => api.post('/planner/checklist', payload);
export const getAddOns = (params) => api.get('/planner/addons', { params });
export const getPackagePricing = (payload) => api.post('/planner/package-pricing', payload);
export const optimizeTrip = (payload) => api.post('/planner/optimize', payload);
export const recalculateBudget = (payload) => api.post('/planner/budget', payload);
export const convertCurrency = (amount, from = 'INR', to = 'USD') =>
  api.get('/planner/currency', { params: { amount, from, to } });

export const getSavedPlans = () => api.get('/planner/saved');
export const saveItinerary = (payload) => api.post('/planner/itineraries', payload);
export const updateSavedItinerary = (id, payload) => api.put(`/planner/itineraries/${id}`, payload);
export const deleteSavedItinerary = (id) => api.delete(`/planner/itineraries/${id}`);
export const shareSavedItinerary = (id) => api.post(`/planner/itineraries/${id}/share`, {});
export const getSharedItinerary = (token) => api.get(`/planner/itineraries/shared/${encodeURIComponent(token)}`);

export const addFavouriteDestination = (place) => api.post('/planner/favourites', place);
export const removeFavouriteDestination = (name) =>
  api.delete(`/planner/favourites/${encodeURIComponent(name)}`);
