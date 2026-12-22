/* Dynamic Trip Budget Calculator.
   Computes transportation, accommodation, food, activities, local transport, selected add-ons,
   and miscellaneous/tax buffers across arbitrary group sizes, durations, and styles. */

const { normalizeLanguage } = require('../../utils/locale');
const { pt } = require('./i18n');
const { buildTravellerProfile } = require('./travellerProfile');
const { PRICING_RULES, computeDatePricingProfile } = require('./datePricing');

const round50 = (n) => Math.max(0, Math.round(Number(n) / 50) * 50);
const round50Signed = (n) => Math.round(Number(n) / 50) * 50;

const ACCOMMODATION_RATES = {
  hostel: 950,
  hotel: 3300,
  homestay: 2400,
  resort: 8800,
};

function calculateTripBudget({
  routeDistanceKm = 0,
  days = 3,
  travellers = 2,
  travellerAges = undefined,
  travellerProfile = null,
  style = 'balanced',
  accommodationType = '',
  transportModeData = null,
  selectedAddOns = [],
  totalBudgetLimitInr = null,
  dailyRates = { budgetInr: 1800, standardInr: 4200, premiumInr: 9500 },
  startDate = '',
  exploreData = null,
  externalHolidays = [],
  countryCode = 'IN',
  interests = [],
  lang = 'en',
}) {
  const code = normalizeLanguage(lang);
  const nDays = Math.max(1, Math.min(30, Number(days) || 3));
  const profile = travellerProfile || buildTravellerProfile({ travellers, travellerAges });
  const nTrav = profile.total;
  const nights = Math.max(1, nDays - 1);
  const { roomsNeeded, childExtraBeds, roomEquivalentUnits } = profile.accommodation;

  const styleConfig = {
    budget: { stayPerRoomNight: 1500, foodPerPersonDay: 550, actPerPersonDay: 400, localPerPersonDay: 250 },
    balanced: { stayPerRoomNight: 3300, foodPerPersonDay: 1000, actPerPersonDay: 750, localPerPersonDay: 450 },
    comfort: { stayPerRoomNight: 5800, foodPerPersonDay: 1650, actPerPersonDay: 1100, localPerPersonDay: 700 },
    luxury: { stayPerRoomNight: 11000, foodPerPersonDay: 2800, actPerPersonDay: 1800, localPerPersonDay: 1200 },
  };
  const cfg = styleConfig[style] || styleConfig.balanced;
  const accommKey = String(accommodationType || '').toLowerCase();
  const accommNightRate = ACCOMMODATION_RATES[accommKey] ?? null;
  const effectiveStayPerRoomNight = accommNightRate != null
    ? round50(cfg.stayPerRoomNight * 0.4 + accommNightRate * 0.6)
    : cfg.stayPerRoomNight;

  const dateProfile = computeDatePricingProfile({
    startDate,
    days: nDays,
    nights,
    exploreData,
    externalHolidays,
    countryCode,
  });

  // Intercity round-trip transport estimate (scales dynamically with updated member ages)
  let transportGroup = 0;
  let transportPricingType = 'estimate';
  let transportWeightMode = 'train';
  if (transportModeData && transportModeData.typicalCostPerPerson != null) {
    const modeKey = transportModeData.mode;
    if (modeKey === 'flight' || modeKey === 'train' || modeKey === 'bus') {
      transportWeightMode = modeKey;
      const weightSum = modeKey === 'flight'
        ? profile.weights.flightFactorSum
        : modeKey === 'bus'
          ? profile.weights.busFactorSum
          : profile.weights.trainFactorSum;
      const oneWayGroup = transportModeData.adultTypicalOneWay != null
        ? Number(transportModeData.adultTypicalOneWay) * weightSum
        : (transportModeData.groupTotalTypical != null
          ? Number(transportModeData.groupTotalTypical)
          : transportModeData.typicalCostPerPerson * nTrav);
      transportGroup = round50(oneWayGroup * 2);
    } else {
      transportWeightMode = 'shared';
      const oneWayGroup = transportModeData.groupTotalTypical != null
        ? Number(transportModeData.groupTotalTypical)
        : transportModeData.typicalCostPerPerson * nTrav;
      transportGroup = round50(oneWayGroup * 2);
    }
    transportPricingType = transportModeData.pricingType === 'verified' ? 'verified' : 'estimate';
  } else if (Number(routeDistanceKm) > 15) {
    const estOneWayPerAdult = Math.max(500, round50(Number(routeDistanceKm) * 1.9));
    transportGroup = round50(estOneWayPerAdult * profile.weights.trainFactorSum * 2);
  }

  // Incorporate selected add-ons (rejecting negative/non-finite entries upstream; guarding defensively here)
  const addOnsList = Array.isArray(selectedAddOns) ? selectedAddOns : [];
  const hasStayAddOn = addOnsList.some((a) => a.category === 'accommodation');
  const addOnsTotal = Math.round(addOnsList.reduce((sum, a) => {
    const raw = Number(a?.estimatedTotalInr ?? a?.priceInr);
    return Number.isFinite(raw) && raw > 0 ? sum + raw : sum;
  }, 0));

  const stayWeekdayGroup = hasStayAddOn
    ? 0
    : round50(effectiveStayPerRoomNight * dateProfile.weekdayNights * roomEquivalentUnits);
  const stayWeekendBaseGroup = hasStayAddOn
    ? 0
    : round50(effectiveStayPerRoomNight * dateProfile.weekendNights * roomEquivalentUnits);
  const weekendSurchargeGroup = (!hasStayAddOn && dateProfile.weekendNights > 0)
    ? round50(stayWeekendBaseGroup * PRICING_RULES.weekendStaySurchargeRate)
    : 0;
  const stayWeekendGroup = stayWeekendBaseGroup + weekendSurchargeGroup;
  const stayBaseTotal = stayWeekdayGroup + stayWeekendBaseGroup;
  const stayGroup = stayBaseTotal + weekendSurchargeGroup;

  const foodGroup = round50(cfg.foodPerPersonDay * nDays * profile.weights.foodFactorSum);
  const activitiesGroup = round50(cfg.actPerPersonDay * nDays * profile.weights.activityFactorSum);
  const localWeight = Math.max(0.5, nTrav - profile.counts.infants * 0.65);
  const localTransportGroup = round50(cfg.localPerPersonDay * nDays * localWeight);

  // Date-based seasonal adjustment, holiday/special-date surcharge, interest adjustment, and group discount
  const seasonalBase = stayBaseTotal + foodGroup + activitiesGroup + localTransportGroup;
  const rawSeasonDelta = dateProfile.hasDates ? round50Signed(seasonalBase * dateProfile.seasonDeltaRate) : 0;
  const seasonalSurchargeGroup = rawSeasonDelta > 0 ? rawSeasonDelta : 0;
  const offPeakDiscountGroup = rawSeasonDelta < 0 ? Math.abs(rawSeasonDelta) : 0;

  const holidayNightShare = dateProfile.nights > 0 ? dateProfile.holidayNights / dateProfile.nights : 0;
  const holidaySurchargeGroup = dateProfile.hasDates && dateProfile.holidayNights > 0
    ? round50((stayBaseTotal + activitiesGroup) * holidayNightShare * PRICING_RULES.holidayStaySurchargeRate)
    : 0;

  const interestRate = Array.isArray(interests) && interests.length > 0
    ? Math.min(0.08, interests.length * 0.02)
    : 0;
  const interestAdjustmentGroup = interestRate > 0 ? round50(activitiesGroup * interestRate) : 0;

  const groupDiscountGroup = nTrav >= PRICING_RULES.groupDiscountMinTravellers
    ? round50((stayBaseTotal + activitiesGroup + localTransportGroup) * PRICING_RULES.groupDiscountRate)
    : 0;

  const preAdjustmentSubtotal = transportGroup + stayGroup + foodGroup + activitiesGroup + localTransportGroup + addOnsTotal;
  const netAdjustmentGroup = seasonalSurchargeGroup + holidaySurchargeGroup + interestAdjustmentGroup - offPeakDiscountGroup - groupDiscountGroup;
  const subtotal = Math.max(0, preAdjustmentSubtotal + netAdjustmentGroup);

  const gstTaxesGroup = round50(subtotal * PRICING_RULES.gstRate);
  const serviceBufferGroup = round50(subtotal * PRICING_RULES.serviceBufferRate);
  const taxesAndMisc = gstTaxesGroup + serviceBufferGroup;
  const totalGroupInr = subtotal + taxesAndMisc;
  const perPersonInr = Math.round(totalGroupInr / nTrav);
  const dailyGroupInr = Math.round(totalGroupInr / nDays);
  const dailyPerPersonInr = Math.round(perPersonInr / nDays);

  const limit = totalBudgetLimitInr != null && Number(totalBudgetLimitInr) > 0 ? Math.round(Number(totalBudgetLimitInr)) : null;
  const remainingInr = limit !== null ? limit - totalGroupInr : null;
  const overBudget = remainingInr !== null ? remainingInr < 0 : false;

  const stayDetailLabel = childExtraBeds > 0
    ? `${nights}N · ${roomsNeeded} room${roomsNeeded > 1 ? 's' : ''} + ${childExtraBeds} child bed`
    : `${nights}N · ${roomsNeeded} room${roomsNeeded > 1 ? 's' : ''}`;

  const breakdown = [
    { key: 'transport', label: pt(code, 'budget.breakdown.transport'), amountInr: transportGroup, pricingType: transportPricingType },
    ...(stayWeekdayGroup > 0 ? [{ key: 'accommodationWeekday', label: `${pt(code, 'budget.breakdown.accommodation')} — Weekday (${dateProfile.weekdayNights}N · ${roomsNeeded} room${roomsNeeded > 1 ? 's' : ''}${childExtraBeds > 0 ? ` + ${childExtraBeds} child bed` : ''})`, amountInr: stayWeekdayGroup, pricingType: 'estimate' }] : []),
    ...(stayWeekendGroup > 0 ? [{ key: 'accommodationWeekend', label: `${pt(code, 'budget.breakdown.accommodation')} — Weekend Fri/Sat (${dateProfile.weekendNights}N incl. +${Math.round(PRICING_RULES.weekendStaySurchargeRate * 100)}%)`, amountInr: stayWeekendGroup, pricingType: 'estimate' }] : []),
    ...(stayGroup > 0 && stayWeekdayGroup === 0 && stayWeekendGroup === 0 ? [{ key: 'accommodation', label: `${pt(code, 'budget.breakdown.accommodation')} (${stayDetailLabel})`, amountInr: stayGroup, pricingType: 'estimate' }] : []),
    { key: 'food', label: pt(code, 'budget.breakdown.food'), amountInr: foodGroup, pricingType: 'estimate' },
    { key: 'activities', label: pt(code, 'budget.breakdown.activities'), amountInr: activitiesGroup, pricingType: 'estimate' },
    { key: 'localTransport', label: pt(code, 'budget.breakdown.localTransport'), amountInr: localTransportGroup, pricingType: 'estimate' },
    ...(addOnsTotal > 0 ? [{ key: 'addons', label: `${pt(code, 'budget.breakdown.addons')} (${addOnsList.length})`, amountInr: addOnsTotal, pricingType: addOnsList.some((a) => a.pricingType === 'verified') ? 'mixed' : 'estimate' }] : []),
    ...(seasonalSurchargeGroup > 0 ? [{ key: 'seasonalSurcharge', label: `Seasonal demand adjustment (${dateProfile.seasonLabel})`, amountInr: seasonalSurchargeGroup, pricingType: 'estimate' }] : []),
    ...(holidaySurchargeGroup > 0 ? [{ key: 'holidaySurcharge', label: `Special-date / holiday surcharge (${dateProfile.holidayNights}N)`, amountInr: holidaySurchargeGroup, pricingType: 'estimate' }] : []),
    ...(interestAdjustmentGroup > 0 ? [{ key: 'interestAdjustment', label: 'Curated interest activities uplift', amountInr: interestAdjustmentGroup, pricingType: 'estimate' }] : []),
    ...(offPeakDiscountGroup > 0 ? [{ key: 'offPeakDiscount', label: `Off-peak date savings (${dateProfile.seasonLabel})`, amountInr: -offPeakDiscountGroup, pricingType: 'estimate', isDiscount: true }] : []),
    ...(groupDiscountGroup > 0 ? [{ key: 'groupDiscount', label: `Group discount (${nTrav} travellers, -${Math.round(PRICING_RULES.groupDiscountRate * 100)}%)`, amountInr: -groupDiscountGroup, pricingType: 'estimate', isDiscount: true }] : []),
    { key: 'gstTaxes', label: `Estimated GST (${Math.round(PRICING_RULES.gstRate * 100)}%)`, amountInr: gstTaxesGroup, pricingType: 'estimate' },
    { key: 'serviceBuffer', label: `Service & local fee buffer (${Math.round(PRICING_RULES.serviceBufferRate * 100)}%)`, amountInr: serviceBufferGroup, pricingType: 'estimate' },
  ].map((row) => ({
    ...row,
    percent: totalGroupInr > 0 ? Math.round((Math.abs(row.amountInr) / totalGroupInr) * 100) : 0,
  }));

  const dailyBreakdown = dateProfile.hasDates
    ? dateProfile.dailySchedule.map((dayItem, idx) => {
      const isNightDay = idx < nights;
      const nightRate = (!hasStayAddOn && isNightDay)
        ? Math.round(effectiveStayPerRoomNight * roomEquivalentUnits * (dayItem.isWeekendNight ? (1 + PRICING_RULES.weekendStaySurchargeRate) : 1))
        : 0;
      const dailyActBase = Math.round((foodGroup + activitiesGroup + localTransportGroup) / nDays);
      const seasonAdj = Math.round((nightRate + dailyActBase) * (dayItem.seasonFactor - 1));
      const holidayAdj = (dayItem.isHoliday && isNightDay)
        ? Math.round((effectiveStayPerRoomNight * roomEquivalentUnits + activitiesGroup / nDays) * PRICING_RULES.holidayStaySurchargeRate)
        : 0;
      return {
        ...dayItem,
        stayEstimateInr: nightRate,
        livingEstimateInr: dailyActBase,
        seasonalAdjustmentInr: seasonAdj,
        holidaySurchargeInr: holidayAdj,
        dayTotalInr: Math.max(0, nightRate + dailyActBase + seasonAdj + holidayAdj),
      };
    })
    : [];

  const ageScale = (profile.weights.foodFactorSum + profile.weights.activityFactorSum) / (2 * nTrav);
  const tierFactor = Number((0.45 + 0.55 * ageScale).toFixed(2));
  const tiers = [
    {
      tier: 'budget',
      label: pt(code, 'budget.tiers.budget.label'),
      perPersonTotalInr: Math.round(transportGroup / nTrav) + Math.round(dailyRates.budgetInr * nDays * tierFactor),
      includes: pt(code, 'budget.tiers.budget.inclusions').join(', '),
      inclusions: pt(code, 'budget.tiers.budget.inclusions'),
    },
    {
      tier: 'standard',
      label: pt(code, 'budget.tiers.standard.label'),
      perPersonTotalInr: Math.round(transportGroup / nTrav) + Math.round(dailyRates.standardInr * nDays * tierFactor),
      includes: pt(code, 'budget.tiers.standard.inclusions').join(', '),
      inclusions: pt(code, 'budget.tiers.standard.inclusions'),
    },
    {
      tier: 'premium',
      label: pt(code, 'budget.tiers.premium.label'),
      perPersonTotalInr: Math.round(transportGroup / nTrav) + Math.round(dailyRates.premiumInr * nDays * tierFactor),
      includes: pt(code, 'budget.tiers.premium.inclusions').join(', '),
      inclusions: pt(code, 'budget.tiers.premium.inclusions'),
    },
  ];

  const allocShares = (totalAmount, weightFn) => {
    const rawW = profile.members.map((m) => Math.max(0, Number(weightFn(m)) || 0));
    const sumW = rawW.reduce((s, w) => s + w, 0) || nTrav;
    const parts = rawW.map((w) => Math.round((totalAmount * w) / sumW));
    const diff = totalAmount - parts.reduce((s, p) => s + p, 0);
    if (parts.length && diff !== 0) {
      let maxIdx = 0;
      for (let i = 1; i < rawW.length; i += 1) {
        if (rawW[i] > rawW[maxIdx]) maxIdx = i;
      }
      parts[maxIdx] += diff;
    }
    return parts;
  };

  const tShares = allocShares(transportGroup, (m) => (
    transportWeightMode === 'shared' ? 1 : (m.weights?.[transportWeightMode] ?? 1)
  ));
  const sShares = allocShares(stayGroup, (m) => m.weights?.stay ?? 1);
  const fShares = allocShares(foodGroup, (m) => m.weights?.food ?? 1);
  const aShares = allocShares(activitiesGroup, (m) => m.weights?.activity ?? 1);
  const lShares = allocShares(localTransportGroup, (m) => m.weights?.local ?? 1);
  const addOnShares = allocShares(addOnsTotal, (m) => m.weights?.activity ?? 1);
  const adjShares = allocShares(netAdjustmentGroup, (m) => {
    const idx = m.index - 1;
    return Math.max(0, sShares[idx] + fShares[idx] + aShares[idx] + lShares[idx]);
  });
  const taxShares = allocShares(taxesAndMisc, (m) => {
    const idx = m.index - 1;
    return Math.max(0, tShares[idx] + sShares[idx] + fShares[idx] + aShares[idx] + lShares[idx] + addOnShares[idx] + adjShares[idx]);
  });

  const perMemberBreakdown = profile.members.map((m, idx) => {
    const memberTotal = tShares[idx] + sShares[idx] + fShares[idx] + aShares[idx] + lShares[idx] + addOnShares[idx] + adjShares[idx] + taxShares[idx];
    return {
      index: m.index,
      age: m.age,
      category: m.category,
      label: m.label,
      shortLabel: m.shortLabel,
      beddingType: m.beddingType,
      transportInr: tShares[idx],
      stayInr: sShares[idx],
      foodInr: fShares[idx],
      activitiesInr: aShares[idx],
      localTransportInr: lShares[idx],
      addOnsInr: addOnShares[idx],
      dateAdjustmentInr: adjShares[idx],
      taxesInr: taxShares[idx],
      totalInr: memberTotal,
      dailyAverageInr: Math.round(memberTotal / nDays),
    };
  });

  const catLabels = {
    adult: { label: 'Adult (18–59)', shortLabel: 'Adult' },
    child: { label: 'Child (<18)', shortLabel: 'Child' },
    senior: { label: 'Senior Citizen (60+)', shortLabel: 'Senior' },
  };
  const perCategoryBreakdown = ['adult', 'child', 'senior']
    .map((catKey) => {
      const group = perMemberBreakdown.filter((m) => m.category === catKey);
      if (!group.length) return null;
      const totals = group.map((g) => g.totalInr);
      const sum = totals.reduce((a, b) => a + b, 0);
      return {
        category: catKey,
        label: catLabels[catKey].label,
        shortLabel: catLabels[catKey].shortLabel,
        count: group.length,
        avgPerPersonInr: Math.round(sum / group.length),
        minPerPersonInr: Math.min(...totals),
        maxPerPersonInr: Math.max(...totals),
      };
    })
    .filter(Boolean);

  const mismatchWarning = accommKey === 'hostel' && (profile.counts.hasChildren || profile.counts.hasSeniors)
    ? 'Hostel dorms are not recommended for children or senior citizens; consider a family hotel, homestay, or resort.'
    : '';
  const stayRecommendation = {
    recommendedType: profile.accommodation.recommendedType,
    currentType: accommKey || profile.accommodation.recommendedType,
    roomsNeeded,
    childExtraBeds,
    infantCribs: profile.accommodation.infantCribs || 0,
    guidance: profile.accommodation.guidance,
    advisories: profile.accommodation.advisories || [],
    mismatchWarning,
  };

  const pricingBreakdown = {
    hasDates: dateProfile.hasDates,
    startDate: dateProfile.startDate,
    endDate: dateProfile.endDate,
    monthsCovered: dateProfile.monthsCovered,
    spansYearBoundary: dateProfile.spansYearBoundary,
    includesLeapDay: dateProfile.includesLeapDay,
    seasonLabel: dateProfile.seasonLabel,
    seasonFactor: dateProfile.seasonFactor,
    seasonBreakdown: dateProfile.seasonBreakdown,
    weekdayNights: dateProfile.weekdayNights,
    weekendNights: dateProfile.weekendNights,
    weekendSurchargeRate: dateProfile.weekendStaySurchargeRate,
    stayWeekdayInr: stayWeekdayGroup,
    stayWeekendInr: stayWeekendGroup,
    weekendSurchargeInr: weekendSurchargeGroup,
    specialDates: dateProfile.specialDates,
    holidayNights: dateProfile.holidayNights,
    holidayNote: dateProfile.holidayNote,
    holidaySurchargeInr: holidaySurchargeGroup,
    seasonalSurchargeInr: seasonalSurchargeGroup,
    interestAdjustmentInr: interestAdjustmentGroup,
    offPeakDiscountInr: offPeakDiscountGroup,
    groupDiscountInr: groupDiscountGroup,
    subtotalBeforeTaxInr: subtotal,
    gstRate: PRICING_RULES.gstRate,
    gstTaxesInr: gstTaxesGroup,
    serviceBufferRate: PRICING_RULES.serviceBufferRate,
    serviceBufferInr: serviceBufferGroup,
    totalTaxesAndFeesInr: taxesAndMisc,
    totalGroupCostInr: totalGroupInr,
    dailyBreakdown,
  };

  return {
    currency: 'INR',
    days: nDays,
    nights,
    travellers: nTrav,
    travellerProfile: profile,
    style,
    ...(accommNightRate != null ? { accommodationType: accommKey } : {}),
    pricingAvailable: Number.isFinite(totalGroupInr) && totalGroupInr > 0,
    totalGroupCostInr: totalGroupInr,
    perPersonCostInr: perPersonInr,
    perMemberBreakdown,
    perCategoryBreakdown,
    stayRecommendation,
    dailyAverageGroupInr: dailyGroupInr,
    dailyAveragePerPersonInr: dailyPerPersonInr,
    budgetLimitInr: limit,
    remainingInr,
    overBudget,
    exceededByInr: overBudget ? Math.abs(remainingInr) : 0,
    datePricing: dateProfile,
    pricingBreakdown,
    breakdown,
    tiers,
  };
}

module.exports = { calculateTripBudget };
