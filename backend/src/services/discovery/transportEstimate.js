/* Dynamic route price & duration comparison (upgraded to resolve ANY origin & destination via
   MongoDB Place coordinates + OpenStreetMap geocoding & OSRM road distance, with safe fallback). */
const mongoose = require('mongoose');
const { Place } = require('../../models');
const { isSet } = require('../../config/sentinel');
const { resolveLocation } = require('../providers/geocoding');
const { computeRoute, haversineKm, formatDurationMinutes } = require('../providers/routing');
const { fetchLiveFlightOffers } = require('../providers/partnerApis');
const { normalizeLanguage } = require('../../utils/locale');
const { TRANSPORT_TEXT } = require('./i18n');

const round50 = (n) => Math.max(100, Math.round(n / 50) * 50);

async function resolveCoords(name) {
  const clean = String(name || '').trim();
  if (!clean) return null;

  if (mongoose.connection.readyState === 1) {
    const rx = new RegExp(`^${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    const place = await Place.findOne(
      { contentStatus: 'published', $or: [{ name: rx }, { slug: clean.toLowerCase() }] },
      'coordinates',
    ).lean();
    if (place?.coordinates?.lat != null && place?.coordinates?.lng != null) {
      return [place.coordinates.lat, place.coordinates.lng];
    }
  }

  const loc = await resolveLocation(clean).catch(() => null);
  return loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng) ? [loc.lat, loc.lng] : null;
}

async function estimateRoutePrices({ from = 'Delhi', to, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const tt = TRANSPORT_TEXT[code] || TRANSPORT_TEXT.en;
  const originInput = String(from || 'Delhi').trim();
  const destInput = String(to || '').trim();

  if (originInput.toLowerCase() === destInput.toLowerCase()) {
    return {
      from: originInput,
      to: destInput,
      distanceKm: 0,
      currency: 'INR',
      dataStatus: 'exact',
      cheapestMode: null,
      fastestMode: null,
      modes: [
        { mode: 'bus', label: tt.bus.label, sublabel: tt.localTransit, available: false, minPrice: null, maxPrice: null, avgPrice: null, duration: null, durationHours: null, note: tt.sameNote },
        { mode: 'train', label: tt.train.label, sublabel: tt.localRail, available: false, minPrice: null, maxPrice: null, avgPrice: null, duration: null, durationHours: null, note: tt.sameNote },
        { mode: 'flight', label: tt.flight.label, sublabel: tt.flightNotNeeded, available: false, minPrice: null, maxPrice: null, avgPrice: null, duration: null, durationHours: null, note: tt.sameShortNote },
      ],
      disclaimer: tt.sameDisclaimer,
    };
  }

  const [loc1, loc2] = await Promise.all([resolveLocation(originInput, { lang: code }), resolveLocation(destInput, { lang: code })]);
  const c1 = loc1 ? [loc1.lat, loc1.lng] : await resolveCoords(originInput);
  const c2 = loc2 ? [loc2.lat, loc2.lng] : await resolveCoords(destInput);

  if (!c1 || !c2) {
    return {
      from: originInput,
      to: destInput,
      distanceKm: null,
      currency: 'INR',
      dataStatus: 'unavailable',
      cheapestMode: null,
      fastestMode: null,
      modes: [],
      disclaimer: tt.geocodeFailed,
    };
  }

  const route = await computeRoute([
    { name: loc1?.name || originInput, lat: c1[0], lng: c1[1] },
    { name: loc2?.name || destInput, lat: c2[0], lng: c2[1] },
  ], { lang: code });

  const straightKm = route.straightLineKm || Math.round(haversineKm(c1, c2));
  const roadKm = Math.max(20, route.distanceKm || Math.round(straightKm * 1.25));
  const roadHours = route.durationMinutes ? route.durationMinutes / 60 : roadKm / 48;

  const busMin = round50(roadKm * 1.35);
  const busMax = round50(roadKm * 2.45);
  const busAvg = round50((busMin + busMax) / 2);
  const busHours = roadHours * 1.15;

  const trainMin = round50(roadKm * 0.72);
  const trainMax = round50(roadKm * 2.15);
  const trainAvg = round50((trainMin + trainMax) / 2);
  const trainHours = Math.max(1.5, (straightKm * 1.12) / 56);

  const flightAvailable = straightKm >= 220;
  const hasFlightApi = isSet(process.env.AMADEUS_API_KEY) && isSet(process.env.AMADEUS_API_SECRET)
    || isSet(process.env.AVIATIONSTACK_API_KEY);
  const liveFlight = flightAvailable && hasFlightApi
    ? await fetchLiveFlightOffers({ fromName: loc1?.name || originInput, toName: loc2?.name || destInput }).catch(() => ({ available: false }))
    : { available: false };

  const livePrices = (liveFlight.offers || []).map((o) => o.totalPriceInr).filter((p) => Number.isFinite(p) && p > 0);
  const hasVerifiedFlightPrice = liveFlight.available && liveFlight.inventoryType === 'live_fare' && livePrices.length > 0;
  const firstOffer = liveFlight.offers?.[0] || null;
  const flightMin = !flightAvailable ? null : hasVerifiedFlightPrice ? Math.min(...livePrices) : round50(2400 + straightKm * 4.2);
  const flightMax = !flightAvailable ? null : hasVerifiedFlightPrice ? Math.max(...livePrices) : round50(3600 + straightKm * 7.2);
  const flightAvg = !flightAvailable ? null : round50((flightMin + flightMax) / 2);
  const flightHours = !flightAvailable
    ? null
    : firstOffer?.durationMinutes
      ? Number(((firstOffer.durationMinutes + 90) / 60).toFixed(1))
      : (straightKm / 560) + 1.75;

  const modes = [
    {
      mode: 'bus',
      label: tt.bus.label,
      sublabel: tt.bus.sublabel,
      available: true,
      pricingType: 'estimate',
      provider: 'OSRM Route Estimate',
      minPrice: busMin,
      maxPrice: busMax,
      avgPrice: busAvg,
      duration: formatDurationMinutes(busHours * 60, code),
      durationHours: Number(busHours.toFixed(1)),
      note: roadKm > 1200 ? tt.bus.long : tt.bus.short,
    },
    {
      mode: 'train',
      label: tt.train.label,
      sublabel: tt.train.sublabel,
      available: true,
      pricingType: 'estimate',
      provider: 'Distance-Calibrated Estimate',
      minPrice: trainMin,
      maxPrice: trainMax,
      avgPrice: trainAvg,
      duration: formatDurationMinutes(trainHours * 60, code),
      durationHours: Number(trainHours.toFixed(1)),
      note: tt.train.note,
    },
    {
      mode: 'flight',
      label: tt.flight.label,
      sublabel: firstOffer ? `${firstOffer.carrier}${firstOffer.flightNumber ? ` (${firstOffer.flightNumber})` : ''} · ${tt.flight.eco}` : tt.flight.sublabelDefault,
      available: flightAvailable,
      pricingType: hasVerifiedFlightPrice ? 'verified' : 'estimate',
      inventoryType: flightAvailable ? (liveFlight.inventoryType || 'estimate') : 'unavailable',
      provider: liveFlight.available ? liveFlight.provider : 'Distance-Calibrated Estimate',
      dataStatus: liveFlight.available ? liveFlight.dataStatus : null,
      fetchedAt: liveFlight.available ? liveFlight.fetchedAt : null,
      minPrice: flightMin,
      maxPrice: flightMax,
      avgPrice: flightAvg,
      duration: flightAvailable ? formatDurationMinutes(flightHours * 60, code) : null,
      durationHours: flightAvailable ? Number(flightHours.toFixed(1)) : null,
      note: !flightAvailable
        ? tt.flight.tooShort
        : hasVerifiedFlightPrice
          ? tt.flight.live(liveFlight.provider)
          : liveFlight.available
            ? tt.flight.schedule(liveFlight.provider)
            : tt.flight.fallback,
    },
  ];

  const active = modes.filter((m) => m.available);
  const cheapest = active.reduce((best, cur) => (cur.avgPrice < best.avgPrice ? cur : best), active[0]);
  const fastest = active.reduce((best, cur) => (cur.durationHours < best.durationHours ? cur : best), active[0]);

  return {
    from: loc1?.name || originInput,
    to: loc2?.name || destInput,
    distanceKm: roadKm,
    straightLineKm: straightKm,
    source: route.source,
    dataStatus: route.dataStatus === 'estimated' ? 'estimated' : 'route_calibrated_estimate',
    currency: 'INR',
    cheapestMode: cheapest.mode,
    fastestMode: fastest.mode,
    modes,
    disclaimer: tt.disclaimer,
  };
}

module.exports = { estimateRoutePrices, resolveCoords };
