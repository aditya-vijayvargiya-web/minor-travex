/* Deterministic Smart Filter Optimization Engine (zero random values, zero fabricated prices).
   Analyses real published TripPackages, approved Operators, and open future TripDepartures
   across every active filter (budget, dates, destination, origin city, duration, category/mood,
   travellers/seats, availability, sort) and returns actionable optimization options with exact
   original vs optimized price comparisons and 1-click apply patches. */

const { loadCatalogRowsLight, isBookableAt } = require('../trips');
const { wrapCached } = require('../cache');
const { FIXED_SPECIAL_DATES_IN } = require('../planner/datePricing');
const {
  addDaysIso,
  isValidIsoDate,
  isWeekendDayIso,
  toIstDateKey,
  todayIsoInTz,
} = require('../../utils/dateValidation');
const { MOODS, DURATIONS, BUDGETS } = require('../discovery/prefs');

const SOON_MS = 72 * 60 * 60 * 1000;
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const lc = (v) => String(v || '').trim().toLowerCase();

function formatMonthLabel(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${MONTH_SHORT[m - 1]} ${y}`;
}

function getHolidayOnRange(startKey, endKey) {
  if (!isValidIsoDate(startKey)) return '';
  const safeEnd = isValidIsoDate(endKey) && endKey >= startKey ? endKey : startKey;
  let cur = startKey;
  for (let i = 0; i < 31 && cur <= safeEnd; i += 1) {
    const mmdd = cur.slice(5, 10);
    if (Object.hasOwn(FIXED_SPECIAL_DATES_IN, mmdd)) return FIXED_SPECIAL_DATES_IN[mmdd];
    cur = addDaysIso(cur, 1);
  }
  return '';
}

function medianOf(nums = []) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function summarizeOpenDeparture(row, dep, travellers, now) {
  const { card, pkg } = row;
  const startKey = toIstDateKey(dep.startDate);
  const endKey = toIstDateKey(dep.endDate);
  const isWeekendStart = startKey ? isWeekendDayIso(startKey) : false;
  const deadlineMs = dep.bookingDeadline ? new Date(dep.bookingDeadline).getTime() : new Date(dep.startDate).getTime();
  const isClosingSoon = Number.isFinite(deadlineMs) && deadlineMs >= now.getTime() && (deadlineMs - now.getTime()) <= SOON_MS;
  const price = Math.round(Number(dep.price) * 100) / 100;
  const totalGroupPrice = Math.round(price * travellers * 100) / 100;
  const seatsAvailable = Number(dep.seatsAvailable) || 0;
  return {
    _id: String(card._id),
    slug: card.slug,
    title: card.title,
    destination: card.destination,
    startLocation: card.startLocation || '',
    durationDays: pkg.durationDays ?? card.durationDays ?? null,
    durationNights: pkg.durationNights ?? card.durationNights ?? null,
    currency: card.currency || 'INR',
    categories: card.categories || [],
    rating: card.rating || { average: null, count: 0 },
    departureId: String(dep._id),
    startDate: dep.startDate,
    endDate: dep.endDate,
    startKey,
    endKey,
    month: startKey ? startKey.slice(0, 7) : '',
    dayType: isWeekendStart ? 'weekend' : 'weekday',
    isWeekendStart,
    holidayName: getHolidayOnRange(startKey, endKey),
    isClosingSoon,
    lowSeats: seatsAvailable > 0 && seatsAvailable <= 4,
    seatsAvailable,
    totalCapacity: Number(dep.totalCapacity) || seatsAvailable,
    price,
    totalGroupPrice,
    detailUrl: `/trips/${card.slug}`,
    bookUrl: `/trips/${card.slug}/book?departure=${dep._id}&seats=${travellers}`,
  };
}

function matchesText(row, q) {
  if (!q) return true;
  const rx = lc(q);
  const { pkg, card } = row;
  const hay = [
    pkg.title, pkg.destination, pkg.region, pkg.country, pkg.summary,
    ...(pkg.highlights || []), ...(pkg.activities || []),
    ...(card.places?.destinations || []).map((p) => p.name),
  ].map(lc).join(' ');
  return hay.includes(rx);
}

function matchesDestination(row, { destination, place }) {
  if (!destination && !place) return true;
  const { pkg, card } = row;
  let ok = true;
  if (destination) {
    const target = lc(destination);
    ok = [pkg.destination, pkg.region, pkg.country].some((v) => lc(v).includes(target));
  }
  if (ok && place) {
    const slugs = String(place).split(',').map((s) => lc(s)).filter(Boolean);
    ok = [...(card.places?.destinations || []), ...(card.places?.departureCities || [])]
      .some((p) => slugs.includes(lc(p.slug)));
  }
  return ok;
}

function matchesCity(row, { city, departureCity }) {
  if (!city && !departureCity) return true;
  const { pkg, card } = row;
  if (departureCity) {
    if (typeof departureCity === 'object') {
      if (departureCity.slug && (card.places?.departureCities || []).some((p) => lc(p.slug) === lc(departureCity.slug))) {
        return true;
      }
      const name = lc(departureCity.name || departureCity.text);
      if (name && lc(pkg.startLocation).split(/[,&/]| and /).some((s) => s.trim() === name)) return true;
      if (name && lc(pkg.startLocation).includes(name)) return true;
      return false;
    }
    const slugs = String(departureCity).split(',').map((s) => lc(s)).filter(Boolean);
    if ((card.places?.departureCities || []).some((p) => slugs.includes(lc(p.slug)))) return true;
    return false;
  }
  if (city) {
    return lc(pkg.startLocation).includes(lc(city));
  }
  return true;
}

function matchesLandscape(row, landscape) {
  if (!landscape) return true;
  const slugs = String(landscape).split(',').map((s) => lc(s)).filter(Boolean);
  return (row.card.landscapes || []).some((l) => slugs.includes(lc(l)));
}

function matchesCategoryOrMood(row, { category, moods, interests }) {
  const { card, pkg } = row;
  if (category) {
    const wanted = String(category).split(',').map((s) => lc(s)).filter(Boolean);
    if (!(card.categories || []).some((c) => wanted.includes(lc(c)))) return false;
  }
  if (Array.isArray(moods) && moods.length > 0) {
    const hay = lc([
      pkg.title, pkg.summary, pkg.overview,
      ...(pkg.highlights || []), ...(pkg.activities || []), ...(pkg.inclusions || []),
    ].join(' '));
    const hitAny = moods.some((m) => {
      const def = MOODS[m];
      if (!def) return false;
      if ((card.categories || []).some((c) => def.categories.includes(c))) return true;
      if ((card.landscapes || []).some((l) => def.landscapes.includes(l))) return true;
      return def.words.some((w) => hay.includes(w));
    });
    if (!hitAny) return false;
  }
  if (Array.isArray(interests) && interests.length > 0) {
    const hay = lc([
      pkg.title, pkg.summary, pkg.overview,
      ...(pkg.highlights || []), ...(pkg.activities || []), ...(pkg.inclusions || []),
    ].join(' '));
    const hitAny = interests.some((intStr) => hay.includes(lc(intStr)));
    if (!hitAny) return false;
  }
  return true;
}

function matchesDuration(row, { minDays, maxDays }) {
  const d = row.pkg.durationDays;
  if (minDays == null && maxDays == null) return true;
  if (d == null) return false;
  if (minDays != null && d < minDays) return false;
  if (maxDays != null && d > maxDays) return false;
  return true;
}

function matchesDateWindow(dep, { fromKey, toKey, returnKey }) {
  const startKey = toIstDateKey(dep.startDate);
  const endKey = toIstDateKey(dep.endDate);
  if (fromKey && startKey < fromKey) return false;
  if (toKey && startKey > toKey) return false;
  if (returnKey && endKey > returnKey) return false;
  return true;
}

function matchesPrice(dep, { minPrice, maxPrice }) {
  const p = Number(dep.price);
  if (!Number.isFinite(p) || p < 0) return false;
  if (minPrice != null && p < minPrice) return false;
  if (maxPrice != null && p > maxPrice) return false;
  return true;
}

function compareBestValue(a, b) {
  return (
    a.price - b.price
    || Number(a.isWeekendStart) - Number(b.isWeekendStart)
    || new Date(a.startDate) - new Date(b.startDate)
    || b.seatsAvailable - a.seatsAvailable
  );
}

function buildMonthlyTrends(items = []) {
  const byMonth = new Map();
  for (const item of items) {
    if (!item.month) continue;
    let bucket = byMonth.get(item.month);
    if (!bucket) {
      bucket = { month: item.month, label: formatMonthLabel(item.month), prices: [], tripIds: new Set(), count: 0 };
      byMonth.set(item.month, bucket);
    }
    bucket.prices.push(item.price);
    bucket.tripIds.add(item._id);
    bucket.count += 1;
  }
  const list = [...byMonth.values()]
    .map((b) => ({
      month: b.month,
      label: b.label,
      minPrice: Math.min(...b.prices),
      avgPrice: Math.round(b.prices.reduce((s, v) => s + v, 0) / b.prices.length),
      departureCount: b.count,
      tripCount: b.tripIds.size,
      isCheapest: false,
    }))
    .sort((a, b) => a.month.localeCompare(b.month));

  if (list.length > 0) {
    const minAcross = Math.min(...list.map((m) => m.minPrice));
    const best = list.find((m) => m.minPrice === minAcross);
    if (best) best.isCheapest = true;
  }
  return list;
}

function buildOptionBadges(item, { originalPrice, cheapestPrice, isCheapestDate, matchType }) {
  const badges = [];
  if (cheapestPrice != null && item.price === cheapestPrice) badges.push('Lowest Price');
  if (originalPrice != null && item.price < originalPrice) {
    badges.push(`Save ₹${Math.round(originalPrice - item.price).toLocaleString('en-IN')}`);
  }
  if (!item.isWeekendStart) badges.push('Weekday');
  if (isCheapestDate) badges.push('Best Date');
  if (item.isClosingSoon) badges.push('Closing Soon');
  if (matchType === 'available_alternative') badges.push('Available Alternative');
  else if (matchType === 'cheaper_alternative') badges.push('Better Value');
  return badges.slice(0, 4);
}

function pickUniqueByPackage(sortedItems = [], excludePkgId = '', limit = 3) {
  const seen = new Set(excludePkgId ? [excludePkgId] : []);
  const out = [];
  for (const item of sortedItems) {
    if (seen.has(item._id)) continue;
    seen.add(item._id);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

async function optimizeFilterResults({
  mode = 'catalog',
  filters = {},
  rows = null,
  now = new Date(),
} = {}) {
  const catalogRows = Array.isArray(rows)
    ? rows
    : await wrapCached('trips:opt_snapshot', {
      ttlSec: Math.max(15, Number(process.env.CACHE_TTL_OPT_SNAPSHOT_SEC) || 60),
      fetcher: () => loadCatalogRowsLight({}),
    });
  const todayIso = todayIsoInTz('Asia/Kolkata', now);
  const travellers = Math.max(1, Math.min(20, Number(filters.travellers) || 1));

  const minPrice = filters.minPrice != null && Number.isFinite(Number(filters.minPrice)) && Number(filters.minPrice) >= 0
    ? Number(filters.minPrice)
    : null;
  const maxPrice = filters.maxPrice != null && Number.isFinite(Number(filters.maxPrice)) && Number(filters.maxPrice) >= 0
    ? Number(filters.maxPrice)
    : null;
  const minDays = filters.minDays != null && Number.isFinite(Number(filters.minDays)) && Number(filters.minDays) >= 1
    ? Number(filters.minDays)
    : null;
  const maxDays = filters.maxDays != null && Number.isFinite(Number(filters.maxDays)) && Number(filters.maxDays) >= 1
    ? Number(filters.maxDays)
    : null;

  const fromKey = isValidIsoDate(String(filters.from || '').trim()) ? String(filters.from).trim() : '';
  const toKey = isValidIsoDate(String(filters.to || '').trim()) ? String(filters.to).trim() : '';
  const returnKey = isValidIsoDate(String(filters.returnDate || '').trim()) ? String(filters.returnDate).trim() : '';
  const hasDateFilter = Boolean(fromKey || toKey || returnKey);

  const qText = String(filters.q || '').trim();
  const destination = String(filters.destination || '').trim();
  const place = String(filters.place || '').trim();
  const city = String(filters.city || '').trim();
  const departureCity = filters.departureCity || null;
  const landscape = String(filters.landscape || '').trim();
  const category = String(filters.category || '').trim();
  const moods = Array.isArray(filters.moods) ? filters.moods : [];
  const interests = Array.isArray(filters.interests) ? filters.interests : [];
  const sort = String(filters.sort || 'departure');
  const availableOnly = Boolean(filters.availableOnly);

  const activeFilterCount = [
    qText, destination, place, city, departureCity, landscape, category,
    moods.length > 0, interests.length > 0,
    minPrice != null, maxPrice != null, minDays != null, maxDays != null,
    fromKey, toKey, returnKey, travellers > 1, availableOnly,
  ].filter(Boolean).length;

  // Classify every real published package and its live bookable departures
  const annotated = catalogRows.map((row) => {
    const okQ = matchesText(row, qText);
    const okDest = matchesDestination(row, { destination, place });
    const okCity = matchesCity(row, { city, departureCity });
    const okLand = matchesLandscape(row, landscape);
    const okCat = matchesCategoryOrMood(row, { category, moods, interests });
    const okDur = matchesDuration(row, { minDays, maxDays });

    const allOpenAnySeats = (row.deps || []).filter((d) => isBookableAt(d, now) && new Date(d.startDate) >= now && Number.isFinite(Number(d.price)) && Number(d.price) >= 0);
    const openFitSeats = allOpenAnySeats.filter((d) => Number(d.seatsAvailable) >= travellers);
    const openInDates = openFitSeats.filter((d) => matchesDateWindow(d, { fromKey, toKey, returnKey }));
    const openInPrice = openFitSeats.filter((d) => matchesPrice(d, { minPrice, maxPrice }));
    const openExact = openInDates.filter((d) => matchesPrice(d, { minPrice, maxPrice }));

    return {
      row,
      okQ,
      okDest,
      okCity,
      okLand,
      okCat,
      okDur,
      okNonDep: okQ && okDest && okCity && okLand && okCat && okDur,
      allOpenAnySeats,
      openFitSeats,
      openInDates,
      openInPrice,
      openExact,
    };
  });

  const nonDepMatched = annotated.filter((a) => a.okNonDep);
  const allOpenCatalogItems = annotated
    .flatMap((a) => a.openFitSeats.map((d) => summarizeOpenDeparture(a.row, d, travellers, now)))
    .sort(compareBestValue);

  const scopeOpenItems = nonDepMatched
    .flatMap((a) => a.openFitSeats.map((d) => summarizeOpenDeparture(a.row, d, travellers, now)))
    .sort(compareBestValue);

  const scopeInDatesItems = nonDepMatched
    .flatMap((a) => a.openInDates.map((d) => summarizeOpenDeparture(a.row, d, travellers, now)))
    .sort(compareBestValue);

  const scopeExactItems = nonDepMatched
    .flatMap((a) => a.openExact.map((d) => summarizeOpenDeparture(a.row, d, travellers, now)))
    .sort(compareBestValue);

  // Use scope items when destination/category/city/duration yields real inventory, else fall back cleanly to full catalog for alternatives.
  const comparisonPool = scopeOpenItems.length > 0 ? scopeOpenItems : allOpenCatalogItems;
  const usingCatalogFallback = scopeOpenItems.length === 0 && allOpenCatalogItems.length > 0;

  const exactPkgIds = new Set(scopeExactItems.map((i) => i._id));
  const blockedBy = {
    destination: annotated.filter((a) => (!a.okDest || !a.okQ) && a.okCity && a.okLand && a.okCat && a.okDur && a.openExact.length > 0).length,
    city: annotated.filter((a) => a.okQ && a.okDest && a.okLand && a.okCat && a.okDur && !a.okCity && a.openExact.length > 0).length,
    category: annotated.filter((a) => a.okQ && a.okDest && a.okCity && a.okLand && a.okDur && !a.okCat && a.openExact.length > 0).length,
    duration: annotated.filter((a) => a.okQ && a.okDest && a.okCity && a.okLand && a.okCat && !a.okDur && a.openExact.length > 0).length,
    budget: (minPrice != null || maxPrice != null)
      ? nonDepMatched.filter((a) => a.openExact.length === 0 && a.openInDates.length > 0).length
      : 0,
    dates: hasDateFilter
      ? nonDepMatched.filter((a) => a.openExact.length === 0 && a.openInPrice.length > 0).length
      : 0,
    seats: travellers > 1
      ? nonDepMatched.filter((a) => a.openExact.length === 0 && a.allOpenAnySeats.some((d) => matchesDateWindow(d, { fromKey, toKey, returnKey }) && matchesPrice(d, { minPrice, maxPrice }))).length
      : 0,
  };

  // Price statistics across active non-date scope so budget optimization detects cheaper dates too
  const pricePool = comparisonPool;
  const poolPrices = pricePool.map((i) => i.price);
  const minAvailablePrice = poolPrices.length ? Math.min(...poolPrices) : null;
  const maxAvailablePrice = poolPrices.length ? Math.max(...poolPrices) : null;
  const medianAvailablePrice = medianOf(poolPrices);
  const avgAvailablePrice = poolPrices.length
    ? Math.round(poolPrices.reduce((s, p) => s + p, 0) / poolPrices.length)
    : null;
  const cheapestScopeDep = pricePool[0] || null;

  // Determine the Best Optimized Option & Original Baseline
  let pickedBestRaw = null;
  let matchType = 'exact';
  if (scopeExactItems.length > 0) {
    pickedBestRaw = scopeExactItems[0];
    matchType = 'exact';
  } else if (scopeInDatesItems.length > 0) {
    pickedBestRaw = scopeInDatesItems[0];
    matchType = 'cheaper_alternative';
  } else if (comparisonPool.length > 0) {
    pickedBestRaw = comparisonPool[0];
    matchType = 'available_alternative';
  }

  // Earliest match in current exact set (for realistic "original vs optimized" comparison!)
  const earliestExact = scopeExactItems.length > 0
    ? [...scopeExactItems].sort((a, b) => new Date(a.startDate) - new Date(b.startDate) || a.price - b.price)[0]
    : null;
  const earliestPool = comparisonPool.length > 0
    ? [...comparisonPool].sort((a, b) => new Date(a.startDate) - new Date(b.startDate) || a.price - b.price)[0]
    : null;

  let originalPrice = null;
  let originalLabel = '';
  if (maxPrice != null && pickedBestRaw && pickedBestRaw.price < maxPrice) {
    originalPrice = maxPrice;
    originalLabel = 'Your max budget';
  } else if (earliestExact && pickedBestRaw && earliestExact.price > pickedBestRaw.price) {
    originalPrice = earliestExact.price;
    originalLabel = 'Earliest match';
  } else if (scopeExactItems.length > 1 && medianAvailablePrice != null && pickedBestRaw && medianAvailablePrice > pickedBestRaw.price) {
    originalPrice = medianAvailablePrice;
    originalLabel = 'Typical option';
  } else if (maxPrice != null) {
    originalPrice = maxPrice;
    originalLabel = 'Your max budget';
  } else if (earliestPool && pickedBestRaw) {
    originalPrice = earliestPool.price;
    originalLabel = earliestPool.departureId === pickedBestRaw.departureId ? 'Lowest live fare' : 'Earliest available';
  }

  const optimizedPrice = pickedBestRaw ? pickedBestRaw.price : null;
  const savingsInr = (originalPrice != null && optimizedPrice != null && originalPrice > optimizedPrice)
    ? Math.round(originalPrice - optimizedPrice)
    : 0;
  const savingsPercent = (originalPrice != null && originalPrice > 0 && savingsInr > 0)
    ? Math.round((savingsInr / originalPrice) * 100)
    : 0;

  // Smart Date Optimization (strictly real open future departures fitting seats!)
  const datePool = scopeOpenItems.length > 0 ? scopeOpenItems : comparisonPool;
  const monthlyTrends = buildMonthlyTrends(datePool);
  const cheapestMonth = monthlyTrends.find((m) => m.isCheapest) || null;
  const bestDeparture = datePool[0] || null;
  const earliestDeparture = datePool.length > 0
    ? [...datePool].sort((a, b) => new Date(a.startDate) - new Date(b.startDate) || a.price - b.price)[0]
    : null;
  const selectedWindowMinPrice = hasDateFilter && scopeInDatesItems.length > 0 ? scopeInDatesItems[0].price : null;
  const outsideWindowPool = hasDateFilter
    ? datePool.filter((i) => !matchesDateWindow(i, { fromKey, toKey, returnKey }))
    : [];
  const cheaperDateAlternative = (() => {
    if (hasDateFilter) {
      if (!outsideWindowPool.length) return null;
      const cand = outsideWindowPool[0];
      if (selectedWindowMinPrice == null || cand.price < selectedWindowMinPrice) return cand;
      return null;
    }
    if (bestDeparture && earliestDeparture && bestDeparture.departureId !== earliestDeparture.departureId && bestDeparture.price < earliestDeparture.price) {
      return bestDeparture;
    }
    // Prefer a cheaper weekday option if earliest departure starts on a weekend
    if (bestDeparture && !bestDeparture.isWeekendStart && earliestDeparture?.isWeekendStart && bestDeparture.price <= earliestDeparture.price) {
      return bestDeparture;
    }
    return null;
  })();

  const dateBaselinePrice = hasDateFilter
    ? (selectedWindowMinPrice ?? earliestDeparture?.price ?? null)
    : (earliestDeparture?.price ?? null);
  const dateSavingsInr = (cheaperDateAlternative && dateBaselinePrice != null && dateBaselinePrice > cheaperDateAlternative.price)
    ? Math.round(dateBaselinePrice - cheaperDateAlternative.price)
    : 0;
  const weekendCount = datePool.filter((i) => i.isWeekendStart).length;
  const weekdayCount = datePool.filter((i) => !i.isWeekendStart).length;

  const dateApplyPatch = (() => {
    const target = cheaperDateAlternative || (hasDateFilter && scopeInDatesItems.length === 0 ? bestDeparture : null);
    if (!target || !target.startKey) return null;
    if (mode === 'discovery') {
      return { dates: { mode: 'range', from: target.startKey, to: target.endKey || target.startKey } };
    }
    return { startDate: target.startKey, returnDate: '', month: '', page: '' };
  })();

  const dateHeadline = (() => {
    if (!datePool.length) return 'No open upcoming departures match your seat count right now.';
    if (hasDateFilter && scopeInDatesItems.length === 0 && bestDeparture) {
      return `No open trips in your selected dates. Next available is ${bestDeparture.startKey} from ₹${bestDeparture.price.toLocaleString('en-IN')}/person.`;
    }
    if (cheaperDateAlternative && dateSavingsInr > 0) {
      return `Shift to ${cheaperDateAlternative.startKey} (${cheaperDateAlternative.dayType}) to save ₹${dateSavingsInr.toLocaleString('en-IN')}/person.`;
    }
    if (cheapestMonth && monthlyTrends.length > 1) {
      return `${cheapestMonth.label} has the lowest live fares (from ₹${cheapestMonth.minPrice.toLocaleString('en-IN')}/person).`;
    }
    return bestDeparture
      ? `Lowest open departure is ${bestDeparture.startKey} (${bestDeparture.dayType}) at ₹${bestDeparture.price.toLocaleString('en-IN')}/person.`
      : 'Dates are already set to the best available option.';
  })();

  // Smart Budget Optimization
  let budgetStatus = 'no_inventory';
  let recommendedBudget = minAvailablePrice;
  let savingsVsBudgetInr = 0;
  let savingsVsBudgetPercent = 0;
  let budgetHeadline = 'No live priced departures available right now.';
  let budgetApplyPatch = null;
  let budgetApplyLabel = '';
  const withinBudgetCount = maxPrice != null
    ? new Set(datePool.filter((i) => i.price <= maxPrice).map((i) => i._id)).size
    : new Set(datePool.map((i) => i._id)).size;

  const cheaperOutsideDates = Boolean(
    hasDateFilter
    && cheapestScopeDep
    && !matchesDateWindow(cheapestScopeDep, { fromKey, toKey, returnKey })
    && (selectedWindowMinPrice == null || cheapestScopeDep.price < selectedWindowMinPrice),
  );
  const budgetDateShiftPatch = cheaperOutsideDates && cheapestScopeDep?.startKey
    ? (mode === 'discovery'
      ? { dates: { mode: 'range', from: cheapestScopeDep.startKey, to: cheapestScopeDep.endKey || cheapestScopeDep.startKey } }
      : { startDate: cheapestScopeDep.startKey, returnDate: '', month: '' })
    : {};

  if (minAvailablePrice != null) {
    if (maxPrice != null) {
      if (maxPrice < minAvailablePrice) {
        budgetStatus = 'budget_too_low';
        recommendedBudget = minAvailablePrice;
        budgetApplyPatch = mode === 'discovery'
          ? { maxPrice: minAvailablePrice, budget: undefined, ...budgetDateShiftPatch }
          : { maxPrice: String(minAvailablePrice), ...budgetDateShiftPatch, page: '' };
        budgetApplyLabel = `Set budget to ₹${minAvailablePrice.toLocaleString('en-IN')}`;
        budgetHeadline = `No open trip fits ₹${maxPrice.toLocaleString('en-IN')}. Lowest real fare is ₹${minAvailablePrice.toLocaleString('en-IN')}/person (+₹${Math.round(minAvailablePrice - maxPrice).toLocaleString('en-IN')})${cheaperOutsideDates ? ` on ${cheapestScopeDep.startKey}` : ''}.`;
      } else if (minAvailablePrice < maxPrice) {
        savingsVsBudgetInr = Math.round(maxPrice - minAvailablePrice);
        savingsVsBudgetPercent = Math.round((savingsVsBudgetInr / maxPrice) * 100);
        budgetStatus = savingsVsBudgetPercent >= 10 ? 'within_budget_optimized' : 'budget_tight';
        recommendedBudget = minAvailablePrice;
        budgetApplyPatch = mode === 'discovery'
          ? { maxPrice: minAvailablePrice, budget: undefined, affordable: true, ...budgetDateShiftPatch }
          : { maxPrice: String(minAvailablePrice), sort: 'price_asc', ...budgetDateShiftPatch, page: '' };
        budgetApplyLabel = `Optimize cap to ₹${minAvailablePrice.toLocaleString('en-IN')}`;
        budgetHeadline = `You can stay under ₹${minAvailablePrice.toLocaleString('en-IN')}/person — ₹${savingsVsBudgetInr.toLocaleString('en-IN')} below your ₹${maxPrice.toLocaleString('en-IN')} cap${cheaperOutsideDates ? ` (on ${cheapestScopeDep.startKey})` : ''}.`;
      } else {
        budgetStatus = 'budget_tight';
        recommendedBudget = minAvailablePrice;
        budgetHeadline = `Your ₹${maxPrice.toLocaleString('en-IN')} budget matches the lowest available live fare exactly.`;
      }
    } else {
      budgetStatus = 'flexible_best_value';
      recommendedBudget = minAvailablePrice;
      const compareRef = avgAvailablePrice ?? maxAvailablePrice;
      if (compareRef && compareRef > minAvailablePrice) {
        savingsVsBudgetInr = Math.round(compareRef - minAvailablePrice);
        savingsVsBudgetPercent = Math.round((savingsVsBudgetInr / compareRef) * 100);
      }
      budgetApplyPatch = mode === 'discovery'
        ? { maxPrice: minAvailablePrice, affordable: true, ...budgetDateShiftPatch }
        : { maxPrice: String(minAvailablePrice), sort: 'price_asc', ...budgetDateShiftPatch, page: '' };
      budgetApplyLabel = `Cap at best price ₹${minAvailablePrice.toLocaleString('en-IN')}`;
      budgetHeadline = `Best real price starts at ₹${minAvailablePrice.toLocaleString('en-IN')}/person (catalog range up to ₹${maxAvailablePrice.toLocaleString('en-IN')}).`;
    }
  }

  // Enrich bestOption + alternatives
  const bestOption = pickedBestRaw ? (() => {
    const reasons = [];
    if (matchType === 'exact') reasons.push('Matches all active filters');
    else if (matchType === 'cheaper_alternative') reasons.push('Cheapest available option for your dates');
    else if (usingCatalogFallback) reasons.push('Best open option across catalogue');
    else reasons.push('Best available open departure');

    if (savingsInr > 0 && originalLabel) {
      reasons.push(`₹${savingsInr.toLocaleString('en-IN')}/person below ${originalLabel.toLowerCase()}`);
    }
    reasons.push(pickedBestRaw.isWeekendStart ? 'Weekend departure' : 'Weekday departure');
    if (pickedBestRaw.holidayName) reasons.push(`Includes ${pickedBestRaw.holidayName}`);
    reasons.push(`${pickedBestRaw.seatsAvailable} seats open`);

    return {
      ...pickedBestRaw,
      originalPrice,
      originalTotalPrice: originalPrice != null ? Math.round(originalPrice * travellers * 100) / 100 : null,
      savingsInr,
      savingsTotalInr: Math.round(savingsInr * travellers * 100) / 100,
      savingsPercent,
      matchType,
      badges: buildOptionBadges(pickedBestRaw, {
        originalPrice,
        cheapestPrice: minAvailablePrice,
        isCheapestDate: Boolean(bestDeparture && pickedBestRaw.departureId === bestDeparture.departureId),
        matchType,
      }),
      reasons: reasons.slice(0, 4),
    };
  })() : null;

  const altSource = scopeExactItems.length > 1
    ? scopeExactItems
    : (scopeInDatesItems.length > 1 ? scopeInDatesItems : comparisonPool);
  const alternatives = pickUniqueByPackage(altSource, bestOption?._id || '', 3).map((item) => {
    const refPrice = originalPrice ?? bestOption?.price ?? item.price;
    const itemSave = refPrice > item.price ? Math.round(refPrice - item.price) : 0;
    const itemSavePct = refPrice > 0 && itemSave > 0 ? Math.round((itemSave / refPrice) * 100) : 0;
    return {
      ...item,
      originalPrice: refPrice,
      originalTotalPrice: Math.round(refPrice * travellers * 100) / 100,
      savingsInr: itemSave,
      savingsTotalInr: Math.round(itemSave * travellers * 100) / 100,
      savingsPercent: itemSavePct,
      matchType: exactPkgIds.has(item._id) ? 'exact' : 'available_alternative',
      badges: buildOptionBadges(item, {
        originalPrice: refPrice,
        cheapestPrice: minAvailablePrice,
        isCheapestDate: Boolean(bestDeparture && item.departureId === bestDeparture.departureId),
        matchType: exactPkgIds.has(item._id) ? 'exact' : 'available_alternative',
      }),
      reasons: [
        `${item.dayType === 'weekday' ? 'Weekday' : 'Weekend'} departure`,
        `${item.seatsAvailable} seats left`,
        item.durationDays ? `${item.durationDays}D` : '',
      ].filter(Boolean),
    };
  });

  // Optimize ALL existing filters into actionable 1-click suggestions
  const suggestions = [];
  const pushSug = (s) => {
    if (!s || !s.title) return;
    suggestions.push({
      ...s,
      savingsInr: Math.max(0, Math.round(s.savingsInr || 0)),
      savingsTotalInr: Math.max(0, Math.round((s.savingsInr || 0) * travellers)),
    });
  };

  // 1. Budget suggestion
  if (budgetStatus === 'budget_too_low' && minAvailablePrice != null) {
    pushSug({
      id: 'opt-budget-raise',
      category: 'budget',
      priority: 100,
      title: `Adjust budget cap to ₹${minAvailablePrice.toLocaleString('en-IN')}/person`,
      reason: `Unlocks ${withinBudgetCount === 0 ? Math.max(1, new Set(pricePool.filter((i) => i.price <= minAvailablePrice).map((i) => i._id)).size) : withinBudgetCount} real open trip(s) closest to your budget.`,
      impactLabel: `+₹${Math.round(minAvailablePrice - maxPrice).toLocaleString('en-IN')}/person`,
      savingsInr: 0,
      resultCount: new Set(pricePool.filter((i) => i.price <= minAvailablePrice).map((i) => i._id)).size,
      applyLabel: budgetApplyLabel,
      applyPatch: budgetApplyPatch,
    });
  } else if (budgetStatus === 'within_budget_optimized' && savingsVsBudgetInr > 0) {
    pushSug({
      id: 'opt-budget-tighten',
      category: 'budget',
      priority: 90,
      title: `Lower budget cap to ₹${recommendedBudget.toLocaleString('en-IN')}/person`,
      reason: `Real open departures already exist well under ₹${maxPrice.toLocaleString('en-IN')}.`,
      impactLabel: `Save ₹${savingsVsBudgetInr.toLocaleString('en-IN')}/person`,
      savingsInr: savingsVsBudgetInr,
      resultCount: new Set(datePool.filter((i) => i.price <= recommendedBudget).map((i) => i._id)).size,
      applyLabel: budgetApplyLabel,
      applyPatch: budgetApplyPatch,
    });
  }

  // 2. Date suggestion (cheaper date OR alternative open date when empty)
  if (dateApplyPatch && (cheaperDateAlternative || (hasDateFilter && scopeInDatesItems.length === 0))) {
    const target = cheaperDateAlternative || bestDeparture;
    const labelSave = dateSavingsInr > 0 ? `Save ₹${dateSavingsInr.toLocaleString('en-IN')}/person` : `${target.seatsAvailable} seats open`;
    pushSug({
      id: 'opt-date-shift',
      category: 'dates',
      priority: scopeInDatesItems.length === 0 ? 95 : 88,
      title: `Try departure on ${target.startKey} (${target.dayType})`,
      reason: dateSavingsInr > 0
        ? `Cheaper open rate at ₹${target.price.toLocaleString('en-IN')}/person (${target.title}).`
        : `Your selected window has no open departures for ${travellers} traveller(s).`,
      impactLabel: labelSave,
      savingsInr: dateSavingsInr,
      resultCount: 1,
      applyLabel: 'Apply date',
      applyPatch: dateApplyPatch,
    });
  } else if (cheapestMonth && monthlyTrends.length > 1 && mode === 'catalog') {
    const curMonth = fromKey ? fromKey.slice(0, 7) : '';
    if (cheapestMonth.month !== curMonth) {
      const mStart = `${cheapestMonth.month}-01`;
      if (mStart >= todayIso || cheapestMonth.departureCount > 0) {
        const refMin = selectedWindowMinPrice ?? earliestDeparture?.price ?? cheapestMonth.minPrice;
        const mSave = Math.max(0, Math.round(refMin - cheapestMonth.minPrice));
        pushSug({
          id: `opt-month-${cheapestMonth.month}`,
          category: 'dates',
          priority: 75,
          title: `Browse cheapest month: ${cheapestMonth.label}`,
          reason: `${cheapestMonth.tripCount} trip(s) starting at ₹${cheapestMonth.minPrice.toLocaleString('en-IN')}/person.`,
          impactLabel: mSave > 0 ? `Save ₹${mSave.toLocaleString('en-IN')}/person` : `${cheapestMonth.departureCount} open dates`,
          savingsInr: mSave,
          resultCount: cheapestMonth.tripCount,
          applyLabel: `View ${cheapestMonth.label}`,
          applyPatch: { month: cheapestMonth.month, startDate: '', returnDate: '', page: '' },
        });
      }
    }
  }

  // 3. Departure city optimization
  if ((city || departureCity) && blockedBy.city > 0) {
    const relaxedCityItems = annotated
      .filter((a) => a.okQ && a.okDest && a.okLand && a.okCat && a.okDur && a.openExact.length > 0)
      .flatMap((a) => a.openExact.map((d) => summarizeOpenDeparture(a.row, d, travellers, now)))
      .sort(compareBestValue);
    const cityMin = relaxedCityItems[0]?.price ?? null;
    const citySave = (optimizedPrice != null && cityMin != null && scopeExactItems.length > 0 && cityMin < optimizedPrice)
      ? Math.round(optimizedPrice - cityMin)
      : 0;
    if (scopeExactItems.length === 0 || citySave > 0) {
      pushSug({
        id: 'opt-city-relax',
        category: 'city',
        priority: scopeExactItems.length === 0 ? 84 : 65,
        title: 'Include all departure cities',
        reason: `Unlocks ${blockedBy.city} matching trip(s) from other pickup cities${cityMin != null ? ` starting at ₹${cityMin.toLocaleString('en-IN')}` : ''}.`,
        impactLabel: citySave > 0 ? `Save ₹${citySave.toLocaleString('en-IN')}/person` : `+${blockedBy.city} trip(s)`,
        savingsInr: citySave,
        resultCount: blockedBy.city,
        applyLabel: 'Any city',
        applyPatch: mode === 'discovery'
          ? { departureCity: undefined }
          : { from: '', city: '', page: '' },
      });
    }
  }

  // 4. Duration optimization
  if ((minDays != null || maxDays != null) && blockedBy.duration > 0) {
    const durRelaxedItems = annotated
      .filter((a) => a.okQ && a.okDest && a.okCity && a.okLand && a.okCat && a.openExact.length > 0)
      .flatMap((a) => a.openExact.map((d) => summarizeOpenDeparture(a.row, d, travellers, now)))
      .sort(compareBestValue);
    const durMin = durRelaxedItems[0]?.price ?? null;
    const durSave = (optimizedPrice != null && durMin != null && scopeExactItems.length > 0 && durMin < optimizedPrice)
      ? Math.round(optimizedPrice - durMin)
      : 0;
    if (scopeExactItems.length === 0 || durSave > 0) {
      pushSug({
        id: 'opt-duration-relax',
        category: 'duration',
        priority: scopeExactItems.length === 0 ? 82 : 62,
        title: 'Widen trip duration filter',
        reason: `${blockedBy.duration} open trip(s) match your other filters with a different length${durMin != null ? ` from ₹${durMin.toLocaleString('en-IN')}` : ''}.`,
        impactLabel: durSave > 0 ? `Save ₹${durSave.toLocaleString('en-IN')}/person` : `+${blockedBy.duration} trip(s)`,
        savingsInr: durSave,
        resultCount: blockedBy.duration,
        applyLabel: 'Any duration',
        applyPatch: mode === 'discovery'
          ? { duration: undefined, days: undefined }
          : { minDays: '', maxDays: '', page: '' },
      });
    }
  }

  // 5. Category / preference optimization
  if ((category || moods.length > 0 || interests.length > 0) && blockedBy.category > 0) {
    const catRelaxedItems = annotated
      .filter((a) => a.okQ && a.okDest && a.okCity && a.okLand && a.okDur && a.openExact.length > 0)
      .flatMap((a) => a.openExact.map((d) => summarizeOpenDeparture(a.row, d, travellers, now)))
      .sort(compareBestValue);
    const catMin = catRelaxedItems[0]?.price ?? null;
    const catSave = (optimizedPrice != null && catMin != null && scopeExactItems.length > 0 && catMin < optimizedPrice)
      ? Math.round(optimizedPrice - catMin)
      : 0;
    if (scopeExactItems.length === 0 || catSave > 0) {
      pushSug({
        id: 'opt-category-relax',
        category: 'category',
        priority: scopeExactItems.length === 0 ? 80 : 58,
        title: 'Expand travel preferences',
        reason: `${blockedBy.category} additional open trip(s) exist in nearby categories${catMin != null ? ` starting at ₹${catMin.toLocaleString('en-IN')}` : ''}.`,
        impactLabel: catSave > 0 ? `Save ₹${catSave.toLocaleString('en-IN')}/person` : `+${blockedBy.category} trip(s)`,
        savingsInr: catSave,
        resultCount: blockedBy.category,
        applyLabel: 'All styles',
        applyPatch: mode === 'discovery'
          ? { moods: [], interests: [] }
          : { category: '', page: '' },
      });
    }
  }

  // 6. Destination alternative when selected destination is empty or has a cheaper match in same category
  if ((destination || place || qText) && blockedBy.destination > 0 && scopeExactItems.length === 0) {
    const destAltItems = annotated
      .filter((a) => (!a.okDest || !a.okQ) && a.okCity && a.okLand && a.okCat && a.okDur && a.openExact.length > 0)
      .flatMap((a) => a.openExact.map((d) => summarizeOpenDeparture(a.row, d, travellers, now)))
      .sort(compareBestValue);
    const topAlt = destAltItems[0];
    if (topAlt) {
      pushSug({
        id: 'opt-dest-alt',
        category: 'destination',
        priority: 78,
        title: `Explore ${topAlt.destination} instead`,
        reason: `${blockedBy.destination} open trip(s) match your other filters from ₹${topAlt.price.toLocaleString('en-IN')}/person.`,
        impactLabel: `${topAlt.seatsAvailable} seats open`,
        savingsInr: 0,
        resultCount: blockedBy.destination,
        applyLabel: 'Clear destination',
        applyPatch: mode === 'discovery'
          ? { destination: undefined }
          : { q: '', destination: '', place: '', page: '' },
      });
    }
  }

  // 7. Travellers / seat availability optimization
  if (travellers > 1 && blockedBy.seats > 0 && scopeExactItems.length === 0) {
    const maxSeats = Math.max(
      0,
      ...nonDepMatched.flatMap((a) => a.allOpenAnySeats.map((d) => Number(d.seatsAvailable) || 0)),
    );
    if (maxSeats >= 1 && maxSeats < travellers) {
      pushSug({
        id: 'opt-seats-split',
        category: 'travellers',
        priority: 85,
        title: `Max ${maxSeats} seat(s) left on one departure`,
        reason: `No single matching departure has ${travellers} open seats. View trips with ${maxSeats} seats or split across dates.`,
        impactLabel: `${maxSeats} seats max`,
        savingsInr: 0,
        resultCount: blockedBy.seats,
        applyLabel: `Filter ${maxSeats} seats`,
        applyPatch: mode === 'discovery'
          ? { travellers: maxSeats, travellerAges: undefined }
          : { travellers: String(maxSeats), ages: '', page: '' },
      });
    }
  }

  // 8. Sort optimization (price_asc) when multiple exact matches exist and user isn't sorting cheapest first
  if (mode === 'catalog' && scopeExactItems.length > 1 && sort !== 'price_asc' && bestOption && earliestExact && earliestExact.price > bestOption.price) {
    pushSug({
      id: 'opt-sort-price',
      category: 'sort',
      priority: 50,
      title: 'Sort lowest price first',
      reason: `Brings ₹${bestOption.price.toLocaleString('en-IN')}/person trips ahead of pricier departures.`,
      impactLabel: `Save ₹${Math.round(earliestExact.price - bestOption.price).toLocaleString('en-IN')}/person`,
      savingsInr: Math.round(earliestExact.price - bestOption.price),
      resultCount: scopeExactItems.length,
      applyLabel: 'Sort cheapest',
      applyPatch: { sort: 'price_asc', page: '' },
    });
  } else if (mode === 'discovery' && scopeExactItems.length > 1 && !filters.affordable && bestOption && earliestExact && earliestExact.price > bestOption.price) {
    pushSug({
      id: 'opt-sort-affordable',
      category: 'sort',
      priority: 50,
      title: 'Prioritize lowest-priced options',
      reason: `Ranks ₹${bestOption.price.toLocaleString('en-IN')}/person options first.`,
      impactLabel: `Save ₹${Math.round(earliestExact.price - bestOption.price).toLocaleString('en-IN')}/person`,
      savingsInr: Math.round(earliestExact.price - bestOption.price),
      resultCount: scopeExactItems.length,
      applyLabel: 'Cheapest first',
      applyPatch: { affordable: true },
    });
  }

  suggestions.sort((a, b) => b.priority - a.priority || b.savingsInr - a.savingsInr);

  const hasOptimization = Boolean(
    bestOption
    || savingsInr > 0
    || dateSavingsInr > 0
    || suggestions.length > 0,
  );

  return {
    mode,
    travellers,
    evaluatedAt: now.toISOString(),
    summary: {
      hasOptimization,
      totalCatalogTrips: catalogRows.length,
      scopeMatches: nonDepMatched.length,
      exactMatches: exactPkgIds.size,
      availableOpenDepartures: datePool.length,
      originalPrice,
      originalTotalPrice: originalPrice != null ? Math.round(originalPrice * travellers * 100) / 100 : null,
      originalLabel,
      optimizedPrice,
      optimizedTotalPrice: optimizedPrice != null ? Math.round(optimizedPrice * travellers * 100) / 100 : null,
      savingsInr,
      savingsTotalInr: Math.round(savingsInr * travellers * 100) / 100,
      savingsPercent,
      originalBudget: maxPrice,
      recommendedBudget,
      budgetStatus,
      isDateOptimized: Boolean(cheaperDateAlternative && dateSavingsInr > 0) || (hasDateFilter && scopeInDatesItems.length === 0 && Boolean(bestDeparture)),
      isBudgetOptimized: budgetStatus === 'within_budget_optimized' || budgetStatus === 'budget_too_low' || (budgetStatus === 'flexible_best_value' && savingsVsBudgetInr > 0),
    },
    bestOption,
    budgetOptimization: {
      originalBudget: maxPrice,
      recommendedBudget,
      minAvailablePrice,
      maxAvailablePrice,
      medianAvailablePrice,
      avgAvailablePrice,
      savingsVsBudgetInr,
      savingsVsBudgetTotalInr: Math.round(savingsVsBudgetInr * travellers * 100) / 100,
      savingsVsBudgetPercent,
      withinBudgetCount,
      status: budgetStatus,
      headline: budgetHeadline,
      applyPatch: budgetApplyPatch,
      applyLabel: budgetApplyLabel,
    },
    dateOptimization: {
      hasDateFilter,
      selectedFrom: fromKey,
      selectedTo: toKey,
      selectedReturnDate: returnKey,
      selectedMinPrice: selectedWindowMinPrice,
      bestDeparture,
      earliestDeparture,
      cheaperDateAlternative,
      dateSavingsInr,
      dateSavingsTotalInr: Math.round(dateSavingsInr * travellers * 100) / 100,
      weekendCount,
      weekdayCount,
      cheapestMonth,
      monthlyTrends: monthlyTrends.slice(0, 6),
      headline: dateHeadline,
      applyPatch: dateApplyPatch,
      applyLabel: dateApplyPatch ? (cheaperDateAlternative ? 'Apply cheaper date' : 'Apply available date') : '',
    },
    alternatives,
    suggestions: suggestions.slice(0, 6),
    filterHealth: {
      activeFilterCount,
      blockedBy,
    },
  };
}

// Helper for discovery prefs -> filterOptimizer filters shape
function mapDiscoveryPrefsToFilters(prefs = {}, constraints = {}) {
  const maxPrice = constraints.maxPrice ?? (prefs.budget ? BUDGETS[prefs.budget]?.max : null) ?? null;
  const minDays = constraints.minDays ?? (prefs.duration ? DURATIONS[prefs.duration]?.min : null) ?? null;
  const maxDays = constraints.maxDays ?? (prefs.duration ? DURATIONS[prefs.duration]?.max : null) ?? null;
  return {
    destination: prefs.destination?.name || prefs.destination?.text || '',
    place: prefs.destination?.slug || '',
    departureCity: constraints.city || prefs.departureCity || null,
    moods: prefs.moods || [],
    interests: prefs.interests || [],
    maxPrice,
    minDays,
    maxDays,
    travellers: constraints.travellers || prefs.travellers || 1,
    from: constraints.dateWindow?.from || '',
    to: constraints.dateWindow?.to || '',
    affordable: Boolean(prefs.affordable),
  };
}

module.exports = {
  optimizeFilterResults,
  mapDiscoveryPrefsToFilters,
  formatMonthLabel,
};
