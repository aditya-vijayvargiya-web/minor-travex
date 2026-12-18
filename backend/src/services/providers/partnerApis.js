/* Optional credential-gated third-party flight & hotel provider adapters (Amadeus Enterprise, Aviationstack).
   Never fabricates partner inventory or fares; strictly stores OAuth tokens in memory only (never MongoDB). */
const { cleanEnv, isSet } = require('../../config/sentinel');
const { fetchJson } = require('./httpClient');
const { cachedFetch } = require('./cache');

const CITY_IATA = {
  delhi: 'DEL',
  'new delhi': 'DEL',
  mumbai: 'BOM',
  bengaluru: 'BLR',
  bangalore: 'BLR',
  hyderabad: 'HYD',
  chennai: 'MAA',
  kolkata: 'CCU',
  pune: 'PNQ',
  ahmedabad: 'AMD',
  jaipur: 'JAI',
  indore: 'IDR',
  bhopal: 'BHO',
  jabalpur: 'JLR',
  udaipur: 'UDR',
  varanasi: 'VNS',
  goa: 'GOI',
  kochi: 'COK',
  kerala: 'COK',
  srinagar: 'SXR',
  leh: 'IXL',
  chandigarh: 'IXC',
  manali: 'KUU',
  kullu: 'KUU',
  darjeeling: 'IXB',
  siliguri: 'IXB',
  patna: 'PAT',
  lucknow: 'LKO',
  guwahati: 'GAU',
  nagpur: 'NAG',
  surat: 'STV',
  amritsar: 'ATQ',
  dehradun: 'DED',
  rishikesh: 'DED',
};

// Keep third-party OAuth tokens strictly in memory (never ExternalCache / database).
const amadeusTokenCache = new Map();
const inFlightTokens = new Map();
const providerCooldowns = new Map();

function resetPartnerProviderState() {
  amadeusTokenCache.clear();
  inFlightTokens.clear();
  providerCooldowns.clear();
}

function isCoolingDown(provider) {
  const until = providerCooldowns.get(provider) || 0;
  if (until > Date.now()) return true;
  if (until > 0) providerCooldowns.delete(provider);
  return false;
}

function noteRateLimit(provider, retryAfterMs = 0) {
  const windowMs = Math.max(15000, Math.min(120000, Number(retryAfterMs) || 30000));
  providerCooldowns.set(provider, Date.now() + windowMs);
}

const toIataCode = (placeName) => {
  const raw = String(placeName || '').trim();
  if (/^[A-Z]{3}$/.test(raw)) return raw;
  const clean = raw.toLowerCase();
  if (!clean) return '';
  for (const [k, code] of Object.entries(CITY_IATA)) {
    if (clean === k || clean.includes(k)) return code;
  }
  return '';
};

function parseIsoDurationMinutes(iso) {
  const m = String(iso || '').match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!m) return null;
  const mins = (Number(m[1] || 0) * 1440) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  return mins > 0 ? mins : null;
}

function computeScheduleMinutes(depAt, arrAt) {
  const t1 = Date.parse(depAt || '');
  const t2 = Date.parse(arrAt || '');
  if (!Number.isFinite(t1) || !Number.isFinite(t2) || t2 <= t1) return null;
  const mins = Math.round((t2 - t1) / 60000);
  return mins > 0 && mins < 4320 ? mins : null;
}

function getAmadeusHost() {
  return (cleanEnv(process.env.AMADEUS_ENV) || '').toLowerCase() === 'production'
    ? 'https://api.amadeus.com'
    : 'https://test.api.amadeus.com';
}

function invalidateAmadeusToken() {
  const key = cleanEnv(process.env.AMADEUS_API_KEY);
  const host = getAmadeusHost();
  if (key) amadeusTokenCache.delete(`${host}:${key}`);
}

async function getAmadeusToken({ forceRefresh = false } = {}) {
  const key = cleanEnv(process.env.AMADEUS_API_KEY);
  const secret = cleanEnv(process.env.AMADEUS_API_SECRET);
  if (!key || !secret) return null;

  const host = getAmadeusHost();
  const cacheKey = `${host}:${key}`;
  if (!forceRefresh) {
    const existing = amadeusTokenCache.get(cacheKey);
    if (existing && existing.expiresAt > Date.now()) {
      return { token: existing.token, host, expiresAt: existing.expiresAt };
    }
  }
  if (isCoolingDown('amadeus_oauth')) return null;

  if (inFlightTokens.has(cacheKey)) {
    return inFlightTokens.get(cacheKey);
  }

  const promise = (async () => {
    try {
      const r = await fetchJson(`${host}/v1/security/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: key,
          client_secret: secret,
        }).toString(),
        timeoutMs: 6500,
        retries: 1,
      });

      if (r.status === 429) noteRateLimit('amadeus_oauth', r.retryAfterMs);
      if (!r.ok || !r.data?.access_token) return null;

      const ttlSec = Number(r.data.expires_in) || 1799;
      const effectiveMs = Math.max(30, ttlSec - 60) * 1000;
      const record = {
        token: r.data.access_token,
        host,
        expiresAt: Date.now() + effectiveMs,
      };
      amadeusTokenCache.set(cacheKey, record);
      return record;
    } finally {
      inFlightTokens.delete(cacheKey);
    }
  })();

  inFlightTokens.set(cacheKey, promise);
  return promise;
}

async function amadeusAuthorizedGet(pathAndQuery, timeoutMs = 8000) {
  if (isCoolingDown('amadeus')) {
    return { ok: false, status: 429, error: 'Amadeus rate-limit cooldown active' };
  }
  let auth = await getAmadeusToken();
  if (!auth) return { ok: false, status: 401, error: 'Amadeus authentication failed' };

  let res = await fetchJson(`${auth.host}${pathAndQuery}`, {
    headers: { authorization: `Bearer ${auth.token}` },
    timeoutMs,
    retries: 1,
  });

  if (res.status === 401) {
    invalidateAmadeusToken();
    auth = await getAmadeusToken({ forceRefresh: true });
    if (auth) {
      res = await fetchJson(`${auth.host}${pathAndQuery}`, {
        headers: { authorization: `Bearer ${auth.token}` },
        timeoutMs,
        retries: 0,
      });
    }
  }

  if (res.status === 429) {
    noteRateLimit('amadeus', res.retryAfterMs);
  }
  return res;
}

async function fetchLiveFlightOffers({ fromName, toName, departureDate, adults = 1 }) {
  const originCode = toIataCode(fromName);
  const destCode = toIataCode(toName);

  if (isSet(process.env.AMADEUS_API_KEY) && isSet(process.env.AMADEUS_API_SECRET) && originCode && destCode) {
    const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(departureDate || ''))
      ? String(departureDate)
      : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const safeAdults = Math.min(9, Math.max(1, Number(adults) || 1));
    const path = `/v2/shopping/flight-offers?originLocationCode=${originCode}&destinationLocationCode=${destCode}&departureDate=${safeDate}&adults=${safeAdults}&currencyCode=INR&max=5`;
    const cacheKey = `amadeus:flights:${originCode}:${destCode}:${safeDate}:${safeAdults}`;

    const res = await cachedFetch(cacheKey, {
      provider: 'Amadeus Enterprise Flight Offers',
      ttlMs: 15 * 60 * 1000,
      fetcher: async () => {
        const r = await amadeusAuthorizedGet(path, 8000);
        if (!r.ok || !Array.isArray(r.data?.data) || !r.data.data.length) {
          return { ok: false, error: r.error || 'No live Amadeus flight offers found' };
        }
        const offers = r.data.data.map((offer) => {
          const it = offer.itineraries?.[0] || {};
          const segs = it.segments || [];
          const first = segs[0] || {};
          const last = segs[segs.length - 1] || {};
          const fareSeg = offer.travelerPricings?.[0]?.fareDetailsBySegment?.[0] || {};
          const bags = fareSeg.includedCheckedBags?.quantity ?? fareSeg.includedCheckedBags?.weight;
          const durationMinutes = parseIsoDurationMinutes(it.duration)
            ?? computeScheduleMinutes(first.departure?.at, last.arrival?.at);
          return {
            carrier: first.carrierCode || 'Airline',
            flightNumber: first.carrierCode && first.number ? `${first.carrierCode}-${first.number}` : '',
            departureAirport: first.departure?.iataCode || originCode,
            arrivalAirport: last.arrival?.iataCode || destCode,
            departureTime: first.departure?.at || '',
            arrivalTime: last.arrival?.at || '',
            durationIso: it.duration || '',
            durationMinutes,
            stops: Math.max(0, segs.length - 1),
            layovers: segs.slice(0, -1).map((s) => s.arrival?.iataCode).filter(Boolean),
            cabin: fareSeg.cabin || 'ECONOMY',
            baggage: bags != null
              ? (fareSeg.includedCheckedBags?.quantity != null ? `${bags} checked bag(s)` : `${bags}${fareSeg.includedCheckedBags?.weightUnit || 'kg'}`)
              : '',
            totalPriceInr: Math.round(Number(offer.price?.grandTotal || 0)),
            currency: offer.price?.currency || 'INR',
            inventoryType: 'live_fare',
            priceStatus: 'verified',
            bookable: false,
          };
        });
        return { ok: true, provider: 'Amadeus Enterprise Flight Offers', data: offers };
      },
    });
    if (res.ok) {
      return {
        available: true,
        provider: res.provider,
        inventoryType: 'live_fare',
        priceStatus: 'verified',
        dataStatus: res.dataStatus,
        fetchedAt: res.fetchedAt,
        offers: res.data,
      };
    }
  }

  if (isSet(process.env.AVIATIONSTACK_API_KEY) && originCode && destCode && !isCoolingDown('aviationstack')) {
    const accessKey = cleanEnv(process.env.AVIATIONSTACK_API_KEY);
    const scheme = String(process.env.AVIATIONSTACK_ALLOW_HTTP || '').toLowerCase() === 'true' ? 'http' : 'https';
    const cacheKey = `aviationstack:flights:${originCode}:${destCode}`;
    const res = await cachedFetch(cacheKey, {
      provider: 'Aviationstack Flights API',
      ttlMs: 30 * 60 * 1000,
      fetcher: async () => {
        const r = await fetchJson(
          `${scheme}://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(accessKey)}&dep_iata=${originCode}&arr_iata=${destCode}&limit=5`,
          { timeoutMs: 7000, retries: 1 },
        );
        if (r.status === 429) noteRateLimit('aviationstack', r.retryAfterMs);
        const list = r.ok && Array.isArray(r.data?.data) ? r.data.data : [];
        if (!list.length) return { ok: false, error: r.error || 'No live Aviationstack flights found' };
        const offers = list.map((f) => ({
          carrier: f.airline?.name || f.airline?.iata || 'Airline',
          flightNumber: f.flight?.iata || f.flight?.number || '',
          departureAirport: f.departure?.iata || originCode,
          arrivalAirport: f.arrival?.iata || destCode,
          departureTime: f.departure?.scheduled || '',
          arrivalTime: f.arrival?.scheduled || '',
          durationIso: '',
          durationMinutes: computeScheduleMinutes(f.departure?.scheduled, f.arrival?.scheduled),
          stops: 0,
          flightStatus: f.flight_status || 'scheduled',
          terminal: f.departure?.terminal || '',
          totalPriceInr: 0,
          currency: 'INR',
          inventoryType: 'schedule_only',
          priceStatus: 'estimate',
          bookable: false,
        }));
        return { ok: true, provider: 'Aviationstack Flights API', data: offers };
      },
    });
    if (res.ok) {
      return {
        available: true,
        provider: res.provider,
        inventoryType: 'schedule_only',
        priceStatus: 'estimate',
        dataStatus: res.dataStatus,
        fetchedAt: res.fetchedAt,
        offers: res.data,
      };
    }
  }

  return {
    available: false,
    inventoryType: 'unavailable',
    priceStatus: 'estimate',
    reason: 'Live flight carrier API credentials (Amadeus Enterprise AMADEUS_API_KEY / AMADEUS_API_SECRET or Aviationstack AVIATIONSTACK_API_KEY) are not configured.',
  };
}

function resolveHotelStayWindow(checkInDate, checkOutDate) {
  const validIn = /^\d{4}-\d{2}-\d{2}$/.test(String(checkInDate || '')) ? String(checkInDate) : '';
  const validOut = /^\d{4}-\d{2}-\d{2}$/.test(String(checkOutDate || '')) ? String(checkOutDate) : '';
  if (!validIn) return null;
  const startMs = Date.parse(validIn);
  const endMs = validOut ? Date.parse(validOut) : (startMs + 86400000);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return {
      checkIn: validIn,
      checkOut: new Date(startMs + 86400000).toISOString().slice(0, 10),
      nights: 1,
    };
  }
  return {
    checkIn: validIn,
    checkOut: new Date(endMs).toISOString().slice(0, 10),
    nights: Math.max(1, Math.round((endMs - startMs) / 86400000)),
  };
}

async function fetchLiveHotelOffers({ lat, lng, checkInDate = '', checkOutDate = '', adults = 2 }) {
  if (
    !isSet(process.env.AMADEUS_API_KEY)
    || !isSet(process.env.AMADEUS_API_SECRET)
    || !Number.isFinite(lat)
    || !Number.isFinite(lng)
  ) {
    return {
      available: false,
      inventoryType: 'unavailable',
      priceStatus: 'unavailable',
      reason: 'Live hotel inventory API credentials (AMADEUS_API_KEY / AMADEUS_API_SECRET) are not configured.',
    };
  }

  const dirKey = `amadeus:hotels:dir:${lat.toFixed(2)},${lng.toFixed(2)}`;
  const dirRes = await cachedFetch(dirKey, {
    provider: 'Amadeus Hotel Directory',
    ttlMs: 30 * 60 * 1000,
    fetcher: async () => {
      const r = await amadeusAuthorizedGet(
        `/v1/reference-data/locations/hotels/by-geocode?latitude=${lat}&longitude=${lng}&radius=12&radiusUnit=KM`,
        7000,
      );
      if (!r.ok || !Array.isArray(r.data?.data) || !r.data.data.length) {
        return { ok: false, error: r.error || 'Hotel directory unavailable' };
      }
      return {
        ok: true,
        provider: 'Amadeus Hotel Directory',
        data: r.data.data.slice(0, 10).map((h) => ({
          id: h.hotelId,
          name: h.name,
          lat: h.geoCode?.latitude ?? null,
          lng: h.geoCode?.longitude ?? null,
          distanceKm: h.distance?.value ?? null,
          source: 'amadeus_directory',
          inventoryType: 'directory_only',
          priceStatus: 'unavailable',
        })),
      };
    },
  });

  if (!dirRes.ok) {
    return {
      available: false,
      inventoryType: 'unavailable',
      priceStatus: 'unavailable',
      reason: dirRes.error || 'Amadeus hotels unavailable',
    };
  }

  const directoryHotels = dirRes.data || [];
  const stayWindow = resolveHotelStayWindow(checkInDate, checkOutDate);
  const hotelIds = directoryHotels.map((h) => h.id).filter(Boolean).slice(0, 8);

  if (stayWindow && hotelIds.length) {
    const safeAdults = Math.min(9, Math.max(1, Number(adults) || 2));
    const offersKey = `amadeus:hotels:offers:${hotelIds.join(',')}:${stayWindow.checkIn}:${stayWindow.checkOut}:${safeAdults}`;
    const offersRes = await cachedFetch(offersKey, {
      provider: 'Amadeus Hotel Offers v3',
      ttlMs: 15 * 60 * 1000,
      fetcher: async () => {
        const q = new URLSearchParams({
          hotelIds: hotelIds.join(','),
          adults: String(safeAdults),
          checkInDate: stayWindow.checkIn,
          checkOutDate: stayWindow.checkOut,
          currency: 'INR',
        });
        const r = await amadeusAuthorizedGet(`/v3/shopping/hotel-offers?${q.toString()}`, 8000);
        if (!r.ok || !Array.isArray(r.data?.data) || !r.data.data.length) {
          return { ok: false, error: r.error || 'Live hotel room offers unavailable' };
        }
        const byId = new Map(directoryHotels.map((d) => [d.id, d]));
        const items = r.data.data
          .filter((entry) => entry.available && Array.isArray(entry.offers) && entry.offers.length)
          .map((entry) => {
            const h = entry.hotel || {};
            const meta = byId.get(h.hotelId) || {};
            const best = entry.offers[0];
            const totalInr = Math.round(Number(best.price?.total || best.price?.base || 0));
            const nightlyInr = totalInr > 0 ? Math.round(totalInr / stayWindow.nights) : 0;
            const freeCancel = best.policies?.cancellation?.deadline
              ? `Free cancellation until ${String(best.policies.cancellation.deadline).slice(0, 10)}`
              : '';
            return {
              id: h.hotelId,
              name: h.name || meta.name || 'Hotel',
              lat: h.latitude ?? meta.lat ?? null,
              lng: h.longitude ?? meta.lng ?? null,
              distanceKm: meta.distanceKm ?? null,
              source: 'amadeus_v3',
              inventoryType: 'live_inventory',
              priceStatus: totalInr > 0 ? 'verified' : 'unavailable',
              totalPriceInr: totalInr,
              nightlyPriceInr: nightlyInr,
              currency: best.price?.currency || 'INR',
              roomCategory: best.room?.typeEstimated?.category || best.room?.type || '',
              boardType: best.boardType || '',
              cancellationSummary: freeCancel,
              checkInDate: stayWindow.checkIn,
              checkOutDate: stayWindow.checkOut,
            };
          });
        return items.length
          ? { ok: true, provider: 'Amadeus Hotel Offers v3', data: items }
          : { ok: false, error: 'No available room offers for selected dates' };
      },
    });

    if (offersRes.ok && offersRes.data?.length) {
      return {
        available: true,
        provider: offersRes.provider,
        inventoryType: 'live_inventory',
        priceStatus: 'verified',
        dataStatus: offersRes.dataStatus,
        fetchedAt: offersRes.fetchedAt,
        hotels: offersRes.data,
      };
    }
  }

  return {
    available: true,
    provider: dirRes.provider,
    inventoryType: 'directory_only',
    priceStatus: 'unavailable',
    dataStatus: dirRes.dataStatus,
    fetchedAt: dirRes.fetchedAt,
    hotels: directoryHotels,
  };
}

module.exports = {
  toIataCode,
  getAmadeusToken,
  invalidateAmadeusToken,
  resetPartnerProviderState,
  parseIsoDurationMinutes,
  computeScheduleMinutes,
  fetchLiveFlightOffers,
  fetchLiveHotelOffers,
};