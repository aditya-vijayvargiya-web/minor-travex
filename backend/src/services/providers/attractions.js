/* Dynamic destination attraction, food, stay, and essential facilities discovery.
   Fetches real location-specific info from Wikipedia REST + OpenStreetMap Overpass API
   (plus optional OpenTripMap / Google Places when keys are set), merged with published
   MongoDB Place metadata when available. Never invents attractions or reuses unrelated places. */
const mongoose = require('mongoose');
const { Place, AttractionPoi } = require('../../models');
const { cleanEnv, isSet } = require('../../config/sentinel');
const { fetchJson } = require('./httpClient');
const { cachedFetch } = require('./cache');
const { haversineKm } = require('./routing');
const { fetchWikidataAttractionsNear } = require('./wikidata');
const { normalizeLanguage } = require('../../utils/locale');
const {
  lookupCatalogPhotos,
  resolveLocationPhotos,
  enrichWikidataImageUrl,
  hasDistinctiveMatch,
  canonicalMediaKeys,
  loadPlatformRegistry,
} = require('./media');

const POI_TTL_MS = 24 * 60 * 60 * 1000;

function getPoiProviders(env = process.env) {
  const list = ['directory', 'verified_poi_catalog', 'wikidata'];
  if (isSet(env.GOOGLE_MAPS_API_KEY)) list.push('google_places');
  if (isSet(env.OPENTRIPMAP_API_KEY)) list.push('opentripmap');
  list.push('openstreetmap_overpass', 'wikipedia_geosearch');
  return list;
}

function poiTierKey(env = process.env) {
  return [
    isSet(env.GOOGLE_MAPS_API_KEY) ? 'gp' : '',
    isSet(env.OPENTRIPMAP_API_KEY) ? 'otm' : '',
  ].filter(Boolean).join('') || 'osm';
}

const OPEN_NOW_LABEL = {
  en: 'Open now', hi: 'अभी खुला है', mr: 'आता उघडे आहे', te: 'ఇప్పుడు తెరిచి ఉంది', ml: 'ഇപ്പോൾ തുറന്നിരിക്കുന്നു', gu: 'હવે ખુલ્લું છે',
};
const CLOSED_NOW_LABEL = {
  en: 'Closed now', hi: 'अभी बंद है', mr: 'आता बंद आहे', te: 'ఇప్పుడు మూసి ఉంది', ml: 'ഇപ്പോൾ അടച്ചിരിക്കുന്നു', gu: 'હવે બંધ છે',
};
const WORSHIP_LABEL = {
  en: 'place of worship', hi: 'पूजा स्थल', mr: 'प्रार्थनास्थळ', te: 'ప్రార్థనా స్థలం', ml: 'ആരാധനാലയം', gu: 'પૂજા સ્થળ',
};
const SHRINE_SUFFIX = {
  en: 'temple / shrine', hi: 'मंदिर / धार्मिक स्थल', mr: 'मंदिर / देवस्थान', te: 'ఆలయం / పుణ్యక్షേత్రം', ml: 'ക്ഷേത്രം / തീർത്ഥാടന കേന്ദ്രം', gu: 'મંદિર / ધાર્મિક સ્થળ',
};
async function queryWikipediaSummaryForLang(wikiLang, clean, queryHint, country) {
  const host = `${wikiLang}.wikipedia.org`;
  const searchRes = await fetchJson(
    `https://${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(wikiLang === 'en' ? (queryHint || clean) : clean)}&srlimit=3&format=json`,
    { timeoutMs: 4500, retries: 0 },
  );
  const hits = searchRes.ok ? searchRes.data?.query?.search || [] : [];
  const title = hits[0]?.title || clean;
  const sumRes = await fetchJson(
    `https://${host}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
    { timeoutMs: 4500, retries: 0 },
  );
  if (!sumRes.ok || !sumRes.data?.extract) return null;
  let d = sumRes.data;
  if (d.type === 'disambiguation' && hits[1]?.title) {
    const altRes = await fetchJson(
      `https://${host}/api/rest_v1/page/summary/${encodeURIComponent(hits[1].title.replace(/\s+/g, '_'))}`,
      { timeoutMs: 4500, retries: 0 },
    );
    if (altRes.ok && altRes.data?.extract) d = altRes.data;
  }
  return {
    title: d.title,
    description: d.description || '',
    extract: d.extract,
    imageUrl: d.thumbnail?.source || d.originalimage?.source || '',
    wikipediaUrl: d.content_urls?.desktop?.page || '',
    countryHint: country || '',
  };
}

async function fetchWikipediaSummary(placeName, state, country, { lang = 'en' } = {}) {
  const clean = String(placeName || '').trim();
  if (!clean) return null;
  const code = normalizeLanguage(lang);
  const queryHint = [clean, state].filter(Boolean).join(', ');
  const key = `wiki:sum:${code}:${queryHint.toLowerCase()}`;

  const res = await cachedFetch(key, {
    provider: 'wikipedia',
    ttlMs: POI_TTL_MS,
    fetcher: async () => {
      if (code !== 'en') {
        const localHit = await queryWikipediaSummaryForLang(code, clean, queryHint, country).catch(() => null);
        if (localHit?.extract) {
          return { ok: true, provider: 'wikipedia', data: localHit };
        }
      }
      const enHit = await queryWikipediaSummaryForLang('en', clean, queryHint, country);
      if (!enHit?.extract) {
        return { ok: false, error: 'Wikipedia summary unavailable' };
      }
      return { ok: true, provider: 'wikipedia', data: enHit };
    },
  });

  return res.ok ? { ...res.data, dataStatus: res.dataStatus, fetchedAt: res.fetchedAt } : null;
}

function classifyOverpassElement(el, centerLat, centerLng, lang = 'en') {
  const tags = el.tags || {};
  const code = normalizeLanguage(lang);
  const localizedTag = code !== 'en' ? tags[`name:${code}`] : '';
  const name = String(localizedTag || tags.name || tags['name:en'] || '').trim();
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const distKm = Number(haversineKm([centerLat, centerLng], [lat, lng]).toFixed(1));
  let bucket = 'attraction';
  let subtype = tags.tourism || tags.historic || tags.natural || tags.amenity || tags.shop || 'place';

  if (['hotel', 'guest_house', 'hostel', 'resort', 'motel', 'camp_site', 'chalet'].includes(tags.tourism)) {
    bucket = 'stay';
  } else if (['restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream'].includes(tags.amenity)) {
    bucket = 'food';
    subtype = tags.cuisine ? `${tags.amenity} · ${String(tags.cuisine).split(';')[0]}` : tags.amenity;
  } else if (['hospital', 'clinic', 'pharmacy', 'atm', 'bank', 'parking'].includes(tags.amenity)) {
    bucket = 'essential';
  } else if (tags.amenity === 'place_of_worship') {
    bucket = 'spiritual';
    subtype = tags.religion ? `${tags.religion} ${SHRINE_SUFFIX[code] || SHRINE_SUFFIX.en}` : (WORSHIP_LABEL[code] || WORSHIP_LABEL.en);
  } else if (['museum', 'gallery', 'artwork'].includes(tags.tourism) || tags.historic) {
    bucket = 'heritage';
  } else if (tags.natural || tags.tourism === 'viewpoint' || tags.leisure === 'park' || tags.leisure === 'nature_reserve') {
    bucket = 'nature';
  } else if (tags.shop === 'mall' || tags.amenity === 'marketplace') {
    bucket = 'shopping';
  }

  return {
    id: `${el.type}-${el.id}`,
    name,
    bucket,
    subtype: String(subtype).replace(/_/g, ' '),
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    distanceKm: distKm,
    openingHours: tags.opening_hours || '',
    website: tags.website || tags['contact:website'] || '',
    phone: tags.phone || tags['contact:phone'] || '',
    source: 'openstreetmap',
  };
}

async function queryGooglePlaces(lat, lng, lang = 'en') {
  const key = cleanEnv(process.env.GOOGLE_MAPS_API_KEY);
  if (!key) return null;
  const code = normalizeLanguage(lang);
  const gp = await fetchJson(
    `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${lat},${lng}&radius=10000&type=tourist_attraction&language=${encodeURIComponent(code)}&key=${encodeURIComponent(key)}`,
    { timeoutMs: 5500, retries: 1 },
  );
  if (!gp.ok || (gp.data?.status && gp.data.status !== 'OK') || !Array.isArray(gp.data?.results) || !gp.data.results.length) {
    return null;
  }
  const items = gp.data.results
    .filter((x) => x.name && x.geometry?.location)
    .map((x) => {
      const types = x.types || [];
      const bucket = types.includes('place_of_worship')
        ? 'spiritual'
        : types.includes('museum') || types.includes('historic')
          ? 'heritage'
          : types.includes('park') || types.includes('natural_feature')
            ? 'nature'
            : 'attraction';
      const pLat = Number(x.geometry.location.lat);
      const pLng = Number(x.geometry.location.lng);
      const photoRef = x.photos?.[0]?.photo_reference || '';
      const rawAttr = x.photos?.[0]?.html_attributions?.[0] || '';
      const gpCredit = rawAttr ? String(rawAttr).replace(/<[^>]+>/g, '').trim() : '';
      return {
        id: `gp-${x.place_id || x.name}`,
        name: x.name,
        bucket,
        subtype: String(types[0] || 'tourist_attraction').replace(/_/g, ' '),
        lat: Number(pLat.toFixed(5)),
        lng: Number(pLng.toFixed(5)),
        distanceKm: Number(haversineKm([lat, lng], [pLat, pLng]).toFixed(1)),
        openingHours: x.opening_hours?.open_now != null ? (x.opening_hours.open_now ? (OPEN_NOW_LABEL[code] || OPEN_NOW_LABEL.en) : (CLOSED_NOW_LABEL[code] || CLOSED_NOW_LABEL.en)) : '',
        ...(photoRef ? {
          imageUrl: `/api/locations/photo?ref=${encodeURIComponent(photoRef)}&w=640`,
          imageCredit: gpCredit || 'Google Places',
          imageLicense: 'Google Maps Platform',
        } : {}),
        source: 'google_places',
      };
    });
  return items.length ? items : null;
}

async function fetchOverpassPois(lat, lng, { lang = 'en' } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, error: 'Coordinates unavailable for POI search' };
  }
  const code = normalizeLanguage(lang);
  const key = `osm:poi:${poiTierKey()}:${code}:${lat.toFixed(2)},${lng.toFixed(2)}`;
  return cachedFetch(key, {
    provider: 'overpass',
    ttlMs: POI_TTL_MS,
    fetcher: async () => {
      if (isSet(process.env.GOOGLE_MAPS_API_KEY)) {
        const gpItems = await queryGooglePlaces(lat, lng, code);
        if (gpItems?.length) {
          return {
            ok: true,
            provider: 'google_places',
            data: {
              attractions: gpItems.slice(0, 20),
              stays: [],
              restaurants: [],
              essentials: [],
              shopping: [],
            },
          };
        }
      }

      if (isSet(process.env.OPENTRIPMAP_API_KEY)) {
        const otmKey = cleanEnv(process.env.OPENTRIPMAP_API_KEY);
        const otm = await fetchJson(
          `https://api.opentripmap.com/0.1/en/places/radius?radius=15000&lon=${lng}&lat=${lat}&limit=25&format=json&apikey=${encodeURIComponent(otmKey)}`,
          { timeoutMs: 5000, retries: 1 },
        );
        if (otm.ok && Array.isArray(otm.data) && otm.data.length) {
          const baseItems = otm.data
            .filter((x) => x.name && x.point)
            .slice(0, 18);
          // Enrich top 4 items safely via /places/xid/:xid when available
          const detailsMap = new Map();
          await Promise.all(
            baseItems.slice(0, 4).filter((x) => x.xid).map(async (x) => {
              const det = await fetchJson(
                `https://api.opentripmap.com/0.1/en/places/xid/${encodeURIComponent(x.xid)}?apikey=${encodeURIComponent(otmKey)}`,
                { timeoutMs: 3500, retries: 0 },
              ).catch(() => null);
              if (det?.ok && det.data?.xid) detailsMap.set(x.xid, det.data);
            }),
          );
          const items = baseItems.map((x) => {
            const det = detailsMap.get(x.xid);
            return {
              id: `otm-${x.xid}`,
              otmXid: x.xid,
              name: x.name,
              bucket: String(x.kinds || '').includes('religion') ? 'spiritual' : String(x.kinds || '').includes('historic') ? 'heritage' : String(x.kinds || '').includes('natural') ? 'nature' : 'attraction',
              subtype: String(x.kinds || 'attraction').split(',')[0].replace(/_/g, ' '),
              description: det?.wikipedia_extracts?.text?.slice(0, 360) || '',
              wikipediaUrl: det?.wikipedia || '',
              imageUrl: det?.preview?.source || '',
              lat: Number(Number(x.point.lat).toFixed(5)),
              lng: Number(Number(x.point.lon).toFixed(5)),
              distanceKm: Number(haversineKm([lat, lng], [x.point.lat, x.point.lon]).toFixed(1)),
              openingHours: '',
              source: 'opentripmap',
              license: 'ODbL 1.0',
              verificationStatus: 'verified_factual',
            };
          });
          if (items.length) {
            return {
              ok: true,
              provider: 'opentripmap',
              data: {
                attractions: items.slice(0, 18),
                stays: [],
                restaurants: [],
                essentials: [],
                shopping: [],
              },
            };
          }
        }
      }

      const query = `[out:json][timeout:10];
(
  node["tourism"~"attraction|museum|viewpoint|gallery|theme_park|zoo"]["name"](around:10000,${lat},${lng});
  way["tourism"~"attraction|museum|viewpoint|gallery"]["name"](around:8000,${lat},${lng});
  node["historic"~"monument|fort|palace|castle|memorial|ruins"]["name"](around:10000,${lat},${lng});
  node["natural"~"peak|waterfall|beach|lake|cave_entrance|hot_spring"]["name"](around:12000,${lat},${lng});
  node["amenity"="place_of_worship"]["name"](around:6000,${lat},${lng});
  node["tourism"~"hotel|guest_house|hostel|resort|camp_site"]["name"](around:6000,${lat},${lng});
  node["amenity"~"restaurant|cafe|marketplace"]["name"](around:4500,${lat},${lng});
  node["amenity"~"hospital|pharmacy|atm"]["name"](around:4000,${lat},${lng});
);
out center 90;`;

      const endpoints = [
        'https://overpass-api.de/api/interpreter',
        'https://overpass.kumi.systems/api/interpreter',
      ];
      // Race Overpass mirrors in parallel with a tight timeout so one slow mirror never adds 8s+ wait.
      const elements = await Promise.any(
        endpoints.map(async (endpoint) => {
          const r = await fetchJson(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body: `data=${encodeURIComponent(query)}`,
            timeoutMs: 4500,
            retries: 0,
          });
          if (!r.ok || !Array.isArray(r.data?.elements)) throw new Error('Overpass empty');
          return r.data.elements;
        }),
      ).catch(() => null);

      if (!elements) {
        // Fast real-landmark fallback via Wikipedia GeoSearch when Overpass servers are busy
        // MediaWiki list=geosearch enforces gsradius <= 10000 meters.
        const wikiGeo = await fetchJson(
          `https://en.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat}|${lng}&gsradius=10000&gslimit=30&format=json`,
          { timeoutMs: 3500, retries: 0 },
        );
        const geoHits = wikiGeo.ok ? wikiGeo.data?.query?.geosearch || [] : [];
        if (geoHits.length) {
          const items = geoHits
            .filter(
              (g) => g.title
                && Number.isFinite(g.lat)
                && Number.isFinite(g.lon)
                && !/\b(constituency|assembly|taluka|tehsil|lok sabha|vidhan sabha|district|daman and diu|census|pincode)\b/i.test(g.title),
            )
            .map((g) => ({
              id: `wiki-${g.pageid || g.title.replace(/\s+/g, '-')}`,
              name: g.title,
              bucket: /temple|masjid|mosque|church|gurudwara|ghat/i.test(g.title)
                ? 'spiritual'
                : /fort|palace|museum|mahal|tomb|memorial/i.test(g.title)
                  ? 'heritage'
                  : /lake|falls|waterfall|beach|peak|hill|park|valley/i.test(g.title)
                    ? 'nature'
                    : 'attraction',
              subtype: 'landmark',
              lat: Number(Number(g.lat).toFixed(5)),
              lng: Number(Number(g.lon).toFixed(5)),
              distanceKm: Number(((g.dist || 0) / 1000).toFixed(1)),
              openingHours: '',
              source: 'wikipedia_geosearch',
            }));
          return {
            ok: true,
            provider: 'wikipedia_geosearch',
            data: {
              attractions: items.slice(0, 18),
              stays: [],
              restaurants: [],
              shopping: [],
              essentials: [],
            },
          };
        }
        return { ok: false, error: 'OpenStreetMap Overpass unavailable' };
      }

      const seen = new Set();
      const parsed = [];
      for (const el of elements) {
        const item = classifyOverpassElement(el, lat, lng, code);
        if (!item) continue;
        const dk = `${item.bucket}:${item.name.toLowerCase()}`;
        if (seen.has(dk)) continue;
        seen.add(dk);
        parsed.push(item);
      }

      parsed.sort((a, b) => a.distanceKm - b.distanceKm);

      return {
        ok: true,
        provider: 'openstreetmap_overpass',
        data: {
          attractions: parsed.filter((x) => ['attraction', 'heritage', 'nature', 'spiritual'].includes(x.bucket)).slice(0, 20),
          stays: parsed.filter((x) => x.bucket === 'stay').slice(0, 12),
          restaurants: parsed.filter((x) => x.bucket === 'food').slice(0, 12),
          shopping: parsed.filter((x) => x.bucket === 'shopping').slice(0, 8),
          essentials: parsed.filter((x) => x.bucket === 'essential').slice(0, 10),
        },
      };
    },
  });
}

async function fetchDirectoryDetails(location) {
  if (mongoose.connection.readyState !== 1 || !location) return null;
  const query = location.slug
    ? { slug: location.slug, contentStatus: 'published' }
    : { name: new RegExp(`^${String(location.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), contentStatus: 'published' };
  const p = await Place.findOne(query)
    .populate({ path: 'nearby', match: { contentStatus: 'published' }, select: 'slug name state coordinates' })
    .populate({ path: 'landscapes', match: { contentStatus: 'published' }, select: 'slug name palette' })
    .lean();
  if (!p) return null;
  return {
    slug: p.slug,
    intro: p.intro || '',
    landmarks: (p.landmarks || []).map((m) => ({
      id: `dir-${m.slug}`,
      name: m.name,
      description: m.description,
      bucket: 'attraction',
      subtype: 'landmark',
      lat: location.lat,
      lng: location.lng,
      distanceKm: 0,
      source: 'directory',
    })),
    highlights: p.highlights || [],
    experiences: p.experiences || [],
    nearby: (p.nearby || []).filter(Boolean).map((n) => ({
      slug: n.slug,
      name: n.name,
      state: n.state,
      lat: n.coordinates?.lat ?? null,
      lng: n.coordinates?.lng ?? null,
    })),
    landscapes: (p.landscapes || []).filter(Boolean).map((l) => l.name),
  };
}

async function fetchVerifiedDbPois(location) {
  if (mongoose.connection.readyState !== 1 || !location) return [];
  const normDest = String(location.name || '').trim().toLowerCase();
  const hasCoords = Number.isFinite(location.lat) && Number.isFinite(location.lng);
  const query = {
    verificationStatus: { $in: ['verified_factual', 'official_monument', 'verify_before_display'] },
    $or: [
      ...(normDest ? [{ normalizedDestination: normDest }] : []),
      ...(hasCoords ? [{ lat: { $gte: location.lat - 0.32, $lte: location.lat + 0.32 }, lng: { $gte: location.lng - 0.32, $lte: location.lng + 0.32 } }] : []),
    ],
  };
  if (!query.$or.length) return [];
  const rows = await AttractionPoi.find(query).limit(40).lean();
  const bucketMap = {
    heritage: 'heritage',
    nature: 'nature',
    spiritual: 'spiritual',
    religious: 'spiritual',
    wildlife: 'nature',
    viewpoint: 'nature',
    garden: 'nature',
    food: 'food',
    stay: 'stay',
    shopping: 'shopping',
  };
  return rows.map((r) => ({
    id: r.poiKey,
    name: r.name,
    bucket: bucketMap[r.category] || 'attraction',
    subtype: r.subtype || r.category,
    description: r.description || '',
    lat: r.lat,
    lng: r.lng,
    coordsVerified: Boolean(r.coordsVerified),
    verifyBeforeDisplay: r.verificationStatus === 'verify_before_display',
    distanceKm: (hasCoords && Number.isFinite(r.lat) && Number.isFinite(r.lng))
      ? Number(haversineKm([location.lat, location.lng], [r.lat, r.lng]).toFixed(1))
      : 0,
    source: r.source,
    license: r.license,
    attribution: r.attribution || '',
    imageUrl: r.imageUrl || '',
    imageCredit: r.imageCredit || '',
    imageSourceUrl: r.imageSourceUrl || '',
    imageLicense: r.imageLicense || '',
    bestSeasons: r.bestSeasons || [],
    annualDomesticVisitors: r.annualDomesticVisitors || null,
    annualForeignVisitors: r.annualForeignVisitors || null,
    statsYear: r.statsYear || '',
    verificationStatus: r.verificationStatus,
  }));
}

function seasonalPatternForDate(startDate) {
  if (!startDate) return null;
  const d = new Date(startDate);
  if (Number.isNaN(d.getTime())) return null;
  const m = d.getUTCMonth() + 1;
  if (m === 12 || m <= 2) return /\b(snow|winter|frost|mist|fog|ice|frozen|december|january|february)\b/i;
  if (m >= 3 && m <= 5) return /\b(spring|bloom|blossom|flower|rhododendron|tulip|summer|sunny|clear|march|april|may)\b/i;
  if (m >= 6 && m <= 9) return /\b(monsoon|rain|waterfall|falls|lush|green|cloud|mist|stream|july|august|september)\b/i;
  return /\b(autumn|golden|sunset|harvest|festival|clear|october|november)\b/i;
}

async function fetchDestinationInfo(location, { lang = 'en', startDate = '' } = {}) {
  const code = normalizeLanguage(lang);
  const hasCoords = Number.isFinite(location?.lat) && Number.isFinite(location?.lng);
  const [wiki, pois, dir, dbPois, wikidataRes] = await Promise.all([
    fetchWikipediaSummary(location.name, location.state, location.country, { lang: code }).catch(() => null),
    fetchOverpassPois(location.lat, location.lng, { lang: code }).catch(() => ({ ok: false })),
    fetchDirectoryDetails(location).catch(() => null),
    fetchVerifiedDbPois(location).catch(() => []),
    hasCoords ? fetchWikidataAttractionsNear(location.lat, location.lng, { radiusKm: 18, lang: code }).catch(() => ({ ok: false })) : Promise.resolve({ ok: false }),
  ]);

  const poiData = pois.ok && pois.data
    ? pois.data
    : { attractions: [], stays: [], restaurants: [], shopping: [], essentials: [] };

  // Merge strictly verified attractions: live Overpass/OpenTripMap -> verified Wikidata -> verified DB POIs (GeoNames/ASI/curated) -> directory landmarks.
  // Never merge unverified synthetic Wanderlust POIs here.
  const attractions = [...poiData.attractions];
  const seenNames = new Set(attractions.map((a) => a.name.toLowerCase()));
  const appendUnique = (list) => {
    for (const item of list || []) {
      const k = String(item?.name || '').trim().toLowerCase();
      if (!k || seenNames.has(k)) continue;
      seenNames.add(k);
      attractions.push(item);
    }
  };
  if (wikidataRes?.ok && Array.isArray(wikidataRes.data)) {
    appendUnique(wikidataRes.data);
  }
  appendUnique(dbPois);
  appendUnique(dir?.landmarks);

  const limitedAttractions = attractions.slice(0, 28);
  const platformReg = loadPlatformRegistry();
  const usedSessionFps = new Set();
  const seasonRx = seasonalPatternForDate(startDate);
  const scoreSeasonPhoto = (p) => (seasonRx && seasonRx.test(`${p?.caption || ''} ${p?.attractionName || ''} ${p?.url || ''}`) ? 1 : 0);
  const claimSessionPhoto = (photo, { allowEntityKey = '' } = {}) => {
    const url = typeof photo === 'string' ? photo : photo?.url;
    if (!url) return false;
    const ownedEntry = allowEntityKey ? platformReg.byEntity.get(allowEntityKey) : null;
    const isOwnPreAssigned = Boolean(ownedEntry?.url && ownedEntry.url === url);
    if (!isOwnPreAssigned && !platformReg.isAvailable(photo)) return false;
    const fps = canonicalMediaKeys(photo);
    if (fps.some((fp) => usedSessionFps.has(fp))) return false;
    for (const fp of fps) usedSessionFps.add(fp);
    return true;
  };

  // Drop or keep ONLY globally-unassigned (or POI-owned) pre-attached photos after checking canonical registry
  for (const attr of limitedAttractions) {
    if (attr.imageUrl && !/Special:FilePath\//i.test(attr.imageUrl)) {
      const entityKey = attr.id ? `poi:${attr.id}` : '';
      if (!claimSessionPhoto(attr.imageUrl, { allowEntityKey: entityKey })) {
        delete attr.imageUrl;
        delete attr.imageCredit;
        delete attr.imageSourceUrl;
        delete attr.imageLicense;
      }
    }
  }

  // Pass 1: resolve unclaimed destination hero & gallery photos strictly separate from static Place/Trip cards
  const [mediaGallery, rawEnrichedWikiHero] = await Promise.all([
    resolveLocationPhotos({
      name: location.name,
      slug: location.slug || dir?.slug || '',
      state: location.state || '',
      country: location.country || 'India',
      lat: location.lat,
      lng: location.lng,
      limit: 5,
      excludeFingerprints: usedSessionFps,
      excludePlatformAssigned: true,
    }).catch(() => []),
    wiki?.imageUrl
      ? enrichWikidataImageUrl(wiki.imageUrl, { locationName: location.name, attractionName: location.name }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const gallery = [];
  const pushGallery = (item) => {
    if (gallery.length >= 6) return;
    if (claimSessionPhoto(item)) gallery.push(item);
  };
  const rankedGallery = seasonRx
    ? [...(mediaGallery || [])].sort((a, b) => scoreSeasonPhoto(b) - scoreSeasonPhoto(a))
    : (mediaGallery || []);
  for (const g of rankedGallery) pushGallery(g);
  if (rawEnrichedWikiHero) pushGallery(rawEnrichedWikiHero);

  // Pass 2: assign strictly unclaimed, unique catalog photos matching each specific attraction name
  for (const attr of limitedAttractions) {
    if (attr.imageUrl) continue;
    const candidates = lookupCatalogPhotos(location.name, {
      state: location.state,
      attractionName: attr.name,
      excludeFingerprints: usedSessionFps,
      excludePlatformAssigned: true,
      limit: 8,
    });
    const match = candidates.find(
      (c) => c.url && hasDistinctiveMatch(attr.name, c.attractionName, c.url) && claimSessionPhoto(c),
    );
    if (match) {
      attr.imageUrl = match.url;
      attr.imageCredit = match.credit || '';
      attr.imageSourceUrl = match.sourceUrl || '';
      attr.imageLicense = match.license || '';
    }
  }

  // Pass 3: live Commons/Wikipedia enrichment for Wikidata Special:FilePath or remaining top attractions
  const enrichTasks = [];
  let liveFillCount = 0;
  for (let i = 0; i < limitedAttractions.length; i += 1) {
    const attr = limitedAttractions[i];
    if (attr.imageUrl && /Special:FilePath\//i.test(attr.imageUrl)) {
      if (enrichTasks.length < 16) {
        enrichTasks.push(
          enrichWikidataImageUrl(attr.imageUrl, { locationName: location.name, attractionName: attr.name })
            .then((meta) => {
              if (meta?.url && claimSessionPhoto(meta)) {
                attr.imageUrl = meta.url;
                attr.imageCredit = meta.credit || '';
                attr.imageSourceUrl = meta.sourceUrl || '';
                attr.imageLicense = meta.license || '';
              } else {
                delete attr.imageUrl;
              }
            })
            .catch(() => { delete attr.imageUrl; }),
        );
      } else {
        delete attr.imageUrl;
      }
    } else if (!attr.imageUrl && i < 16 && liveFillCount < 10) {
      liveFillCount += 1;
      enrichTasks.push(
        resolveLocationPhotos({
          name: location.name,
          state: location.state || '',
          country: location.country || 'India',
          lat: Number.isFinite(attr.lat) ? attr.lat : location.lat,
          lng: Number.isFinite(attr.lng) ? attr.lng : location.lng,
          attractionName: attr.name,
          limit: 3,
          excludeFingerprints: usedSessionFps,
          excludePlatformAssigned: true,
        })
          .then((hits) => {
            const match = (hits || []).find(
              (c) => c.url && hasDistinctiveMatch(attr.name, c.attractionName, c.url) && claimSessionPhoto(c),
            );
            if (match) {
              attr.imageUrl = match.url;
              attr.imageCredit = match.credit || '';
              attr.imageSourceUrl = match.sourceUrl || '';
              attr.imageLicense = match.license || '';
            }
          })
          .catch(() => null),
      );
    }
  }
  if (enrichTasks.length) await Promise.all(enrichTasks);

  const primaryMedia = gallery[0] || null;

  const sourcesUsed = [...new Set([
    pois.ok ? pois.provider : null,
    wikidataRes?.ok && wikidataRes.data?.length ? 'wikidata' : null,
    dbPois.length ? 'verified_poi_catalog' : null,
    wiki ? 'wikipedia' : null,
    dir ? 'directory' : null,
    gallery.length ? 'wikimedia_commons' : null,
  ].filter(Boolean))];

  return {
    overview: wiki?.extract || dir?.intro || '',
    shortDescription: wiki?.description || dir?.landscapes?.join(', ') || '',
    imageUrl: primaryMedia?.url || wiki?.imageUrl || '',
    imageMeta: primaryMedia,
    gallery: gallery.slice(0, 6),
    wikipediaUrl: wiki?.wikipediaUrl || '',
    highlights: dir?.highlights || [],
    experiences: dir?.experiences || [],
    nearby: dir?.nearby || [],
    attractions: limitedAttractions,
    stays: poiData.stays,
    restaurants: poiData.restaurants,
    shopping: poiData.shopping,
    essentials: poiData.essentials,
    poiDataStatus: pois.ok ? pois.dataStatus : (wikidataRes?.ok || dbPois.length ? 'dataset_and_wiki' : (dir ? 'directory_only' : 'unavailable')),
    poiProvider: pois.provider || (wikidataRes?.ok ? 'wikidata' : dbPois.length ? 'verified_poi_catalog' : (dir ? 'directory' : 'none')),
    sourcesUsed,
    attribution: [
      'Map & POIs © OpenStreetMap contributors (ODbL)',
      ...(wikidataRes?.ok ? ['Structured landmark metadata © Wikidata (CC0 1.0)'] : []),
      ...(dbPois.some((x) => x.source === 'geonames') ? ['GeoNames India (CC BY 4.0)'] : []),
      ...(dbPois.some((x) => x.source === 'asi_monument') ? ['Monument statistics © Ministry of Tourism Govt. of India'] : []),
      ...(dbPois.some((x) => x.verifyBeforeDisplay) ? ['Starter Curated Attractions (verify opening hours & exact pin before booking)'] : []),
    ],
    wikiDataStatus: wiki?.dataStatus || 'unavailable',
    fetchedAt: pois.fetchedAt || wiki?.fetchedAt || wikidataRes?.fetchedAt || null,
  };
}

module.exports = {
  fetchWikipediaSummary,
  fetchOverpassPois,
  fetchDestinationInfo,
  getPoiProviders,
};
