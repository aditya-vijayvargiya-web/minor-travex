/* Automated Trip Date, Price & Availability Optimizer (100% deterministic, zero random values).
   Reuses calculateTripBudget and computeDatePricingProfile directly so every suggested alternative
   matches the exact server pricing rules applied on booking/checkout. */

const {
  addDaysIso,
  dayOfWeekIso,
  isValidIsoDate,
  todayIsoInTz,
} = require('../../utils/dateValidation');
const { calculateTripBudget } = require('../planner/budgetService');
const { PRICING_RULES } = require('../planner/datePricing');

function nextDayOfWeekIso(fromIso, targetDow) {
  const dow = dayOfWeekIso(fromIso);
  if (dow === null) return fromIso;
  const delta = (targetDow - dow + 7) % 7;
  return addDaysIso(fromIso, delta === 0 ? 7 : delta);
}

function nextBestSeasonStartIso(todayIso, bestMonths = []) {
  if (!Array.isArray(bestMonths) || !bestMonths.length) return '';
  const validMonths = [...new Set(bestMonths.map(Number).filter((m) => m >= 1 && m <= 12))];
  if (!validMonths.length) return '';
  const startYear = Number(todayIso.slice(0, 4));
  const startMonth = Number(todayIso.slice(5, 7));

  for (let offset = 0; offset <= 12; offset += 1) {
    const absM = (startMonth - 1) + offset;
    const y = startYear + Math.floor(absM / 12);
    const m = (absM % 12) + 1;
    if (!validMonths.includes(m)) continue;
    const firstIso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
    if (firstIso >= todayIso) {
      // Shift to Monday if 1st falls on Fri/Sat to avoid weekend stay surcharge by default
      const dow = dayOfWeekIso(firstIso);
      if (dow === 5) return addDaysIso(firstIso, 3);
      if (dow === 6) return addDaysIso(firstIso, 2);
      return firstIso;
    }
    const plus3 = addDaysIso(todayIso, 3);
    if (Number(plus3.slice(5, 7)) === m && Number(plus3.slice(0, 4)) === y) return plus3;
  }
  return '';
}

function buildCandidateDates({ startDate = '', todayIso = '', bestMonths = [] }) {
  const seen = new Set();
  const candidates = [];
  const push = (iso, tag) => {
    if (!isValidIsoDate(iso) || iso < todayIso || seen.has(iso)) return;
    seen.add(iso);
    candidates.push({ iso, tag });
  };

  if (isValidIsoDate(startDate) && startDate >= todayIso) {
    // Nearby flexible shifts around user's chosen date (strictly future)
    for (const delta of [-7, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 10, 14]) {
      push(addDaysIso(startDate, delta), 'nearby');
    }
    // Nearest Monday after today if different (weekday stay baseline)
    push(nextDayOfWeekIso(todayIso, 1), 'weekday');
  } else {
    push(addDaysIso(todayIso, 1), 'soon');
    push(nextDayOfWeekIso(todayIso, 1), 'weekday');
    push(nextDayOfWeekIso(todayIso, 2), 'weekday');
    push(nextDayOfWeekIso(todayIso, 3), 'weekday');
    push(addDaysIso(nextDayOfWeekIso(todayIso, 1), 7), 'weekday_next_week');
    push(nextDayOfWeekIso(todayIso, 5), 'weekend');
  }

  const seasonStart = nextBestSeasonStartIso(todayIso, bestMonths);
  if (seasonStart) push(seasonStart, 'best_season');

  return candidates;
}

function evaluateDateReasons(currentSummary, candidateSummary, candidateTag) {
  const reasons = [];
  const curPb = currentSummary?.pricingBreakdown || {};
  const candPb = candidateSummary?.pricingBreakdown || {};
  if (curPb.weekendNights > 0 && candPb.weekendNights < curPb.weekendNights) {
    reasons.push(`Avoids ${curPb.weekendNights - candPb.weekendNights} weekend night(s)`);
  }
  if (curPb.holidayNights > 0 && candPb.holidayNights < curPb.holidayNights) {
    reasons.push('Avoids peak holiday surcharge');
  }
  if (candPb.offPeakDiscountInr > (curPb.offPeakDiscountInr || 0)) {
    reasons.push('Captures off-peak seasonal savings');
  }
  if (candPb.seasonalSurchargeInr < (curPb.seasonalSurchargeInr || 0)) {
    reasons.push('Lower seasonal demand');
  }
  if (candidateTag === 'best_season') {
    reasons.push('Fits destination best season');
  }
  if (candPb.weekendNights === 0 && reasons.length === 0) {
    reasons.push('Weekday-only stay rates (no Fri/Sat surcharge)');
  }
  return reasons.slice(0, 3);
}

function optimizeTripPlan({
  routeDistanceKm = 0,
  days = 4,
  travellers = 2,
  travellerProfile = null,
  style = 'balanced',
  accommodationType = 'hotel',
  transportModeData = null,
  selectedAddOns = [],
  totalBudgetLimitInr = null,
  dailyRates,
  startDate = '',
  exploreData = null,
  externalHolidays = [],
  countryCode = 'IN',
  interests = [],
  packagePricing = null,
  budgetSummary = null,
  autoApplied = [],
  dataQualityNotices = [],
  now = new Date(),
  lang = 'en',
} = {}) {
  const todayIso = todayIsoInTz('Asia/Kolkata', now);
  const nDays = Math.max(1, Math.min(30, Number(days) || 4));
  const nTrav = travellerProfile?.total || Math.max(1, Math.min(20, Number(travellers) || 2));
  const bestMonths = Array.isArray(exploreData?.profile?.bestMonths)
    ? exploreData.profile.bestMonths.map(Number).filter((m) => m >= 1 && m <= 12)
    : [];
  const cleanStart = isValidIsoDate(String(startDate || '').trim()) ? String(startDate).trim() : '';

  const currentBudget = budgetSummary || calculateTripBudget({
    routeDistanceKm,
    days: nDays,
    travellers: nTrav,
    travellerProfile,
    style,
    accommodationType,
    transportModeData,
    selectedAddOns,
    totalBudgetLimitInr,
    dailyRates,
    startDate: cleanStart,
    exploreData,
    externalHolidays,
    countryCode,
    interests,
    lang,
  });

  const currentTotal = Number(currentBudget?.totalGroupCostInr);
  const hasCurrentTotal = Number.isFinite(currentTotal) && currentTotal > 0;

  // 1. Smart Date Optimization: evaluate real deterministic future dates using calculateTripBudget
  const candidates = buildCandidateDates({ startDate: cleanStart, todayIso, bestMonths });
  const evaluatedDates = candidates
    .map(({ iso, tag }) => {
      const sim = calculateTripBudget({
        routeDistanceKm,
        days: nDays,
        travellers: nTrav,
        travellerProfile,
        style,
        accommodationType,
        transportModeData,
        selectedAddOns,
        totalBudgetLimitInr,
        dailyRates,
        startDate: iso,
        exploreData,
        externalHolidays,
        countryCode,
        interests,
        lang,
      });
      const total = Number(sim.totalGroupCostInr);
      if (!Number.isFinite(total) || total <= 0) return null;
      const savingsInr = hasCurrentTotal ? Math.max(0, currentTotal - total) : 0;
      const deltaInr = hasCurrentTotal ? total - currentTotal : 0;
      const savingsPercent = (hasCurrentTotal && savingsInr > 0)
        ? Math.round((savingsInr / currentTotal) * 100)
        : 0;
      const reasons = evaluateDateReasons(currentBudget, sim, tag);
      const isBetter = hasCurrentTotal ? total < currentTotal : tag === 'weekday';
      return {
        startDate: iso,
        endDate: sim.datePricing?.endDate || addDaysIso(iso, nDays - 1),
        days: nDays,
        totalGroupCostInr: total,
        perPersonCostInr: sim.perPersonCostInr,
        savingsInr,
        savingsPercent,
        deltaInr,
        weekendNights: sim.pricingBreakdown?.weekendNights || 0,
        holidayNights: sim.pricingBreakdown?.holidayNights || 0,
        seasonLabel: sim.pricingBreakdown?.seasonLabel || '',
        reasons,
        tag,
        isBetter,
        badge: savingsInr > 0 ? `Save ₹${savingsInr.toLocaleString('en-IN')}` : (tag === 'best_season' ? 'Best Season' : 'Weekday Rate'),
      };
    })
    .filter(Boolean);

  evaluatedDates.sort((a, b) => (
    a.totalGroupCostInr - b.totalGroupCostInr
    || a.weekendNights - b.weekendNights
    || a.holidayNights - b.holidayNights
    || a.startDate.localeCompare(b.startDate)
  ));

  // Deduplicate identical-price nearby dates unless distinct reason/season
  const uniqueRankedDates = [];
  const seenSig = new Set();
  for (const opt of evaluatedDates) {
    const sig = `${opt.totalGroupCostInr}:${opt.weekendNights}:${opt.holidayNights}:${opt.seasonLabel}`;
    if (seenSig.has(sig) && opt.tag === 'nearby') continue;
    seenSig.add(sig);
    uniqueRankedDates.push(opt);
    if (uniqueRankedDates.length >= 3) break;
  }

  const bestCandidate = uniqueRankedDates[0] || null;
  const bestDateOption = bestCandidate && (
    !cleanStart
    || bestCandidate.savingsInr > 0
    || (bestCandidate.tag === 'best_season' && bestCandidate.deltaInr <= 0)
  ) ? bestCandidate : null;

  // 2. Dynamic Price Optimization Suggestions (strictly derived from real computed options)
  const priceSuggestions = [];
  if (bestDateOption && bestDateOption.savingsInr > 0) {
    priceSuggestions.push({
      id: `date:${bestDateOption.startDate}`,
      kind: 'date_shift',
      title: `Shift dates to ${bestDateOption.startDate} – ${bestDateOption.endDate}`,
      savingsInr: bestDateOption.savingsInr,
      savingsPercent: bestDateOption.savingsPercent,
      reason: bestDateOption.reasons.join(' · ') || 'Lower date-based stay & demand rates',
      actionLabel: 'Apply dates',
      action: { type: 'apply_date', startDate: bestDateOption.startDate },
    });
  }

  const pkgList = Array.isArray(packagePricing?.packages) ? packagePricing.packages : [];
  const cheapestPkg = pkgList[0] || null;
  if (cheapestPkg && hasCurrentTotal && cheapestPkg.totalGroupPriceInr < currentTotal) {
    const savingsInr = currentTotal - cheapestPkg.totalGroupPriceInr;
    priceSuggestions.push({
      id: `pkg:${cheapestPkg.id}`,
      kind: cheapestPkg.kind === 'organized_package' ? 'verified_package' : 'transport_switch',
      title: cheapestPkg.kind === 'organized_package'
        ? `Switch to verified group departure: ${cheapestPkg.title}`
        : `Switch transport to ${cheapestPkg.transportLabel}`,
      savingsInr,
      savingsPercent: Math.round((savingsInr / currentTotal) * 100),
      reason: cheapestPkg.kind === 'organized_package'
        ? `Verified organizer price with ${cheapestPkg.seatsAvailable} seats left.`
        : 'Lowest-cost eligible option for your route and group.',
      actionLabel: 'Select option',
      action: { type: 'select_package', packageId: cheapestPkg.id, transportMode: cheapestPkg.transportMode || null },
    });
  }

  // Group discount threshold hint (only when 1 traveller away from real 5% group rule!)
  if (nTrav === PRICING_RULES.groupDiscountMinTravellers - 1) {
    priceSuggestions.push({
      id: 'group:threshold',
      kind: 'group_discount',
      title: `Groups of ${PRICING_RULES.groupDiscountMinTravellers}+ unlock a ${Math.round(PRICING_RULES.groupDiscountRate * 100)}% discount`,
      savingsInr: 0,
      savingsPercent: Math.round(PRICING_RULES.groupDiscountRate * 100),
      reason: 'Applies automatically to base stay, activities, and local transport.',
      actionLabel: '',
      action: null,
    });
  }

  // Stay optimization hint when user picks resort/comfort and lower tier exists
  if (accommodationType === 'resort' && style !== 'luxury' && !travellerProfile?.counts?.hasSeniors) {
    const altStay = calculateTripBudget({
      routeDistanceKm,
      days: nDays,
      travellers: nTrav,
      travellerProfile,
      style,
      accommodationType: 'hotel',
      transportModeData,
      selectedAddOns: (selectedAddOns || []).filter((a) => a.category !== 'accommodation'),
      totalBudgetLimitInr,
      dailyRates,
      startDate: cleanStart,
      exploreData,
      externalHolidays,
      countryCode,
      interests,
      lang,
    });
    if (hasCurrentTotal && altStay.totalGroupCostInr < currentTotal) {
      const savingsInr = currentTotal - altStay.totalGroupCostInr;
      priceSuggestions.push({
        id: 'stay:hotel',
        kind: 'accommodation_switch',
        title: 'Switch stay from Resort to Hotel',
        savingsInr,
        savingsPercent: Math.round((savingsInr / currentTotal) * 100),
        reason: 'Retains private rooms at lower nightly rate.',
        actionLabel: 'Use Hotel',
        action: { type: 'set_accommodation', accommodationType: 'hotel' },
      });
    }
  }

  const totalPotentialSavingsInr = priceSuggestions.reduce((max, s) => Math.max(max, s.savingsInr || 0), 0);

  // 3. Availability summary
  const verifiedPackages = pkgList.filter((p) => p.kind === 'organized_package');
  const availabilitySummary = {
    availableOptions: pkgList.length,
    verifiedDepartures: verifiedPackages.length,
    lowestPriceVerified: Boolean(cheapestPkg?.pricingType === 'verified'),
    unavailableOrganizedCount: Number(packagePricing?.unavailableOrganizedCount || 0),
    status: pkgList.length === 0 ? 'unavailable' : (verifiedPackages.length > 0 ? 'verified_available' : 'route_available'),
  };

  return {
    evaluatedAt: now.toISOString(),
    currentStartDate: cleanStart,
    currentEndDate: currentBudget?.datePricing?.endDate || (cleanStart ? addDaysIso(cleanStart, nDays - 1) : ''),
    currentTotalInr: hasCurrentTotal ? currentTotal : null,
    bestDateOption,
    alternativeDateOptions: uniqueRankedDates,
    priceSuggestions,
    totalPotentialSavingsInr,
    availabilitySummary,
    autoAppliedOptimizations: [...new Set([
      ...(cheapestPkg ? [`Auto-selected lowest available option: ${cheapestPkg.title}`] : []),
      ...autoApplied,
    ])],
    dataQualityNotices,
    hasRecommendations: Boolean(bestDateOption || priceSuggestions.length > 0),
  };
}

module.exports = {
  buildCandidateDates,
  optimizeTripPlan,
};
