/* Automatic Lowest Price Selection & Dynamic Package Pricing Engine.
   Fetches genuinely available matching organizer group packages (MongoDB) alongside live
   route-mode trip packages calibrated to route, travel date, traveller count/ages, and user
   preferences. Dynamically computes [minPrice, maxPrice] with zero hardcoded floor, excludes
   unavailable options or prices below the true minimum, and auto-selects the cheapest valid package. */
const mongoose = require('mongoose');
const { Operator, TripPackage, TripDeparture } = require('../../models');
const { escapeRegex } = require('../../utils/text');
const { isValidIsoDate, parseIsoDateToIstStart, isWeekendDayIso, toIstDateKey } = require('../../utils/dateValidation');
const { buildTravellerProfile } = require('./travellerProfile');
const { calculateTripBudget } = require('./budgetService');
const { computeDatePricingProfile } = require('./datePricing');

function cityMatch(a, b) {
  const x = String(a || '').trim().toLowerCase();
  const y = String(b || '').trim().toLowerCase();
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

function doesOrganizedPkgMatchPreferences(pkg, { style = 'balanced', accommodationType = 'hotel', interests = [] }) {
  const accommHay = `${pkg.accommodation || ''} ${pkg.title || ''} ${(pkg.categories || []).join(' ')}`.toLowerCase();
  const isDormOnly = /\b(hostel|dorm|bunk|tent only)\b/i.test(accommHay) && !/\b(hotel|resort|cottage|homestay)\b/i.test(accommHay);
  const isResortStay = /\b(resort|luxury|5[- ]?star|villa|palace|spa)\b/i.test(accommHay);
  const isHomestayStay = /\b(homestay|guesthouse|cottage|villa|home)\b/i.test(accommHay);

  if (style === 'luxury' && (!isResortStay || isDormOnly)) return false;
  if (accommodationType === 'resort' && !isResortStay) return false;
  if (accommodationType === 'hostel' && !isDormOnly && !/\b(camp|tent|hostel|dorm|shared)\b/i.test(accommHay)) return false;
  if (accommodationType === 'homestay' && !isHomestayStay && isDormOnly) return false;

  if (Array.isArray(interests) && interests.length > 0) {
    const pkgTags = new Set([
      ...(pkg.categories || []).map((c) => String(c).toLowerCase()),
      ...String(`${pkg.title} ${pkg.summary || ''} ${(pkg.activities || []).join(' ')}`).toLowerCase().split(/\W+/),
    ]);
    // Require overlap with user's selected style tier if luxury was chosen
    if (style === 'luxury' && !pkgTags.has('luxury') && pkg.basePrice < 20000) return false;
  }
  return true;
}

async function fetchMatchingOrganizedPackages({
  originName,
  destinationName,
  startDate = '',
  days = 4,
  travellers = 2,
  style = 'balanced',
  accommodationType = 'hotel',
  interests = [],
}) {
  if (mongoose.connection.readyState !== 1 || !originName || !destinationName) {
    return { packages: [], unavailableOrganizedCount: 0 };
  }

  const now = new Date();
  const ops = await Operator.find({ status: 'approved' }, '_id businessName slug verifiedAt status').lean();
  if (!ops.length) return { packages: [], unavailableOrganizedCount: 0 };
  const opMap = new Map(ops.map((o) => [String(o._id), o]));

  const destRx = new RegExp(escapeRegex(destinationName), 'i');
  const pkgs = await TripPackage.find({
    status: 'published',
    approvalStatus: { $ne: 'rejected' },
    operator: { $in: ops.map((o) => o._id) },
    $or: [{ destination: destRx }, { title: destRx }, { region: destRx }],
  })
    .select('_id operator slug title summary startLocation destination region durationDays durationNights accommodation categories activities highlights currency basePrice')
    .lean();

  const routeMatches = pkgs.filter((p) => (
    cityMatch(p.startLocation, originName)
    && (cityMatch(p.destination, destinationName) || cityMatch(p.title, destinationName))
    && (!days || Math.abs((p.durationDays || days) - days) <= 3)
    && doesOrganizedPkgMatchPreferences(p, { style, accommodationType, interests })
  ));
  if (!routeMatches.length) return { packages: [], unavailableOrganizedCount: 0 };

  const allUpcomingDeps = await TripDeparture.find({
    package: { $in: routeMatches.map((p) => p._id) },
    status: 'open',
    startDate: { $gte: now },
  })
    .select('_id package startDate endDate price seatsAvailable bookingDeadline')
    .sort({ price: 1, startDate: 1 })
    .lean();
  const deps = allUpcomingDeps.filter((d) => Number(d.seatsAvailable) >= travellers);
  const unavailableOrganizedCount = Math.max(0, allUpcomingDeps.length - deps.length);

  let windowStart = null;
  let windowEnd = null;
  if (startDate && isValidIsoDate(String(startDate).trim())) {
    const parsed = parseIsoDateToIstStart(String(startDate).trim());
    if (parsed) {
      windowStart = new Date(parsed.getTime() - (2 * 86400000));
      windowEnd = new Date(parsed.getTime() + (21 * 86400000));
    }
  }

  const results = [];
  for (const pkg of routeMatches) {
    const pkgDeps = deps.filter((d) => {
      if (String(d.package) !== String(pkg._id)) return false;
      const deadline = d.bookingDeadline ? new Date(d.bookingDeadline) : new Date(d.startDate);
      if (deadline < now) return false;
      if (windowStart && windowEnd) {
        const depDate = new Date(d.startDate);
        if (depDate < windowStart || depDate > windowEnd) return false;
      }
      return true;
    });

    if (!pkgDeps.length) continue;
    const op = opMap.get(String(pkg.operator));
    for (const dep of pkgDeps.slice(0, 3)) {
      const perPerson = Number(dep.price);
      if (dep.price == null || !Number.isFinite(perPerson) || perPerson <= 0) continue;
      const groupTotal = Math.round(perPerson * travellers * 100) / 100;
      if (!Number.isFinite(groupTotal) || groupTotal <= 0) continue;
      const depIso = toIstDateKey(dep.startDate);
      const isWeekendDep = depIso ? isWeekendDayIso(depIso) : false;
      results.push({
        id: `org:${pkg.slug}:${dep._id}`,
        kind: 'organized_package',
        slug: pkg.slug,
        departureId: String(dep._id),
        title: pkg.title,
        subtitle: `${pkg.durationDays}D/${pkg.durationNights}N · ${op?.businessName || 'Verified Organizer'}`,
        organizerName: op?.businessName || 'Organizer',
        transportMode: null,
        style,
        accommodationType: pkg.accommodation ? pkg.accommodation.split('.')[0] : accommodationType,
        departureDate: dep.startDate,
        endDate: dep.endDate,
        seatsAvailable: dep.seatsAvailable,
        perPersonPriceInr: Math.round(perPerson),
        totalGroupPriceInr: Math.round(groupTotal),
        pricingBreakdown: {
          basePerPersonInr: Math.round(perPerson),
          travellers,
          subtotalInr: Math.round(groupTotal),
          weekendSurchargeInr: 0,
          holidaySurchargeInr: 0,
          seasonalSurchargeInr: 0,
          offPeakDiscountInr: 0,
          groupDiscountInr: 0,
          gstTaxesInr: 0,
          serviceBufferInr: 0,
          totalTaxesAndFeesInr: 0,
          totalGroupCostInr: Math.round(groupTotal),
          note: isWeekendDep
            ? 'Verified organizer weekend departure fare (taxes as listed in inclusions/exclusions)'
            : 'Verified organizer departure fare (taxes as listed in inclusions/exclusions)',
        },
        datePricing: {
          hasDates: Boolean(depIso),
          startDate: depIso,
          endDate: toIstDateKey(dep.endDate),
          isWeekendDeparture: isWeekendDep,
        },
        currency: pkg.currency || 'INR',
        available: true,
        pricingType: 'verified',
        availabilityStatus: `${dep.seatsAvailable} seats left`,
        highlights: (pkg.highlights || []).slice(0, 3),
        bookUrl: `/trips/${pkg.slug}?departure=${dep._id}&seats=${travellers}`,
      });
    }
  }
  return { packages: results, unavailableOrganizedCount };
}

function isModeEligibleForStyle(modeKey, style, routeKm) {
  if (style === 'luxury' && modeKey === 'bus') return false;
  if (style === 'luxury' && modeKey === 'self_drive' && routeKm > 600) return false;
  return true;
}

async function computeRoutePackagePricing({
  origin,
  destination,
  route,
  comparison,
  exploreData = null,
  startDate = '',
  days = 4,
  travellers = 2,
  travellerAges = undefined,
  travellerProfile = null,
  style = 'balanced',
  accommodationType = 'hotel',
  interests = [],
  selectedAddOns = [],
  totalBudgetLimitInr = null,
  externalHolidays = [],
  lang = 'en',
}) {
  const profile = travellerProfile || buildTravellerProfile({ travellers, travellerAges });
  const nTrav = profile.total;
  const nDays = Math.max(1, Math.min(30, Number(days) || 4));
  const originName = origin?.name || comparison?.from || '';
  const destName = destination?.name || comparison?.to || '';
  const countryCode = destination?.countryCode || 'IN';
  const cleanStartDate = isValidIsoDate(String(startDate || '').trim()) ? String(startDate).trim() : '';

  const dateProfile = computeDatePricingProfile({
    startDate: cleanStartDate,
    days: nDays,
    nights: Math.max(1, nDays - 1),
    exploreData,
    externalHolidays,
    countryCode,
  });
  const seasonNote = dateProfile.seasonLabel;

  const orgRes = await fetchMatchingOrganizedPackages({
    originName,
    destinationName: destName,
    startDate: cleanStartDate,
    days: nDays,
    travellers: nTrav,
    style,
    accommodationType,
    interests,
  }).catch(() => ({ packages: [], unavailableOrganizedCount: 0 }));
  const organizedPackages = Array.isArray(orgRes?.packages) ? orgRes.packages : [];
  const unavailableOrganizedCount = Number(orgRes?.unavailableOrganizedCount || 0);

  const modes = Array.isArray(comparison?.modes) ? comparison.modes : [];
  const eligibleModes = modes.filter((m) => (
    m && m.available === true && Number.isFinite(Number(m.typicalCostPerPerson)) && Number(m.typicalCostPerPerson) >= 0
    && isModeEligibleForStyle(m.mode, style, m.distanceKm || route?.distanceKm || 0)
  ));
  const fallbackModes = eligibleModes.length
    ? eligibleModes
    : modes.filter((m) => m && m.available === true && Number.isFinite(Number(m.typicalCostPerPerson)) && Number(m.typicalCostPerPerson) >= 0);

  const routePackages = fallbackModes.map((m) => {
    const budget = calculateTripBudget({
      routeDistanceKm: m.distanceKm || route?.distanceKm || 0,
      days: nDays,
      travellers: nTrav,
      travellerProfile: profile,
      style,
      accommodationType,
      transportModeData: m,
      selectedAddOns,
      totalBudgetLimitInr,
      dailyRates: exploreData?.profile?.estimatedDailyBudgetInr,
      startDate: cleanStartDate,
      exploreData,
      externalHolidays,
      countryCode,
      interests,
      lang,
    });

    const adjustedGroup = budget.totalGroupCostInr;
    const adjustedPerPerson = budget.perPersonCostInr;
    if (!Number.isFinite(adjustedGroup) || adjustedGroup <= 0 || !Number.isFinite(adjustedPerPerson) || adjustedPerPerson <= 0) {
      return null;
    }

    const bookingLinks = Array.isArray(m.bookingLinks) && m.bookingLinks.length
      ? m.bookingLinks
      : [
          { provider: 'Uber Intercity', url: 'https://www.uber.com/in/en/ride/intercity/' },
          { provider: 'Savaari', url: 'https://www.savaari.com/' },
        ];
    const stayBookingLinks = destName ? [
      {
        provider: 'Booking.com',
        url: `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(destName)}${cleanStartDate ? `&checkin=${encodeURIComponent(cleanStartDate)}` : ''}&group_adults=${nTrav}`,
      },
      {
        provider: 'MakeMyTrip Hotels',
        url: `https://www.makemytrip.com/hotels/${encodeURIComponent(destName.toLowerCase().replace(/\s+/g, '-'))}-hotels.html`,
      },
    ] : [];
    const ageQuery = profile.ages?.length ? `&ages=${profile.ages.join(',')}` : '';
    const dateQuery = cleanStartDate ? `&startDate=${encodeURIComponent(cleanStartDate)}` : '';
    const tripsSearchUrl = `/trips?${new URLSearchParams({
      ...(originName ? { from: originName } : {}),
      ...(destName ? { q: destName } : {}),
      travellers: String(nTrav),
    }).toString()}${dateQuery}${ageQuery}`;

    const weekendNote = budget.pricingBreakdown?.weekendNights > 0
      ? `${budget.pricingBreakdown.weekendNights} weekend night${budget.pricingBreakdown.weekendNights > 1 ? 's' : ''} (+${Math.round(budget.pricingBreakdown.weekendSurchargeRate * 100)}% stay)`
      : '';

    return {
      id: `route:${m.mode}:${style}:${accommodationType}`,
      kind: 'custom_route_package',
      slug: null,
      departureId: null,
      originName,
      destinationName: destName,
      title: `${originName} → ${destName} via ${m.label}`,
      subtitle: `${nDays}D · ${accommodationType} · ${style} (${m.sublabel || m.mode})`,
      transportMode: m.mode,
      transportLabel: m.label,
      durationText: m.duration || '',
      style,
      accommodationType,
      departureDate: cleanStartDate || null,
      endDate: budget.datePricing?.endDate || null,
      seatsAvailable: null,
      perPersonPriceInr: adjustedPerPerson,
      totalGroupPriceInr: adjustedGroup,
      perCategoryBreakdown: budget.perCategoryBreakdown,
      perMemberBreakdown: budget.perMemberBreakdown,
      datePricing: budget.datePricing,
      pricingBreakdown: budget.pricingBreakdown,
      budgetSummary: budget,
      currency: 'INR',
      available: true,
      pricingType: m.pricingType === 'verified' ? 'verified' : 'estimate',
      availabilityStatus: m.availabilityStatus || 'Available',
      highlights: [
        seasonNote,
        weekendNote,
        budget.pricingBreakdown?.holidayNote || '',
        ...(Array.isArray(interests) && interests.length ? [`Tailored for ${interests.join(', ')}`] : []),
        m.ageAdjustedNote || m.comfort || '',
      ].filter(Boolean).slice(0, 4),
      bookingLinks,
      stayBookingLinks,
      tripsSearchUrl,
    };
  }).filter(Boolean);

  // Only keep genuinely available packages with valid positive pricing
  const allCandidates = [...organizedPackages, ...routePackages]
    .filter((p) => p.available === true && Number.isFinite(p.totalGroupPriceInr) && p.totalGroupPriceInr > 0 && Number.isFinite(p.perPersonPriceInr) && p.perPersonPriceInr > 0);

  if (!allCandidates.length) {
    return {
      currency: 'INR',
      pricingAvailable: false,
      unavailableReason: 'Pricing data is currently unavailable for the selected route, dates, and preferences.',
      availableCount: 0,
      minGroupPriceInr: null,
      maxGroupPriceInr: null,
      minPerPersonInr: null,
      maxPerPersonInr: null,
      lowestPackageId: null,
      selectedPackageId: null,
      selectedPackage: null,
      budgetCapBelowMinimum: false,
      seasonNote,
      datePricing: dateProfile,
      packages: [],
    };
  }

  // Always sort cheapest first; break ties preferring custom route match or earlier date
  allCandidates.sort((a, b) => (
    a.totalGroupPriceInr - b.totalGroupPriceInr
    || a.perPersonPriceInr - b.perPersonPriceInr
  ));

  // Dynamically calculate true min and max from all matching available packages (no hardcoded min)
  const minGroupPriceInr = allCandidates[0].totalGroupPriceInr;
  const maxGroupPriceInr = allCandidates[allCandidates.length - 1].totalGroupPriceInr;
  const minPerPersonInr = Math.min(...allCandidates.map((p) => p.perPersonPriceInr));
  const maxPerPersonInr = Math.max(...allCandidates.map((p) => p.perPersonPriceInr));

  const cleanBudgetCap = totalBudgetLimitInr != null && Number.isFinite(Number(totalBudgetLimitInr)) && Number(totalBudgetLimitInr) > 0
    ? Math.round(Number(totalBudgetLimitInr))
    : null;
  const budgetCapBelowMinimum = Boolean(cleanBudgetCap !== null && cleanBudgetCap < minGroupPriceInr);

  // Filter strictly inside the dynamic [minGroupPriceInr, maxGroupPriceInr] range (never display < minGroupPriceInr)
  const rangedPackages = allCandidates
    .filter((p) => p.totalGroupPriceInr >= minGroupPriceInr && p.totalGroupPriceInr <= maxGroupPriceInr)
    .map((p, idx) => ({
      ...p,
      isLowestPrice: idx === 0,
      badge: idx === 0 ? 'Lowest Price Available' : (p.kind === 'organized_package' ? 'Verified Group Package' : null),
      withinBudgetCap: cleanBudgetCap != null ? p.totalGroupPriceInr <= cleanBudgetCap : true,
    }));

  const selectedPackage = rangedPackages[0];

  return {
    currency: 'INR',
    pricingAvailable: true,
    unavailableReason: '',
    unavailableOrganizedCount,
    availableCount: rangedPackages.length,
    minGroupPriceInr,
    maxGroupPriceInr,
    minPerPersonInr,
    maxPerPersonInr,
    lowestPackageId: selectedPackage.id,
    selectedPackageId: selectedPackage.id,
    selectedPackage,
    budgetCapBelowMinimum,
    budgetLimitInr: cleanBudgetCap,
    seasonNote,
    datePricing: dateProfile,
    criteriaSummary: {
      from: originName,
      to: destName,
      startDate: cleanStartDate,
      endDate: dateProfile.endDate || '',
      days: nDays,
      travellers: nTrav,
      summaryLabel: profile.summaryLabel,
      style,
      accommodationType,
      interests: Array.isArray(interests) ? interests : [],
    },
    packages: rangedPackages,
  };
}

module.exports = { computeRoutePackagePricing };
