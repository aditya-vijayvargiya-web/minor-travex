/* Live destination weather & up-to-16-day forecast via Open-Meteo (free, no API key required).
   Supports any dynamically geocoded destination, dates alignment, TTL cache, and freshness status. */
const { resolveCoords } = require('./transportEstimate');
const { resolveLocation } = require('../providers/geocoding');
const { fetchJson } = require('../providers/httpClient');
const { cachedFetch } = require('../providers/cache');
const { cleanEnv, isSet } = require('../../config/sentinel');
const { normalizeLanguage } = require('../../utils/locale');
const { pt, weatherLabelLocalized } = require('../planner/i18n');

const CACHE_TTL_MS = 15 * 60 * 1000;

const weatherLabel = (code, lang = 'en') => weatherLabelLocalized(code, lang);

async function getDestinationWeather(input, opts = {}) {
  const lang = normalizeLanguage(opts.lang || input?.lang || 'en');
  const isObj = input && typeof input === 'object';
  const cleanName = String(isObj ? (input.name || input.place || '') : (input || '')).trim();
  if (!cleanName && !(isObj && input.lat != null && input.lng != null)) {
    return { available: false, reason: pt(lang, 'weather.placeRequired') };
  }

  let lat = isObj && input.lat != null ? Number(input.lat) : (opts.lat != null ? Number(opts.lat) : null);
  let lng = isObj && input.lng != null ? Number(input.lng) : (opts.lng != null ? Number(opts.lng) : null);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    const loc = await resolveLocation(cleanName, { lang }).catch(() => null);
    if (loc) {
      lat = loc.lat;
      lng = loc.lng;
    } else {
      const legacyCoords = await resolveCoords(cleanName);
      if (legacyCoords) { [lat, lng] = legacyCoords; }
    }
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { available: false, place: cleanName, reason: pt(lang, 'weather.coordsUnavailable') };
  }

  const startDate = String(opts.startDate || '').slice(0, 10);
  const endDate = String(opts.endDate || '').slice(0, 10);
  const key = `weather:${lat.toFixed(2)},${lng.toFixed(2)}`;

  const res = await cachedFetch(key, {
    provider: 'Open-Meteo',
    ttlMs: CACHE_TTL_MS,
    fetcher: async () => {
      const apiKey = cleanEnv(process.env.OPEN_METEO_API_KEY);
      const baseHost = isSet(apiKey)
        ? (cleanEnv(process.env.OPEN_METEO_CUSTOMER_URL) || 'https://customer-api.open-meteo.com')
        : 'https://api.open-meteo.com';
      const keyParam = isSet(apiKey) ? `&apikey=${encodeURIComponent(apiKey)}` : '';
      const url = `${baseHost}/v1/forecast?latitude=${lat}&longitude=${lng}`
        + '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m'
        + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
        + `&forecast_days=16&timezone=auto${keyParam}`;
      const r = await fetchJson(url, { timeoutMs: 5000, retries: 1 });
      if (!r.ok || !r.data) {
        return { ok: false, error: r.error || pt(lang, 'weather.unavailable') };
      }
      const body = r.data;
      const cur = body.current || {};
      const daily = body.daily || {};
      const forecastAll = (daily.time || []).map((date, idx) => ({
        date,
        weatherCode: daily.weather_code?.[idx],
        condition: weatherLabel(daily.weather_code?.[idx], 'en'),
        maxC: Math.round(daily.temperature_2m_max?.[idx] ?? 0),
        minC: Math.round(daily.temperature_2m_min?.[idx] ?? 0),
        rainChancePct: daily.precipitation_probability_max?.[idx] ?? null,
      }));
      return {
        ok: true,
        provider: 'Open-Meteo',
        data: {
          timezone: body.timezone || 'Asia/Kolkata',
          updatedAt: cur.time || new Date().toISOString(),
          current: {
            tempC: cur.temperature_2m != null ? Math.round(cur.temperature_2m) : null,
            humidity: cur.relative_humidity_2m ?? null,
            windKmh: cur.wind_speed_10m != null ? Math.round(cur.wind_speed_10m) : null,
            weatherCode: cur.weather_code,
            condition: weatherLabel(cur.weather_code, 'en'),
          },
          forecastAll,
        },
      };
    },
  });

  if (!res.ok) {
    return { available: false, place: cleanName, reason: res.error || pt(lang, 'weather.unavailable') };
  }

  const allDays = (res.data.forecastAll || []).map((d) => ({
    ...d,
    condition: d.weatherCode !== undefined ? weatherLabel(d.weatherCode, lang) : d.condition,
  }));
  let matchedForecast = allDays.slice(0, 5);
  let travelDatesCovered = false;
  if (startDate && allDays.length) {
    const windowDays = allDays.filter((d) => d.date >= startDate && (!endDate || d.date <= endDate));
    if (windowDays.length) {
      matchedForecast = windowDays.slice(0, 7);
      travelDatesCovered = true;
    }
  }

  const current = res.data.current ? {
    ...res.data.current,
    condition: res.data.current.weatherCode !== undefined
      ? weatherLabel(res.data.current.weatherCode, lang)
      : res.data.current.condition,
  } : null;

  return {
    available: true,
    place: cleanName,
    source: res.provider,
    dataStatus: res.dataStatus,
    cached: res.dataStatus === 'cached',
    fetchedAt: res.fetchedAt,
    timezone: res.data.timezone,
    updatedAt: res.data.updatedAt,
    current,
    forecast: matchedForecast,
    travelDatesNote: startDate && !travelDatesCovered ? pt(lang, 'weather.datesNote') : '',
    commercialTierConfigured: isSet(process.env.OPEN_METEO_API_KEY),
    attribution: {
      provider: 'Open-Meteo',
      license: isSet(process.env.OPEN_METEO_API_KEY) ? 'Commercial API Plan' : 'CC BY 4.0 (Non-Commercial Free API)',
      url: 'https://open-meteo.com/en/terms',
    },
  };
}

module.exports = { getDestinationWeather };
