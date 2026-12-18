const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mongoose = require('mongoose');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-partner-apis-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;

const { connectDB, disconnectDB } = require('../src/config/db');
const { ExternalCache } = require('../src/models');
const {
  getAmadeusToken,
  resetPartnerProviderState,
  fetchLiveFlightOffers,
  fetchLiveHotelOffers,
  parseIsoDurationMinutes,
} = require('../src/services/providers/partnerApis');
const { compareRouteModes } = require('../src/services/planner/comparisonService');
const { getDynamicAddOns } = require('../src/services/planner/addonsService');
const { getProviderStatuses } = require('../src/services/providers/status');
const { clearMemoryCache } = require('../src/services/providers/cache');

const origFetch = global.fetch;

afterEach(() => {
  global.fetch = origFetch;
  clearMemoryCache();
  resetPartnerProviderState();
  delete process.env.AMADEUS_API_KEY;
  delete process.env.AMADEUS_API_SECRET;
  delete process.env.AMADEUS_ENV;
  delete process.env.AVIATIONSTACK_API_KEY;
});

test('Amadeus OAuth lifecycle deduplicates concurrent requests, refreshes on 401, and never stores bearer tokens in ExternalCache', async () => {
  await connectDB();
  try {
    process.env.AMADEUS_API_KEY = 'amadeus-key';
    process.env.AMADEUS_API_SECRET = 'amadeus-secret';

    let oauthCalls = 0;
    let flightCalls = 0;
    global.fetch = async (url, opts = {}) => {
      const sUrl = String(url);
      if (sUrl.includes('/v1/security/oauth2/token')) {
        oauthCalls += 1;
        return new Response(JSON.stringify({ access_token: `tok-${oauthCalls}`, expires_in: 1800 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (sUrl.includes('/v2/shopping/flight-offers')) {
        flightCalls += 1;
        if (opts.headers?.authorization === 'Bearer tok-1' && flightCalls === 1) {
          return new Response(JSON.stringify({ errors: [{ status: 401 }] }), { status: 401 });
        }
        return new Response(JSON.stringify({
          data: [{
            itineraries: [{
              duration: 'PT2H10M',
              segments: [{
                carrierCode: 'AI',
                number: '860',
                departure: { iataCode: 'DEL', at: '2026-12-20T06:00:00' },
                arrival: { iataCode: 'BOM', at: '2026-12-20T08:10:00' },
              }],
            }],
            travelerPricings: [{
              fareDetailsBySegment: [{ cabin: 'ECONOMY', includedCheckedBags: { quantity: 1 } }],
            }],
            price: { grandTotal: '11200.00', currency: 'INR' },
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      throw new Error(`Unexpected URL in test: ${sUrl}`);
    };

    const [t1, t2] = await Promise.all([getAmadeusToken(), getAmadeusToken()]);
    assert.equal(oauthCalls, 1, 'concurrent OAuth calls must be deduplicated');
    assert.equal(t1.token, 'tok-1');
    assert.equal(t2.token, 'tok-1');

    const res = await fetchLiveFlightOffers({
      fromName: 'Delhi',
      toName: 'Mumbai',
      departureDate: '2026-12-20',
      adults: 2,
    });
    assert.equal(res.available, true);
    assert.equal(res.inventoryType, 'live_fare');
    assert.equal(res.priceStatus, 'verified');
    assert.equal(oauthCalls, 2, '401 response should trigger clean single OAuth refresh');
    assert.equal(res.offers[0].flightNumber, 'AI-860');
    assert.equal(res.offers[0].durationMinutes, 130);
    assert.equal(res.offers[0].totalPriceInr, 11200);
    assert.equal(res.offers[0].baggage, '1 checked bag(s)');

    // Verify zero OAuth token records leaked into ExternalCache
    const oauthCachedDocs = await ExternalCache.find({ key: /oauth|token/i }).lean();
    assert.equal(oauthCachedDocs.length, 0);

    const status = getProviderStatuses();
    assert.equal(status.liveFlightsAndHotels.configured, true);
    assert.equal(status.liveFlightsAndHotels.capabilities.liveFlightFares, true);
    assert.equal(status.liveFlightsAndHotels.capabilities.liveHotelInventory, true);
  } finally {
    await disconnectDB();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('comparisonService & addonsService distinguish verified Amadeus Hotel v3 inventory from directory-only and Aviationstack schedules', async () => {
  assert.equal(parseIsoDurationMinutes('PT1H45M'), 105);

  process.env.AMADEUS_API_KEY = 'amadeus-key';
  process.env.AMADEUS_API_SECRET = 'amadeus-secret';

  let mode = 'v3_offers';
  global.fetch = async (url) => {
    const sUrl = String(url);
    if (sUrl.includes('/v1/security/oauth2/token')) {
      return new Response(JSON.stringify({ access_token: 'tok-h', expires_in: 1800 }), { status: 200 });
    }
    if (sUrl.includes('/v1/reference-data/locations/hotels/by-geocode')) {
      return new Response(JSON.stringify({
        data: [{ hotelId: 'HTL001', name: 'Heritage Palace Jaipur', geoCode: { latitude: 26.91, longitude: 75.79 }, distance: { value: 1.4 } }],
      }), { status: 200 });
    }
    if (sUrl.includes('/v3/shopping/hotel-offers')) {
      if (mode === 'directory_only') {
        return new Response(JSON.stringify({ errors: [{ status: 403 }] }), { status: 403 });
      }
      return new Response(JSON.stringify({
        data: [{
          available: true,
          hotel: { hotelId: 'HTL001', name: 'Heritage Palace Jaipur' },
          offers: [{
            price: { total: '9600.00', currency: 'INR' },
            room: { typeEstimated: { category: 'DELUXE_ROOM' } },
            boardType: 'BREAKFAST',
            policies: { cancellation: { deadline: '2026-12-18T18:00:00Z' } },
          }],
        }],
      }), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${sUrl}`);
  };

  // Case A: Verified Amadeus v3 inventory
  const verifiedAddOns = await getDynamicAddOns({
    location: { name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
    exploreData: { profile: { terrainTags: ['heritage'] }, stays: [], attractions: [] },
    days: 3,
    travellers: 2,
    startDate: '2026-12-20',
    endDate: '2026-12-22',
  });
  const verifiedStay = verifiedAddOns.categories.accommodation[0];
  assert.equal(verifiedStay.pricingType, 'verified');
  assert.equal(verifiedStay.unitPriceInr, 4800);
  assert.equal(verifiedStay.roomCategory, 'DELUXE_ROOM');

  // Case B: Fallback to directory-only when /v3/shopping/hotel-offers is unavailable
  clearMemoryCache();
  mode = 'directory_only';
  const dirOnlyAddOns = await getDynamicAddOns({
    location: { name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
    exploreData: { profile: { terrainTags: ['heritage'] }, stays: [], attractions: [] },
    days: 3,
    travellers: 2,
    startDate: '2026-12-20',
    endDate: '2026-12-22',
  });
  assert.equal(dirOnlyAddOns.categories.accommodation[0].pricingType, 'estimate');
  assert.equal(dirOnlyAddOns.categories.accommodation[0].inventoryType, 'directory_only');

  // Case C: Aviationstack schedule-only never claims live verified ticket pricing
  delete process.env.AMADEUS_API_KEY;
  delete process.env.AMADEUS_API_SECRET;
  process.env.AVIATIONSTACK_API_KEY = 'av-key';
  clearMemoryCache();
  resetPartnerProviderState();

  global.fetch = async (url) => {
    if (String(url).includes('api.aviationstack.com')) {
      return new Response(JSON.stringify({
        data: [{
          airline: { name: 'IndiGo', iata: '6E' },
          flight: { iata: '6E-512' },
          flight_status: 'scheduled',
          departure: { iata: 'BOM', scheduled: '2026-12-20T07:00:00+00:00' },
          arrival: { iata: 'DEL', scheduled: '2026-12-20T09:15:00+00:00' },
        }],
      }), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const cmp = await compareRouteModes({
    origin: { name: 'Mumbai' },
    destination: { name: 'Delhi' },
    route: { distanceKm: 1410, straightLineKm: 1150, durationMinutes: 1200 },
    travellers: 2,
  });
  const flight = cmp.modes.find((m) => m.mode === 'flight');
  assert.equal(flight.available, true);
  assert.equal(flight.pricingType, 'estimate');
  assert.equal(flight.inventoryType, 'schedule_only');
  assert.equal(flight.airDurationMinutes, 135);
  assert.equal(mongoose.connection.readyState, 0);
});

test('Rate-limit 429 cooldown stops hammering upstream API and unconfigured mode degrades gracefully', async () => {
  let calls = 0;
  process.env.AVIATIONSTACK_API_KEY = 'av-rate';
  global.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { code: 'rate_limit_reached' } }), {
      status: 429,
      headers: { 'retry-after': '0' },
    });
  };

  const r1 = await fetchLiveFlightOffers({ fromName: 'Delhi', toName: 'Mumbai' });
  const r2 = await fetchLiveFlightOffers({ fromName: 'Delhi', toName: 'Mumbai' });
  assert.equal(r1.available, false);
  assert.equal(r2.available, false);
  assert.equal(calls, 2, 'first attempt retries once; second request should short-circuit on cooldown');

  delete process.env.AVIATIONSTACK_API_KEY;
  resetPartnerProviderState();
  const unconf = await fetchLiveHotelOffers({ lat: 28.61, lng: 77.2 });
  assert.equal(unconf.available, false);
  assert.equal(unconf.inventoryType, 'unavailable');
});
