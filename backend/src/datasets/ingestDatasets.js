/* Idempotent MongoDB dataset importer & automatic foundation seeder.
   Loads processed datasets (GeoNames India, Stravl preference affinity signals,
   India Tourism Statistics 2026, quarantined Wanderlust synthetic hints, and verified POIs)
   into MongoDB collections cleanly without overwriting user records or bundling multi-GB dumps. */
const fs = require('fs');
const path = require('path');
const {
  DatasetSource, GeoLocation, AttractionPoi, TravelDestination, PreferenceSignal, TourismStatistic,
  TravelActivity, ItineraryTemplate,
} = require('../models');
const { INDIA_DESTINATIONS_CATALOG } = require('./indiaCatalog');
const { loadPlatformRegistry } = require('../services/providers/mediaRegistry');

function destMediaOf(name, state, slug) {
  const registry = loadPlatformRegistry();
  const primary = registry.byEntity.get(`destination:${slug}`);
  if (!primary) return { imageUrl: '', imageMeta: null, gallery: [] };
  const extras = [1, 2, 3]
    .map((i) => registry.byEntity.get(`destination:${slug}:gallery:${i}`))
    .filter(Boolean);
  const toRec = (r) => ({
    url: r.url,
    locationName: r.locationName || name,
    attractionName: r.attractionName || r.locationName || name,
    caption: r.caption || `${name}${state ? `, ${state}` : ''}`,
    sourceUrl: r.sourceUrl || '',
    credit: r.credit || 'Wikimedia Commons',
    license: r.license || 'CC BY-SA',
    provider: r.provider || 'wikimedia_commons',
  });
  const list = [primary, ...extras].map(toRec);
  return {
    imageUrl: list[0]?.url || '',
    imageMeta: list[0] || null,
    gallery: list.slice(0, 4),
  };
}

function poiMediaOf(poiKey, registry = loadPlatformRegistry()) {
  const rec = registry.byEntity.get(`poi:${poiKey}`);
  if (!rec?.url) {
    return { imageUrl: '', imageCredit: '', imageSourceUrl: '', imageLicense: '' };
  }
  return {
    imageUrl: rec.url,
    imageCredit: rec.credit || 'Wikimedia Commons',
    imageSourceUrl: rec.sourceUrl || '',
    imageLicense: rec.license || 'CC BY-SA',
  };
}

const PROCESSED_DIR = path.join(__dirname, 'processed');

function loadJson(fileName, fallback = null) {
  const full = path.join(PROCESSED_DIR, fileName);
  if (!fs.existsSync(full)) return fallback;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

// Verified reference POI coordinates for India Tourism Stats top monuments & key hubs
const ASI_COORDS = {
  'taj mahal': { city: 'Agra', state: 'Uttar Pradesh', lat: 27.1751, lng: 78.0421 },
  'sun temple, konarak': { city: 'Konark', state: 'Odisha', lat: 19.8876, lng: 86.0945 },
  'qutub minar': { city: 'New Delhi', state: 'Delhi', lat: 28.5245, lng: 77.1855 },
  'red fort': { city: 'New Delhi', state: 'Delhi', lat: 28.6562, lng: 77.2410 },
  'ellora caves': { city: 'Aurangabad', state: 'Maharashtra', lat: 20.0268, lng: 75.1771 },
  'agra fort': { city: 'Agra', state: 'Uttar Pradesh', lat: 27.1795, lng: 78.0211 },
  'golkonda fort': { city: 'Hyderabad', state: 'Telangana', lat: 17.3833, lng: 78.4011 },
  'chittaurgarh fort': { city: 'Chittaurgarh', state: 'Rajasthan', lat: 24.8879, lng: 74.6451 },
  'udaigiri & khandagiri caves': { city: 'Bhubaneswar', state: 'Odisha', lat: 20.2569, lng: 85.7792 },
  'humayun’s tomb': { city: 'New Delhi', state: 'Delhi', lat: 28.5933, lng: 77.2507 },
  'fatehpur sikri': { city: 'Agra', state: 'Uttar Pradesh', lat: 27.0945, lng: 77.6679 },
  'itimad-ud-daulah tomb': { city: 'Agra', state: 'Uttar Pradesh', lat: 27.1929, lng: 78.0309 },
  'excavated site, nalanda': { city: 'Nalanda', state: 'Bihar', lat: 25.1357, lng: 85.4430 },
};

function bulkWriteChunks(Model, items, makeOps, chunkSize = 400) {
  const tasks = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    tasks.push(Model.bulkWrite(makeOps(chunk), { ordered: false }));
  }
  return Promise.all(tasks);
}

async function ingestAllDatasets({ includeSyntheticPois = true, log = () => {} } = {}) {
  const sources = loadJson('sources_meta.json', []);
  const stravl = loadJson('stravl_model.json', null);
  const tourism = loadJson('india_tourism_stats_2026.json', null);
  const geo = loadJson('geonames_top_india.json', null);
  const wanderlust = loadJson('wanderlust_india_cleaned.json', null);
  const starter = loadJson('starter_pack_cleaned.json', null);

  const summary = {
    sourcesUpserted: 0,
    geoLocationsUpserted: 0,
    tourismStatsUpserted: 0,
    preferenceSignalsUpserted: 0,
    destinationsUpserted: 0,
    verifiedPoisUpserted: 0,
    starterPoisUpserted: 0,
    activitiesUpserted: 0,
    itineraryTemplatesUpserted: 0,
    unverifiedSyntheticPoisUpserted: 0,
  };

  // 1. Upsert provenance metadata
  if (sources?.length) {
    const ops = sources.map((s) => ({
      updateOne: {
        filter: { sourceId: s.sourceId },
        update: { $set: { ...s, lastIngestedAt: new Date() } },
        upsert: true,
      },
    }));
    await DatasetSource.bulkWrite(ops, { ordered: false });
    summary.sourcesUpserted = sources.length;
  }

  // 2. Upsert GeoNames India verified cities/towns/landmarks (bulkWrite in chunks of 500)
  const geoRows = geo?.locations || [];
  await bulkWriteChunks(GeoLocation, geoRows, (chunk) => chunk.map((g) => ({
    updateOne: {
      filter: { geonameId: g.geonameId },
      update: { $set: g },
      upsert: true,
    },
  })), 500);
  summary.geoLocationsUpserted = geoRows.length;

  // Build quick nearest destination helper from India catalog for verified GeoNames landmarks
  const geoVerifiedPois = [];
  for (const g of geoRows) {
    if (g.featureClass === 'P') continue;
    let bestDest = null;
    let bestDist = Infinity;
    for (const d of INDIA_DESTINATIONS_CATALOG) {
      const dist = Math.hypot(d.lat - g.lat, d.lng - g.lng);
      if (dist < bestDist) {
        bestDist = dist;
        bestDest = d;
      }
    }
    const assignedDest = (bestDest && bestDist < 1.1) ? bestDest.name : (g.state || 'India');
    geoVerifiedPois.push({
      poiKey: `geonames:${g.geonameId}`,
      externalId: String(g.geonameId),
      source: 'geonames',
      license: 'CC BY 4.0',
      attribution: 'GeoNames India (CC BY 4.0)',
      name: g.name,
      normalizedName: g.normalizedName,
      destinationName: assignedDest,
      normalizedDestination: assignedDest.toLowerCase(),
      state: g.state || '',
      country: 'India',
      category: ['heritage', 'nature', 'spiritual'].includes(g.category) ? g.category : 'attraction',
      subtype: g.featureCode || 'landmark',
      lat: g.lat,
      lng: g.lng,
      coordsVerified: true,
      description: `${g.name}${g.state ? ` in ${g.state}` : ''} (${g.featureCode || 'landmark'})`,
      verificationStatus: 'verified_factual',
    });
  }

  // 3. Upsert Official India Tourism Statistics 2026
  const statRows = tourism?.stats || [];
  if (statRows.length) {
    const ops = statRows.map((st) => ({
      updateOne: {
        filter: { statKey: st.statKey },
        update: { $set: st },
        upsert: true,
      },
    }));
    await TourismStatistic.bulkWrite(ops, { ordered: false });
    summary.tourismStatsUpserted = statRows.length;
  }

  // Official ASI Monument POIs from Table 4.2.2 with verified coordinates & annual visitor counts
  const asiPois = [];
  for (const st of statRows) {
    if (st.scope !== 'asi_monument' || st.sourceTable !== '4.2.2') continue;
    const ref = ASI_COORDS[String(st.monumentName || '').toLowerCase()];
    if (!ref) continue;
    asiPois.push({
      poiKey: `asi:${st.monumentName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      externalId: st.statKey,
      source: 'asi_monument',
      license: 'Government Open Data License - India (NDSAP)',
      attribution: 'Ministry of Tourism, Govt. of India — India Tourism Statistics 2026 (Table 4.2.2)',
      name: st.monumentName,
      normalizedName: st.monumentName.toLowerCase(),
      destinationName: ref.city,
      normalizedDestination: ref.city.toLowerCase(),
      state: ref.state,
      country: 'India',
      category: 'heritage',
      subtype: 'ASI protected monument',
      lat: ref.lat,
      lng: ref.lng,
      coordsVerified: true,
      annualDomesticVisitors: st.domesticVisits || null,
      annualForeignVisitors: st.foreignVisits || null,
      statsYear: st.year,
      description: `Centrally Protected Monument in ${ref.city}, ${ref.state}. Official annual visitors (2025-26): ${(st.domesticVisits || 0).toLocaleString('en-IN')} domestic, ${(st.foreignVisits || 0).toLocaleString('en-IN')} foreign.`,
      verificationStatus: 'official_monument',
    });
  }

  // 4. Upsert Stravl Empirical + Starter Preference Signals
  const sigRows = [...(stravl?.signals || []), ...(starter?.preferences || [])];
  if (sigRows.length) {
    const ops = sigRows.map((sig) => ({
      updateOne: {
        filter: { signalKey: sig.signalKey },
        update: { $set: sig },
        upsert: true,
      },
    }));
    await PreferenceSignal.bulkWrite(ops, { ordered: false });
    summary.preferenceSignalsUpserted = sigRows.length;
  }

  // 5. Upsert Unified Pan-India Destinations (strict separation of factual vs syntheticHints)
  const stravlIndiaByName = new Map((stravl?.indianDestinations || []).map((d) => [d.name.toLowerCase(), d]));
  const wlByCity = new Map((wanderlust?.destinations || []).map((w) => [w.city.toLowerCase(), w]));
  const starterDestByName = new Map((starter?.destinations || []).map((s) => [s.normalizedName, s]));
  const geoByNameState = new Map();
  const geoByName = new Map();
  for (const g of geoRows) {
    if (g.featureClass === 'P') {
      const key = `${g.normalizedName}::${(g.state || '').toLowerCase()}`;
      if (!geoByNameState.has(key)) geoByNameState.set(key, g);
      if (!geoByName.has(g.normalizedName)) geoByName.set(g.normalizedName, g);
    }
  }

  const stateByCityName = new Map();
  const seenNames = new Set();
  const seenSlugs = new Set();

  const destOps = INDIA_DESTINATIONS_CATALOG.map((d) => {
    const norm = d.name.toLowerCase();
    seenNames.add(norm);
    seenSlugs.add(d.slug);
    stateByCityName.set(norm, d.state);
    const geoMatch = geoByNameState.get(`${norm}::${d.state.toLowerCase()}`);
    const stravlMatch = d.stravlName ? stravlIndiaByName.get(d.stravlName.toLowerCase()) : null;
    const wlMatch = wlByCity.get(norm) || wlByCity.get(d.slug.toLowerCase());
    const stMatch = starterDestByName.get(norm);

    const doc = {
      slug: d.slug,
      externalDestinationId: stMatch?.externalDestinationId || '',
      placeSlug: d.slug,
      geonameId: geoMatch?.geonameId || null,
      destinationType: stMatch?.destinationType || (d.destinationTypes?.[0] || ''),
      recommendedSeasonText: stMatch?.recommendedSeasonText || '',
      dataSource: 'geonames_and_curated',
      verificationStatus: 'curated_reference',
      name: d.name,
      normalizedName: norm,
      aliases: [...new Set([...(d.aliases || []), ...(geoMatch?.aliases || [])])].slice(0, 10),
      state: d.state,
      country: 'India',
      countryCode: 'IN',
      lat: geoMatch?.lat ?? d.lat,
      lng: geoMatch?.lng ?? d.lng,
      destinationTypes: [...new Set([...(d.destinationTypes || []), ...(stMatch?.destinationTypes || [])])],
      experiences: [...new Set([...(d.experiences || []), ...(stMatch?.experiences || [])])],
      sceneries: [...new Set([...(d.sceneries || []), ...(stMatch?.sceneries || [])])],
      bestSeasons: [...new Set([...(d.bestSeasons || []), ...(stMatch?.bestSeasons || [])])],
      budgetTier: d.budgetTier,
      estimatedDailyInr: d.estimatedDailyInr,
      activityLevel: d.activityLevel,
      safetyScore: d.safetyScore,
      safetyProfile: d.safetyProfile,
      popularityTier: d.popularityTier,
      crowdScore: d.crowdScore,
      stravlProfile: stravlMatch
        ? {
            matchedStravlName: stravlMatch.name,
            yesSwipes: stravlMatch.yesSwipes,
            noSwipes: stravlMatch.noSwipes,
            likeRatePct: stravlMatch.likeRatePct,
          }
        : { matchedStravlName: '', yesSwipes: 0, noSwipes: 0, likeRatePct: null },
      syntheticHints: wlMatch
        ? {
            personas: wlMatch.personas || [],
            vibeTags: wlMatch.vibeTags || [],
            budgetLevels: wlMatch.budgetLevels || [],
            bestSeasons: wlMatch.bestSeasons || [],
            sampleDescription: wlMatch.sampleDescription || '',
            source: 'wanderlust',
            verificationStatus: 'unverified_synthetic',
          }
        : {
            personas: [], vibeTags: [], budgetLevels: [], bestSeasons: [], sampleDescription: '',
            source: 'none', verificationStatus: 'unverified_synthetic',
          },
      verifiedOverview: {
        summary: d.summary,
        highlights: d.highlights || [],
        source: geoMatch ? 'geonames_and_curated' : 'curated',
      },
      ...destMediaOf(d.name, d.state, d.slug, d.highlights),
      featured: Boolean(d.featured),
    };
    return {
      updateOne: {
        filter: { slug: d.slug },
        update: { $set: doc },
        upsert: true,
      },
    };
  });

  // Add additional destinations present in starter_pack_cleaned.json without duplicating catalog cities
  for (const s of (starter?.destinations || [])) {
    if (seenNames.has(s.normalizedName) || seenSlugs.has(s.slug)) continue;
    seenNames.add(s.normalizedName);
    seenSlugs.add(s.slug);
    stateByCityName.set(s.normalizedName, s.state);
    const geoMatch = geoByNameState.get(`${s.normalizedName}::${s.state.toLowerCase()}`) || geoByName.get(s.normalizedName);
    const stravlMatch = stravlIndiaByName.get(s.normalizedName);
    const wlMatch = wlByCity.get(s.normalizedName);
    const dailyInr = s.budgetTier === 'budget'
      ? { budget: 1400, standard: 2800, premium: 6200 }
      : (s.budgetTier === 'luxury'
        ? { budget: 3200, standard: 6800, premium: 15000 }
        : { budget: 1900, standard: 4200, premium: 9200 });

    const doc = {
      slug: s.slug,
      externalDestinationId: s.externalDestinationId,
      placeSlug: '',
      geonameId: geoMatch?.geonameId || null,
      destinationType: s.destinationType,
      recommendedSeasonText: s.recommendedSeasonText,
      dataSource: s.dataSource || 'starter_curated',
      verificationStatus: s.verificationStatus || 'starter_approximate',
      name: s.name,
      normalizedName: s.normalizedName,
      aliases: geoMatch?.aliases?.slice(0, 10) || [],
      state: s.state,
      country: s.country || 'India',
      countryCode: 'IN',
      lat: geoMatch?.lat ?? s.lat,
      lng: geoMatch?.lng ?? s.lng,
      destinationTypes: s.destinationTypes,
      experiences: s.experiences,
      sceneries: s.sceneries,
      bestSeasons: s.bestSeasons,
      budgetTier: s.budgetTier,
      estimatedDailyInr: dailyInr,
      activityLevel: s.destinationTypes.includes('adventure') ? 'active' : 'balanced',
      safetyScore: 8,
      safetyProfile: 'balanced',
      popularityTier: 'classic',
      crowdScore: 6,
      stravlProfile: stravlMatch
        ? {
            matchedStravlName: stravlMatch.name,
            yesSwipes: stravlMatch.yesSwipes,
            noSwipes: stravlMatch.noSwipes,
            likeRatePct: stravlMatch.likeRatePct,
          }
        : { matchedStravlName: '', yesSwipes: 0, noSwipes: 0, likeRatePct: null },
      syntheticHints: wlMatch
        ? {
            personas: wlMatch.personas || [],
            vibeTags: wlMatch.vibeTags || [],
            budgetLevels: wlMatch.budgetLevels || [],
            bestSeasons: wlMatch.bestSeasons || [],
            sampleDescription: wlMatch.sampleDescription || '',
            source: 'wanderlust',
            verificationStatus: 'unverified_synthetic',
          }
        : {
            personas: [], vibeTags: [], budgetLevels: [], bestSeasons: [], sampleDescription: '',
            source: 'none', verificationStatus: 'unverified_synthetic',
          },
      verifiedOverview: {
        summary: s.description,
        highlights: (starter?.attractions || [])
          .filter((p) => p.normalizedDestination === s.normalizedName)
          .slice(0, 4)
          .map((p) => p.name),
        source: geoMatch ? 'starter_and_geonames' : 'starter_curated',
      },
      ...destMediaOf(
        s.name,
        s.state,
        s.slug,
        (starter?.attractions || []).filter((p) => p.normalizedDestination === s.normalizedName).slice(0, 4).map((p) => p.name),
      ),
      featured: false,
    };
    destOps.push({
      updateOne: {
        filter: { slug: s.slug },
        update: { $set: doc },
        upsert: true,
      },
    });
  }
  await TravelDestination.bulkWrite(destOps, { ordered: false });
  summary.destinationsUpserted = destOps.length;

  // 6. Upsert Verified POIs (GeoNames landmarks + ASI Monuments + Curated Destination Highlights)
  const verifiedHighlightPois = [];
  for (const d of INDIA_DESTINATIONS_CATALOG) {
    (d.highlights || []).forEach((hlName, idx) => {
      verifiedHighlightPois.push({
        poiKey: `curated:${d.slug}:${hlName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
        externalId: `${d.slug}-hl-${idx + 1}`,
        source: 'curated',
        license: 'TraveX Curated Factual Directory',
        attribution: 'TraveX Verified Landmark Index (coords calibrated to GeoNames hub)',
        name: hlName,
        normalizedName: hlName.toLowerCase(),
        destinationName: d.name,
        normalizedDestination: d.name.toLowerCase(),
        state: d.state,
        country: 'India',
        category: /temple|ghat|church|synagogue|monastery|mosque|stupa|ashram/i.test(hlName)
          ? 'spiritual'
          : /fort|palace|mahal|museum|caves|tomb|memorial|chariot/i.test(hlName)
            ? 'heritage'
            : /lake|falls|beach|park|valley|peak|hill|garden|island|trail|dune/i.test(hlName)
              ? 'nature'
              : /bazaar|market|mall|street|cafe/i.test(hlName)
                ? 'shopping'
                : 'attraction',
        subtype: 'curated landmark',
        bestSeasons: d.bestSeasons,
        lat: d.lat,
        lng: d.lng,
        coordsVerified: Boolean(d.lat && d.lng),
        description: `Verified highlight in ${d.name}, ${d.state}.`,
        verificationStatus: 'verified_factual',
      });
    });
  }

  const registry = loadPlatformRegistry();
  const allVerifiedPois = [...asiPois, ...geoVerifiedPois, ...verifiedHighlightPois].map((p) => ({
    ...p,
    ...poiMediaOf(p.poiKey, registry),
  }));
  await bulkWriteChunks(AttractionPoi, allVerifiedPois, (chunk) => chunk.map((p) => ({
    updateOne: { filter: { poiKey: p.poiKey }, update: { $set: p }, upsert: true },
  })));
  summary.verifiedPoisUpserted = allVerifiedPois.length;

  // 7. Upsert Starter Pack Attractions (explicitly marked verify_before_display), Activities & Itinerary Templates
  if (starter?.attractions?.length) {
    const starterPois = starter.attractions.map((p) => ({
      ...p,
      state: stateByCityName.get(p.normalizedDestination) || '',
      ...poiMediaOf(p.poiKey, registry),
    }));
    await bulkWriteChunks(AttractionPoi, starterPois, (chunk) => chunk.map((p) => ({
      updateOne: { filter: { poiKey: p.poiKey }, update: { $set: p }, upsert: true },
    })));
    summary.starterPoisUpserted = starterPois.length;
  }

  if (starter?.activities?.length) {
    await TravelActivity.bulkWrite(
      starter.activities.map((a) => ({
        updateOne: { filter: { activityId: a.activityId }, update: { $set: a }, upsert: true },
      })),
      { ordered: false },
    );
    summary.activitiesUpserted = starter.activities.length;
  }

  if (starter?.itineraryTemplates?.length) {
    await ItineraryTemplate.bulkWrite(
      starter.itineraryTemplates.map((t) => ({
        updateOne: { filter: { templateId: t.templateId }, update: { $set: t }, upsert: true },
      })),
      { ordered: false },
    );
    summary.itineraryTemplatesUpserted = starter.itineraryTemplates.length;
  }

  // 8. Quarantine Wanderlust Synthetic POIs cleanly (strictly flagged unverified_synthetic)
  if (includeSyntheticPois && wanderlust?.pois?.length) {
    await bulkWriteChunks(AttractionPoi, wanderlust.pois, (chunk) => chunk.map((p) => ({
      updateOne: { filter: { poiKey: p.poiKey }, update: { $set: p }, upsert: true },
    })));
    summary.unverifiedSyntheticPoisUpserted = wanderlust.pois.length;
  }

  log('[datasets] ingested ->', summary);
  return summary;
}

async function syncDestinationMedia() {
  const dests = await TravelDestination.find({}, 'slug name state').lean();
  const ops = dests
    .map((d) => {
      const media = destMediaOf(d.name, d.state, d.slug);
      if (!media.imageUrl) return null;
      return {
        updateOne: {
          filter: { _id: d._id },
          update: { $set: media },
        },
      };
    })
    .filter(Boolean);
  if (ops.length) await TravelDestination.bulkWrite(ops, { ordered: false });

  const registry = loadPlatformRegistry();
  const poiEntries = [...registry.byEntity.entries()].filter(([k]) => k.startsWith('poi:'));
  const poiOps = poiEntries.map(([k, rec]) => ({
    updateOne: {
      filter: { poiKey: k.slice(4) },
      update: {
        $set: {
          imageUrl: rec.url,
          imageCredit: rec.credit || 'Wikimedia Commons',
          imageSourceUrl: rec.sourceUrl || '',
          imageLicense: rec.license || 'CC BY-SA',
        },
      },
    },
  }));
  await bulkWriteChunks(AttractionPoi, poiOps, (chunk) => chunk, 200);
  return { synced: ops.length, syncedPois: poiOps.length };
}

async function ensureDatasetsSeeded({ log = () => {} } = {}) {
  const [geoCount, destCount, statCount, sigCount, actCount, tplCount, missingDestImgs, missingCuratedPoiImgs] = await Promise.all([
    GeoLocation.estimatedDocumentCount().catch(() => 0),
    TravelDestination.estimatedDocumentCount().catch(() => 0),
    TourismStatistic.estimatedDocumentCount().catch(() => 0),
    PreferenceSignal.estimatedDocumentCount().catch(() => 0),
    TravelActivity.estimatedDocumentCount().catch(() => 0),
    ItineraryTemplate.estimatedDocumentCount().catch(() => 0),
    TravelDestination.countDocuments({ $or: [{ imageUrl: '' }, { imageUrl: { $exists: false } }] }).catch(() => 0),
    AttractionPoi.countDocuments({ source: { $in: ['curated', 'starter_curated', 'asi_monument'] }, $or: [{ imageUrl: '' }, { imageUrl: { $exists: false } }] }).catch(() => 0),
  ]);
  if (geoCount >= 200 && destCount >= 35 && statCount >= 50 && sigCount >= 20 && actCount >= 10 && tplCount >= 10) {
    if (missingDestImgs > 0 || missingCuratedPoiImgs > 0) await syncDestinationMedia().catch(() => {});
    return { alreadySeeded: true, geoCount, destCount, statCount, sigCount, actCount, tplCount, syncedMedia: missingDestImgs > 0 || missingCuratedPoiImgs > 0 };
  }
  return ingestAllDatasets({ includeSyntheticPois: true, log });
}

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
  const { connectDB, disconnectDB } = require('../config/db');
  const { buildAllProcessed } = require('./buildProcessedCatalog');

  (async () => {
    await connectDB();
    if (process.argv.includes('--rebuild') && fs.existsSync(path.join(__dirname, '../../.local/datasets/IN.zip'))) {
      buildAllProcessed();
    }
    const res = await ingestAllDatasets({ log: console.log });
    console.log('Ingestion complete:', JSON.stringify(res, null, 2));
    await disconnectDB();
    process.exit(0);
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { ingestAllDatasets, ensureDatasetsSeeded };
