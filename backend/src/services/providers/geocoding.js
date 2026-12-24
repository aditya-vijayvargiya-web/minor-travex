/* Location autocomplete, forward geocoding, and reverse geocoding.
   Combines published MongoDB directory places with OpenStreetMap Nominatim and Photon,
   plus optional Google Geocoding / Mapbox adapters when API keys are configured. */
const mongoose = require('mongoose');
const { Place, GeoLocation, TravelDestination } = require('../../models');
const { cleanEnv, isSet } = require('../../config/sentinel');
const { escapeRegex } = require('../../utils/text');
const { catalogCache } = require('../cache/catalogCache');
const { normalizeLanguage } = require('../../utils/locale');
const { fetchJson } = require('./httpClient');
const { cachedFetch } = require('./cache');

const GEO_TTL_MS = 24 * 60 * 60 * 1000;
const INDIA_COORDS_RE = /^[a-z0-9\s.,'-]+$/i;
const INDIA_VIEWBOX = { west: 68.0, south: 6.4, east: 97.6, north: 37.2 };

function isIndianLocation(item) {
  if (!item) return false;
  const cc = String(item.countryCode || '').toUpperCase();
  const country = String(item.country || '').toLowerCase();
  if (cc === 'IN' || country === 'india') return true;
  const lat = Number(item.lat);
  const lng = Number(item.lng);
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= INDIA_VIEWBOX.south && lat <= INDIA_VIEWBOX.north
    && lng >= INDIA_VIEWBOX.west && lng <= INDIA_VIEWBOX.east
    && !cc;
}

// Emergency coordinate fallback ONLY used when external geocoding is offline and Place DB has no match.
const OFFLINE_FALLBACK_COORDS = {
  delhi: { lat: 28.6139, lng: 77.2090, state: 'Delhi', country: 'India', countryCode: 'IN' },
  'new delhi': { lat: 28.6139, lng: 77.2090, state: 'Delhi', country: 'India', countryCode: 'IN' },
  mumbai: { lat: 19.0760, lng: 72.8777, state: 'Maharashtra', country: 'India', countryCode: 'IN' },
  indore: { lat: 22.7196, lng: 75.8577, state: 'Madhya Pradesh', country: 'India', countryCode: 'IN' },
  bhopal: { lat: 23.2599, lng: 77.4126, state: 'Madhya Pradesh', country: 'India', countryCode: 'IN' },
  jabalpur: { lat: 23.1815, lng: 79.9864, state: 'Madhya Pradesh', country: 'India', countryCode: 'IN' },
  ujjain: { lat: 23.1765, lng: 75.7885, state: 'Madhya Pradesh', country: 'India', countryCode: 'IN' },
  gwalior: { lat: 26.2183, lng: 78.1828, state: 'Madhya Pradesh', country: 'India', countryCode: 'IN' },
  khajuraho: { lat: 24.8318, lng: 79.9199, state: 'Madhya Pradesh', country: 'India', countryCode: 'IN' },
  manali: { lat: 32.2432, lng: 77.1892, state: 'Himachal Pradesh', country: 'India', countryCode: 'IN' },
  goa: { lat: 15.2993, lng: 74.1240, state: 'Goa', country: 'India', countryCode: 'IN' },
  jaipur: { lat: 26.9124, lng: 75.7873, state: 'Rajasthan', country: 'India', countryCode: 'IN' },
  udaipur: { lat: 24.5854, lng: 73.7125, state: 'Rajasthan', country: 'India', countryCode: 'IN' },
  jodhpur: { lat: 26.2389, lng: 73.0243, state: 'Rajasthan', country: 'India', countryCode: 'IN' },
  jaisalmer: { lat: 26.9157, lng: 70.9083, state: 'Rajasthan', country: 'India', countryCode: 'IN' },
  ajmer: { lat: 26.4499, lng: 74.6399, state: 'Rajasthan', country: 'India', countryCode: 'IN' },
  pushkar: { lat: 26.4899, lng: 74.5511, state: 'Rajasthan', country: 'India', countryCode: 'IN' },
  varanasi: { lat: 25.3176, lng: 82.9739, state: 'Uttar Pradesh', country: 'India', countryCode: 'IN' },
  agra: { lat: 27.1767, lng: 78.0081, state: 'Uttar Pradesh', country: 'India', countryCode: 'IN' },
  lucknow: { lat: 26.8467, lng: 80.9462, state: 'Uttar Pradesh', country: 'India', countryCode: 'IN' },
  kanpur: { lat: 26.4499, lng: 80.3319, state: 'Uttar Pradesh', country: 'India', countryCode: 'IN' },
  pune: { lat: 18.5204, lng: 73.8567, state: 'Maharashtra', country: 'India', countryCode: 'IN' },
  nagpur: { lat: 21.1458, lng: 79.0882, state: 'Maharashtra', country: 'India', countryCode: 'IN' },
  nashik: { lat: 19.9975, lng: 73.7898, state: 'Maharashtra', country: 'India', countryCode: 'IN' },
  aurangabad: { lat: 19.8762, lng: 75.3433, state: 'Maharashtra', country: 'India', countryCode: 'IN' },
  bengaluru: { lat: 12.9716, lng: 77.5946, state: 'Karnataka', country: 'India', countryCode: 'IN' },
  bangalore: { lat: 12.9716, lng: 77.5946, state: 'Karnataka', country: 'India', countryCode: 'IN' },
  mysuru: { lat: 12.2958, lng: 76.6394, state: 'Karnataka', country: 'India', countryCode: 'IN' },
  mysore: { lat: 12.2958, lng: 76.6394, state: 'Karnataka', country: 'India', countryCode: 'IN' },
  hampi: { lat: 15.3350, lng: 76.4600, state: 'Karnataka', country: 'India', countryCode: 'IN' },
  coorg: { lat: 12.3375, lng: 75.8069, state: 'Karnataka', country: 'India', countryCode: 'IN' },
  kerala: { lat: 10.8505, lng: 76.2711, state: 'Kerala', country: 'India', countryCode: 'IN' },
  kochi: { lat: 9.9312, lng: 76.2673, state: 'Kerala', country: 'India', countryCode: 'IN' },
  munnar: { lat: 10.0889, lng: 77.0595, state: 'Kerala', country: 'India', countryCode: 'IN' },
  alleppey: { lat: 9.4981, lng: 76.3388, state: 'Kerala', country: 'India', countryCode: 'IN' },
  alappuzha: { lat: 9.4981, lng: 76.3388, state: 'Kerala', country: 'India', countryCode: 'IN' },
  thiruvananthapuram: { lat: 8.5241, lng: 76.9366, state: 'Kerala', country: 'India', countryCode: 'IN' },
  trivandrum: { lat: 8.5241, lng: 76.9366, state: 'Kerala', country: 'India', countryCode: 'IN' },
  darjeeling: { lat: 27.0410, lng: 88.2663, state: 'West Bengal', country: 'India', countryCode: 'IN' },
  kolkata: { lat: 22.5726, lng: 88.3639, state: 'West Bengal', country: 'India', countryCode: 'IN' },
  rishikesh: { lat: 30.0869, lng: 78.2676, state: 'Uttarakhand', country: 'India', countryCode: 'IN' },
  dehradun: { lat: 30.3165, lng: 78.0322, state: 'Uttarakhand', country: 'India', countryCode: 'IN' },
  haridwar: { lat: 29.9457, lng: 78.1642, state: 'Uttarakhand', country: 'India', countryCode: 'IN' },
  nainital: { lat: 29.3919, lng: 79.4542, state: 'Uttarakhand', country: 'India', countryCode: 'IN' },
  mussoorie: { lat: 30.4598, lng: 78.0644, state: 'Uttarakhand', country: 'India', countryCode: 'IN' },
  shimla: { lat: 31.1048, lng: 77.1734, state: 'Himachal Pradesh', country: 'India', countryCode: 'IN' },
  spiti: { lat: 32.2461, lng: 78.0349, state: 'Himachal Pradesh', country: 'India', countryCode: 'IN' },
  leh: { lat: 34.1526, lng: 77.5771, state: 'Ladakh', country: 'India', countryCode: 'IN' },
  ladakh: { lat: 34.1526, lng: 77.5771, state: 'Ladakh', country: 'India', countryCode: 'IN' },
  srinagar: { lat: 34.0837, lng: 74.7973, state: 'Jammu & Kashmir', country: 'India', countryCode: 'IN' },
  amritsar: { lat: 31.6340, lng: 74.8723, state: 'Punjab', country: 'India', countryCode: 'IN' },
  chandigarh: { lat: 30.7333, lng: 76.7794, state: 'Chandigarh', country: 'India', countryCode: 'IN' },
  chennai: { lat: 13.0827, lng: 80.2707, state: 'Tamil Nadu', country: 'India', countryCode: 'IN' },
  ooty: { lat: 11.4102, lng: 76.6950, state: 'Tamil Nadu', country: 'India', countryCode: 'IN' },
  madurai: { lat: 9.9252, lng: 78.1198, state: 'Tamil Nadu', country: 'India', countryCode: 'IN' },
  coimbatore: { lat: 11.0168, lng: 76.9558, state: 'Tamil Nadu', country: 'India', countryCode: 'IN' },
  pondicherry: { lat: 11.9416, lng: 79.8083, state: 'Puducherry', country: 'India', countryCode: 'IN' },
  puducherry: { lat: 11.9416, lng: 79.8083, state: 'Puducherry', country: 'India', countryCode: 'IN' },
  hyderabad: { lat: 17.3850, lng: 78.4867, state: 'Telangana', country: 'India', countryCode: 'IN' },
  visakhapatnam: { lat: 17.6868, lng: 83.2185, state: 'Andhra Pradesh', country: 'India', countryCode: 'IN' },
  vizag: { lat: 17.6868, lng: 83.2185, state: 'Andhra Pradesh', country: 'India', countryCode: 'IN' },
  vijayawada: { lat: 16.5062, lng: 80.6480, state: 'Andhra Pradesh', country: 'India', countryCode: 'IN' },
  tirupati: { lat: 13.6288, lng: 79.4192, state: 'Andhra Pradesh', country: 'India', countryCode: 'IN' },
  ahmedabad: { lat: 23.0225, lng: 72.5714, state: 'Gujarat', country: 'India', countryCode: 'IN' },
  surat: { lat: 21.1702, lng: 72.8311, state: 'Gujarat', country: 'India', countryCode: 'IN' },
  vadodara: { lat: 22.3072, lng: 73.1812, state: 'Gujarat', country: 'India', countryCode: 'IN' },
  patna: { lat: 25.5941, lng: 85.1376, state: 'Bihar', country: 'India', countryCode: 'IN' },
  ranchi: { lat: 23.3441, lng: 85.3096, state: 'Jharkhand', country: 'India', countryCode: 'IN' },
  raipur: { lat: 21.2514, lng: 81.6296, state: 'Chhattisgarh', country: 'India', countryCode: 'IN' },
  bhubaneswar: { lat: 20.2961, lng: 85.8245, state: 'Odisha', country: 'India', countryCode: 'IN' },
  puri: { lat: 19.8135, lng: 85.8312, state: 'Odisha', country: 'India', countryCode: 'IN' },
  guwahati: { lat: 26.1445, lng: 91.7362, state: 'Assam', country: 'India', countryCode: 'IN' },
  shillong: { lat: 25.5788, lng: 91.8933, state: 'Meghalaya', country: 'India', countryCode: 'IN' },
  gangtok: { lat: 27.3314, lng: 88.6138, state: 'Sikkim', country: 'India', countryCode: 'IN' },
  'port blair': { lat: 11.6234, lng: 92.7265, state: 'Andaman & Nicobar Islands', country: 'India', countryCode: 'IN' },
  andaman: { lat: 11.6234, lng: 92.7265, state: 'Andaman & Nicobar Islands', country: 'India', countryCode: 'IN' },
};

function getGeocodingProviders(env = process.env) {
  const list = ['directory', 'geonames_india'];
  if (isSet(env.GOOGLE_MAPS_API_KEY)) list.push('google_geocoding');
  if (isSet(env.MAPBOX_ACCESS_TOKEN)) list.push('mapbox');
  list.push('nominatim', 'photon');
  return list;
}

function geocodingTierKey(env = process.env) {
  return [
    isSet(env.GOOGLE_MAPS_API_KEY) ? 'g' : '',
    isSet(env.MAPBOX_ACCESS_TOKEN) ? 'm' : '',
  ].filter(Boolean).join('') || 'osm';
}

function normaliseNominatimItem(item) {
  const addr = item.address || {};
  const name = item.name || addr.city || addr.town || addr.village || addr.state_district || addr.state || String(item.display_name || '').split(',')[0].trim();
  const state = addr.state || addr.region || '';
  const country = addr.country || '';
  const countryCode = String(addr.country_code || '').toUpperCase();
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const parts = [name, state && state !== name ? state : '', country].filter(Boolean);
  return {
    name,
    label: parts.join(', '),
    state,
    country,
    countryCode,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    slug: '',
    kind: item.type || 'place',
    source: 'nominatim',
  };
}

function normalisePhotonItem(feature) {
  const p = feature?.properties || {};
  const coords = feature?.geometry?.coordinates || [];
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  const name = p.name || p.city || p.state || '';
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const state = p.state || '';
  const country = p.country || '';
  const parts = [name, state && state !== name ? state : '', country].filter(Boolean);
  return {
    name,
    label: parts.join(', '),
    state,
    country,
    countryCode: String(p.countrycode || '').toUpperCase(),
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    slug: '',
    kind: p.osm_value || 'place',
    source: 'photon',
  };
}

async function queryGoogleGeocode(query, lang = 'en') {
  const key = cleanEnv(process.env.GOOGLE_MAPS_API_KEY);
  if (!key) return null;
  const code = String(lang || 'en').slice(0, 2);
  const res = await fetchJson(
    `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&region=in&components=country:IN&language=${encodeURIComponent(code)}&key=${encodeURIComponent(key)}`,
    { timeoutMs: 3200, retries: 0 },
  );
  if (!res.ok || (res.data?.status && res.data.status !== 'OK') || !Array.isArray(res.data?.results)) return null;
  return res.data.results.slice(0, 6).map((r) => {
    const comps = r.address_components || [];
    const pick = (t) => comps.find((c) => c.types?.includes(t))?.long_name || '';
    const pickShort = (t) => comps.find((c) => c.types?.includes(t))?.short_name || '';
    const name = pick('locality') || pick('administrative_area_level_2') || pick('administrative_area_level_1') || r.formatted_address.split(',')[0].trim();
    return {
      name,
      label: r.formatted_address,
      state: pick('administrative_area_level_1'),
      country: pick('country'),
      countryCode: String(pickShort('country') || '').toUpperCase(),
      lat: Number(r.geometry?.location?.lat?.toFixed(5)),
      lng: Number(r.geometry?.location?.lng?.toFixed(5)),
      slug: '',
      kind: r.types?.[0] || 'place',
      source: 'google_geocoding',
    };
  }).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
}

async function queryGoogleReverseGeocode(lat, lng, lang = 'en') {
  const key = cleanEnv(process.env.GOOGLE_MAPS_API_KEY);
  if (!key) return null;
  const code = String(lang || 'en').slice(0, 2);
  const res = await fetchJson(
    `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=${encodeURIComponent(code)}&key=${encodeURIComponent(key)}`,
    { timeoutMs: 3200, retries: 0 },
  );
  if (!res.ok || (res.data?.status && res.data.status !== 'OK') || !Array.isArray(res.data?.results) || !res.data.results.length) {
    return null;
  }
  const r = res.data.results[0];
  const comps = r.address_components || [];
  const pick = (t) => comps.find((c) => c.types?.includes(t))?.long_name || '';
  const pickShort = (t) => comps.find((c) => c.types?.includes(t))?.short_name || '';
  const name = pick('locality') || pick('administrative_area_level_2') || pick('administrative_area_level_1') || r.formatted_address.split(',')[0].trim();
  const state = pick('administrative_area_level_1');
  const country = pick('country');
  return {
    name,
    label: [name, state && state !== name ? state : '', country].filter(Boolean).join(', '),
    state,
    country,
    countryCode: String(pickShort('country') || '').toUpperCase(),
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    slug: '',
    source: 'google_reverse',
  };
}

async function queryMapboxReverseGeocode(lat, lng, lang = 'en') {
  const token = cleanEnv(process.env.MAPBOX_ACCESS_TOKEN);
  if (!token) return null;
  const code = String(lang || 'en').slice(0, 2);
  const res = await fetchJson(
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?access_token=${encodeURIComponent(token)}&types=place,locality,region&limit=1&language=${encodeURIComponent(code)}`,
    { timeoutMs: 3200, retries: 0 },
  );
  const f = res.ok && Array.isArray(res.data?.features) ? res.data.features[0] : null;
  if (!f) return null;
  const ctx = f.context || [];
  const state = ctx.find((c) => String(c.id).startsWith('region.'))?.text || '';
  const countryCtx = ctx.find((c) => String(c.id).startsWith('country.'));
  const country = countryCtx?.text || '';
  return {
    name: f.text || f.place_name?.split(',')[0] || 'Current location',
    label: [f.text, state && state !== f.text ? state : '', country].filter(Boolean).join(', '),
    state,
    country,
    countryCode: String(countryCtx?.short_code || '').toUpperCase(),
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    slug: '',
    source: 'mapbox_reverse',
  };
}

async function queryMapboxGeocode(query, limit = 6, lang = 'en') {
  const token = cleanEnv(process.env.MAPBOX_ACCESS_TOKEN);
  if (!token) return null;
  const code = String(lang || 'en').slice(0, 2);
  const res = await fetchJson(
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?access_token=${encodeURIComponent(token)}&country=in&proximity=78.6569,22.9734&types=place,locality,region,poi&limit=${limit}&language=${encodeURIComponent(code)}`,
    { timeoutMs: 3200, retries: 0 },
  );
  if (!res.ok || !Array.isArray(res.data?.features)) return null;
  return res.data.features.map((f) => {
    const [lng, lat] = f.center || [];
    const ctx = f.context || [];
    const region = ctx.find((c) => String(c.id).startsWith('region.'))?.text || '';
    const countryCtx = ctx.find((c) => String(c.id).startsWith('country.'));
    return {
      name: f.text,
      label: f.place_name,
      state: region,
      country: countryCtx?.text || '',
      countryCode: String(countryCtx?.short_code || '').toUpperCase(),
      lat: Number(Number(lat).toFixed(5)),
      lng: Number(Number(lng).toFixed(5)),
      slug: '',
      kind: f.place_type?.[0] || 'place',
      source: 'mapbox',
    };
  }).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
}

async function queryDirectoryPlaces(query, limit = 8) {
  if (mongoose.connection.readyState !== 1) return [];
  const loadAll = () => catalogCache.wrap('loc:dirPlacesAll', async () => {
    const rows = await Place.find({ contentStatus: 'published' }, 'slug name kind placeType state country coordinates featured order')
      .sort({ featured: -1, order: 1, name: 1 })
      .lean();
    return rows
      .filter((p) => p.coordinates?.lat != null && p.coordinates?.lng != null)
      .map((p) => ({
        name: p.name,
        label: [p.name, p.state, p.country || 'India'].filter((x, i, a) => x && a.indexOf(x) === i).join(', '),
        state: p.state || '',
        country: p.country || 'India',
        countryCode: (p.country && p.country.toLowerCase() !== 'india') ? '' : 'IN',
        lat: p.coordinates.lat,
        lng: p.coordinates.lng,
        slug: p.slug,
        kind: p.kind || 'destination',
        source: 'directory',
      }));
  }, { ttlMs: 120_000 });

  const all = await loadAll();
  if (!query) return all.slice(0, limit);
  const rx = new RegExp(escapeRegex(query), 'i');
  return all.filter((p) => rx.test(p.name) || rx.test(p.state) || rx.test(p.slug)).slice(0, limit);
}

async function fetchExternalGeocode(query, limit = 6, lang = 'en') {
  const clean = String(query || '').trim();
  const code = normalizeLanguage(lang);
  if (clean.length < 2) {
    const shortMsg = { en: 'Query too short', hi: 'खोज शब्द बहुत छोटा है', mr: 'शोध खूप लहान आहे', te: 'శోధన పదం చాలా చిన్నది', ml: 'തിരയൽ പദം വളരെ ചെറുതാണ്', gu: 'શોધ શબ્દ ખૂબ ટૂંકો છે' };
    return { ok: false, error: shortMsg[code] || shortMsg.en, data: [] };
  }
  const acceptLang = code === 'en' ? 'en' : `${code},en`;

  return cachedFetch(`geo:fwd:v2:${geocodingTierKey()}:${code}:${clean.toLowerCase()}:${limit}`, {
    provider: 'geocoding',
    ttlMs: GEO_TTL_MS,
    fetcher: async () => {
      if (isSet(process.env.GOOGLE_MAPS_API_KEY)) {
        const g = await queryGoogleGeocode(clean, code);
        if (g && g.length) return { ok: true, provider: 'google_geocoding', data: g.slice(0, limit) };
      }
      if (isSet(process.env.MAPBOX_ACCESS_TOKEN)) {
        const m = await queryMapboxGeocode(clean, limit, code);
        if (m && m.length) return { ok: true, provider: 'mapbox', data: m.slice(0, limit) };
      }
      const nom = await fetchJson(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(clean)}&countrycodes=in&viewbox=${INDIA_VIEWBOX.west},${INDIA_VIEWBOX.north},${INDIA_VIEWBOX.east},${INDIA_VIEWBOX.south}&format=jsonv2&addressdetails=1&limit=${limit}&accept-language=${encodeURIComponent(acceptLang)}`,
        { timeoutMs: 3200, retries: 0 },
      );
      if (nom.ok && Array.isArray(nom.data) && nom.data.length) {
        const items = nom.data.map(normaliseNominatimItem).filter(Boolean).filter(isIndianLocation);
        if (items.length) return { ok: true, provider: 'nominatim', data: items };
      }
      const pho = await fetchJson(
        `https://photon.komoot.io/api/?q=${encodeURIComponent(clean)}&lat=22.9734&lon=78.6569&bbox=${INDIA_VIEWBOX.west},${INDIA_VIEWBOX.south},${INDIA_VIEWBOX.east},${INDIA_VIEWBOX.north}&limit=${limit}&lang=en`,
        { timeoutMs: 3000, retries: 0 },
      );
      if (pho.ok && Array.isArray(pho.data?.features)) {
        const items = pho.data.features.map(normalisePhotonItem).filter(Boolean).filter(isIndianLocation);
        if (items.length) return { ok: true, provider: 'photon', data: items };
      }
      return { ok: false, error: nom.error || pho.error || 'Geocoding service unavailable' };
    },
  });
}

function dedupeLocations(items, limit) {
  const sorted = [...items].sort((a, b) => Number(isIndianLocation(b)) - Number(isIndianLocation(a)));
  const out = [];
  const seen = new Set();
  for (const item of sorted) {
    if (!item || !item.name) continue;
    const key = `${item.name.toLowerCase()}::${(item.state || '').toLowerCase()}::${(item.country || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

async function queryGeoLocations(query, limit = 8) {
  if (mongoose.connection.readyState !== 1) return [];
  const clean = String(query || '').trim();
  const filter = {};
  if (clean && INDIA_COORDS_RE.test(clean)) {
    const rx = new RegExp(escapeRegex(clean), 'i');
    const prefixRx = new RegExp(`^${escapeRegex(clean)}`, 'i');
    filter.$or = [{ normalizedName: prefixRx }, { aliases: prefixRx }, { name: rx }, { state: rx }];
  } else if (clean) {
    return [];
  }

  const rows = await GeoLocation.find(
    filter,
    'geonameId name asciiName normalizedName aliases state country countryCode category lat lng population isTouristHub',
  )
    .sort({ isTouristHub: -1, population: -1, name: 1 })
    .limit(limit * 3)
    .lean();

  const lower = clean.toLowerCase();
  rows.sort((a, b) => {
    const aExact = a.normalizedName === lower || (a.aliases || []).includes(lower) ? 1 : 0;
    const bExact = b.normalizedName === lower || (b.aliases || []).includes(lower) ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    const aPref = a.normalizedName?.startsWith(lower) ? 1 : 0;
    const bPref = b.normalizedName?.startsWith(lower) ? 1 : 0;
    if (aPref !== bPref) return bPref - aPref;
    if (Boolean(a.isTouristHub) !== Boolean(b.isTouristHub)) return a.isTouristHub ? -1 : 1;
    return (b.population || 0) - (a.population || 0);
  });

  return rows.slice(0, limit).map((g) => ({
    geonameId: g.geonameId,
    name: g.name,
    label: [g.name, g.state && g.state !== g.name ? g.state : '', g.country || 'India'].filter(Boolean).join(', '),
    state: g.state || '',
    country: g.country || 'India',
    countryCode: g.countryCode || 'IN',
    lat: g.lat,
    lng: g.lng,
    slug: '',
    kind: g.category || 'city',
    population: g.population || 0,
    source: 'geonames_india',
  }));
}

async function queryTravelDestinations(query, limit = 8) {
  if (mongoose.connection.readyState !== 1) return [];
  const clean = String(query || '').trim();
  const filter = {};
  if (clean && INDIA_COORDS_RE.test(clean)) {
    const rx = new RegExp(escapeRegex(clean), 'i');
    const prefixRx = new RegExp(`^${escapeRegex(clean)}`, 'i');
    filter.$or = [{ normalizedName: prefixRx }, { aliases: prefixRx }, { name: rx }, { state: rx }];
  } else if (clean) {
    return [];
  }
  const rows = await TravelDestination.find(
    filter,
    'slug placeSlug name normalizedName state country countryCode lat lng destinationType dataSource verificationStatus featured',
  )
    .sort({ featured: -1, name: 1 })
    .limit(limit * 2)
    .lean();

  const lower = clean.toLowerCase();
  rows.sort((a, b) => {
    const aExact = a.normalizedName === lower ? 1 : 0;
    const bExact = b.normalizedName === lower ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return (b.featured ? 1 : 0) - (a.featured ? 1 : 0);
  });

  return rows.slice(0, limit).map((d) => ({
    name: d.name,
    label: [d.name, d.state && d.state !== d.name ? d.state : '', d.country || 'India'].filter(Boolean).join(', '),
    state: d.state || '',
    country: d.country || 'India',
    countryCode: d.countryCode || 'IN',
    lat: d.lat,
    lng: d.lng,
    slug: d.placeSlug || '',
    kind: d.destinationType || 'destination',
    source: d.dataSource || 'starter_curated',
    verificationStatus: d.verificationStatus || '',
  }));
}

async function searchLocations(query, { limit = 8, includeExternal = true, lang = 'en' } = {}) {
  const clean = String(query || '').trim();
  const cacheKey = `loc:search:${clean.toLowerCase()}:${limit}:${includeExternal ? 1 : 0}:${lang}`;
  return catalogCache.wrap(cacheKey, async () => {
    const [dirMatches, destMatches, geoMatches] = await Promise.all([
      queryDirectoryPlaces(clean, limit),
      queryTravelDestinations(clean, limit),
      queryGeoLocations(clean, limit),
    ]);
    const localMatches = dedupeLocations([...dirMatches, ...destMatches, ...geoMatches], limit);

    if (!clean || clean.length < 2 || !includeExternal) {
      return {
        items: localMatches,
        dataStatus: geoMatches.length ? 'geonames_india' : 'directory',
        provider: geoMatches.length && !dirMatches.length ? 'geonames_india' : 'directory',
        fetchedAt: null,
      };
    }

    // If local directory + GeoNames India already gives high-confidence exact/prefix Indian matches,
    // return immediately instead of stalling autocomplete on external geocoder network latency.
    const lower = clean.toLowerCase();
    const hasStrongGeoMatch = localMatches.some((m) => m.name.toLowerCase() === lower || m.name.toLowerCase().startsWith(lower));
    if (localMatches.length >= Math.min(4, limit) && hasStrongGeoMatch) {
      return {
        items: localMatches,
        dataStatus: 'geonames_india',
        provider: 'geonames_india',
        fetchedAt: null,
      };
    }

    const ext = await fetchExternalGeocode(clean, limit, lang);
    const merged = dedupeLocations(
      [...localMatches, ...(Array.isArray(ext.data) ? ext.data : [])],
      limit,
    );
    return {
      items: merged,
      dataStatus: ext.ok ? ext.dataStatus : (localMatches.length ? 'directory_fallback' : 'unavailable'),
      provider: ext.provider || (geoMatches.length ? 'geonames_india' : 'directory'),
      fetchedAt: ext.fetchedAt || null,
    };
  }, { ttlMs: 120_000 });
}

async function resolveLocation(input, { lang = 'en' } = {}) {
  if (!input) return null;
  if (typeof input === 'object' && input.lat != null && input.lng != null) {
    const lat = Number(input.lat);
    const lng = Number(input.lng);
    if (Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180) {
      return {
        name: String(input.name || 'Selected Location').trim(),
        label: String(input.label || input.name || 'Selected Location').trim(),
        state: String(input.state || '').trim(),
        country: String(input.country || '').trim(),
        countryCode: String(input.countryCode || '').toUpperCase(),
        lat,
        lng,
        slug: String(input.slug || '').trim(),
        source: String(input.source || 'user_selected'),
        dataStatus: 'verified_coords',
      };
    }
    return null;
  }

  const query = typeof input === 'string' ? input.trim() : String(input.name || input.label || '').trim();
  if (!query) return null;

  const coordMatch = query.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lng = Number(coordMatch[2]);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return null;
    }
    const rev = await reverseGeocode(lat, lng, { lang });
    if (rev.ok && rev.location) return { ...rev.location, lat, lng };
    return {
      name: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      label: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      state: '',
      country: '',
      countryCode: '',
      lat,
      lng,
      slug: '',
      source: 'coordinates',
      dataStatus: 'verified_coords',
    };
  }

  const [dirMatches, destMatches, geoMatches] = await Promise.all([
    queryDirectoryPlaces(query, 5),
    queryTravelDestinations(query, 5),
    queryGeoLocations(query, 5),
  ]);
  const lower = query.toLowerCase();
  const exactDir = dirMatches.find((p) => p.name.toLowerCase() === lower || p.slug.toLowerCase() === lower);
  if (exactDir) return { ...exactDir, dataStatus: 'directory' };

  const exactDest = destMatches.find((d) => d.name.toLowerCase() === lower);
  if (exactDest && exactDest.source !== 'starter_curated') return { ...exactDest, dataStatus: 'curated_destination' };

  const exactGeo = geoMatches.find((g) => g.name.toLowerCase() === lower);
  if (exactGeo) return { ...exactGeo, dataStatus: 'geonames_india' };

  if (exactDest) return { ...exactDest, dataStatus: 'starter_curated' };

  const ext = await fetchExternalGeocode(query, 4, lang);
  if (ext.ok && Array.isArray(ext.data) && ext.data.length) {
    const match = ext.data[0];
    return { ...match, dataStatus: ext.dataStatus, fetchedAt: ext.fetchedAt };
  }

  if (geoMatches.length) return { ...geoMatches[0], dataStatus: 'geonames_india' };
  if (destMatches.length) return { ...destMatches[0], dataStatus: 'starter_curated' };
  if (dirMatches.length) return { ...dirMatches[0], dataStatus: 'directory' };

  for (const [key, fallback] of Object.entries(OFFLINE_FALLBACK_COORDS)) {
    if (lower === key || lower.includes(key)) {
      return {
        name: query.replace(/\b\w/g, (c) => c.toUpperCase()),
        label: [query, fallback.state, fallback.country].filter(Boolean).join(', '),
        state: fallback.state,
        country: fallback.country,
        countryCode: fallback.countryCode,
        lat: fallback.lat,
        lng: fallback.lng,
        slug: '',
        kind: 'city',
        source: 'reference_coords',
        dataStatus: 'reference_fallback',
      };
    }
  }

  return null;
}

async function reverseGeocode(latRaw, lngRaw, { lang = 'en' } = {}) {
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  const code = normalizeLanguage(lang);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    const invalidMsg = { en: 'Invalid latitude or longitude', hi: 'अमान्य अक्षांश या देशांतर', mr: 'अवैध अक्षांश किंवा रेखांश', te: 'చెల్లని అక్షాంశం లేదా రేఖాంశం', ml: 'അസാധുവായ അക്ഷാംശം അല്ലെങ്കിൽ രേഖാംശം', gu: 'અમાન્ય અક્ષાંશ અથવા રેખાંશ' };
    return { ok: false, error: invalidMsg[code] || invalidMsg.en };
  }
  const acceptLang = code === 'en' ? 'en' : `${code},en`;

  const key = `geo:rev:${geocodingTierKey()}:${code}:${lat.toFixed(3)},${lng.toFixed(3)}`;
  const rev = await cachedFetch(key, {
    provider: 'nominatim_reverse',
    ttlMs: GEO_TTL_MS,
    fetcher: async () => {
      if (isSet(process.env.GOOGLE_MAPS_API_KEY)) {
        const g = await queryGoogleReverseGeocode(lat, lng, code);
        if (g) return { ok: true, provider: 'google_geocoding', data: g };
      }
      if (isSet(process.env.MAPBOX_ACCESS_TOKEN)) {
        const m = await queryMapboxReverseGeocode(lat, lng, code);
        if (m) return { ok: true, provider: 'mapbox', data: m };
      }

      const res = await fetchJson(
        `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=jsonv2&addressdetails=1&accept-language=${encodeURIComponent(acceptLang)}`,
        { timeoutMs: 5000, retries: 1 },
      );
      if (res.ok && res.data) {
        const addr = res.data.address || {};
        const name = addr.city || addr.town || addr.village || addr.state_district || res.data.name || 'Current location';
        const state = addr.state || '';
        const country = addr.country || '';
        return {
          ok: true,
          provider: 'nominatim',
          data: {
            name,
            label: [name, state && state !== name ? state : '', country].filter(Boolean).join(', '),
            state,
            country,
            countryCode: String(addr.country_code || '').toUpperCase(),
            lat: Number(lat.toFixed(5)),
            lng: Number(lng.toFixed(5)),
            slug: '',
            source: 'nominatim_reverse',
          },
        };
      }

      const phoRev = await fetchJson(
        `https://photon.komoot.io/reverse?lon=${lng}&lat=${lat}&lang=en`,
        { timeoutMs: 4500, retries: 0 },
      );
      const feat = phoRev.ok && Array.isArray(phoRev.data?.features) ? phoRev.data.features[0] : null;
      const phoItem = feat ? normalisePhotonItem(feat) : null;
      if (phoItem) {
        return {
          ok: true,
          provider: 'photon',
          data: { ...phoItem, source: 'photon_reverse' },
        };
      }

      return { ok: false, error: res.error || phoRev.error || 'Reverse geocoding unavailable' };
    },
  });

  if (rev.ok) return { ok: true, location: { ...rev.data, dataStatus: rev.dataStatus, fetchedAt: rev.fetchedAt } };

  // Fallback: nearest published Place within ~80 km if offline
  const places = await queryDirectoryPlaces('', 60);
  let nearest = null;
  let minDist = Infinity;
  for (const p of places) {
    const d = Math.hypot(p.lat - lat, p.lng - lng);
    if (d < minDist) { minDist = d; nearest = p; }
  }
  if (nearest && minDist < 1.2) {
    return { ok: true, location: { ...nearest, dataStatus: 'directory_fallback' } };
  }
  return { ok: false, error: rev.error || 'Could not resolve current coordinates' };
}

module.exports = {
  searchLocations,
  resolveLocation,
  reverseGeocode,
  queryDirectoryPlaces,
  queryGeoLocations,
  getGeocodingProviders,
};
