/* Real-Data Availability & Departure Optimization Engine.
   Ranks real MongoDB departures by live seat availability, price, and proximity; finds booking
   alternatives on 409 conflicts; generates organizer insights without random values. */

const mongoose = require('mongoose');
const { Operator, TripPackage, TripDeparture } = require('../../models');
const { isWeekendDayIso, toIstDateKey } = require('../../utils/dateValidation');
const { detectOverlappingDepartures, dedupeStringsCaseInsensitive } = require('./dataHygieneService');

const SOON_HOURS_MS = 72 * 60 * 60 * 1000;

function isDepartureOpenNow(d, now = new Date()) {
  if (!d || d.status !== 'open') return false;
  if (Number(d.seatsAvailable) <= 0) return false;
  if (d.price == null || !Number.isFinite(Number(d.price)) || Number(d.price) < 0) return false;
  const start = new Date(d.startDate);
  const deadline = d.bookingDeadline ? new Date(d.bookingDeadline) : start;
  return start >= now && deadline >= now;
}

function summarizeDepartureItem(d, now = new Date()) {
  const startKey = toIstDateKey(d.startDate);
  const endKey = toIstDateKey(d.endDate);
  const deadlineMs = d.bookingDeadline ? new Date(d.bookingDeadline).getTime() : new Date(d.startDate).getTime();
  const closingSoon = Number.isFinite(deadlineMs) && deadlineMs >= now.getTime() && (deadlineMs - now.getTime()) <= SOON_HOURS_MS;
  return {
    _id: String(d._id),
    startDate: d.startDate,
    endDate: d.endDate,
    startKey,
    endKey,
    price: Number(d.price),
    seatsAvailable: Number(d.seatsAvailable),
    totalCapacity: Number(d.totalCapacity),
    isWeekendStart: startKey ? isWeekendDayIso(startKey) : false,
    closingSoon,
    lowSeats: Number(d.seatsAvailable) > 0 && Number(d.seatsAvailable) <= 4,
    availability: d.availability || (isDepartureOpenNow(d, now) ? 'available' : d.status),
  };
}

function analyzePackageDepartures(departures = [], { requestedSeats = 1, now = new Date() } = {}) {
  const list = Array.isArray(departures) ? departures : [];
  const needSeats = Math.max(1, Math.min(20, Number(requestedSeats) || 1));

  const validOpen = list.filter((d) => isDepartureOpenNow(d, now));
  const fitOpen = validOpen.filter((d) => Number(d.seatsAvailable) >= needSeats);
  const soldOut = list.filter((d) => Number(d.seatsAvailable) <= 0 || d.availability === 'sold_out');
  const closed = list.filter((d) => ['closed', 'booking_closed', 'departed'].includes(d.availability) || d.status === 'closed');
  const closingSoon = fitOpen.filter((d) => {
    const deadlineMs = d.bookingDeadline ? new Date(d.bookingDeadline).getTime() : new Date(d.startDate).getTime();
    return Number.isFinite(deadlineMs) && deadlineMs >= now.getTime() && (deadlineMs - now.getTime()) <= SOON_HOURS_MS;
  });
  const lowSeat = fitOpen.filter((d) => Number(d.seatsAvailable) <= 4);

  const byPrice = [...fitOpen].sort((a, b) => (
    Number(a.price) - Number(b.price) || new Date(a.startDate) - new Date(b.startDate)
  ));
  const byDate = [...fitOpen].sort((a, b) => (
    new Date(a.startDate) - new Date(b.startDate) || Number(a.price) - Number(b.price)
  ));

  const cheapest = byPrice[0] || null;
  const earliest = byDate[0] || null;
  const maxPrice = byPrice.length ? Number(byPrice[byPrice.length - 1].price) : null;
  const minPrice = cheapest ? Number(cheapest.price) : null;
  const priceSpreadInr = (minPrice != null && maxPrice != null) ? Math.max(0, maxPrice - minPrice) : 0;

  const weekdayOpen = fitOpen.filter((d) => !isWeekendDayIso(toIstDateKey(d.startDate)));
  const weekendOpen = fitOpen.filter((d) => isWeekendDayIso(toIstDateKey(d.startDate)));

  const recommendations = [];
  if (!fitOpen.length && soldOut.length > 0) {
    recommendations.push('All upcoming departures are sold out for your group size. Check similar trips below.');
  } else if (!fitOpen.length && validOpen.length > 0) {
    recommendations.push(`No single departure has ${needSeats} seats left. Try fewer seats or check similar trips.`);
  }
  if (cheapest && earliest && String(cheapest._id) !== String(earliest._id) && Number(earliest.price) > Number(cheapest.price)) {
    const diff = Number(earliest.price) - Number(cheapest.price);
    recommendations.push(`Save ₹${diff.toLocaleString('en-IN')}/person by choosing ${toIstDateKey(cheapest.startDate)} over the earliest date.`);
  }
  if (closingSoon.length > 0 && fitOpen.length > 0) {
    recommendations.push(`${closingSoon.length} upcoming departure(s) close booking within 72 hours.`);
  }
  if (lowSeat.length > 0 && fitOpen.length > 0) {
    recommendations.push(`High demand: ${lowSeat.length} departure(s) have 4 or fewer seats left.`);
  }

  return {
    totalDepartures: list.length,
    openCount: validOpen.length,
    fitCount: fitOpen.length,
    soldOutCount: soldOut.length,
    closedCount: closed.length,
    closingSoonCount: closingSoon.length,
    lowSeatCount: lowSeat.length,
    hasWeekendOptions: weekendOpen.length > 0,
    hasWeekdayOptions: weekdayOpen.length > 0,
    minPrice,
    maxPrice,
    priceSpreadInr,
    bestAvailableDeparture: cheapest ? summarizeDepartureItem(cheapest, now) : null,
    earliestAvailableDeparture: earliest ? summarizeDepartureItem(earliest, now) : null,
    alternativeDepartures: byPrice.slice(0, 4).map((d) => summarizeDepartureItem(d, now)),
    recommendations,
    needsAlternativeTrip: fitOpen.length === 0,
  };
}

async function findBookingAlternatives({
  packageId = null,
  excludeDepartureId = null,
  seats = 1,
  similarPackagesLimit = 3,
  now = new Date(),
} = {}) {
  if (mongoose.connection.readyState !== 1) return { departures: [], similarTrips: [] };
  const needSeats = Math.max(1, Math.min(20, Number(seats) || 1));

  let samePackageDepartures = [];
  let sourcePkg = null;
  if (packageId && mongoose.isValidObjectId(packageId)) {
    const depQuery = {
      package: packageId,
      status: 'open',
      seatsAvailable: { $gte: needSeats },
      startDate: { $gte: now },
      price: { $gte: 0 },
      $or: [{ bookingDeadline: null }, { bookingDeadline: { $gte: now } }],
      ...(excludeDepartureId && mongoose.isValidObjectId(excludeDepartureId) ? { _id: { $ne: excludeDepartureId } } : {}),
    };
    const [rawDeps, pkgDoc] = await Promise.all([
      TripDeparture.find(depQuery, '_id startDate endDate price seatsAvailable totalCapacity bookingDeadline status')
        .sort({ price: 1, startDate: 1 })
        .limit(4)
        .lean(),
      TripPackage.findById(packageId, 'destination region categories operator').lean(),
    ]);
    samePackageDepartures = rawDeps.map((d) => summarizeDepartureItem(d, now));
    sourcePkg = pkgDoc;
  }

  let similarTrips = [];
  if (sourcePkg && samePackageDepartures.length === 0) {
    const approvedOps = await Operator.find({ status: 'approved' }, '_id').lean();
    const opIds = approvedOps.map((o) => o._id);
    if (opIds.length) {
      const orClauses = [];
      if (sourcePkg.destination) orClauses.push({ destination: sourcePkg.destination });
      if (sourcePkg.region) orClauses.push({ region: sourcePkg.region });
      if (Array.isArray(sourcePkg.categories) && sourcePkg.categories.length) {
        orClauses.push({ categories: { $in: sourcePkg.categories } });
      }
      const candidates = await TripPackage.find({
        _id: { $ne: packageId },
        status: 'published',
        approvalStatus: { $ne: 'rejected' },
        operator: { $in: opIds },
        ...(orClauses.length ? { $or: orClauses } : {}),
      }, '_id slug title destination durationDays durationNights currency')
        .limit(12)
        .lean();

      if (candidates.length) {
        const candDeps = await TripDeparture.find({
          package: { $in: candidates.map((c) => c._id) },
          status: 'open',
          seatsAvailable: { $gte: needSeats },
          startDate: { $gte: now },
          price: { $gte: 0 },
          $or: [{ bookingDeadline: null }, { bookingDeadline: { $gte: now } }],
        }, 'package _id startDate endDate price seatsAvailable')
          .sort({ price: 1, startDate: 1 })
          .lean();

        const firstByPkg = new Map();
        for (const d of candDeps) {
          const k = String(d.package);
          if (!firstByPkg.has(k)) firstByPkg.set(k, d);
        }

        similarTrips = candidates
          .map((pkg) => {
            const dep = firstByPkg.get(String(pkg._id));
            if (!dep) return null;
            return {
              slug: pkg.slug,
              title: pkg.title,
              destination: pkg.destination,
              durationDays: pkg.durationDays,
              durationNights: pkg.durationNights,
              currency: pkg.currency || 'INR',
              departureId: String(dep._id),
              startDate: dep.startDate,
              endDate: dep.endDate,
              price: Number(dep.price),
              seatsAvailable: Number(dep.seatsAvailable),
              bookUrl: `/trips/${pkg.slug}/book?departure=${dep._id}&seats=${needSeats}`,
            };
          })
          .filter(Boolean)
          .sort((a, b) => a.price - b.price || new Date(a.startDate) - new Date(b.startDate))
          .slice(0, similarPackagesLimit);
      }
    }
  }

  return {
    departures: samePackageDepartures,
    similarTrips,
  };
}

function analyzeOperatorPackageOptimization(pkg, departures = [], now = new Date()) {
  const activeUpcoming = departures.filter((d) => d.status !== 'cancelled' && new Date(d.startDate) >= now);
  const overlaps = detectOverlappingDepartures(departures);
  const insights = [];
  const dataQualityIssues = [];

  if (pkg.basePrice == null || !Number.isFinite(Number(pkg.basePrice))) {
    dataQualityIssues.push('Base price is missing.');
  }
  if (!pkg.coordinates?.lat || !pkg.coordinates?.lng) {
    dataQualityIssues.push('Destination coordinates are missing (map & route estimates degrade).');
  }
  if (!pkg.coverImage) {
    dataQualityIssues.push('Cover image is missing.');
  }
  const dupHighlights = dedupeStringsCaseInsensitive(pkg.highlights || []).removed;
  const dupInclusions = dedupeStringsCaseInsensitive(pkg.inclusions || []).removed;
  const dupExclusions = dedupeStringsCaseInsensitive(pkg.exclusions || []).removed;
  const dupTotal = dupHighlights + dupInclusions + dupExclusions;
  if (dupTotal > 0) {
    dataQualityIssues.push(`${dupTotal} duplicate highlight/inclusion/exclusion item(s) detected (auto-cleaned on save).`);
  }

  if (overlaps.length > 0) {
    insights.push({
      type: 'conflict',
      severity: 'warning',
      message: `${overlaps.length} overlapping or duplicate departure date range(s) detected.`,
      items: overlaps.slice(0, 5),
    });
  }

  const staleOpen = departures.filter((d) => d.status === 'open' && new Date(d.startDate) < now);
  if (staleOpen.length > 0) {
    insights.push({
      type: 'availability',
      severity: 'warning',
      message: `${staleOpen.length} past departure(s) are still marked open — mark completed or closed.`,
    });
  }

  const bookableUpcoming = activeUpcoming.filter((d) => d.status === 'open' && Number(d.seatsAvailable) > 0);
  const prices = bookableUpcoming.map((d) => Number(d.price)).filter((p) => Number.isFinite(p) && p >= 0);
  const avgPrice = prices.length ? Math.round(prices.reduce((s, p) => s + p, 0) / prices.length) : null;
  const totalCap = activeUpcoming.reduce((s, d) => s + Number(d.totalCapacity || 0), 0);
  const totalHeld = activeUpcoming.reduce((s, d) => s + Math.max(0, Number(d.totalCapacity || 0) - Number(d.seatsAvailable || 0)), 0);
  const occupancyPct = totalCap > 0 ? Math.round((totalHeld / totalCap) * 100) : 0;

  if (activeUpcoming.length === 0) {
    insights.push({
      type: 'availability',
      severity: 'info',
      message: 'No upcoming active departures scheduled. Add future dates to stay bookable.',
    });
  }

  const highDemandDeps = activeUpcoming.filter((d) => {
    const cap = Number(d.totalCapacity || 0);
    const avail = Number(d.seatsAvailable || 0);
    return cap > 0 && avail > 0 && (avail / cap) <= 0.25;
  });
  if (highDemandDeps.length > 0) {
    insights.push({
      type: 'demand',
      severity: 'success',
      message: `${highDemandDeps.length} upcoming departure(s) are at 75%+ occupancy. Consider adding another batch on nearby dates.`,
    });
  }

  const lowDemandSoon = activeUpcoming.filter((d) => {
    const cap = Number(d.totalCapacity || 0);
    const avail = Number(d.seatsAvailable || 0);
    const daysAway = (new Date(d.startDate).getTime() - now.getTime()) / 86400000;
    return cap > 0 && daysAway >= 0 && daysAway <= 14 && (avail / cap) >= 0.8;
  });
  if (lowDemandSoon.length > 0) {
    insights.push({
      type: 'pricing',
      severity: 'info',
      message: `${lowDemandSoon.length} departure(s) within 14 days have 80%+ seats open. Review pricing or pickup promotion.`,
    });
  }

  if (pkg.basePrice != null && prices.length > 0) {
    const minP = Math.min(...prices);
    if (minP < Number(pkg.basePrice)) {
      insights.push({
        type: 'pricing',
        severity: 'info',
        message: `Lowest live departure (₹${minP.toLocaleString('en-IN')}) is below base price (₹${Number(pkg.basePrice).toLocaleString('en-IN')}).`,
      });
    }
  }

  return {
    packageId: String(pkg._id),
    metrics: {
      upcomingDepartures: activeUpcoming.length,
      totalCapacity: totalCap,
      totalHeldSeats: totalHeld,
      occupancyPct,
      minLivePrice: prices.length ? Math.min(...prices) : null,
      maxLivePrice: prices.length ? Math.max(...prices) : null,
      avgLivePrice: avgPrice,
      overlapCount: overlaps.length,
      staleOpenCount: staleOpen.length,
    },
    overlaps,
    dataQualityIssues,
    insights,
  };
}

module.exports = {
  isDepartureOpenNow,
  summarizeDepartureItem,
  analyzePackageDepartures,
  findBookingAlternatives,
  analyzeOperatorPackageOptimization,
};
