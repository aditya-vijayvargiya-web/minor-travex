/* Stravl-Calibrated Dynamic Travel Recommendation Engine.
   Combines:
   1. PreferenceSignal matrices empirically derived from 80,301 travelers in Stravl-Data.
   2. Pan-India verified TravelDestination records (GeoNames coordinates + factual tags).
   3. Official Ministry of Tourism India 2026 state/UT context (clearly labeled aggregate).
   4. Strictly quarantined Wanderlust synthetic hints (kept separate from verified facts). */
const mongoose = require('mongoose');
const {
  TravelDestination, PreferenceSignal, TourismStatistic, DatasetSource, AttractionPoi, GeoLocation, TravelActivity,
} = require('../../models');
const { catalogCache } = require('../cache/catalogCache');
const { INDIA_DESTINATIONS_CATALOG } = require('../../datasets/indiaCatalog');
const { normalizeLanguage } = require('../../utils/locale');
const { loadPlatformRegistry } = require('../providers/mediaRegistry');
const { RECOMMENDER_TEXT } = require('./i18n');

function mediaOfDest(d) {
  if (d?.imageMeta?.url) {
    return {
      imageUrl: d.imageMeta.url,
      imageMeta: d.imageMeta,
      gallery: Array.isArray(d.gallery) && d.gallery.length ? d.gallery : [d.imageMeta],
    };
  }
  const reg = loadPlatformRegistry();
  const regPrimary = reg.byEntity.get(`destination:${d?.slug}`);
  if (regPrimary?.url) {
    const gallery = [regPrimary, ...[1, 2, 3].map((i) => reg.byEntity.get(`destination:${d?.slug}:gallery:${i}`)).filter(Boolean)];
    return {
      imageUrl: regPrimary.url,
      imageMeta: regPrimary,
      gallery,
    };
  }
  return { imageUrl: '', imageMeta: null, gallery: [] };
}

const BUDGET_MAP = {
  budget: 'budget',
  low: 'budget',
  affordable: 'budget',
  cheap: 'budget',
  '0': 'budget',
  'mid-range': 'mid-range',
  balanced: 'mid-range',
  moderate: 'mid-range',
  standard: 'mid-range',
  '1': 'mid-range',
  comfort: 'luxury',
  luxury: 'luxury',
  premium: 'luxury',
  splurge: 'luxury',
  high: 'luxury',
  '2': 'luxury',
  '3': 'luxury',
};

const POPULARITY_MAP = {
  offbeat: 'offbeat',
  'off the beaten path': 'offbeat',
  hidden: 'offbeat',
  quiet: 'offbeat',
  classic: 'classic',
  mainstream: 'mainstream',
  trendy: 'mainstream',
  popular: 'mainstream',
};

const DISLIKE_PENALTY_RULES = [
  { trigger: /(crowd|busy|overcrowd|tourist trap)/i, test: (d) => (d.crowdScore >= 8 || d.popularityTier === 'mainstream') ? 14 : 0 },
  { trigger: /(extreme cold|freezing|snow|subzero)/i, test: (d) => (d.destinationTypes.includes('mountain') && /(himachal|ladakh|sikkim|kashmir)/i.test(d.state)) ? 14 : 0 },
  { trigger: /(hot|humid|heat)/i, test: (d) => (d.destinationTypes.includes('coastal') || d.destinationTypes.includes('desert')) ? 10 : 0 },
  { trigger: /(steep trek|hike|hard trek|strenuous)/i, test: (d) => (d.activityLevel === 'active') ? 13 : 0 },
  { trigger: /(remote|low network|isolated)/i, test: (d) => (d.popularityTier === 'offbeat' && d.safetyScore <= 7) ? 14 : 0 },
  { trigger: /(nightlife|party|parties|club)/i, test: (d) => (d.destinationTypes.includes('nightlife')) ? 12 : 0 },
  { trigger: /(city|urban|traffic|metro)/i, test: (d) => (d.destinationTypes.includes('urban')) ? 12 : 0 },
];

const EXPAND_TOKENS = {
  mountains: ['mountain', 'hill', 'himalaya', 'snow', 'peak', 'valley'],
  beaches: ['beach', 'coastal', 'sea', 'island'],
  heritage: ['heritage', 'fort', 'palace', 'museum', 'history', 'monument'],
  trekking: ['adventure', 'mountain', 'trek', 'camp'],
  adventure: ['adventure', 'rafting', 'trek', 'desert'],
  peaceful: ['relaxed', 'offbeat', 'lakes', 'rural', 'nature'],
  wildlife: ['wildlife', 'nature', 'jungle'],
  spiritual: ['spiritual', 'temple', 'ghat', 'monastery', 'ashram'],
  culture: ['culture', 'heritage', 'cuisine', 'food'],
  lakes: ['lakes', 'nature', 'waterfall'],
  food: ['food', 'cuisine', 'culture'],
};

function normTokens(list) {
  const tokens = new Set();
  for (const item of (Array.isArray(list) ? list : [list])) {
    const clean = String(item || '').toLowerCase().trim();
    if (!clean) continue;
    for (const part of clean.split(/[\s/,&-]+/)) {
      if (part.length < 3) continue;
      tokens.add(part);
      if (EXPAND_TOKENS[part]) {
        for (const syn of EXPAND_TOKENS[part]) tokens.add(syn);
      }
    }
  }
  return [...tokens];
}

async function loadRecommendationInputs() {
  if (mongoose.connection.readyState === 1) {
    const cached = await catalogCache.wrap('discover:recInputs', async () => {
      const [dests, signals, stateStats, activities] = await Promise.all([
        TravelDestination.find({}).lean(),
        PreferenceSignal.find({}).lean(),
        TourismStatistic.find({ scope: 'state_ut', year: '2025' }).lean(),
        TravelActivity.find({}).lean(),
      ]);
      return dests.length ? { dests, signals, stateStats, activities } : null;
    }, { ttlMs: 180_000 });
    if (cached) return cached;
  }
  // Safe deterministic in-memory fallback if DB hasn't seeded yet
  return {
    dests: INDIA_DESTINATIONS_CATALOG.map((d) => ({
      ...d,
      normalizedName: d.name.toLowerCase(),
      verifiedOverview: { summary: d.summary, highlights: d.highlights || [], source: 'curated' },
      stravlProfile: {},
      syntheticHints: { source: 'none', verificationStatus: 'unverified_synthetic', personas: [], vibeTags: [] },
    })),
    signals: [],
    stateStats: [],
    activities: [],
  };
}

function scoreActivitiesForDestination(activities, { destTags, userTokens, budgetNorm, seasonNorm }) {
  if (!activities?.length) return [];
  const scored = [];
  for (const act of activities) {
    const actTags = (act.interestTags || []).map((t) => String(t).toLowerCase());
    const destOverlap = actTags.filter((t) => destTags.has(t)).length;
    const userOverlap = actTags.filter((t) => userTokens.includes(t)).length;
    if (destOverlap === 0 && userOverlap === 0) continue;
    let actScore = destOverlap * 3 + userOverlap * 4;
    if (budgetNorm) {
      const wantBand = budgetNorm === 'budget' ? 'low' : (budgetNorm === 'luxury' ? 'high' : 'medium');
      if (act.indicativeCostBand === wantBand) actScore += 2;
    }
    if (seasonNorm && (!act.seasonality || /all/i.test(act.seasonality) || act.seasonality.toLowerCase().includes(seasonNorm))) {
      actScore += 1;
    }
    scored.push({ act, actScore });
  }
  scored.sort((a, b) => b.actScore - a.actScore);
  return scored.slice(0, 3).map(({ act }) => ({
    activityId: act.activityId,
    activityType: act.activityType,
    activityName: act.activityName,
    indicativeCostBand: act.indicativeCostBand,
    typicalDuration: act.typicalDuration,
    seasonality: act.seasonality,
    safetyNote: act.safetyNote,
    dataSource: act.dataSource || 'starter_curated',
    verificationStatus: act.verificationStatus || 'indicative_category',
  }));
}

function buildStarterWeightContext(signals, { travellerType, interests, budgetNorm }) {
  const starterSignals = (signals || []).filter((s) => s.sourceId === 'starter_preferences');
  const interestMultipliers = new Map();
  let travellerSignal = null;
  for (const s of starterSignals) {
    const group = String(s.metadata?.preferenceGroup || '').toLowerCase();
    const label = String(s.optionLabel || '').toLowerCase();
    const weight = Number(s.metadata?.recommendationWeight || s.categoryWeights?.weight || 1);
    if (group === 'interest') interestMultipliers.set(label, weight);
    if (group === 'traveller_type' && travellerType && label === String(travellerType).toLowerCase().trim()) {
      travellerSignal = {
        type: label,
        weight,
        hint: s.metadata?.recommendationHint || '',
      };
    }
  }
  const hasExplicitInterestBoost = interests.some((t) => interestMultipliers.has(t));
  return { starterSignals, interestMultipliers, travellerSignal, hasExplicitInterestBoost, budgetNorm };
}

function buildSignalWeights(signals, { ageGroup, budgetNorm, seasonNorm, interests, sceneries, activityNorm, safetyNorm, popNorm }) {
  const categoryScores = {};
  const addFromSignal = (sig, factor = 1) => {
    if (!sig?.categoryWeights) return;
    for (const [k, w] of Object.entries(sig.categoryWeights)) {
      categoryScores[k] = (categoryScores[k] || 0) + Number(w) * factor;
    }
  };

  for (const sig of signals) {
    if (sig.sourceId === 'starter_preferences') continue;
    const dim = sig.dimension;
    const lbl = String(sig.optionLabel || '').toLowerCase();
    if (dim === 'age' && ageGroup && lbl.includes(String(ageGroup).toLowerCase())) addFromSignal(sig, 1.0);
    if (dim === 'budget' && budgetNorm && (
      (budgetNorm === 'budget' && sig.optionCode === '0')
      || (budgetNorm === 'mid-range' && sig.optionCode === '1')
      || (budgetNorm === 'luxury' && (sig.optionCode === '2' || sig.optionCode === '3'))
    )) addFromSignal(sig, 1.2);
    if (dim === 'season' && seasonNorm && lbl === seasonNorm) addFromSignal(sig, 1.1);
    if (dim === 'activity' && activityNorm && lbl === activityNorm) addFromSignal(sig, 1.2);
    if (dim === 'safety' && safetyNorm && lbl === safetyNorm) addFromSignal(sig, 1.1);
    if (dim === 'popularity' && popNorm && lbl === popNorm) addFromSignal(sig, 1.1);
    if (dim === 'experience' && interests.some((t) => lbl.includes(t) || t.includes(lbl))) addFromSignal(sig, 1.8);
    if (dim === 'scenery' && sceneries.some((t) => lbl.includes(t) || t.includes(lbl))) addFromSignal(sig, 1.8);
  }
  return categoryScores;
}

async function recommendDestinations({
  interests = [],
  likes = [],
  dislikes = [],
  scenery = [],
  budget = '',
  season = '',
  ageGroup = '',
  activityLevel = '',
  safetyPreference = '',
  popularity = '',
  travellerType = '',
  notes = '',
  lang = 'en',
  limit = 8,
} = {}) {
  const code = normalizeLanguage(lang);
  const rt = RECOMMENDER_TEXT[code] || RECOMMENDER_TEXT.en;
  const { dests, signals, stateStats, activities } = await loadRecommendationInputs();
  const stateStatsMap = new Map(stateStats.map((s) => [String(s.normalizedState || s.state).toLowerCase(), s]));

  const cleanLikes = normTokens([...likes, ...interests, ...(notes ? [notes] : [])]);
  const cleanScenery = normTokens(scenery);
  const allInterestTokens = [...new Set([...cleanLikes, ...cleanScenery])];
  const cleanDislikes = (Array.isArray(dislikes) ? dislikes : [dislikes]).map((s) => String(s || '').trim()).filter(Boolean);

  const budgetNorm = BUDGET_MAP[String(budget || '').toLowerCase().trim()] || '';
  const seasonNorm = String(season || '').toLowerCase().trim();
  const activityNorm = String(activityLevel || '').toLowerCase().trim();
  const safetyNorm = String(safetyPreference || '').toLowerCase().trim();
  const popNorm = POPULARITY_MAP[String(popularity || '').toLowerCase().trim()] || '';
  const travellerNorm = String(travellerType || '').toLowerCase().trim();

  const stravlWeights = buildSignalWeights(signals, {
    ageGroup,
    budgetNorm,
    seasonNorm,
    interests: cleanLikes,
    sceneries: cleanScenery,
    activityNorm,
    safetyNorm,
    popNorm,
  });
  const starterCtx = buildStarterWeightContext(signals, {
    travellerType: travellerNorm,
    interests: allInterestTokens,
    budgetNorm,
  });

  const scored = dests.map((d) => {
    let score = 50; // Neutral baseline
    const reasons = [];
    const destTags = new Set([
      ...(d.destinationTypes || []),
      ...(d.experiences || []),
      ...(d.sceneries || []),
    ].map((x) => x.toLowerCase()));

    // 1. Direct interest / scenery overlap (+ optional starter interest multiplier)
    const directHits = allInterestTokens.filter((t) => destTags.has(t));
    if (directHits.length) {
      let mult = 1;
      for (const h of directHits) {
        const w = starterCtx.interestMultipliers.get(h);
        if (w && w > mult) mult = w;
      }
      score += Math.min(30, directHits.length * 7.5 * mult);
      reasons.push(rt.matches([...new Set(directHits)].slice(0, 3).join(', ')));
    }

    // 2. Stravl empirical category lift (calibrated over 80,301 travelers)
    let stravlBoost = 0;
    for (const tag of destTags) {
      if (stravlWeights[tag]) stravlBoost += stravlWeights[tag] * 6;
    }
    if (d.stravlProfile?.likeRatePct) {
      stravlBoost += (d.stravlProfile.likeRatePct - 25) * 0.4;
    }
    score += Math.min(18, stravlBoost);

    // 3. Budget alignment
    if (budgetNorm) {
      if (d.budgetTier === budgetNorm) {
        score += 10;
        const daily = d.estimatedDailyInr?.[budgetNorm === 'mid-range' ? 'standard' : budgetNorm === 'luxury' ? 'premium' : 'budget'] || d.estimatedDailyInr?.standard || 3800;
        reasons.push(rt.budgetFit(budgetNorm, daily));
      } else if (budgetNorm === 'budget' && d.budgetTier === 'luxury') {
        score -= 10;
      }
    }

    // 4. Season alignment
    if (seasonNorm && (d.bestSeasons || []).includes(seasonNorm)) {
      score += 10;
      reasons.push(rt.seasonWindow(seasonNorm));
    } else if (seasonNorm === 'summer' && /(rajasthan|goa|varanasi)/i.test(`${d.state} ${d.name}`)) {
      score -= 8;
    }

    // 5. Activity level, Safety, Popularity alignment
    if (activityNorm && d.activityLevel === activityNorm) score += 6;
    if (safetyNorm === 'very_safe' || safetyNorm === 'very safety conscious') {
      score += (d.safetyScore >= 9 ? 7 : d.safetyScore <= 6 ? -8 : 0);
    }
    if (popNorm) {
      if (d.popularityTier === popNorm) {
        score += 9;
        reasons.push(rt.popProfile(popNorm));
      } else if (popNorm === 'offbeat' && d.popularityTier === 'mainstream') {
        score -= 8;
      }
    }

    // 5b. Starter taxonomy travellerType affinity (explicitly synthetic_taxonomy, distinct from Stravl)
    if (starterCtx.travellerSignal) {
      const tt = starterCtx.travellerSignal.type;
      const w = starterCtx.travellerSignal.weight || 1.05;
      if (tt === 'family' && d.safetyScore >= 8 && (destTags.has('heritage') || destTags.has('nature') || destTags.has('mountains'))) {
        score += 7 * w;
        reasons.push(rt.familyFit);
      } else if (tt === 'solo' && (d.budgetTier === 'budget' || destTags.has('spiritual') || destTags.has('mountains') || destTags.has('adventure'))) {
        score += 7 * w;
        reasons.push(rt.soloFit);
      } else if (tt === 'couple' && (destTags.has('beach') || destTags.has('mountains') || destTags.has('lakes') || destTags.has('heritage'))) {
        score += 7 * w;
        reasons.push(rt.coupleFit);
      } else if (tt === 'friends' && (destTags.has('beach') || destTags.has('adventure') || destTags.has('mountains'))) {
        score += 7 * w;
        reasons.push(rt.friendsFit);
      }
    }

    // 5c. Match starter activity categories cleanly
    const recommendedActivities = scoreActivitiesForDestination(activities, {
      destTags,
      userTokens: allInterestTokens,
      budgetNorm,
      seasonNorm,
    });
    if (recommendedActivities.length && allInterestTokens.length) {
      score += Math.min(4, recommendedActivities.length * 1.5);
    }

    // 6. Dislikes penalties (strictly respected)
    for (const dis of cleanDislikes) {
      for (const rule of DISLIKE_PENALTY_RULES) {
        if (rule.trigger.test(dis)) score -= rule.test(d);
      }
      if ([...destTags].some((tag) => dis.toLowerCase().includes(tag))) {
        score -= 12;
      }
    }

    // 7. Small quarantine-aware vibe hint boost from Wanderlust syntheticHints (never used as factual claims)
    const wlTags = (d.syntheticHints?.vibeTags || []).concat(d.syntheticHints?.personas || []);
    const wlHit = wlTags.some((vt) => allInterestTokens.some((tk) => vt.includes(tk)) || (notes && notes.toLowerCase().includes(vt)));
    if (wlHit) score += 2;

    const finalScore = Math.max(15, Math.min(99, Math.round(score)));
    const stInfo = stateStatsMap.get(String(d.state || '').toLowerCase());

    return {
      slug: d.slug,
      placeSlug: d.placeSlug || d.slug,
      name: d.name,
      state: d.state,
      country: d.country || 'India',
      coordinates: { lat: d.lat, lng: d.lng },
      matchScore: finalScore,
      destinationTypes: d.destinationTypes || [],
      experiences: d.experiences || [],
      bestSeasons: d.bestSeasons || [],
      budgetTier: d.budgetTier,
      estimatedDailyInr: d.estimatedDailyInr,
      activityLevel: d.activityLevel,
      safetyScore: d.safetyScore,
      popularityTier: d.popularityTier,
      verifiedOverview: d.verifiedOverview?.summary || '',
      highlights: d.verifiedOverview?.highlights || [],
      ...mediaOfDest(d),
      dataSource: d.dataSource || 'geonames_and_curated',
      verificationStatus: d.verificationStatus || 'curated_reference',
      recommendedActivities,
      reasons: reasons.slice(0, 3),
      stravlSignals: d.stravlProfile?.matchedStravlName
        ? {
          matchedDestination: d.stravlProfile.matchedStravlName,
          likeRatePct: d.stravlProfile.likeRatePct,
          yesSwipes: d.stravlProfile.yesSwipes,
        }
        : null,
      officialStateContext: stInfo
        ? {
          state: stInfo.state,
          year: stInfo.year,
          annualDomesticVisits: stInfo.domesticVisits,
          annualForeignVisits: stInfo.foreignVisits,
          source: rt.officialSource,
          note: rt.officialNote,
        }
        : null,
      experimentalSyntheticHints: d.syntheticHints?.personas?.length
        ? {
          personas: d.syntheticHints.personas.slice(0, 4),
          vibeTags: d.syntheticHints.vibeTags.slice(0, 6),
          verificationStatus: 'unverified_synthetic',
        }
        : null,
    };
  });

  const hasStarter = starterCtx.starterSignals.length > 0;
  scored.sort((a, b) => b.matchScore - a.matchScore);
  return {
    lang: code,
    totalEvaluated: scored.length,
    calibratedBy: signals.length
      ? `Stravl-Data (80,301 travelers)${hasStarter ? ' + Starter Activities & Taxonomy' : ''} + TraveX Destination Catalog`
      : 'TraveX Destination Catalog',
    preferenceModelsUsed: [
      ...(signals.some((s) => s.sourceId !== 'starter_preferences') ? ['stravl_empirical'] : []),
      ...(hasStarter ? ['starter_synthetic_taxonomy'] : []),
    ],
    recommendations: scored.slice(0, Math.min(20, Math.max(1, Number(limit) || 8))),
  };
}

async function filterExploreCatalog({ q = '', interest = '', budget = '', season = '', type = '', popularity = '', limit = 24 } = {}) {
  const { dests } = await loadRecommendationInputs();
  const cleanQ = String(q || '').trim().toLowerCase();
  const cleanType = String(type || interest || '').trim().toLowerCase();
  const cleanBudget = BUDGET_MAP[String(budget || '').trim().toLowerCase()] || '';
  const cleanSeason = String(season || '').trim().toLowerCase();
  const cleanPop = POPULARITY_MAP[String(popularity || '').trim().toLowerCase()] || '';

  const filtered = dests.filter((d) => {
    if (cleanQ) {
      const hay = `${d.name} ${d.state} ${(d.aliases || []).join(' ')} ${(d.destinationTypes || []).join(' ')} ${(d.experiences || []).join(' ')} ${d.verifiedOverview?.summary || ''} ${(d.verifiedOverview?.highlights || []).join(' ')}`.toLowerCase();
      if (!hay.includes(cleanQ)) return false;
    }
    if (cleanType && cleanType !== 'all') {
      const tags = [...(d.destinationTypes || []), ...(d.experiences || []), ...(d.sceneries || [])];
      if (!tags.some((t) => t.includes(cleanType) || cleanType.includes(t))) return false;
    }
    if (cleanBudget && d.budgetTier !== cleanBudget) return false;
    if (cleanSeason && cleanSeason !== 'all' && !(d.bestSeasons || []).includes(cleanSeason)) return false;
    if (cleanPop && cleanPop !== 'all' && d.popularityTier !== cleanPop) return false;
    return true;
  });

  return filtered.slice(0, Math.min(50, Math.max(1, Number(limit) || 24))).map((d) => ({
    slug: d.slug,
    name: d.name,
    state: d.state,
    country: d.country || 'India',
    lat: d.lat,
    lng: d.lng,
    destinationTypes: d.destinationTypes || [],
    bestSeasons: d.bestSeasons || [],
    budgetTier: d.budgetTier,
    estimatedDailyInr: d.estimatedDailyInr,
    popularityTier: d.popularityTier,
    safetyScore: d.safetyScore,
    summary: d.verifiedOverview?.summary || '',
    highlights: (d.verifiedOverview?.highlights || []).slice(0, 4),
    ...mediaOfDest(d),
    recommendedSeasonText: d.recommendedSeasonText || '',
    dataSource: d.dataSource || 'geonames_and_curated',
    verificationStatus: d.verificationStatus || 'curated_reference',
    featured: Boolean(d.featured),
  }));
}

async function getTourismStatsDashboard({ lang = 'en' } = {}) {
  const code = normalizeLanguage(lang);
  const rt = RECOMMENDER_TEXT[code] || RECOMMENDER_TEXT.en;
  if (mongoose.connection.readyState !== 1) {
    return { available: false, topStates2025: [], topMonuments: [], sources: [] };
  }
  return catalogCache.wrap(`discover:tourismStats:${code}`, async () => {
    const [states2025, states2024, monuments, sources, geoCount, destCount, verifiedPoiCount, syntheticPoiCount] = await Promise.all([
      TourismStatistic.find({ scope: 'state_ut', year: '2025' }).sort({ domesticVisits: -1 }).limit(36).lean(),
      TourismStatistic.find({ scope: 'state_ut', year: '2024' }).lean(),
      TourismStatistic.find({ scope: 'asi_monument', sourceTable: '4.2.2' }).sort({ totalVisits: -1 }).limit(15).lean(),
      DatasetSource.find({}).sort({ sourceId: 1 }).lean(),
      GeoLocation.estimatedDocumentCount(),
      TravelDestination.estimatedDocumentCount(),
      AttractionPoi.countDocuments({ verificationStatus: { $in: ['verified_factual', 'official_monument'] } }),
      AttractionPoi.countDocuments({ verificationStatus: 'unverified_synthetic' }),
    ]);

    const map2024 = new Map(states2024.map((s) => [s.normalizedState, s]));
    const topStates = states2025.map((s) => {
      const prev = map2024.get(s.normalizedState);
      const yoyDomesticPct = prev?.domesticVisits
        ? Number((((s.domesticVisits - prev.domesticVisits) / prev.domesticVisits) * 100).toFixed(1))
        : null;
      return {
        state: s.state,
        year: s.year,
        domesticVisits: s.domesticVisits,
        foreignVisits: s.foreignVisits,
        totalVisits: s.totalVisits,
        yoyDomesticPct,
        sourceTable: s.sourceTable,
        sourceTitle: s.sourceTitle,
      };
    });

    return {
      available: true,
      disclaimer: rt.statsDisclaimer,
      license: rt.statsLicense,
      counts: {
        geoLocations: geoCount,
        destinations: destCount,
        verifiedPois: verifiedPoiCount,
        quarantinedSyntheticPois: syntheticPoiCount,
      },
      topStates2025: topStates,
      topMonuments: monuments.map((m) => ({
        name: m.monumentName,
        year: m.year,
        domesticVisits: m.domesticVisits,
        foreignVisits: m.foreignVisits,
        totalVisits: m.totalVisits,
        rankDomestic: m.rankDomestic,
        rankForeign: m.rankForeign,
      })),
      sources: sources.map((src) => ({
        sourceId: src.sourceId,
        name: src.name,
        url: src.url,
        license: src.license,
        attributionText: src.attributionText,
        verificationPolicy: src.verificationPolicy,
        recordCount: src.recordCount,
        lastIngestedAt: src.lastIngestedAt,
      })),
    };
  }, { ttlMs: 180_000 });
}

module.exports = {
  recommendDestinations,
  filterExploreCatalog,
  getTourismStatsDashboard,
};
