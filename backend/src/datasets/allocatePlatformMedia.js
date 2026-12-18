/* Central Cross-Platform Zero-Duplicate Media Allocator.
   Assigns every verified photograph across:
     1. Landscapes (6)
     2. Editorial Places & Cities (40)
     3. Trips (152 Curated India + 26 Demo Trips = 178)
     4. Pan-India & Starter Catalog Destinations (~52)
     5. Editorial Landmarks (~115)
     6. Secondary Galleries (allocated ONLY from remaining unclaimed pool)
   Uses MRV (fewest valid candidates first) + candidate scarcity scoring so scarce destinations
   get their exact location photos first and NO two entities share a photo (or cropped/resized variant).
   Writes `datasets/processed/central_image_registry.json`. */

const fs = require('fs');
const path = require('path');
const { LANDSCAPES, CITIES, PLACES } = require('../content/india');
const { INDIA_DESTINATIONS_CATALOG } = require('./indiaCatalog');
const {
  loadVerifiedPhotoCatalog,
  lookupCatalogPhotos,
  hasDistinctiveMatch,
} = require('../services/providers/media');
const {
  CentralImageRegistry,
  canonicalMediaKeys,
  REGISTRY_PATH,
} = require('../services/providers/mediaRegistry');

const CURATED_PATH = path.resolve(__dirname, 'processed/curated_trips_india.json');
const STARTER_PATH = path.resolve(__dirname, 'processed/starter_pack_cleaned.json');
const STATS_PATH = path.resolve(__dirname, 'processed/tourism_india_stats_2026.json');

const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const normText = (v) => String(v || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function gatherOperatorCandidates(op, catalog) {
  const parts = String(op.location || '').split(',').map((s) => s.trim()).filter(Boolean);
  const city = parts[0] || '';
  const state = parts[1] || '';
  const list = [];
  if (city) {
    list.push(...lookupCatalogPhotos(city, { state, slug: slugify(city), limit: 15 }));
    if (/^new delhi$/i.test(city)) {
      list.push(...lookupCatalogPhotos('Delhi', { state: 'Delhi', slug: 'delhi', limit: 15 }));
    }
    const cityNorm = normText(city);
    for (const [k, val] of Object.entries(catalog.byKey || {})) {
      if (k.startsWith('attraction:') && k.endsWith(`::${cityNorm}`)) {
        list.push(...(Array.isArray(val) ? val : [val]));
      }
    }
  }
  if (state) {
    list.push(...lookupCatalogPhotos(state, { state, slug: slugify(state), limit: 10 }));
  }
  return dedupCandidates(list);
}

function cleanPoiQueryName(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(excursions?|trails?|zone|area|precinct|promenade|crossing|range|living|fringe|corridor|heritage lanes|caves ferry)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const POI_ALIAS_MAP = {
  'hadimba devi temple': ['hidimba devi temple', 'hadimba temple'],
  'hidimba devi temple': ['hadimba devi temple', 'hadimba temple'],
  'tea museum munnar': ['tata tea museum', 'munnar tea museum'],
  'alappuzha backwaters': ['kerala backwaters', 'vembanad lake', 'alappuzha'],
  'sri harmandir sahib golden temple': ['golden temple', 'harmandir sahib'],
  'shree jagannath temple precinct': ['jagannath temple', 'puri jagannath'],
  'radhanagar beach swaraj dweep': ['radhanagar beach', 'swaraj dweep', 'havelock'],
  'kaziranga central kohora range': ['kaziranga national park', 'kaziranga'],
  'western bagori wetland range': ['kaziranga national park', 'kaziranga'],
  'police bazar don bosco museum': ['don bosco museum', 'shillong'],
  'the ridge mall road': ['the ridge shimla', 'christ church shimla', 'mall road shimla'],
  'rajwada palace': ['rajwada'],
  'city palace jaipur': ['city palace jaipur', 'chandra mahal'],
  'city palace udaipur': ['city palace udaipur', 'lake pichola'],
  'chandratal lake trail': ['chandra taal', 'chandratal'],
  'kappil lake beach': ['varkala beach', 'kappil'],
  'chappan dukan': ['indore'],
};

function gatherAttractionCandidates(poi, catalog) {
  const byKey = catalog.byKey || {};
  const cleanName = cleanPoiQueryName(poi.name);
  const parenMatch = String(poi.name || '').match(/\(([^)]+)\)/);
  const parenTerm = parenMatch ? parenMatch[1].trim() : '';
  const aliasList = POI_ALIAS_MAP[normText(poi.name)] || POI_ALIAS_MAP[normText(cleanName)] || [];
  const nameVariants = [...new Set([poi.name, cleanName, parenTerm, ...aliasList].filter((x) => x && x.length >= 3))];
  const destNorm = normText(poi.destinationName || '');
  const list = [];
  for (const nv of nameVariants) {
    const kPair = byKey[`attraction:${normText(nv)}::${destNorm}`];
    if (kPair) list.push(...(Array.isArray(kPair) ? kPair : [kPair]));
    const kSolo = byKey[`attraction:${normText(nv)}`];
    if (kSolo) list.push(...(Array.isArray(kSolo) ? kSolo : [kSolo]));
    list.push(...lookupCatalogPhotos(poi.destinationName || poi.state || '', {
      state: poi.state || '',
      attractionName: nv,
      limit: 12,
    }));
    list.push(...lookupCatalogPhotos(nv, {
      state: poi.state || '',
      attractionName: nv,
      limit: 10,
    }));
  }
  return dedupCandidates(
    list.filter((c) => nameVariants.some((nv) => hasDistinctiveMatch(nv, c.attractionName, c.url))),
  );
}

function dedupCandidates(list = []) {
  const out = [];
  const seenFps = new Set();
  for (const item of list) {
    if (!item?.url) continue;
    const fps = canonicalMediaKeys(item);
    if (fps.some((fp) => seenFps.has(fp))) continue;
    for (const fp of fps) seenFps.add(fp);
    out.push(item);
  }
  return out;
}

function gatherPlaceCandidates(p, catalog) {
  const list = [
    ...lookupCatalogPhotos(p.name, { state: p.state, slug: p.slug, limit: 12 }),
  ];
  const pNorm = normText(p.name);
  for (const lm of (p.landmarks || [])) {
    list.push(...lookupCatalogPhotos(p.name, { state: p.state, attractionName: lm.name, limit: 4 }));
  }
  for (const [k, val] of Object.entries(catalog.byKey || {})) {
    if (k.startsWith('attraction:') && k.endsWith(`::${pNorm}`)) {
      const arr = Array.isArray(val) ? val : [val];
      list.push(...arr);
    }
  }
  return dedupCandidates(list);
}

function gatherTripCandidates(trip, catalog, demoQueries = {}) {
  const byKey = catalog.byKey || {};
  const list = [];
  const stateHint = (trip.region || '').split('&')[0].trim();
  const isTripura = /tripura/i.test(trip.region || '');

  // Priority 1: Explicit curated demo stop mappings when provided
  for (const spec of (demoQueries[trip.slug] || [])) {
    const specAttrNorm = normText(spec.attractionName || spec.name);
    const specLocNorm = normText(spec.name);
    const specDirect = byKey[`attraction:${specAttrNorm}::${specLocNorm}`] || byKey[`attraction:${specAttrNorm}`];
    if (specDirect) list.push(...(Array.isArray(specDirect) ? specDirect : [specDirect]));
    list.push(...lookupCatalogPhotos(spec.name, {
      state: spec.state || stateHint,
      slug: spec.slug || '',
      attractionName: spec.attractionName || '',
      limit: 12,
    }));
  }

  // Priority 2: Route stops & destination tokens
  const stopNames = [
    ...(trip.routeStops || []).map((s) => s.name),
    ...String(trip.destination || '').split(/[,&]+/).map((s) => s.trim()).filter(Boolean),
  ];
  const uniqueStops = [...new Set(stopNames.filter(Boolean))];
  const stopNorms = new Set(uniqueStops.map(normText).filter(Boolean));
  if (stateHint) stopNorms.add(normText(stateHint));

  for (const st of uniqueStops) {
    if (isTripura && /^udaipur$/i.test(st)) {
      const neo = byKey['place:neermahal'];
      if (neo) list.push(...(Array.isArray(neo) ? neo : [neo]));
    }
    list.push(...lookupCatalogPhotos(st, { state: stateHint, slug: slugify(st), limit: 12 }));
    const parts = st.split(/[()&/,]+/).map((x) => x.trim()).filter((x) => x.length >= 3);
    for (const part of parts) {
      list.push(...lookupCatalogPhotos(part, { state: stateHint, slug: slugify(part), limit: 8 }));
    }
  }

  // Priority 3: Title destination words
  const titleParts = String(trip.title || '').split(/[-–:,&]+/).map((s) => s.trim()).filter((s) => s.length >= 3);
  for (const tp of titleParts) {
    if (/^\d+\s*d/i.test(tp)) continue;
    list.push(...lookupCatalogPhotos(tp, { state: stateHint, slug: slugify(tp), limit: 8 }));
  }

  // Priority 4: Attractions belonging strictly to this trip's exact stops
  for (const [k, val] of Object.entries(byKey)) {
    if (!k.startsWith('attraction:')) continue;
    const locPart = k.split('::')[1] || '';
    if (locPart && stopNorms.has(locPart)) {
      const arr = Array.isArray(val) ? val : [val];
      list.push(...arr);
    }
  }

  // Priority 5: Start location ONLY when distinct and not Delhi-for-Tripura
  if (trip.startLocation) {
    const startNorm = normText(trip.startLocation);
    if (!isTripura || startNorm !== 'delhi') {
      list.push(...lookupCatalogPhotos(trip.startLocation, {
        state: stateHint,
        slug: slugify(trip.startLocation),
        limit: 4,
      }));
    }
  }

  return dedupCandidates(list);
}

function gatherDestinationCandidates(d, highlights = [], catalog = {}) {
  const list = [
    ...lookupCatalogPhotos(d.name, { state: d.state, slug: d.slug, limit: 12 }),
  ];
  for (const hl of (highlights || [])) {
    list.push(...lookupCatalogPhotos(d.name, { state: d.state, attractionName: hl, limit: 4 }));
  }
  const normName = normText(d.name);
  for (const [k, val] of Object.entries(catalog.byKey || {})) {
    if (k.startsWith('attraction:') && k.endsWith(`::${normName}`)) {
      const arr = Array.isArray(val) ? val : [val];
      list.push(...arr);
    }
  }
  return dedupCandidates(list);
}

function claimMrvGroup(registry, tasks, { entityType, slotRole = 'primary' } = {}) {
  // Compute scarcity frequency per canonical fingerprint so rare photos stay saved for scarce entities
  const fpDemand = new Map();
  for (const task of tasks) {
    for (const cand of task.candidates) {
      for (const fp of canonicalMediaKeys(cand)) {
        fpDemand.set(fp, (fpDemand.get(fp) || 0) + 1);
      }
    }
  }

  const remaining = [...tasks];
  while (remaining.length) {
    // Sort by fewest currently-available unclaimed candidates (MRV), breaking ties stably by slug
    remaining.sort((a, b) => {
      const aAvail = a.candidates.filter((c) => registry.isAvailable(c)).length;
      const bAvail = b.candidates.filter((c) => registry.isAvailable(c)).length;
      if (aAvail !== bAvail) return aAvail - bAvail;
      return a.entityKey.localeCompare(b.entityKey);
    });
    const next = remaining.shift();
    const avail = next.candidates.filter((c) => registry.isAvailable(c));
    if (!avail.length) continue;

    // Prefer clean location filenames without URL percent-digits before picking lowest demand
    avail.sort((a, b) => {
      const aPct = /\d+%|score|best.?match/i.test(a.url || '') ? 1 : 0;
      const bPct = /\d+%|score|best.?match/i.test(b.url || '') ? 1 : 0;
      if (aPct !== bPct) return aPct - bPct;
      const aDem = Math.min(...canonicalMediaKeys(a).map((k) => fpDemand.get(k) || 1));
      const bDem = Math.min(...canonicalMediaKeys(b).map((k) => fpDemand.get(k) || 1));
      return aDem - bDem;
    });
    registry.claim(next.entityKey, avail[0], { entityType, slotRole });
  }
}

function allocatePlatformMedia({ demoPackages = [], demoQueries = {}, demoOperators = [] } = {}) {
  const catalog = loadVerifiedPhotoCatalog();
  const registry = new CentralImageRegistry([]);

  // 1. Landscapes (primary hero)
  const landscapeTasks = LANDSCAPES.map((l) => ({
    entityKey: `landscape:${l.slug}`,
    candidates: dedupCandidates(lookupCatalogPhotos(l.name, { slug: `landscape:${l.slug}`, limit: 12 })),
  }));
  claimMrvGroup(registry, landscapeTasks, { entityType: 'landscape', slotRole: 'primary' });

  // 2. Editorial Cities & Places (primary hero)
  const allPlaces = [...CITIES, ...PLACES];
  const placeTasks = allPlaces.map((p) => ({
    entityKey: `place:${p.slug}`,
    candidates: gatherPlaceCandidates(p, catalog),
  }));
  claimMrvGroup(registry, placeTasks, { entityType: 'place', slotRole: 'primary' });

  // 3. Landmarks (most constrained: strictly landmark-matched photos before broad trip/dest pools)
  const landmarkTasks = [];
  for (const p of allPlaces) {
    for (const lm of (p.landmarks || [])) {
      const lmNorm = normText(lm.name);
      const pNorm = normText(p.name);
      const directPair = catalog.byKey?.[`attraction:${lmNorm}::${pNorm}`];
      const directSolo = catalog.byKey?.[`attraction:${lmNorm}`];
      const cands = dedupCandidates([
        ...(directPair ? (Array.isArray(directPair) ? directPair : [directPair]) : []),
        ...(directSolo ? (Array.isArray(directSolo) ? directSolo : [directSolo]) : []),
        ...lookupCatalogPhotos(p.name, { state: p.state, attractionName: lm.name, limit: 12 }),
        ...lookupCatalogPhotos(lm.name, { state: p.state, attractionName: lm.name, limit: 12 }),
      ].filter((c) => hasDistinctiveMatch(lm.name, c.attractionName, c.url)));
      landmarkTasks.push({
        entityKey: `landmark:${p.slug}:${lm.slug}`,
        candidates: cands,
      });
    }
  }
  claimMrvGroup(registry, landmarkTasks, { entityType: 'landmark', slotRole: 'primary' });

  // 4. Trips (Curated + Demo covers) allocated together via MRV so all 178 trip covers maximize uniqueness
  const curatedRaw = fs.existsSync(CURATED_PATH)
    ? JSON.parse(fs.readFileSync(CURATED_PATH, 'utf8')).packages || []
    : [];
  const allTrips = [
    ...demoPackages.map((d) => ({
      slug: d.slug,
      title: d.title,
      destination: d.destination,
      region: d.region,
      startLocation: d.startLocation,
      routeStops: d.routeStops || [],
      isDemo: true,
    })),
    ...curatedRaw,
  ];
  const tripTasks = allTrips.map((tr) => ({
    entityKey: `trip:${tr.slug}`,
    candidates: gatherTripCandidates(tr, catalog, demoQueries),
  }));
  claimMrvGroup(registry, tripTasks, { entityType: 'trip_cover', slotRole: 'primary' });

  // 4. Pan-India & Starter Destinations (completely disjoint from Places & Trip Covers)
  const starter = fs.existsSync(STARTER_PATH)
    ? JSON.parse(fs.readFileSync(STARTER_PATH, 'utf8'))
    : { destinations: [], attractions: [] };
  const destTasks = [];
  const seenDestSlugs = new Set();
  for (const d of INDIA_DESTINATIONS_CATALOG) {
    seenDestSlugs.add(d.slug);
    destTasks.push({
      entityKey: `destination:${d.slug}`,
      candidates: gatherDestinationCandidates(d, d.highlights || [], catalog),
    });
  }
  for (const s of (starter.destinations || [])) {
    if (seenDestSlugs.has(s.slug)) continue;
    seenDestSlugs.add(s.slug);
    const hl = (starter.attractions || [])
      .filter((a) => a.normalizedDestination === s.normalizedName)
      .slice(0, 4)
      .map((a) => a.name);
    destTasks.push({
      entityKey: `destination:${s.slug}`,
      candidates: gatherDestinationCandidates(s, hl, catalog),
    });
  }
  claimMrvGroup(registry, destTasks, { entityType: 'destination', slotRole: 'primary' });

  // 5b. Regional & Demo Operators (location-matched profile photos, strictly unclaimed)
  const operatorSpecs = [];
  const seenOpSlugs = new Set();
  const curatedRawOps = fs.existsSync(CURATED_PATH)
    ? (JSON.parse(fs.readFileSync(CURATED_PATH, 'utf8')).operators || [])
    : [];
  for (const op of [...demoOperators, ...curatedRawOps]) {
    const slug = op.slug || slugify(op.businessName);
    if (!slug || seenOpSlugs.has(slug)) continue;
    seenOpSlugs.add(slug);
    operatorSpecs.push({ ...op, slug });
  }
  const operatorTasks = operatorSpecs.map((op) => ({
    entityKey: `operator:${op.slug}`,
    candidates: gatherOperatorCandidates(op, catalog),
  }));
  claimMrvGroup(registry, operatorTasks, { entityType: 'operator_logo', slotRole: 'logo' });

  // 6. Pass 2: Secondary gallery images ONLY from remaining UNCLAIMED pool (prefer clean non-percentage filenames)
  const isNoisyUrl = (u) => {
    let decoded = String(u || '');
    try { decoded = decodeURIComponent(decoded); } catch { /* keep raw */ }
    return /\d+%|score|best.?match/i.test(decoded);
  };
  const cleanGalleryFirst = (list) => [...list].sort((a, b) => (isNoisyUrl(a.url) ? 1 : 0) - (isNoisyUrl(b.url) ? 1 : 0));
  for (const task of landscapeTasks) {
    const avail = cleanGalleryFirst(task.candidates.filter((c) => registry.isAvailable(c))).slice(0, 3);
    avail.forEach((c, idx) => registry.claim(`${task.entityKey}:gallery:${idx + 1}`, c, { entityType: 'landscape', slotRole: 'gallery' }));
  }
  for (const task of placeTasks) {
    const avail = cleanGalleryFirst(task.candidates.filter((c) => registry.isAvailable(c))).slice(0, 3);
    avail.forEach((c, idx) => registry.claim(`${task.entityKey}:gallery:${idx + 1}`, c, { entityType: 'place', slotRole: 'gallery' }));
  }
  for (const task of tripTasks) {
    const avail = cleanGalleryFirst(task.candidates.filter((c) => registry.isAvailable(c))).slice(0, 7);
    avail.forEach((c, idx) => registry.claim(`${task.entityKey}:gallery:${idx + 1}`, c, { entityType: 'trip_gallery', slotRole: 'gallery' }));
  }
  for (const task of destTasks) {
    const avail = cleanGalleryFirst(task.candidates.filter((c) => registry.isAvailable(c))).slice(0, 3);
    avail.forEach((c, idx) => registry.claim(`${task.entityKey}:gallery:${idx + 1}`, c, { entityType: 'destination', slotRole: 'gallery' }));
  }

  // 7. Pass 3: Verified Attraction POIs (Curated Highlights + Starter Attractions + ASI Monuments)
  const poiSpecs = [];
  const seenPoiKeys = new Set();
  const pushPoiSpec = (poi) => {
    if (!poi?.poiKey || seenPoiKeys.has(poi.poiKey)) return;
    seenPoiKeys.add(poi.poiKey);
    poiSpecs.push(poi);
  };
  for (const d of INDIA_DESTINATIONS_CATALOG) {
    for (const hlName of (d.highlights || [])) {
      pushPoiSpec({
        poiKey: `curated:${d.slug}:${hlName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
        name: hlName,
        destinationName: d.name,
        state: d.state,
      });
    }
  }
  const destStateByNorm = new Map(INDIA_DESTINATIONS_CATALOG.map((d) => [normText(d.name), d.state]));
  for (const s of (starter.destinations || [])) {
    if (!destStateByNorm.has(s.normalizedName)) destStateByNorm.set(s.normalizedName, s.state || '');
  }
  for (const a of (starter.attractions || [])) {
    pushPoiSpec({
      poiKey: a.poiKey,
      name: a.name,
      destinationName: a.destinationName,
      state: a.state || destStateByNorm.get(a.normalizedDestination) || '',
    });
  }
  if (fs.existsSync(STATS_PATH)) {
    const statsJson = JSON.parse(fs.readFileSync(STATS_PATH, 'utf8'));
    for (const st of (statsJson.stats || [])) {
      if (st.scope !== 'asi_monument' || st.sourceTable !== '4.2.2' || !st.monumentName) continue;
      pushPoiSpec({
        poiKey: `asi:${st.monumentName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name: st.monumentName,
        destinationName: st.monumentName,
        state: '',
      });
    }
  }
  const poiTasks = poiSpecs.map((poi) => ({
    entityKey: `poi:${poi.poiKey}`,
    candidates: gatherAttractionCandidates(poi, catalog),
  }));
  claimMrvGroup(registry, poiTasks, { entityType: 'attraction', slotRole: 'primary' });

  registry.saveToFile(REGISTRY_PATH);
  return { registry, stats: registry.getStats() };
}

if (require.main === module) {
  const { getDemoPackageSpecs, getDemoOperatorSpecs, DEMO_MEDIA_QUERIES } = require('../seedData');
  const out = allocatePlatformMedia({
    demoPackages: getDemoPackageSpecs(),
    demoQueries: DEMO_MEDIA_QUERIES,
    demoOperators: getDemoOperatorSpecs(),
  });
  console.log('Central zero-duplicate image registry allocated:', out.stats);
}

module.exports = {
  allocatePlatformMedia,
  gatherPlaceCandidates,
  gatherTripCandidates,
  gatherDestinationCandidates,
};
