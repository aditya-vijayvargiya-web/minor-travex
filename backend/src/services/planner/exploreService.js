/* Dynamic Location Explorer: fetches real destination overview, POIs, stays, food, essentials,
   weather, currency rates, public holidays, and matching TraveX packages for ANY place. */
const mongoose = require('mongoose');
const { TourismStatistic } = require('../../models');
const { listCards } = require('../trips');
const { escapeRegex } = require('../../utils/text');
const { catalogCache } = require('../cache/catalogCache');
const { resolveLocation } = require('../providers/geocoding');
const { fetchDestinationInfo } = require('../providers/attractions');
const { getDestinationWeather } = require('../discovery/weather');
const { getCurrencyRates, getPublicHolidays } = require('../providers/currencyAndHolidays');
const { normalizeLanguage } = require('../../utils/locale');
const { getDestinationSeasonAdvice } = require('./seasonAdvisor');
const { pt } = require('./i18n');
const { evaluateActivityEligibility, evaluateStaySuitability } = require('./travellerProfile');

function detectDestinationProfile(location, info, lang = 'en') {
  const code = normalizeLanguage(lang);
  const hay = [
    location.name,
    location.state,
    location.country,
    info.shortDescription,
    info.overview,
    ...(info.experiences || []),
    ...(info.attractions || []).map((a) => `${a.name} ${a.subtype}`),
  ].join(' ').toLowerCase();

  const tags = [];
  if (/(beach|coast|island|sea|goa|andaman|konkan|kovalam|gokarna)/.test(hay)) tags.push('coastal');
  if (/(mountain|himalay|hill|valley|peak|pass|manali|shimla|spiti|leh|ladakh|darjeeling|munnar|ooty|nainital|mussoorie|snow)/.test(hay)) tags.push('mountain');
  if (/(temple|ghat|shrine|monastery|pilgrim|spiritual|varanasi|rishikesh|haridwar|tirupati|amarnath|bodh)/.test(hay)) tags.push('spiritual');
  if (/(fort|palace|heritage|unesco|monument|museum|jaipur|udaipur|jaisalmer|hampi|agra|delhi|mahabalipuram)/.test(hay)) tags.push('heritage');
  if (/(national park|wildlife|tiger|safari|sanctuary|forest|reserve|kaziranga|jim corbett|ranthambore)/.test(hay)) tags.push('wildlife');
  if (!tags.length) tags.push('urban_culture');

  let bestSeason = pt(code, 'explore.bestSeason.default');
  if (tags.includes('mountain')) {
    bestSeason = pt(code, 'explore.bestSeason.mountain');
  } else if (tags.includes('coastal')) {
    bestSeason = pt(code, 'explore.bestSeason.coastal');
  }

  // Daily reference budget per person (INR, excl. intercity transit)
  const isMetroOrIsland = /(mumbai|delhi|bengaluru|goa|andaman|leh|bali|vietnam)/.test(hay) || (location.countryCode && location.countryCode !== 'IN');
  const mult = isMetroOrIsland ? 1.25 : 1;
  const dailyBudget = {
    budgetInr: Math.round(1800 * mult),
    standardInr: Math.round(4200 * mult),
    premiumInr: Math.round(9500 * mult),
  };

  return {
    terrainTags: tags,
    bestSeason,
    estimatedDailyBudgetInr: dailyBudget,
    localTransportAdvice: tags.includes('mountain')
      ? pt(code, 'explore.transportAdvice.mountain')
      : tags.includes('coastal')
        ? pt(code, 'explore.transportAdvice.coastal')
        : pt(code, 'explore.transportAdvice.default'),
  };
}

function filterItemsByCategory(items, categoryFilter) {
  if (!categoryFilter || categoryFilter === 'all') return items;
  const cf = String(categoryFilter).toLowerCase();
  return items.filter((item) => {
    const text = `${item.bucket} ${item.subtype} ${item.name}`.toLowerCase();
    if (cf === 'nature') return item.bucket === 'nature' || /(park|lake|waterfall|beach|peak|viewpoint)/.test(text);
    if (cf === 'heritage') return item.bucket === 'heritage' || /(fort|palace|museum|monument|ruins)/.test(text);
    if (cf === 'religious' || cf === 'spiritual') return item.bucket === 'spiritual' || /(temple|ghat|church|mosque|monastery|worship)/.test(text);
    if (cf === 'adventure') return /(peak|waterfall|camp|trek|rafting|viewpoint|park)/.test(text);
    if (cf === 'food') return item.bucket === 'food';
    if (cf === 'shopping') return item.bucket === 'shopping' || /(market|bazaar|mall)/.test(text);
    if (cf === 'family') return item.bucket !== 'essential';
    return true;
  });
}

async function exploreDestination({ query, lat, lng, state = '', country = '', countryCode = '', startDate = '', endDate = '', days = 4, categoryFilter = 'all', travellerProfile = null, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const input = (lat != null && lng != null)
    ? { name: query || 'Selected destination', state, country, countryCode, lat: Number(lat), lng: Number(lng) }
    : query;

  let location = await resolveLocation(input, { lang: code });
  if (!location) {
    return { found: false, reason: pt(code, 'explore.notFound', { destination: String(query || '') }) };
  }
  if (!location.state && query) {
    const meta = await resolveLocation(query, { lang: code }).catch(() => null);
    if (meta?.state) {
      location = {
        ...location,
        state: meta.state,
        country: location.country || meta.country || 'India',
        countryCode: location.countryCode || meta.countryCode || 'IN',
        slug: location.slug || meta.slug || '',
      };
    }
  }

  const rx = new RegExp(escapeRegex(location.name), 'i');
  const normState = String(location.state || '').replace(/[®*]/g, '').replace(/\d+$/g, '').replace(/\band\b/gi, '&').replace(/\s+/g, ' ').trim().toLowerCase();
  const stateVariants = [...new Set([
    String(location.state || '').trim().toLowerCase(),
    normState,
    normState.replace(/&/g, 'and'),
  ].filter(Boolean))];
  const [info, weather, fx, holidays, matchingPackages, stateStat, seasonDetails] = await Promise.all([
    fetchDestinationInfo(location, { lang: code, startDate }),
    getDestinationWeather(location, { startDate, endDate, lang: code }),
    getCurrencyRates('INR'),
    getPublicHolidays({ countryCode: location.countryCode || 'IN', startDate, endDate }),
    listCards({ $or: [{ destination: rx }, { region: rx }] }, { limit: 6 }).catch(() => []),
    (mongoose.connection.readyState === 1 && stateVariants.length)
      ? catalogCache.wrap(
        `explore:stateStat:${stateVariants.join('|')}`,
        () => TourismStatistic.findOne({ scope: 'state_ut', year: '2025', normalizedState: { $in: stateVariants } }).lean().catch(() => null),
        { ttlMs: 180_000 },
      )
      : Promise.resolve(null),
    getDestinationSeasonAdvice({ destination: location, days, lang: code }),
  ]);

  const profile = detectDestinationProfile(location, info, code);
  if (seasonDetails) {
    profile.seasonDetails = seasonDetails;
    profile.bestSeason = `${seasonDetails.seasonLabel} · ${seasonDetails.monthsLabel} (${seasonDetails.windowDatesLabel})`;
  }
  const rawAttractions = filterItemsByCategory(info.attractions || [], categoryFilter);
  const allAttractions = rawAttractions.map((a) => ({
    ...a,
    eligibility: evaluateActivityEligibility(a, travellerProfile),
  }));
  const scoredStays = (info.stays || [])
    .map((s) => {
      const suit = evaluateStaySuitability(s, travellerProfile);
      return {
        ...s,
        suitableForGroup: suit.suitable !== false,
        suitabilityScore: suit.scoreBoost,
        suitabilityBadge: suit.badge,
        suitabilityNote: suit.note,
      };
    })
    .sort((a, b) => (b.suitabilityScore || 0) - (a.suitabilityScore || 0));

  const tips = [
    ...(profile.terrainTags.includes('mountain')
      ? [pt(code, 'explore.tips.mountain1'), pt(code, 'explore.tips.mountain2')]
      : profile.terrainTags.includes('coastal')
        ? [pt(code, 'explore.tips.coastal1'), pt(code, 'explore.tips.coastal2')]
        : [pt(code, 'explore.tips.general1'), pt(code, 'explore.tips.general2')]),
    ...(profile.terrainTags.includes('spiritual') || profile.terrainTags.includes('heritage')
      ? [pt(code, 'explore.tips.spiritual')]
      : []),
  ];

  const maxRain = Math.max(0, ...(weather?.forecast || []).map((f) => Number(f.rainChancePct) || 0));
  if (maxRain >= 45) {
    tips.push(pt(code, 'explore.tips.rainWarning', { pct: maxRain }));
  }
  if (holidays?.upcoming?.length) {
    tips.push(pt(code, 'explore.tips.holidayNotice', {
      names: holidays.upcoming.slice(0, 2).map((h) => h.localName || h.name).join(', '),
    }));
  }

  return {
    found: true,
    location,
    profile,
    travellerAccommodation: travellerProfile ? {
      summaryLabel: travellerProfile.summaryLabel,
      ...travellerProfile.accommodation,
    } : null,
    overview: info.overview || pt(code, 'explore.overviewFallback', { name: location.name }),
    shortDescription: info.shortDescription,
    imageUrl: info.imageUrl,
    imageMeta: info.imageMeta || null,
    gallery: info.gallery || [],
    wikipediaUrl: info.wikipediaUrl,
    highlights: info.highlights,
    experiences: info.experiences,
    nearby: info.nearby,
    attractions: allAttractions,
    stays: scoredStays,
    restaurants: info.restaurants || [],
    shopping: info.shopping || [],
    essentials: info.essentials || [],
    weather,
    currency: {
      base: 'INR',
      available: fx.available,
      date: fx.date || '',
      rates: fx.available ? {
        USD: fx.rates.USD,
        EUR: fx.rates.EUR,
        GBP: fx.rates.GBP,
        AED: fx.rates.AED,
        THB: fx.rates.THB,
        SGD: fx.rates.SGD,
      } : null,
      source: fx.source || 'unavailable',
      dataStatus: fx.dataStatus || 'unavailable',
    },
    holidays,
    tips,
    communityPackages: matchingPackages.slice(0, 6).map((r) => r.card),
    officialStateTourism: stateStat
      ? {
          state: stateStat.state,
          year: stateStat.year,
          domesticVisits: stateStat.domesticVisits,
          foreignVisits: stateStat.foreignVisits,
          source: 'India Tourism Statistics 2026 (Ministry of Tourism, Govt. of India)',
          disclaimer: stateStat.disclaimer,
        }
      : null,
    attribution: [...(info.attribution || []), ...(weather?.attribution?.license ? [`Weather © ${weather.attribution.provider} (${weather.attribution.license})`] : [])],
    dataStatuses: {
      geocoding: location.dataStatus,
      attractions: info.poiDataStatus,
      attractionsProvider: info.poiProvider,
      sourcesUsed: info.sourcesUsed || [],
      wikipedia: info.wikiDataStatus,
      weather: weather.available ? weather.dataStatus : 'unavailable',
      fetchedAt: info.fetchedAt || weather.fetchedAt || null,
    },
  };
}

module.exports = { exploreDestination, detectDestinationProfile };
