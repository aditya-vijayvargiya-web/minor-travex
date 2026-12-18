/* Dynamic road routing, route alternatives, geometry polyline, and along-route intermediate stops.
   Uses OSRM public road routing (with optional GraphHopper / Mapbox support) and falls back cleanly
   to transparent geodesic estimation when live road routing is unavailable. */
const { cleanEnv, isSet } = require('../../config/sentinel');
const { normalizeLanguage } = require('../../utils/locale');
const { fetchJson } = require('./httpClient');
const { cachedFetch } = require('./cache');
const { queryDirectoryPlaces, reverseGeocode } = require('./geocoding');

const ROUTE_TTL_MS = 12 * 60 * 60 * 1000;

function getRoutingProviders(env = process.env) {
  const list = [];
  if (isSet(env.GRAPHHOPPER_API_KEY)) list.push('graphhopper');
  if (isSet(env.MAPBOX_ACCESS_TOKEN)) list.push('mapbox_directions');
  if (isSet(env.GOOGLE_MAPS_API_KEY)) list.push('google_directions');
  list.push('osrm', 'haversine_estimate');
  return list;
}

function routingTierKey(env = process.env) {
  return [
    isSet(env.GRAPHHOPPER_API_KEY) ? 'gh' : '',
    isSet(env.MAPBOX_ACCESS_TOKEN) ? 'mb' : '',
    isSet(env.GOOGLE_MAPS_API_KEY) ? 'gm' : '',
  ].filter(Boolean).join('') || 'osrm';
}

function downsampleGeometry(coords, maxPoints = 200) {
  if (!Array.isArray(coords) || !coords.length) return [];
  const step = Math.max(1, Math.ceil(coords.length / maxPoints));
  return coords.filter((_, i) => i % step === 0 || i === coords.length - 1);
}

function decodeEncodedPolyline(encoded) {
  const pts = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const str = String(encoded || '');
  while (index < str.length) {
    let shift = 0;
    let result = 0;
    let b;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < str.length);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);

    shift = 0;
    result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < str.length);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);

    pts.push([Number((lat / 1e5).toFixed(5)), Number((lng / 1e5).toFixed(5))]);
  }
  return pts;
}

function haversineKm([lat1, lon1], [lat2, lon2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const ROUTE_UNITS = {
  en: { h: 'h', m: 'm', altPrefix: 'Alternative route', altCorridor: 'Alternative corridor', missingCoords: 'Origin and destination coordinates are required to compute a route', estNotice: 'Live road routing temporarily unavailable; displaying estimated highway distance (1.25x straight-line factor).' },
  hi: { h: 'घं', m: 'मि', altPrefix: 'वैकल्पिक मार्ग', altCorridor: 'वैकल्पिक कॉरिडोर', missingCoords: 'मार्ग निकालने के लिए प्रस्थान और गंतव्य के निर्देशांक आवश्यक हैं', estNotice: 'लाइव रोड रूटिंग अभी उपलब्ध नहीं है; अनुमानित राजमार्ग दूरी (1.25x सीधी दूरी) दिखाई जा रही है।' },
  mr: { h: 'ता', m: 'मि', altPrefix: 'पर्यायी मार्ग', altCorridor: 'पर्यायी कॉरिडॉर', missingCoords: 'मार्ग मोजण्यासाठी प्रस्थान आणि गंतव्याचे निर्देशांक आवश्यक आहेत', estNotice: 'लाइव्ह रस्ता मार्ग सध्या उपलब्ध नाही; अंदाजे महामार्ग अंतर (1.25x सरळ अंतर) दाखवत आहोत.' },
  te: { h: 'గం', m: 'ని', altPrefix: 'ప్రత్యామ్నాయ మార్గం', altCorridor: 'ప్రత్యామ్నాయ కారిడార్', missingCoords: 'మార్గాన్ని లెక్కించడానికి బయలుదేరే స్థలం మరియు గమ్యస్థానం వివరాలు అవసరం', estNotice: 'లైవ్ రోడ్డు రూటింగ్ తాత్కాలికంగా అందుబాటులో లేదు; అంచనా హైవే దూరం (1.25x) చూపబడుతోంది.' },
  ml: { h: 'മ', m: 'മി', altPrefix: 'ബദൽ റൂട്ട്', altCorridor: 'ബദൽ ഇടനാഴി', missingCoords: 'റൂട്ട് കണക്കാക്കാൻ പുറപ്പെടുന്ന സ്ഥലവും ലക്ഷ്യസ്ഥാനവും ആവശ്യമാണ്', estNotice: 'തത്സമയ റോഡ് റൂട്ടിംഗ് താൽക്കാലികമായി ലഭ്യമല്ല; ഏകദേശ ഹൈവേ ദൂരം (1.25x) കാണിക്കുന്നു.' },
  gu: { h: 'ક', m: 'મિ', altPrefix: 'વૈકલ્પિક માર્ગ', altCorridor: 'વૈકલ્પિક કોરિડોર', missingCoords: 'માર્ગ ગણવા માટે પ્રસ્થાન અને ગંતવ્યના અક્ષાંશ-રેખાંશ જરૂરી છે', estNotice: 'લાઇવ રોડ રૂટિંગ હાલમાં ઉપલબ્ધ નથી; અંદાજિત હાઇવે અંતર (1.25x) બતાવવામાં આવે છે.' },
};

function formatDurationMinutes(totalMinutes, lang = 'en') {
  const code = normalizeLanguage(lang);
  const u = ROUTE_UNITS[code] || ROUTE_UNITS.en;
  const mins = Math.max(1, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m}${u.m}`;
  if (m === 0) return `${h}${u.h}`;
  return `${h}${u.h} ${m}${u.m}`;
}

// Perpendicular distance from point P to segment AB in km, plus segment progress t in [0..1].
function pointToSegmentMetrics(p, a, b) {
  const cosLat = Math.cos(((a[0] + b[0]) / 2) * (Math.PI / 180));
  const toKm = ([lat, lng]) => [lat * 111.32, lng * 111.32 * cosLat];
  const [px, py] = toKm(p);
  const [ax, ay] = toKm(a);
  const [bx, by] = toKm(b);
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { distKm: Math.hypot(px - ax, py - ay), t: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return { distKm: Math.hypot(px - projX, py - projY), t };
}

async function discoverCorridorStops(points, geometry, lang = 'en') {
  if (!Array.isArray(points) || points.length < 2) return [];
  const start = points[0];
  const end = points[points.length - 1];
  const originCoord = [start.lat, start.lng];
  const destCoord = [end.lat, end.lng];
  const totalDirectKm = haversineKm(originCoord, destCoord);
  if (totalDirectKm < 80) return [];

  const corridorRadiusKm = Math.min(75, Math.max(30, totalDirectKm * 0.08));
  const places = await queryDirectoryPlaces('', 80);

  const pathSamples = geometry && geometry.length >= 2 ? geometry : points.map((p) => [p.lat, p.lng]);
  const alongDirectory = [];

  for (const pl of places) {
    if (
      pl.name.toLowerCase() === start.name.toLowerCase()
      || pl.name.toLowerCase() === end.name.toLowerCase()
    ) continue;

    let bestDist = Infinity;
    let bestFrac = 0;
    for (let i = 0; i < pathSamples.length - 1; i += 1) {
      const m = pointToSegmentMetrics([pl.lat, pl.lng], pathSamples[i], pathSamples[i + 1]);
      if (m.distKm < bestDist) {
        bestDist = m.distKm;
        bestFrac = (i + m.t) / Math.max(1, pathSamples.length - 1);
      }
    }
    if (bestDist <= corridorRadiusKm && bestFrac >= 0.12 && bestFrac <= 0.88) {
      alongDirectory.push({
        name: pl.name,
        state: pl.state,
        slug: pl.slug,
        lat: pl.lat,
        lng: pl.lng,
        kind: pl.kind,
        detourKm: Math.round(bestDist),
        progressPct: Math.round(bestFrac * 100),
        source: 'directory',
      });
    }
  }

  alongDirectory.sort((a, b) => a.progressPct - b.progressPct);
  const picked = alongDirectory.slice(0, 5);

  // If fewer than 2 known directory cities fall along the route and we have polyline points, reverse-geocode 1-2 midpoints.
  if (picked.length < 2 && pathSamples.length >= 4 && totalDirectKm >= 150) {
    const fractions = picked.length === 0 ? [0.35, 0.68] : [0.5];
    const extra = await Promise.all(
      fractions.map(async (f) => {
        const idx = Math.min(pathSamples.length - 2, Math.max(1, Math.floor((pathSamples.length - 1) * f)));
        const [lat, lng] = pathSamples[idx];
        const rev = await reverseGeocode(lat, lng, { lang });
        if (!rev.ok || !rev.location?.name) return null;
        const loc = rev.location;
        if (
          loc.name.toLowerCase() === start.name.toLowerCase()
          || loc.name.toLowerCase() === end.name.toLowerCase()
          || picked.some((p) => p.name.toLowerCase() === loc.name.toLowerCase())
        ) return null;
        return {
          name: loc.name,
          state: loc.state,
          slug: loc.slug || '',
          lat: loc.lat,
          lng: loc.lng,
          kind: 'waypoint',
          detourKm: 0,
          progressPct: Math.round(f * 100),
          source: loc.source || 'nominatim_reverse',
        };
      }),
    );
    for (const item of extra) {
      if (item && !picked.some((p) => p.name.toLowerCase() === item.name.toLowerCase())) {
        picked.push(item);
      }
    }
    picked.sort((a, b) => a.progressPct - b.progressPct);
  }

  return picked.slice(0, 5);
}

function buildAlternativeEntry({ distanceKm, durationMinutes, summary, geometry, source, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const u = ROUTE_UNITS[code] || ROUTE_UNITS.en;
  const safeDist = Math.max(1, Math.round(distanceKm));
  const safeMins = Math.max(5, Math.round(durationMinutes));
  return {
    distanceKm: safeDist,
    durationMinutes: safeMins,
    durationText: formatDurationMinutes(safeMins, code),
    summary: summary || u.altCorridor,
    geometry: Array.isArray(geometry) ? geometry : [],
    ...(source ? { source } : {}),
  };
}

async function fetchAlternativeCorridors(points, primary) {
  if (!Array.isArray(points) || points.length !== 2) return [];
  const coordStr = points.map((p) => `${p.lng},${p.lat}`).join(';');
  const key = `route-alts:v1:${coordStr}`;
  const cached = await cachedFetch(key, {
    provider: 'osrm',
    ttlMs: ROUTE_TTL_MS,
    fetcher: async () => {
      const candidates = [];

      if (isSet(process.env.MAPBOX_ACCESS_TOKEN)) {
        const token = cleanEnv(process.env.MAPBOX_ACCESS_TOKEN);
        const mb = await fetchJson(
          `https://api.mapbox.com/directions/v5/mapbox/driving/${coordStr}?geometries=geojson&overview=simplified&alternatives=true&access_token=${encodeURIComponent(token)}`,
          { timeoutMs: 4500, retries: 0 },
        );
        if (mb.ok && Array.isArray(mb.data?.routes)) {
          for (const r of mb.data.routes) {
            candidates.push(buildAlternativeEntry({
              distanceKm: r.distance / 1000,
              durationMinutes: r.duration / 60,
              summary: (r.legs || []).map((l) => l.summary).filter(Boolean).join(' → ') || 'Mapbox corridor',
              geometry: downsampleGeometry((r.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng])),
              source: 'mapbox_directions',
            }));
          }
        }
      }

      if (candidates.length < 2) {
        const osrmRes = await fetchJson(
          `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=simplified&geometries=geojson&alternatives=true`,
          { timeoutMs: 4500, retries: 0 },
        );
        if (osrmRes.ok && osrmRes.data?.code === 'Ok' && Array.isArray(osrmRes.data?.routes)) {
          for (const r of osrmRes.data.routes) {
            candidates.push(buildAlternativeEntry({
              distanceKm: r.distance / 1000,
              durationMinutes: r.duration / 60,
              summary: (r.legs || []).map((l) => l.summary).filter(Boolean).join(' → ') || 'OSRM alternative road',
              geometry: downsampleGeometry(r.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]),
              source: 'osrm',
            }));
          }
        }
      }

      return candidates.length ? { ok: true, provider: 'osrm', data: candidates } : { ok: false, error: 'No alternatives' };
    },
  }).catch(() => ({ ok: false, data: [] }));

  const list = Array.isArray(cached?.data) ? cached.data : [];
  const distinct = [];
  for (const alt of list) {
    if (!Array.isArray(alt.geometry) || alt.geometry.length < 2) continue;
    const sameAsPrimary = Math.abs(alt.distanceKm - primary.distanceKm) <= 3
      && Math.abs(alt.durationMinutes - primary.durationMinutes) <= 5;
    const dupAlt = distinct.some((d) => Math.abs(d.distanceKm - alt.distanceKm) <= 3 && Math.abs(d.durationMinutes - alt.durationMinutes) <= 5);
    if (!sameAsPrimary && !dupAlt) distinct.push(alt);
    if (distinct.length >= 2) break;
  }
  return distinct;
}

async function fetchOsrmRoute(points) {
  const coordStr = points.map((p) => `${p.lng},${p.lat}`).join(';');
  const key = `route:v2:${routingTierKey()}:${coordStr}`;
  const defaultSummary = points.map((p) => p.name).filter(Boolean).join(' → ');

  return cachedFetch(key, {
    provider: 'osrm',
    ttlMs: ROUTE_TTL_MS,
    fetcher: async () => {
      if (isSet(process.env.GRAPHHOPPER_API_KEY)) {
        const ghKey = cleanEnv(process.env.GRAPHHOPPER_API_KEY);
        const ptParams = points.map((p) => `point=${p.lat},${p.lng}`).join('&');
        const baseGhUrl = `https://graphhopper.com/api/1/route?${ptParams}&profile=car&locale=en&points_encoded=false&key=${encodeURIComponent(ghKey)}`;
        let gh = await fetchJson(
          points.length === 2
            ? `${baseGhUrl}&algorithm=alternative_route&alternative_route.max_paths=3`
            : baseGhUrl,
          { timeoutMs: 4000, retries: 0 },
        );
        if ((!gh.ok || !Array.isArray(gh.data?.paths) || !gh.data.paths.length) && points.length === 2) {
          gh = await fetchJson(baseGhUrl, { timeoutMs: 3500, retries: 0 });
        }
        const paths = gh.ok && Array.isArray(gh.data?.paths) ? gh.data.paths : [];
        const path = paths[0];
        if (path && Array.isArray(path.points?.coordinates)) {
          const geometry = downsampleGeometry(path.points.coordinates.map(([lng, lat]) => [lat, lng]));
          const alternatives = paths.slice(1, 3)
            .filter((p) => Array.isArray(p.points?.coordinates) && p.points.coordinates.length >= 2)
            .map((p, idx) => buildAlternativeEntry({
              distanceKm: p.distance / 1000,
              durationMinutes: p.time / 60000,
              summary: `Alternative route ${idx + 2}`,
              geometry: downsampleGeometry(p.points.coordinates.map(([lng, lat]) => [lat, lng])),
              source: 'graphhopper',
            }));
          return {
            ok: true,
            provider: 'graphhopper',
            data: {
              distanceKm: Math.max(1, Math.round(path.distance / 1000)),
              durationMinutes: Math.max(5, Math.round(path.time / 60000)),
              summary: defaultSummary,
              geometry,
              alternatives,
            },
          };
        }
      }

      if (isSet(process.env.MAPBOX_ACCESS_TOKEN)) {
        const token = cleanEnv(process.env.MAPBOX_ACCESS_TOKEN);
        const mb = await fetchJson(
          `https://api.mapbox.com/directions/v5/mapbox/driving/${coordStr}?geometries=geojson&overview=simplified&alternatives=true&access_token=${encodeURIComponent(token)}`,
          { timeoutMs: 3500, retries: 0 },
        );
        if (mb.ok && Array.isArray(mb.data?.routes) && mb.data.routes.length) {
          const [primary, ...rest] = mb.data.routes;
          return {
            ok: true,
            provider: 'mapbox_directions',
            data: {
              distanceKm: Math.max(1, Math.round(primary.distance / 1000)),
              durationMinutes: Math.max(5, Math.round(primary.duration / 60)),
              summary: (primary.legs || []).map((l) => l.summary).filter(Boolean).join(' → ') || defaultSummary,
              geometry: downsampleGeometry((primary.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng])),
              alternatives: rest.slice(0, 2).map((r) => buildAlternativeEntry({
                distanceKm: r.distance / 1000,
                durationMinutes: r.duration / 60,
                summary: r.legs?.[0]?.summary || 'Alternative corridor',
                geometry: downsampleGeometry((r.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng])),
                source: 'mapbox_directions',
              })),
            },
          };
        }
      }

      if (isSet(process.env.GOOGLE_MAPS_API_KEY)) {
        const gmKey = cleanEnv(process.env.GOOGLE_MAPS_API_KEY);
        const origin = `${points[0].lat},${points[0].lng}`;
        const dest = `${points[points.length - 1].lat},${points[points.length - 1].lng}`;
        const mids = points.slice(1, -1).map((p) => `${p.lat},${p.lng}`).join('|');
        const gUrl = `https://maps.googleapis.com/maps/api/directions/json?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(dest)}${mids ? `&waypoints=${encodeURIComponent(mids)}` : ''}&alternatives=true&region=in&units=metric&key=${encodeURIComponent(gmKey)}`;
        const gm = await fetchJson(gUrl, { timeoutMs: 3500, retries: 0 });
        if (gm.ok && gm.data?.status === 'OK' && Array.isArray(gm.data.routes) && gm.data.routes.length) {
          const [primary, ...rest] = gm.data.routes;
          const totalM = (primary.legs || []).reduce((s, l) => s + Number(l.distance?.value || 0), 0);
          const totalS = (primary.legs || []).reduce((s, l) => s + Number(l.duration?.value || 0), 0);
          return {
            ok: true,
            provider: 'google_directions',
            data: {
              distanceKm: Math.max(1, Math.round(totalM / 1000)),
              durationMinutes: Math.max(5, Math.round(totalS / 60)),
              summary: primary.summary || defaultSummary,
              geometry: downsampleGeometry(decodeEncodedPolyline(primary.overview_polyline?.points)),
              alternatives: rest.slice(0, 2).map((r, idx) => {
                const rm = (r.legs || []).reduce((s, l) => s + Number(l.distance?.value || 0), 0);
                const rs = (r.legs || []).reduce((s, l) => s + Number(l.duration?.value || 0), 0);
                return buildAlternativeEntry({
                  distanceKm: rm / 1000,
                  durationMinutes: rs / 60,
                  summary: r.summary || `Alternative route ${idx + 2}`,
                  geometry: downsampleGeometry(decodeEncodedPolyline(r.overview_polyline?.points)),
                  source: 'google_directions',
                });
              }),
            },
          };
        }
      }

      const altParam = points.length === 2 ? '&alternatives=true' : '&alternatives=false';
      const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=simplified&geometries=geojson${altParam}`;
      const res = await fetchJson(url, { timeoutMs: 4000, retries: 0 });
      if (!res.ok || res.data?.code !== 'Ok' || !Array.isArray(res.data?.routes) || !res.data.routes.length) {
        return { ok: false, error: res.error || res.data?.message || 'OSRM routing unavailable' };
      }
      const [primary, ...rest] = res.data.routes;
      // Downsample large geometries cleanly to keep payloads light (< 220 coords)
      const geometry = downsampleGeometry(primary.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]);
      const summaryLabel = (primary.legs || []).map((l) => l.summary).filter(Boolean).join(' → ');

      return {
        ok: true,
        provider: 'osrm',
        data: {
          distanceKm: Math.max(1, Math.round(primary.distance / 1000)),
          durationMinutes: Math.max(5, Math.round(primary.duration / 60)),
          summary: summaryLabel,
          geometry,
          alternatives: rest.slice(0, 2).map((r, idx) => buildAlternativeEntry({
            distanceKm: r.distance / 1000,
            durationMinutes: r.duration / 60,
            summary: (r.legs || []).map((l) => l.summary).filter(Boolean).join(' → ') || `Alternative route ${idx + 2}`,
            geometry: downsampleGeometry(r.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]),
            source: 'osrm',
          })),
        },
      };
    },
  });
}

async function computeRoute(points, { includeAlternatives = false, lang = 'en' } = {}) {
  const code = normalizeLanguage(lang);
  const u = ROUTE_UNITS[code] || ROUTE_UNITS.en;
  const localizeAlt = (alt, idx) => ({
    ...alt,
    durationText: formatDurationMinutes(alt.durationMinutes, code),
    summary: alt.summary === 'Alternative corridor' || /^Alternative route \d+$/.test(alt.summary || '')
      ? `${u.altPrefix} ${idx + 2}`
      : alt.summary,
  });
  const valid = (points || []).filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (valid.length < 2) {
    return { available: false, reason: u.missingCoords };
  }

  let straightTotalKm = 0;
  for (let i = 0; i < valid.length - 1; i += 1) {
    straightTotalKm += haversineKm([valid[i].lat, valid[i].lng], [valid[i + 1].lat, valid[i + 1].lng]);
  }
  const straightKm = Math.round(straightTotalKm);

  if (valid.length === 2 && straightKm < 5) {
    return {
      available: true,
      samePlace: true,
      straightLineKm: straightKm,
      distanceKm: Math.max(1, straightKm),
      durationMinutes: 15,
      durationText: formatDurationMinutes(15, code),
      summary: valid.map((p) => p.name).join(' → '),
      geometry: valid.map((p) => [p.lat, p.lng]),
      alternatives: [],
      intermediateStops: [],
      source: 'local_check',
      dataStatus: 'estimated',
      fetchedAt: new Date().toISOString(),
    };
  }

  const live = await fetchOsrmRoute(valid);
  if (live.ok && live.data) {
    let alternatives = Array.isArray(live.data.alternatives) ? live.data.alternatives : [];
    if (includeAlternatives && !alternatives.length && valid.length === 2 && process.env.NODE_ENV !== 'test') {
      alternatives = await fetchAlternativeCorridors(valid, live.data).catch(() => []);
    }
    alternatives = alternatives.map(localizeAlt);
    const stops = await discoverCorridorStops(valid, live.data.geometry, code).catch(() => []);
    return {
      available: true,
      samePlace: live.data.distanceKm < 5,
      straightLineKm: straightKm,
      distanceKm: live.data.distanceKm,
      durationMinutes: live.data.durationMinutes,
      durationText: formatDurationMinutes(live.data.durationMinutes, code),
      summary: live.data.summary || valid.map((p) => p.name).join(' → '),
      geometry: live.data.geometry,
      alternatives,
      intermediateStops: stops,
      source: live.provider,
      dataStatus: live.dataStatus,
      fetchedAt: live.fetchedAt,
    };
  }

  // Honest geodesic estimate fallback when live OSRM router cannot be reached
  const samePlace = straightKm < 5;
  const roadKm = samePlace ? straightKm : Math.max(10, Math.round(straightTotalKm * 1.25));
  const durationMinutes = samePlace ? 15 : Math.round((roadKm / 50) * 60);
  const geometry = valid.map((p) => [p.lat, p.lng]);
  const stops = await discoverCorridorStops(valid, geometry, code).catch(() => []);

  return {
    available: true,
    samePlace,
    straightLineKm: straightKm,
    distanceKm: roadKm,
    durationMinutes,
    durationText: formatDurationMinutes(durationMinutes, code),
    summary: valid.map((p) => p.name).join(' → '),
    geometry,
    alternatives: [],
    intermediateStops: stops,
    source: 'haversine_estimate',
    dataStatus: 'estimated',
    fetchedAt: null,
    notice: u.estNotice,
  };
}

module.exports = {
  haversineKm,
  formatDurationMinutes,
  computeRoute,
  getRoutingProviders,
};
