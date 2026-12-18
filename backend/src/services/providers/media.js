/* Verified location & attraction photograph resolver with full source attribution.
   Prioritizes:
     1. Pre-verified static location photo catalog (`datasets/processed/verified_location_photos.json`)
     2. Live Wikimedia Commons & Wikipedia Geo-Image Search (zero paid keys required)
     3. Optional Unsplash (`UNSPLASH_ACCESS_KEY`) and Pexels (`PEXELS_API_KEY`) APIs
     4. Optional Google Places photo proxy (`GOOGLE_MAPS_API_KEY` kept strictly server-side)
   Rejects portraits, flags, maps, SVGs, montages, and unrelated homonyms so every photo
   genuinely depicts its location or attraction. */

const fs = require('fs');
const path = require('path');
const { cleanEnv, isSet } = require('../../config/sentinel');
const { fetchJson, DEFAULT_USER_AGENT } = require('./httpClient');
const { cachedFetch } = require('./cache');
const { canonicalMediaKeys, loadPlatformRegistry } = require('./mediaRegistry');

const MEDIA_TTL_MS = 24 * 60 * 60 * 1000;
const CATALOG_PATH = path.resolve(__dirname, '../../datasets/processed/verified_location_photos.json');

const BAD_FILE_RE = /(flag|coat[_ ]of[_ ]arms|seal|emblem|logo|locator|district[_ ]map|roadmap|map[_ ]of|[_ -]map\.|(?:^|[_ -])map[_ -]|coastmap|northeast[_ ]india\.|diagram|chart|signature|blank|icon|collage|montage|infographic|stamp|coin|portrait|headshot|annotated|landsat|earth[_ ]observatory|satellite|pannini|rub[_ ]al[_ ]khali|ca\._1[0-8]\d\d|edward[-_ ]weller|AMH-\d+|bird's[_ ]eye|signboard|ticket[_ ]counter|babbler|owlet|sunbird|grassbird|blackbird|flycatcher|warbler|bulbul|drongo|bee-eater|kingfisher|egret|heron|cormorant|lapwing|engraving|lithograph|etching|(?:railway|metro|train)[_ ]station|airport|bus[_ ]stand|hospital|bedded|prime[_ ]minister|narendra[_ ]modi|chief[_ ]minister|politician|election|car[_ ]rally|flood[_ ]affected|fruitshop|grand[_ ]bahama|ganagapura|hired[_ ]taxi|started_from|trucks?[_ ]on|mahindra[_ ]thar|compact[_ ]suv|(?:^|\/|\d+px-)thumbnail\.jpg|\.svg|\.gif|\.pdf|\.tif)/i;
const BAD_DESC_RE = /(indian politician|politician|actor|actress|film|movie|album|song|cricketer|footballer|athlete|species|genus|plant|insect|constituency|assembly|lok sabha|vidhan sabha|disambiguation|monarch|maharana|maharaja|king of|emperor|railway division|census town)/i;

const GENERIC_TOKENS = new Set([
  'the', 'and', 'of', 'in', 'at', 'to', 'for', 'near', 'from', 'india', 'indian',
  'fort', 'palace', 'temple', 'lake', 'beach', 'hill', 'hills', 'valley', 'falls',
  'waterfall', 'waterfalls', 'park', 'national', 'sanctuary', 'wildlife', 'museum',
  'ghat', 'ghats', 'island', 'islands', 'monastery', 'shrine', 'church', 'mosque',
  'garden', 'gardens', 'memorial', 'viewpoint', 'point', 'peak', 'pass', 'caves',
  'market', 'bazaar', 'district', 'city', 'town', 'village', 'old', 'new', 'north',
  'south', 'east', 'west', 'upper', 'lower', 'great', 'central', 'tour', 'trail',
]);

let catalogCache = null;

function loadVerifiedPhotoCatalog() {
  if (catalogCache) return catalogCache;
  if (!fs.existsSync(CATALOG_PATH)) {
    catalogCache = { byKey: {} };
    return catalogCache;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    catalogCache = parsed && typeof parsed === 'object' ? parsed : { byKey: {} };
  } catch {
    catalogCache = { byKey: {} };
  }
  return catalogCache;
}

function resetPhotoCatalogCache() {
  catalogCache = null;
}

function normalizeKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function haversineKmLocal([lat1, lon1], [lat2, lon2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function distinctiveTokens(text) {
  return normalizeKey(text)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !GENERIC_TOKENS.has(w));
}

function hasDistinctiveMatch(targetQuery, candidateTitle, candidateFile = '') {
  const targetTokens = distinctiveTokens(targetQuery);
  if (!targetTokens.length) return true;
  const hay = normalizeKey(`${candidateTitle} ${candidateFile}`);
  return targetTokens.some((tok) => hay.includes(tok));
}

function cleanCredit(rawArtist, rawCredit) {
  const stripHtml = (v) => String(v || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();

  let txt = stripHtml(rawArtist);
  if (!txt || /no machine-readable author provided/i.test(txt)) {
    const alt = txt.match(/provided\.\s*([^(]+?)\s*assumed/i)?.[1];
    txt = alt ? alt.trim() : stripHtml(rawCredit);
  }
  const byMatch = txt.match(/(?:This Photo was taken by|Photo by|Photograph by)\s+([^.,;()]+)/i);
  if (byMatch) txt = byMatch[1].trim();
  txt = txt.replace(/^User:/i, '').replace(/\s+from\s+[^,]+,\s*[^,]+$/i, '').trim();
  if (!txt || /^own work$/i.test(txt)) return 'Wikimedia Commons contributor';
  return txt.slice(0, 90);
}

function isSafeHttpOrProxyUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (s.startsWith('/api/locations/photo?')) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizePhotoRecord(item = {}) {
  if (!item || !isSafeHttpOrProxyUrl(item.url)) return null;
  return {
    url: item.url,
    locationName: String(item.locationName || '').trim(),
    attractionName: String(item.attractionName || item.locationName || '').trim(),
    caption: String(item.caption || item.attractionName || item.locationName || '').trim(),
    sourceUrl: isSafeHttpOrProxyUrl(item.sourceUrl) ? item.sourceUrl : '',
    credit: String(item.credit || '').trim() || 'Wikimedia Commons',
    license: String(item.license || '').trim() || 'CC BY-SA',
    provider: String(item.provider || 'wikimedia_commons').trim(),
    sha1: String(item.sha1 || '').trim().toLowerCase(),
    width: Number.isFinite(Number(item.width)) ? Number(item.width) : null,
    height: Number.isFinite(Number(item.height)) ? Number(item.height) : null,
  };
}

function passesExclusion(photo, { excludeFingerprints = null, excludePlatformAssigned = false } = {}) {
  if (!photo?.url) return false;
  if (excludePlatformAssigned) {
    const reg = loadPlatformRegistry();
    if (!reg.isAvailable(photo)) return false;
  }
  if (excludeFingerprints) {
    const keys = canonicalMediaKeys(photo);
    if (excludeFingerprints instanceof Set) {
      if (keys.some((k) => excludeFingerprints.has(k))) return false;
    } else if (typeof excludeFingerprints.isAvailable === 'function') {
      if (!excludeFingerprints.isAvailable(photo)) return false;
    }
  }
  return true;
}

function lookupCatalogPhotos(
  name,
  { state = '', slug = '', attractionName = '', excludeFingerprints = null, excludePlatformAssigned = false, limit = 12 } = {},
) {
  const cat = loadVerifiedPhotoCatalog();
  const byKey = cat.byKey || {};
  const candidates = [];

  if (attractionName && name) {
    candidates.push(`attraction:${normalizeKey(attractionName)}::${normalizeKey(name)}`);
  }
  if (attractionName) candidates.push(`attraction:${normalizeKey(attractionName)}`);
  if (slug) candidates.push(`slug:${String(slug).toLowerCase().trim()}`);
  if (name && state) {
    candidates.push(`place:${normalizeKey(`${name} ${state}`)}`);
    candidates.push(`stop:${normalizeKey(`${name} ${state}`)}::${normalizeKey(state)}`);
    candidates.push(`stop:${normalizeKey(name)}::${normalizeKey(state)}`);
    candidates.push(`place:${normalizeKey(name)}::${normalizeKey(state)}`);
  }
  if (name) {
    candidates.push(`place:${normalizeKey(name)}`);
    candidates.push(`stop:${normalizeKey(name)}`);
  }

  const seenFingerprints = new Set();
  const list = [];
  for (const k of candidates) {
    const entry = byKey[k];
    if (!entry) continue;
    const arr = Array.isArray(entry) ? entry : [entry];
    for (const raw of arr) {
      if (BAD_FILE_RE.test(String(raw?.url || '')) || BAD_FILE_RE.test(String(raw?.sourceUrl || ''))) continue;
      const norm = normalizePhotoRecord(raw);
      if (!norm) continue;
      if (!passesExclusion(norm, { excludeFingerprints, excludePlatformAssigned })) continue;
      const fps = canonicalMediaKeys(norm);
      if (fps.some((fp) => seenFingerprints.has(fp))) continue;
      for (const fp of fps) seenFingerprints.add(fp);
      list.push(norm);
      if (list.length >= limit) return list;
    }
  }
  return list;
}

async function fetchCommonsImageInfo(fileTitle) {
  const cleanTitle = String(fileTitle || '').replace(/^File:/i, '').trim();
  if (!cleanTitle || BAD_FILE_RE.test(cleanTitle)) return null;

  const res = await fetchJson(
    `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(`File:${cleanTitle}`)}&prop=imageinfo&iiprop=url|extmetadata|mime|size|sha1&iiurlwidth=960&format=json`,
    { timeoutMs: 5000, retries: 0 },
  );
  if (!res.ok) return null;
  const page = Object.values(res.data?.query?.pages || {})[0];
  const info = page?.imageinfo?.[0];
  if (!info?.thumburl) return null;
  if (!/^image\/(jpeg|png|webp)$/i.test(info.mime || '')) return null;
  const w = Number(info.thumbwidth || info.width || 0);
  const h = Number(info.thumbheight || info.height || 0);
  if (w < 500 || h < 300 || (w / Math.max(1, h)) < 0.75) return null;

  const meta = info.extmetadata || {};
  return {
    url: info.thumburl,
    sourceUrl: info.descriptionurl || `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(cleanTitle)}`,
    credit: cleanCredit(meta.Artist?.value, meta.Credit?.value),
    license: String(meta.LicenseShortName?.value || 'CC BY-SA').replace(/<[^>]+>/g, '').trim() || 'CC BY-SA',
    provider: 'wikimedia_commons',
    sha1: String(info.sha1 || '').trim().toLowerCase(),
    width: w,
    height: h,
  };
}

function isAcceptableWikiPage(page, query, lat, lng, { maxDistanceKm = 75, requireToken = true } = {}) {
  if (!page?.pageimage || BAD_FILE_RE.test(page.pageimage)) return false;
  if (BAD_DESC_RE.test(page.description || '')) return false;

  const pCoord = page.coordinates?.[0];
  let withinCoords = false;
  if (Number.isFinite(lat) && Number.isFinite(lng) && pCoord && Number.isFinite(pCoord.lat) && Number.isFinite(pCoord.lon)) {
    const distKm = haversineKmLocal([lat, lng], [pCoord.lat, pCoord.lon]);
    if (distKm > maxDistanceKm) return false;
    withinCoords = true;
  }

  if (requireToken && !withinCoords && !hasDistinctiveMatch(query, page.title, page.pageimage)) {
    return false;
  }
  return true;
}

async function queryWikipediaPhotos({ query, state = '', lat = null, lng = null, limit = 4 }) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return [];
  const stateClean = String(state || '').trim();
  const titleCandidates = [...new Set([
    stateClean ? `${cleanQuery}, ${stateClean}` : '',
    cleanQuery,
  ].filter(Boolean))];

  const requests = [
    `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(titleCandidates.join('|'))}&redirects=1&prop=pageimages|description|info|coordinates&piprop=thumbnail|name&pithumbsize=960&inprop=url&format=json`,
  ];

  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    requests.push(
      `https://en.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=10000&ggslimit=10&prop=pageimages|description|info|coordinates&piprop=thumbnail|name&pithumbsize=960&inprop=url&format=json`,
    );
  } else {
    requests.push(
      `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${cleanQuery} ${stateClean}`.trim())}&gsrlimit=6&prop=pageimages|description|info|coordinates&piprop=thumbnail|name&pithumbsize=960&inprop=url&format=json`,
    );
  }

  const out = [];
  const seenFiles = new Set();

  for (let reqIdx = 0; reqIdx < requests.length; reqIdx += 1) {
    // eslint-disable-next-line no-await-in-loop -- ordered fallback queries (exact -> geosearch/search)
    const res = await fetchJson(requests[reqIdx], { timeoutMs: 5500, retries: 0 });
    if (!res.ok) continue;
    const pages = Object.values(res.data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));

    for (const p of pages) {
      if (out.length >= limit) return out;
      if (seenFiles.has(p.pageimage)) continue;
      // GeoSearch pages are already geographically scoped; direct/search queries require distinctive token overlap.
      const requireToken = reqIdx === 0 && !(Number.isFinite(lat) && Number.isFinite(lng));
      if (!isAcceptableWikiPage(p, cleanQuery, lat, lng, { requireToken })) continue;

      seenFiles.add(p.pageimage);
      // eslint-disable-next-line no-await-in-loop -- stop fetching metadata once photo limit is satisfied
      const meta = await fetchCommonsImageInfo(p.pageimage);
      if (!meta) continue;
      const normalized = normalizePhotoRecord({
        ...meta,
        locationName: cleanQuery,
        attractionName: p.title || cleanQuery,
        caption: p.description ? `${p.title} — ${p.description}` : p.title,
      });
      if (normalized) out.push(normalized);
    }
  }
  return out;
}

async function queryUnsplashPhotos(query, { locationName, attractionName = '', limit = 3 } = {}) {
  const key = cleanEnv(process.env.UNSPLASH_ACCESS_KEY);
  if (!key) return [];
  const res = await fetchJson(
    `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=${Math.min(6, limit)}&orientation=landscape&content_filter=high`,
    {
      timeoutMs: 5000,
      retries: 0,
      headers: {
        Authorization: `Client-ID ${key}`,
        'Accept-Version': 'v1',
      },
    },
  );
  if (!res.ok || !Array.isArray(res.data?.results)) return [];
  const out = [];
  for (const item of res.data.results) {
    const desc = `${item.alt_description || ''} ${item.description || ''}`;
    if (!hasDistinctiveMatch(locationName, desc)) continue;
    const rawUrl = item.urls?.regular || item.urls?.small;
    const norm = normalizePhotoRecord({
      url: rawUrl,
      locationName,
      attractionName: attractionName || locationName,
      caption: item.alt_description || attractionName || locationName,
      sourceUrl: item.links?.html || 'https://unsplash.com',
      credit: item.user?.name || 'Unsplash contributor',
      license: 'Unsplash License',
      provider: 'unsplash',
      width: item.width,
      height: item.height,
    });
    if (norm) out.push(norm);
    if (out.length >= limit) break;
  }
  return out;
}

async function queryPexelsPhotos(query, { locationName, attractionName = '', limit = 3 } = {}) {
  const key = cleanEnv(process.env.PEXELS_API_KEY);
  if (!key) return [];
  const res = await fetchJson(
    `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${Math.min(6, limit)}&orientation=landscape`,
    {
      timeoutMs: 5000,
      retries: 0,
      headers: { Authorization: key },
    },
  );
  if (!res.ok || !Array.isArray(res.data?.photos)) return [];
  const out = [];
  for (const item of res.data.photos) {
    if (!hasDistinctiveMatch(locationName, item.alt || '')) continue;
    const rawUrl = item.src?.large2x || item.src?.large || item.src?.medium;
    const norm = normalizePhotoRecord({
      url: rawUrl,
      locationName,
      attractionName: attractionName || locationName,
      caption: item.alt || attractionName || locationName,
      sourceUrl: item.url || 'https://www.pexels.com',
      credit: item.photographer || 'Pexels contributor',
      license: 'Pexels License',
      provider: 'pexels',
      width: item.width,
      height: item.height,
    });
    if (norm) out.push(norm);
    if (out.length >= limit) break;
  }
  return out;
}

async function enrichWikidataImageUrl(rawImageUrl, { locationName = '', attractionName = '' } = {}) {
  const raw = String(rawImageUrl || '').trim();
  if (!raw) return null;
  // Convert Wikidata Special:FilePath/<filename> to verified Commons thumbnail + attribution
  const fileMatch = raw.match(/Special:FilePath\/([^?#]+)/i) || raw.match(/File:([^?#]+)/i);
  if (fileMatch) {
    const fileName = decodeURIComponent(fileMatch[1]).replace(/\s+/g, '_');
    if (BAD_FILE_RE.test(fileName)) return null;
    const info = await fetchCommonsImageInfo(fileName).catch(() => null);
    if (info) {
      return normalizePhotoRecord({
        ...info,
        locationName,
        attractionName: attractionName || locationName,
        caption: attractionName || locationName,
      });
    }
  }
  return normalizePhotoRecord({
    url: raw,
    locationName,
    attractionName: attractionName || locationName,
    caption: attractionName || locationName,
    sourceUrl: raw,
    credit: 'Wikimedia Commons',
    license: 'CC BY-SA',
    provider: 'wikidata',
  });
}

async function queryCommonsFiles(query, { locationName, attractionName = '', state = '', limit = 6 } = {}) {
  const cleanQuery = `${query} ${state}`.trim();
  if (!cleanQuery) return [];
  const res = await fetchJson(
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(cleanQuery)}&gsrlimit=18&prop=imageinfo&iiprop=url|extmetadata|mime|size|sha1&iiurlwidth=960&format=json`,
    { timeoutMs: 5500, retries: 0 },
  );
  if (!res.ok) return [];
  const pages = Object.values(res.data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  const out = [];
  for (const cp of pages) {
    if (out.length >= limit) break;
    const title = String(cp.title || '').replace(/^File:/i, '');
    if (!title || BAD_FILE_RE.test(title)) continue;
    if (!hasDistinctiveMatch(query, title)) continue;
    const info = cp.imageinfo?.[0];
    if (!info?.thumburl || !/^image\/(jpeg|png|webp)$/i.test(info.mime || '')) continue;
    const w = Number(info.thumbwidth || info.width || 0);
    const h = Number(info.thumbheight || info.height || 0);
    if (w < 500 || h < 300 || (w / Math.max(1, h)) < 0.78) continue;
    const meta = info.extmetadata || {};
    const norm = normalizePhotoRecord({
      url: info.thumburl,
      sourceUrl: info.descriptionurl || `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title)}`,
      credit: cleanCredit(meta.Artist?.value, meta.Credit?.value),
      license: String(meta.LicenseShortName?.value || 'CC BY-SA').replace(/<[^>]+>/g, '').trim() || 'CC BY-SA',
      provider: 'wikimedia_commons',
      sha1: info.sha1 || '',
      width: w,
      height: h,
      locationName: locationName || query,
      attractionName: attractionName || query,
      caption: `${attractionName || query}${state ? `, ${state}` : ''}`,
    });
    if (norm) out.push(norm);
  }
  return out;
}

async function resolveLocationPhotos({
  name,
  slug = '',
  state = '',
  country = 'India',
  lat = null,
  lng = null,
  attractionName = '',
  limit = 4,
  includeLive = true,
  excludeFingerprints = null,
  excludePlatformAssigned = false,
} = {}) {
  const cleanName = String(name || '').trim();
  const cleanAttraction = String(attractionName || '').trim();
  if (!cleanName && !cleanAttraction) return [];

  const catalogHits = lookupCatalogPhotos(cleanName || cleanAttraction, {
    state,
    slug,
    attractionName: cleanAttraction,
    excludeFingerprints,
    excludePlatformAssigned,
    limit: Math.max(limit, 8),
  });

  if (!includeLive || catalogHits.length >= limit) {
    return catalogHits.slice(0, limit);
  }

  const targetQuery = cleanAttraction
    ? (cleanName && !cleanAttraction.toLowerCase().includes(cleanName.toLowerCase()) ? `${cleanAttraction}, ${cleanName}` : cleanAttraction)
    : cleanName;
  const tierKey = [
    isSet(process.env.UNSPLASH_ACCESS_KEY) ? 'u' : '',
    isSet(process.env.PEXELS_API_KEY) ? 'p' : '',
  ].filter(Boolean).join('') || 'w';
  const cacheKey = `media:v2:${tierKey}:${normalizeKey(targetQuery)}:${normalizeKey(state)}:${Number.isFinite(lat) ? lat.toFixed(2) : 'x'}`;

  const liveRes = await cachedFetch(cacheKey, {
    provider: 'wikimedia_media',
    ttlMs: MEDIA_TTL_MS,
    fetcher: async () => {
      const collected = [];
      const seenFps = new Set();
      const pushUnique = (items) => {
        for (const item of items || []) {
          if (!item?.url) continue;
          const fps = canonicalMediaKeys(item);
          if (fps.some((fp) => seenFps.has(fp))) continue;
          for (const fp of fps) seenFps.add(fp);
          collected.push(item);
        }
      };

      const wantCount = Math.max(8, limit * 2);
      const [wikiHits, commonsHits] = await Promise.all([
        queryWikipediaPhotos({
          query: targetQuery,
          state,
          lat,
          lng,
          limit: wantCount,
        }).catch(() => []),
        queryCommonsFiles(targetQuery, {
          locationName: cleanName || cleanAttraction,
          attractionName: cleanAttraction || cleanName,
          state,
          limit: wantCount,
        }).catch(() => []),
      ]);
      pushUnique(wikiHits);
      pushUnique(commonsHits);

      if (collected.length < wantCount && isSet(process.env.UNSPLASH_ACCESS_KEY)) {
        const unsplashHits = await queryUnsplashPhotos(`${targetQuery} ${state} ${country}`.trim(), {
          locationName: cleanName || cleanAttraction,
          attractionName: cleanAttraction || cleanName,
          limit: wantCount - collected.length,
        }).catch(() => []);
        pushUnique(unsplashHits);
      }

      if (collected.length < wantCount && isSet(process.env.PEXELS_API_KEY)) {
        const pexelsHits = await queryPexelsPhotos(`${targetQuery} ${state} ${country}`.trim(), {
          locationName: cleanName || cleanAttraction,
          attractionName: cleanAttraction || cleanName,
          limit: wantCount - collected.length,
        }).catch(() => []);
        pushUnique(pexelsHits);
      }

      if (!collected.length) {
        return { ok: false, error: 'No verified location photos found' };
      }
      return { ok: true, provider: collected[0].provider, data: collected };
    },
  });

  const merged = [...catalogHits];
  const seenFps = new Set(merged.flatMap((m) => canonicalMediaKeys(m)));
  if (liveRes.ok && Array.isArray(liveRes.data)) {
    for (const item of liveRes.data) {
      const norm = normalizePhotoRecord(item);
      if (!norm) continue;
      if (!passesExclusion(norm, { excludeFingerprints, excludePlatformAssigned })) continue;
      const fps = canonicalMediaKeys(norm);
      if (fps.some((fp) => seenFps.has(fp))) continue;
      for (const fp of fps) seenFps.add(fp);
      merged.push(norm);
    }
  }
  return merged.slice(0, limit);
}

async function fetchGooglePlacePhotoBuffer(photoReference, { maxWidth = 960 } = {}) {
  const key = cleanEnv(process.env.GOOGLE_MAPS_API_KEY);
  const ref = String(photoReference || '').trim();
  if (!key || !ref || !/^[A-Za-z0-9_-]{12,512}$/.test(ref)) {
    return null;
  }
  const url = `https://maps.googleapis.com/maps/api/place/photo?maxwidth=${Math.min(1600, Math.max(300, Number(maxWidth) || 960))}&photo_reference=${encodeURIComponent(ref)}&key=${encodeURIComponent(key)}`;
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': DEFAULT_USER_AGENT },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    if (!/^image\//i.test(contentType)) return null;
    const arrayBuf = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuf), contentType };
  } catch {
    return null;
  }
}

module.exports = {
  CATALOG_PATH,
  loadVerifiedPhotoCatalog,
  resetPhotoCatalogCache,
  lookupCatalogPhotos,
  resolveLocationPhotos,
  enrichWikidataImageUrl,
  fetchCommonsImageInfo,
  fetchGooglePlacePhotoBuffer,
  normalizePhotoRecord,
  cleanCredit,
  hasDistinctiveMatch,
  canonicalMediaKeys,
  loadPlatformRegistry,
};
