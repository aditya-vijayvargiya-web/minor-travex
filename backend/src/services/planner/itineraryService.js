/* Geographic-proximity-aware Day-Wise Itinerary Generator.
   Orders stops per day via nearest-neighbor routing from actual coordinates, computes travel times,
   attaches live weather per day (when within Open-Meteo 16-day forecast), restaurant & stay zones,
   and supports single-day regeneration cleanly without changing unrelated days. */
const { haversineKm } = require('../providers/routing');
const { normalizeLanguage } = require('../../utils/locale');
const { formatDurationLocalized, pt } = require('./i18n');
const { WEATHER_NOTES } = require('./extraI18n');
const { canonicalMediaKeys, loadPlatformRegistry } = require('../providers/mediaRegistry');
const { buildTravellerProfile, evaluateActivityEligibility } = require('./travellerProfile');

function interestMatchScore(poi, interests = []) {
  if (!interests.length) return 0;
  const hay = `${poi.name} ${poi.bucket} ${poi.subtype}`.toLowerCase();
  let score = 0;
  for (const intr of interests) {
    const k = String(intr || '').toLowerCase();
    if (k === 'nature' && (poi.bucket === 'nature' || /(park|lake|waterfall|beach|peak|view)/.test(hay))) score += 3;
    if (k === 'heritage' && (poi.bucket === 'heritage' || /(fort|palace|museum|monument)/.test(hay))) score += 3;
    if ((k === 'spiritual' || k === 'religious') && poi.bucket === 'spiritual') score += 3;
    if (k === 'adventure' && /(trek|peak|camp|waterfall|viewpoint)/.test(hay)) score += 3;
    if (k === 'food' && poi.bucket === 'food') score += 3;
    if (k === 'shopping' && poi.bucket === 'shopping') score += 3;
  }
  return score;
}

function estimateTravelLeg(fromCoord, toCoord, terrainTags = []) {
  if (!fromCoord || !toCoord || fromCoord[0] == null || toCoord[0] == null) {
    return { distanceKm: 0, travelMinutes: 15 };
  }
  const straight = haversineKm(fromCoord, toCoord);
  const roadKm = Number((straight * 1.28).toFixed(1));
  const avgKmh = terrainTags.includes('mountain') ? 24 : 32;
  const mins = Math.max(5, Math.round((roadKm / avgKmh) * 60 + 5));
  return { distanceKm: roadKm, travelMinutes: mins };
}

function isIndoorFriendly(poi) {
  const hay = `${poi?.name || ''} ${poi?.bucket || ''} ${poi?.subtype || ''}`.toLowerCase();
  return ['heritage', 'museum', 'spiritual', 'shopping', 'food'].includes(poi?.bucket)
    || /(museum|fort|palace|temple|gallery|cave|church|monument|mahal|market|bazaar)/i.test(hay);
}

function buildDayWeatherNote(forecast, lang = 'en') {
  if (!forecast) return '';
  const code = normalizeLanguage(lang);
  const wn = WEATHER_NOTES[code] || WEATHER_NOTES.en;
  const base = `${forecast.condition}, ${forecast.minC}°–${forecast.maxC}°C`;
  const rain = Number(forecast.rainChancePct) || 0;
  if (rain >= 50 || (forecast.weatherCode >= 61 && forecast.weatherCode <= 99)) {
    return wn.rainRisk(base, rain);
  }
  if (Number(forecast.maxC) <= 8) {
    return wn.cold(base);
  }
  if (Number(forecast.maxC) >= 37) {
    return wn.hot(base);
  }
  return base;
}

function clusterDayStops(pool, centerCoord, count, terrainTags, { preferIndoor = false, travellerProfile = null, lang = 'en' } = {}) {
  const code = normalizeLanguage(lang || travellerProfile?.lang);
  const wn = WEATHER_NOTES[code] || WEATHER_NOTES.en;
  if (!pool.length) return [];
  const chosen = [];
  let cursor = centerCoord;

  for (let i = 0; i < count && pool.length > 0; i += 1) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let j = 0; j < pool.length; j += 1) {
      const p = pool[j];
      const baseDist = (p.lat != null && p.lng != null && cursor)
        ? haversineKm(cursor, [p.lat, p.lng])
        : (p.distanceKm || 1);
      const weatherPenalty = preferIndoor && !isIndoorFriendly(p) ? 12 : 0;
      const elig = evaluateActivityEligibility(p, travellerProfile);
      const agePenalty = elig.status === 'restricted' ? 40 : (elig.status === 'caution' ? 8 : 0);
      const d = baseDist + weatherPenalty + agePenalty;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = j;
      }
    }
    const [nextPoi] = pool.splice(bestIdx, 1);
    const leg = chosen.length > 0 && chosen[chosen.length - 1].lat != null && nextPoi.lat != null
      ? estimateTravelLeg([chosen[chosen.length - 1].lat, chosen[chosen.length - 1].lng], [nextPoi.lat, nextPoi.lng], terrainTags)
      : { distanceKm: 0, travelMinutes: 15 };
    const elig = evaluateActivityEligibility(nextPoi, travellerProfile);

    chosen.push({
      id: nextPoi.id || `stop-${nextPoi.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name: nextPoi.name,
      category: nextPoi.bucket || 'attraction',
      lat: nextPoi.lat ?? null,
      lng: nextPoi.lng ?? null,
      durationMins: nextPoi.bucket === 'food' ? 60 : nextPoi.bucket === 'shopping' ? 75 : 90,
      travelMinutesFromPrev: leg.travelMinutes,
      distanceKmFromPrev: leg.distanceKm,
      estimatedCostInr: nextPoi.bucket === 'heritage' ? 200 : nextPoi.bucket === 'food' ? 400 : 100,
      openingHours: nextPoi.openingHours || '',
      notes: nextPoi.subtype ? `${nextPoi.subtype}${nextPoi.openingHours ? ` · ${wn.hoursPrefix}: ${nextPoi.openingHours}` : ''}` : wn.verifyTimings,
      eligibility: elig,
      imageUrl: nextPoi.imageUrl || '',
      imageCredit: nextPoi.imageCredit || '',
      imageSourceUrl: nextPoi.imageSourceUrl || '',
      imageLicense: nextPoi.imageLicense || '',
      source: nextPoi.source || 'openstreetmap',
    });

    if (nextPoi.lat != null && nextPoi.lng != null) {
      cursor = [nextPoi.lat, nextPoi.lng];
    }
  }
  return chosen;
}

function parseTemplateSegments(dayPlanTemplate) {
  const byDay = new Map();
  const ordered = [];
  for (const rawPart of String(dayPlanTemplate || '').split('|')) {
    const clean = rawPart.trim();
    if (!clean) continue;
    ordered.push(clean);
    const m = clean.match(/^Day\s*(\d+)\s*:\s*(.+)$/i);
    if (m) {
      byDay.set(Number(m[1]), m[2].trim());
    }
  }
  return { byDay, ordered };
}

function scoreActivitiesForDay(activities, { interests = [], stopBuckets = [], weatherCode = null, rainPct = 0, travellerProfile = null }) {
  if (!activities?.length) return [];
  const wantIndoor = rainPct >= 50 || (weatherCode >= 61 && weatherCode <= 99);
  const tokens = new Set([
    ...(interests || []).map((x) => String(x).toLowerCase()),
    ...stopBuckets,
  ]);
  const ranked = [];
  for (const act of activities) {
    const tags = (act.interestTags || []).map((t) => String(t).toLowerCase());
    const hits = tags.filter((t) => tokens.has(t)).length;
    if (hits === 0 && tokens.size > 0) continue;
    const elig = evaluateActivityEligibility(act, travellerProfile);
    let s = hits * 3;
    if (wantIndoor && /wellness|culture|food|museum|shopping/i.test(act.activityType || '')) s += 2;
    if (wantIndoor && /outdoor|water|trek|safari/i.test(act.activityType || '')) s -= 2;
    if (!elig.suitableForGroup) s -= 6;
    else if (elig.status === 'suitable') s += 2;
    ranked.push({ act, elig, s });
  }
  ranked.sort((a, b) => b.s - a.s);
  return ranked.slice(0, 2).map(({ act, elig }) => ({
    activityId: act.activityId,
    activityName: act.activityName,
    activityType: act.activityType,
    indicativeCostBand: act.indicativeCostBand,
    typicalDuration: act.typicalDuration,
    safetyNote: act.safetyNote,
    eligibility: elig,
  }));
}

function buildDayList({
  origin,
  destination,
  waypoints = [],
  route,
  exploreData,
  days = 3,
  travellers = 2,
  travellerAges = undefined,
  travellerProfile = null,
  style = 'balanced',
  interests = [],
  startDate = '',
  regenerateDay = null,
  itineraryTemplate = null,
  activities = [],
  lang = 'en',
}) {
  const code = normalizeLanguage(lang);
  const wn = WEATHER_NOTES[code] || WEATHER_NOTES.en;
  const profile = travellerProfile || buildTravellerProfile({ travellers, travellerAges, lang: code });
  const ageSpendFactor = Math.max(0.5, (profile.weights.foodFactorSum + profile.weights.activityFactorSum) / 2);
  const relaxPacing = profile.counts.hasSeniors || profile.counts.hasInfants;
  const pacingNote = profile.counts.hasSeniors && profile.counts.hasInfants
    ? wn.paceMulti
    : profile.counts.hasSeniors
      ? wn.paceSenior
      : profile.counts.hasInfants
        ? wn.paceInfant
        : (profile.counts.hasChildren ? wn.paceChild : '');
  const nDays = Math.max(1, Math.min(30, Number(days) || 3));
  const terrainTags = exploreData?.profile?.terrainTags || ['urban_culture'];
  const dailyBudgetBase = exploreData?.profile?.estimatedDailyBudgetInr || { budgetInr: 1800, standardInr: 4200, premiumInr: 9500 };
  const stylePerPerson = style === 'budget' ? dailyBudgetBase.budgetInr : (style === 'luxury' || style === 'comfort') ? dailyBudgetBase.premiumInr : dailyBudgetBase.standardInr;

  const forecastList = exploreData?.weather?.forecast || [];
  const restaurants = exploreData?.restaurants || [];
  const stays = exploreData?.stays || [];
  const shopping = exploreData?.shopping || [];
  const corridorStops = route?.intermediateStops || [];

  // Rank and prepare real POI pool sorted by interest relevance + centrality
  const rawPool = [
    ...(exploreData?.attractions || []),
    ...shopping,
  ];
  // Score POIs (do not mutate input arrays)
  const scoredPool = rawPool
    .map((item, idx) => ({
      ...item,
      _score: interestMatchScore(item, interests) * 10 - (item.distanceKm || idx * 0.2),
    }))
    .sort((a, b) => b._score - a._score);

  const regenOffset = regenerateDay ? Math.max(1, Number(regenerateDay)) : 0;
  if (regenOffset && scoredPool.length > 3) {
    // Rotate pool deterministically on single-day regeneration so user receives alternative real attractions!
    const shift = (regenOffset * 2) % scoredPool.length;
    scoredPool.push(...scoredPool.splice(0, shift));
  }

  const destCenter = [destination.lat, destination.lng];
  const stayArea = stays[0]?.name
    ? `${stays[0].name} · ${pt(code, terrainTags.includes('mountain') ? 'itinerary.stayMountain' : terrainTags.includes('coastal') ? 'itinerary.stayCoastal' : 'itinerary.stayCentral', { dest: destination.name })}`
    : pt(code, terrainTags.includes('mountain') ? 'itinerary.stayMountain' : terrainTags.includes('coastal') ? 'itinerary.stayCoastal' : terrainTags.includes('heritage') ? 'itinerary.stayHeritage' : 'itinerary.stayCentral', { dest: destination.name });

  const tplSegments = itineraryTemplate ? parseTemplateSegments(itineraryTemplate.dayPlanTemplate) : { byDay: new Map(), ordered: [] };

  const builtDays = [];
  for (let dayNum = 1; dayNum <= nDays; dayNum += 1) {
    const forecast = forecastList[dayNum - 1];
    const rainPct = Number(forecast?.rainChancePct) || 0;
    const preferIndoor = rainPct >= 50 || (forecast?.weatherCode >= 61 && forecast?.weatherCode <= 99);
    const weatherNote = buildDayWeatherNote(forecast, code);
    const templateGuidance = tplSegments.byDay.get(dayNum) || tplSegments.ordered[dayNum - 1] || '';
    const dateLabel = startDate
      ? new Date(new Date(`${startDate}T00:00:00Z`).getTime() + (dayNum - 1) * 86400000).toISOString().slice(0, 10)
      : '';

    const rest1 = restaurants[(dayNum * 2 - 2) % Math.max(1, restaurants.length)];
    const rest2 = restaurants[(dayNum * 2 - 1) % Math.max(1, restaurants.length)];
    const mealSuggestions = [
      rest1 ? `${rest1.name} (${rest1.subtype || pt(code, 'itinerary.localDining')})` : pt(code, 'itinerary.localBreakfast', { dest: destination.name }),
      rest2 && rest2.name !== rest1?.name ? `${rest2.name} (${rest2.subtype || pt(code, 'itinerary.dinnerCafe')})` : pt(code, 'itinerary.eveningMeal', { dest: destination.name }),
    ];

    if (dayNum === 1) {
      const enRouteNote = corridorStops.length
        ? pt(code, 'itinerary.enRouteNote', { stops: corridorStops.map((s) => s.name).join(', ') })
        : '';
      const stopTargetCount = route?.distanceKm > 250 ? 2 : 3;
      const stops = [];

      if (route?.distanceKm > 80) {
        const midpoint = corridorStops[0];
        const durLabel = formatDurationLocalized(route.durationMinutes || 240, code);
        stops.push({
          id: `transit-day1-${destination.name.toLowerCase()}`,
          name: `${pt(code, 'itinerary.corridorLabel', { origin: origin.name, dest: destination.name })}${midpoint ? ` (${pt(code, 'itinerary.viaMidpoint', { midpoint: midpoint.name })})` : ''}`,
          category: 'transit',
          lat: destination.lat,
          lng: destination.lng,
          durationMins: Math.min(480, route.durationMinutes || 240),
          travelMinutesFromPrev: 0,
          distanceKmFromPrev: route.distanceKm,
          estimatedCostInr: 0,
          openingHours: '',
          notes: pt(code, 'itinerary.transitNotes', { duration: durLabel, km: route.distanceKm, extra: enRouteNote }).trim(),
          source: 'route_engine',
        });
      }

      if (waypoints.length && waypoints[0]?.name) {
        stops.push({
          id: `wp-day1-${waypoints[0].name}`,
          name: pt(code, 'itinerary.waypointTitle', { name: waypoints[0].name }),
          category: 'waypoint',
          lat: waypoints[0].lat,
          lng: waypoints[0].lng,
          durationMins: 90,
          travelMinutesFromPrev: 25,
          distanceKmFromPrev: 12,
          estimatedCostInr: 250,
          openingHours: '',
          notes: pt(code, 'itinerary.waypointNotes', { name: waypoints[0].name }),
          source: 'user_waypoint',
        });
      }

      const localIntroStops = clusterDayStops(scoredPool, destCenter, relaxPacing ? Math.min(2, stopTargetCount) : stopTargetCount, terrainTags, { preferIndoor, travellerProfile: profile, lang: code });
      stops.push(...localIntroStops);

      if (!localIntroStops.length) {
        const fb1 = {
          id: `day1-explore-${destination.name}`,
          name: pt(code, 'itinerary.day1FallbackTitle', { dest: destination.name }),
          category: 'local_experience',
          lat: destination.lat,
          lng: destination.lng,
          durationMins: 90,
          travelMinutesFromPrev: 15,
          distanceKmFromPrev: 2,
          estimatedCostInr: 300,
          openingHours: '',
          notes: pt(code, 'itinerary.day1FallbackNotes', { dest: destination.name }),
          source: 'planner',
        };
        fb1.eligibility = evaluateActivityEligibility(fb1, profile);
        stops.push(fb1);
      }

      builtDays.push({
        day: 1,
        date: dateLabel,
        title: pt(code, 'itinerary.day1Title', { dest: destination.name }),
        summary: pt(code, 'itinerary.day1Summary', { origin: origin.name, dest: destination.name }),
        templateGuidance,
        pacingNote,
        suggestedActivities: scoreActivitiesForDay(activities, {
          interests,
          stopBuckets: stops.map((s) => s.category),
          weatherCode: forecast?.weatherCode,
          rainPct,
          travellerProfile: profile,
        }),
        areaStaySuggestion: stayArea,
        mealSuggestions,
        estimatedDailyCostInr: Math.round(stylePerPerson * ageSpendFactor),
        weatherNote,
        stops,
      });
    } else if (dayNum === nDays && nDays > 1) {
      const morningCount = route?.distanceKm > 250 || relaxPacing ? 2 : 3;
      const stops = clusterDayStops(scoredPool, destCenter, morningCount, terrainTags, { preferIndoor, travellerProfile: profile, lang: code });
      if (shopping[0] && !stops.some((s) => s.name === shopping[0].name)) {
        const shopStop = {
          id: `day${dayNum}-shop`,
          name: shopping[0].name,
          category: 'shopping',
          lat: shopping[0].lat,
          lng: shopping[0].lng,
          durationMins: 60,
          travelMinutesFromPrev: 15,
          distanceKmFromPrev: 3,
          estimatedCostInr: 500,
          openingHours: shopping[0].openingHours || '',
          notes: pt(code, 'itinerary.souvenirNotes'),
          source: shopping[0].source || 'openstreetmap',
        };
        shopStop.eligibility = evaluateActivityEligibility(shopStop, profile);
        stops.push(shopStop);
      }
      if (route?.distanceKm > 80) {
        stops.push({
          id: `return-day${dayNum}`,
          name: pt(code, 'itinerary.returnTitle', { dest: destination.name, origin: origin.name }),
          category: 'transit',
          lat: origin.lat,
          lng: origin.lng,
          durationMins: Math.min(480, route.durationMinutes || 240),
          travelMinutesFromPrev: 25,
          distanceKmFromPrev: route.distanceKm,
          estimatedCostInr: 0,
          openingHours: '',
          notes: pt(code, 'itinerary.returnNotes', { duration: formatDurationLocalized(route.durationMinutes || 240, code) }),
          source: 'route_engine',
        });
      }
      builtDays.push({
        day: dayNum,
        date: dateLabel,
        title: pt(code, 'itinerary.lastDayTitle', { origin: origin.name }),
        summary: pt(code, 'itinerary.lastDaySummary', { dest: destination.name }),
        templateGuidance,
        pacingNote,
        suggestedActivities: scoreActivitiesForDay(activities, {
          interests,
          stopBuckets: stops.map((s) => s.category),
          weatherCode: forecast?.weatherCode,
          rainPct,
          travellerProfile: profile,
        }),
        areaStaySuggestion: pt(code, 'itinerary.checkoutMorning'),
        mealSuggestions,
        estimatedDailyCostInr: Math.round(stylePerPerson * 0.8 * ageSpendFactor),
        weatherNote,
        stops,
      });
    } else {
      // Middle exploration days clustered geographically (relaxed pacing for seniors/infants)
      const stops = clusterDayStops(scoredPool, destCenter, relaxPacing ? 3 : 4, terrainTags, { preferIndoor, travellerProfile: profile, lang: code });
      const hasNature = stops.some((s) => s.category === 'nature');
      const hasHeritage = stops.some((s) => s.category === 'heritage');
      const hasSpiritual = stops.some((s) => s.category === 'spiritual');
      const themeTitle = hasHeritage
        ? pt(code, 'itinerary.midHeritage', { dest: destination.name })
        : hasNature
          ? pt(code, 'itinerary.midNature', { dest: destination.name })
          : hasSpiritual
            ? pt(code, 'itinerary.midSpiritual')
            : pt(code, 'itinerary.midDefault', { dest: destination.name });

      if (!stops.length) {
        const fbMid = {
          id: `day${dayNum}-excursion-${destination.name}`,
          name: pt(code, 'itinerary.midFallbackTitle', { dest: destination.name }),
          category: 'local_experience',
          lat: destination.lat,
          lng: destination.lng,
          durationMins: 180,
          travelMinutesFromPrev: 20,
          distanceKmFromPrev: 8,
          estimatedCostInr: 500,
          openingHours: '',
          notes: pt(code, 'itinerary.midFallbackNotes', { dest: destination.name }),
          source: 'planner',
        };
        fbMid.eligibility = evaluateActivityEligibility(fbMid, profile);
        stops.push(fbMid);
      }

      builtDays.push({
        day: dayNum,
        date: dateLabel,
        title: themeTitle,
        summary: pt(code, 'itinerary.midSummary', { dest: destination.name }),
        templateGuidance,
        pacingNote,
        suggestedActivities: scoreActivitiesForDay(activities, {
          interests,
          stopBuckets: stops.map((s) => s.category),
          weatherCode: forecast?.weatherCode,
          rainPct,
          travellerProfile: profile,
        }),
        areaStaySuggestion: stayArea,
        mealSuggestions,
        estimatedDailyCostInr: Math.round(stylePerPerson * ageSpendFactor),
        weatherNote,
        stops,
      });
    }
  }

  // Enforce platform-wide & intra-itinerary image uniqueness across all day stops
  const platformReg = loadPlatformRegistry();
  const seenStopFps = new Set();
  for (const day of builtDays) {
    for (const stop of (day.stops || [])) {
      if (!stop.imageUrl) continue;
      const ownedPoi = stop.id ? platformReg.byEntity.get(`poi:${stop.id}`) : null;
      const isOwnPreAssigned = Boolean(ownedPoi?.url && ownedPoi.url === stop.imageUrl);
      const fps = canonicalMediaKeys(stop.imageUrl);
      const isDuplicate = (!isOwnPreAssigned && !platformReg.isAvailable(stop.imageUrl))
        || fps.some((fp) => seenStopFps.has(fp));
      if (isDuplicate) {
        stop.imageUrl = '';
        stop.imageCredit = '';
        stop.imageSourceUrl = '';
        stop.imageLicense = '';
      } else {
        for (const fp of fps) seenStopFps.add(fp);
      }
    }
  }

  return builtDays;
}

module.exports = { buildDayList };
