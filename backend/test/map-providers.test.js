const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-map-providers-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'map-provider-test-secret-0123456789abcdef';

const { connectDB, disconnectDB } = require('../src/config/db');
const app = require('../src/app');
const { clearMemoryCache } = require('../src/services/providers/cache');
const { searchLocations, reverseGeocode } = require('../src/services/providers/geocoding');
const { computeRoute } = require('../src/services/providers/routing');
const { fetchOverpassPois } = require('../src/services/providers/attractions');
const { getPublicHolidays } = require('../src/services/providers/currencyAndHolidays');
const { getProviderStatuses } = require('../src/services/providers/status');

let server;
let base;
const origFetch = global.fetch;

before(async () => {
  await connectDB();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

afterEach(() => {
  global.fetch = origFetch;
  clearMemoryCache();
  delete process.env.GOOGLE_MAPS_API_KEY;
  delete process.env.MAPBOX_ACCESS_TOKEN;
  delete process.env.GRAPHHOPPER_API_KEY;
  delete process.env.OPENTRIPMAP_API_KEY;
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Free map, routing, Wikipedia GeoSearch (<=10km), and Nager.Date HTTP 204 work cleanly without keys', async () => {
  process.env.GOOGLE_MAPS_API_KEY = 'NOT_REQUIRED';
  process.env.MAPBOX_ACCESS_TOKEN = 'NOT_REQUIRED';
  process.env.GRAPHHOPPER_API_KEY = 'NOT_REQUIRED';
  process.env.OPENTRIPMAP_API_KEY = 'NOT_REQUIRED';

  global.fetch = async (url, opts) => {
    const sUrl = String(url);
    if (sUrl.startsWith(base)) return origFetch(url, opts);
    if (sUrl.includes('nominatim.openstreetmap.org/search')) {
      return new Response('', { status: 503 });
    }
    if (sUrl.includes('photon.komoot.io/api')) {
      return new Response(JSON.stringify({
        features: [{ properties: { name: 'Udaipur', state: 'Rajasthan', country: 'India', countrycode: 'IN' }, geometry: { coordinates: [73.7125, 24.5854] } }],
      }), { status: 200 });
    }
    if (sUrl.includes('nominatim.openstreetmap.org/reverse')) {
      return new Response('', { status: 429 });
    }
    if (sUrl.includes('photon.komoot.io/reverse')) {
      return new Response(JSON.stringify({
        features: [{ properties: { name: 'Udaipur', state: 'Rajasthan', country: 'India', countrycode: 'IN' }, geometry: { coordinates: [73.7125, 24.5854] } }],
      }), { status: 200 });
    }
    if (sUrl.includes('router.project-osrm.org')) {
      return new Response(JSON.stringify({
        code: 'Ok',
        routes: [{
          distance: 394000,
          duration: 24300,
          legs: [{ summary: 'NH48' }],
          geometry: { coordinates: [[75.78, 26.91], [74.64, 26.45], [73.71, 24.58]] },
        }],
      }), { status: 200 });
    }
    if (sUrl.includes('overpass')) {
      return new Response('', { status: 504 });
    }
    if (sUrl.includes('en.wikipedia.org/w/api.php')) {
      assert.ok(sUrl.includes('gsradius=10000'), 'Wikipedia geosearch must stay within MediaWiki 10000m limit');
      return new Response(JSON.stringify({
        query: { geosearch: [{ pageid: 1, title: 'City Palace, Udaipur', lat: 24.5764, lon: 73.6835, dist: 900 }] },
      }), { status: 200 });
    }
    if (sUrl.includes('date.nager.at/api/v3/PublicHolidays/2026/IN')) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected URL: ${sUrl}`);
  };

  const geo = await searchLocations('Udaipur');
  assert.equal(geo.provider, 'photon');
  assert.equal(geo.items[0].name, 'Udaipur');

  const rev = await reverseGeocode(24.5854, 73.7125);
  assert.equal(rev.ok, true);
  assert.equal(rev.location.source, 'photon_reverse');

  const route = await computeRoute([
    { name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
    { name: 'Udaipur', lat: 24.5854, lng: 73.7125 },
  ]);
  assert.equal(route.available, true);
  assert.equal(route.distanceKm, 394);
  assert.equal(route.source, 'osrm');

  const pois = await fetchOverpassPois(24.5854, 73.7125);
  assert.equal(pois.ok, true);
  assert.equal(pois.provider, 'wikipedia_geosearch');
  assert.equal(pois.data.attractions[0].name, 'City Palace, Udaipur');

  const hol = await getPublicHolidays({ year: 2026, countryCode: 'IN' });
  assert.equal(hol.available, false);
  assert.match(hol.reason, /not published for IN/i);

  const cfgRes = await fetch(`${base}/api/locations/config`);
  const cfg = await cfgRes.json();
  assert.equal(cfg.data.provider, 'leaflet');
  assert.ok(cfg.data.supportedProviders.includes('nominatim'));
  assert.ok(cfg.data.supportedProviders.includes('osrm'));
  assert.ok(!cfg.data.supportedProviders.includes('google_places'));
});

test('Configured optional Google, Mapbox, GraphHopper, OpenTripMap adapters activate cleanly and fall back when failing', async () => {
  process.env.GOOGLE_MAPS_API_KEY = 'gm-key';
  process.env.MAPBOX_ACCESS_TOKEN = 'mb-token';
  process.env.GRAPHHOPPER_API_KEY = 'gh-key';
  process.env.OPENTRIPMAP_API_KEY = 'otm-key';

  global.fetch = async (url, opts) => {
    const sUrl = String(url);
    if (sUrl.startsWith(base)) return origFetch(url, opts);
    if (sUrl.includes('maps.googleapis.com/maps/api/geocode')) {
      return new Response(JSON.stringify({
        status: 'OK',
        results: [{
          formatted_address: 'Jaipur, Rajasthan, India',
          geometry: { location: { lat: 26.9124, lng: 75.7873 } },
          address_components: [
            { long_name: 'Jaipur', types: ['locality'] },
            { long_name: 'Rajasthan', types: ['administrative_area_level_1'] },
            { long_name: 'India', short_name: 'IN', types: ['country'] },
          ],
        }],
      }), { status: 200 });
    }
    if (sUrl.includes('graphhopper.com/api/1/route')) {
      return new Response(JSON.stringify({
        paths: [{ distance: 268000, time: 16200000, points: { coordinates: [[77.2, 28.6], [75.78, 26.91]] } }],
      }), { status: 200 });
    }
    if (sUrl.includes('maps.googleapis.com/maps/api/place/nearbysearch')) {
      return new Response(JSON.stringify({ status: 'REQUEST_DENIED' }), { status: 200 });
    }
    if (sUrl.includes('api.opentripmap.com')) {
      return new Response(JSON.stringify([
        { xid: '1', name: 'Amber Fort', kinds: 'historic,fort', point: { lat: 26.9855, lon: 75.8513 } },
      ]), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${sUrl}`);
  };

  const geo = await searchLocations('Jaipur');
  assert.equal(geo.provider, 'google_geocoding');

  const route = await computeRoute([
    { name: 'Delhi', lat: 28.6139, lng: 77.209 },
    { name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
  ]);
  assert.equal(route.source, 'graphhopper');
  assert.equal(route.distanceKm, 268);

  const pois = await fetchOverpassPois(26.9124, 75.7873);
  assert.equal(pois.ok, true);
  assert.equal(pois.provider, 'opentripmap', 'when Google Places fails cleanly, should fall through to OpenTripMap');
  assert.equal(pois.data.attractions[0].name, 'Amber Fort');

  const statuses = getProviderStatuses();
  assert.ok(statuses.routing.supportedAdapters.includes('graphhopper'));
  assert.ok(statuses.attractionsAndPois.supportedAdapters.includes('google_places'));

  const cfgRes = await fetch(`${base}/api/locations/config`);
  const cfg = await cfgRes.json();
  assert.ok(cfg.data.supportedProviders.includes('google_places'));
  assert.ok(cfg.data.supportedProviders.includes('graphhopper'));
  assert.ok(cfg.data.supportedProviders.includes('opentripmap'));
});

test('GET /api/locations/route supports explicit coordinates and preserves alternative route geometries', async () => {
  process.env.GOOGLE_MAPS_API_KEY = 'NOT_REQUIRED';
  process.env.MAPBOX_ACCESS_TOKEN = 'NOT_REQUIRED';
  process.env.GRAPHHOPPER_API_KEY = 'NOT_REQUIRED';

  global.fetch = async (url, opts) => {
    const sUrl = String(url);
    if (sUrl.startsWith(base)) return origFetch(url, opts);
    if (sUrl.includes('nominatim.openstreetmap.org/reverse')) {
      return new Response(JSON.stringify({
        address: { city: 'Pinned Point', state: 'Madhya Pradesh', country: 'India', country_code: 'in' },
      }), { status: 200 });
    }
    if (sUrl.includes('router.project-osrm.org')) {
      return new Response(JSON.stringify({
        code: 'Ok',
        routes: [
          {
            distance: 188000,
            duration: 12540,
            legs: [{ summary: 'NH52' }],
            geometry: { coordinates: [[75.8577, 22.7196], [76.5, 22.95], [77.4126, 23.2599]] },
          },
          {
            distance: 255000,
            duration: 12180,
            legs: [{ summary: 'Ujjain Bypass' }],
            geometry: { coordinates: [[75.8577, 22.7196], [75.78, 23.18], [77.4126, 23.2599]] },
          },
        ],
      }), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${sUrl}`);
  };

  const res = await fetch(`${base}/api/locations/route?from=Indore&fromLat=22.7196&fromLng=75.8577&to=Bhopal&toLat=23.2599&toLng=77.4126`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.origin.lat, 22.7196);
  assert.equal(body.data.destination.lat, 23.2599);
  assert.equal(body.data.route.distanceKm, 188);
  assert.equal(body.data.route.alternatives.length, 1);
  assert.equal(body.data.route.alternatives[0].distanceKm, 255);
  assert.equal(body.data.route.alternatives[0].summary, 'Ujjain Bypass');
  assert.ok(Array.isArray(body.data.route.alternatives[0].geometry) && body.data.route.alternatives[0].geometry.length === 3);

  const badRes = await fetch(`${base}/api/locations/route?from=Bad&fromLat=999&fromLng=75&to=Bhopal&toLat=23.2599&toLng=77.4126`);
  assert.equal(badRes.status, 400);
});
