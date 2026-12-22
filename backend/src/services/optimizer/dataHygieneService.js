/* Automated Data Optimization & Non-Destructive Hygiene Audit Service.
   Cleans/deduplicates incoming lists and strings deterministically, and audits MongoDB collections
   for duplicates, stale open departures, counter drift, and missing quality fields without deleting records. */

const mongoose = require('mongoose');
const {
  TripPackage,
  TripDeparture,
  Booking,
  TrustedContact,
  ExternalCache,
} = require('../../models');
const { toIstDateKey } = require('../../utils/dateValidation');

function collapseWhitespace(val) {
  return String(val ?? '').replace(/\s+/g, ' ').trim();
}

function dedupeStringsCaseInsensitive(list = [], { maxItems = 50, maxLen = 200 } = {}) {
  const arr = Array.isArray(list) ? list : [];
  const seen = new Set();
  const out = [];
  let removed = 0;
  for (const raw of arr) {
    const clean = collapseWhitespace(raw).slice(0, maxLen);
    if (!clean) {
      removed += 1;
      continue;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) {
      removed += 1;
      continue;
    }
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return { items: out, removed };
}

function dedupeIds(list = [], maxItems = 50) {
  if (!Array.isArray(list)) return { items: [], removed: 0 };
  const seen = new Set();
  const out = [];
  let removed = 0;
  for (const raw of list) {
    const clean = String(raw ?? '').trim();
    if (!clean || seen.has(clean)) {
      removed += 1;
      continue;
    }
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return { items: out, removed };
}

function dedupeWaypoints(waypoints = [], { originName = '', destName = '', maxItems = 4 } = {}) {
  if (!Array.isArray(waypoints)) return { items: [], removed: 0 };
  const excluded = new Set([
    collapseWhitespace(originName).toLowerCase(),
    collapseWhitespace(destName).toLowerCase(),
  ].filter(Boolean));
  const seen = new Set();
  const out = [];
  let removed = 0;
  for (const wp of waypoints) {
    const rawName = typeof wp === 'string' ? wp : (wp?.name || wp?.text || '');
    const key = collapseWhitespace(rawName).toLowerCase();
    if (!key || excluded.has(key) || seen.has(key)) {
      removed += 1;
      continue;
    }
    seen.add(key);
    out.push(wp);
    if (out.length >= maxItems) break;
  }
  return { items: out, removed };
}

function normalizeItineraryDays(days = []) {
  if (!Array.isArray(days)) return { items: [], removed: 0 };
  const filtered = days
    .filter((d) => d && collapseWhitespace(d.title))
    .map((d, idx) => ({
      day: idx + 1,
      title: collapseWhitespace(d.title).slice(0, 160),
      description: String(d.description || '').trim().slice(0, 3000),
      meals: collapseWhitespace(d.meals || '').slice(0, 200),
      stay: collapseWhitespace(d.stay || '').slice(0, 200),
    }));
  return { items: filtered, removed: Math.max(0, days.length - filtered.length) };
}

function detectOverlappingDepartures(departures = []) {
  const active = departures
    .filter((d) => d && d.status !== 'cancelled' && d.startDate && d.endDate)
    .map((d) => ({
      id: String(d._id || ''),
      start: new Date(d.startDate).getTime(),
      end: new Date(d.endDate).getTime(),
      startKey: toIstDateKey(d.startDate),
      endKey: toIstDateKey(d.endDate),
      price: Number(d.price),
      status: d.status,
    }))
    .filter((d) => Number.isFinite(d.start) && Number.isFinite(d.end))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const overlaps = [];
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      if (active[j].start > active[i].end) break;
      const exact = active[i].startKey === active[j].startKey && active[i].endKey === active[j].endKey;
      overlaps.push({
        type: exact ? 'duplicate_dates' : 'overlapping_dates',
        firstId: active[i].id,
        secondId: active[j].id,
        firstRange: `${active[i].startKey} to ${active[i].endKey}`,
        secondRange: `${active[j].startKey} to ${active[j].endKey}`,
      });
    }
  }
  return overlaps;
}

async function runSystemDataHygieneAudit({ now = new Date() } = {}) {
  if (mongoose.connection.readyState !== 1) {
    return { ok: false, available: false, reason: 'Database unavailable' };
  }

  const [packages, departures, activeBookingsAgg, dupContacts, expiredCacheCount] = await Promise.all([
    TripPackage.find(
      { status: { $ne: 'removed' } },
      'title slug status basePrice coverImage destination startLocation coordinates durationDays durationNights inclusions exclusions highlights itinerary',
    ).lean(),
    TripDeparture.find(
      {},
      'package operator startDate endDate price totalCapacity seatsAvailable confirmedSeats status bookingDeadline',
    ).lean(),
    Booking.aggregate([
      { $match: { status: { $in: ['requested', 'confirmed'] } } },
      {
        $group: {
          _id: '$departure',
          heldSeats: { $sum: '$seats' },
          confirmedSeats: {
            $sum: { $cond: [{ $eq: ['$status', 'confirmed'] }, '$seats', 0] },
          },
        },
      },
    ]),
    TrustedContact.aggregate([
      { $group: { _id: { user: '$user', email: '$email' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $count: 'duplicates' },
    ]),
    ExternalCache.countDocuments({ expiresAt: { $lte: now } }),
  ]);

  const bookingMap = new Map(activeBookingsAgg.map((b) => [String(b._id), b]));
  const depsByPkg = new Map();
  const staleOpenDepartures = [];
  const inventoryMismatches = [];
  const missingPriceDepartures = [];

  for (const dep of departures) {
    const pid = String(dep.package);
    if (!depsByPkg.has(pid)) depsByPkg.set(pid, []);
    depsByPkg.get(pid).push(dep);

    if (dep.status === 'open' && new Date(dep.startDate) < now) {
      staleOpenDepartures.push({
        departureId: String(dep._id),
        packageId: pid,
        startDate: toIstDateKey(dep.startDate),
      });
    }
    if (dep.price == null || !Number.isFinite(Number(dep.price)) || Number(dep.price) < 0) {
      missingPriceDepartures.push(String(dep._id));
    }

    const agg = bookingMap.get(String(dep._id)) || { heldSeats: 0, confirmedSeats: 0 };
    const expectedAvailable = Math.max(0, Number(dep.totalCapacity || 0) - Number(agg.heldSeats || 0));
    if (
      Number(dep.seatsAvailable) !== expectedAvailable
      || Number(dep.confirmedSeats || 0) !== Number(agg.confirmedSeats || 0)
    ) {
      inventoryMismatches.push({
        departureId: String(dep._id),
        packageId: pid,
        storedSeatsAvailable: dep.seatsAvailable,
        expectedSeatsAvailable: expectedAvailable,
        storedConfirmedSeats: dep.confirmedSeats || 0,
        expectedConfirmedSeats: agg.confirmedSeats,
      });
    }
  }

  const packagesMissingData = [];
  const departureOverlaps = [];
  const duplicateListItems = [];
  const publishedWithoutUpcoming = [];

  for (const pkg of packages) {
    const pid = String(pkg._id);
    const pkgDeps = depsByPkg.get(pid) || [];
    const missing = [];
    if (pkg.basePrice == null || !Number.isFinite(Number(pkg.basePrice))) missing.push('basePrice');
    if (!pkg.coverImage) missing.push('coverImage');
    if (!pkg.destination) missing.push('destination');
    if (!pkg.startLocation) missing.push('startLocation');
    if (pkg.coordinates?.lat == null || pkg.coordinates?.lng == null) missing.push('coordinates');
    if (!Array.isArray(pkg.inclusions) || pkg.inclusions.length === 0) missing.push('inclusions');
    if (!Array.isArray(pkg.itinerary) || pkg.itinerary.length === 0) missing.push('itinerary');
    if (missing.length) {
      packagesMissingData.push({ packageId: pid, slug: pkg.slug, title: pkg.title, status: pkg.status, missing });
    }

    const openUpcoming = pkgDeps.filter((d) => d.status === 'open' && new Date(d.startDate) >= now && d.seatsAvailable > 0);
    if (pkg.status === 'published' && openUpcoming.length === 0) {
      publishedWithoutUpcoming.push({ packageId: pid, slug: pkg.slug, title: pkg.title });
    }

    const ov = detectOverlappingDepartures(pkgDeps);
    if (ov.length) {
      departureOverlaps.push({ packageId: pid, slug: pkg.slug, title: pkg.title, overlaps: ov });
    }

    const dupCount = ['highlights', 'inclusions', 'exclusions']
      .reduce((sum, field) => sum + dedupeStringsCaseInsensitive(pkg[field] || []).removed, 0);
    if (dupCount > 0) {
      duplicateListItems.push({ packageId: pid, slug: pkg.slug, title: pkg.title, duplicateCount: dupCount });
    }
  }

  const recommendations = [];
  if (staleOpenDepartures.length) {
    recommendations.push(`Close or mark completed ${staleOpenDepartures.length} past open departure(s).`);
  }
  if (inventoryMismatches.length) {
    recommendations.push(`Reconcile seat counters on ${inventoryMismatches.length} departure(s) with booking totals.`);
  }
  if (publishedWithoutUpcoming.length) {
    recommendations.push(`Add upcoming bookable departures for ${publishedWithoutUpcoming.length} published package(s).`);
  }
  if (departureOverlaps.length) {
    recommendations.push(`Review overlapping/duplicate departure dates on ${departureOverlaps.length} package(s).`);
  }
  if (duplicateListItems.length) {
    recommendations.push(`Deduplicate repeated list items on ${duplicateListItems.length} package(s).`);
  }
  if (expiredCacheCount > 0) {
    recommendations.push(`${expiredCacheCount} expired cache entry/entries waiting for Mongo TTL cleanup.`);
  }

  return {
    ok: true,
    available: true,
    scannedAt: now.toISOString(),
    totals: {
      packages: packages.length,
      departures: departures.length,
      staleOpenDepartures: staleOpenDepartures.length,
      inventoryMismatches: inventoryMismatches.length,
      missingPriceDepartures: missingPriceDepartures.length,
      publishedWithoutUpcoming: publishedWithoutUpcoming.length,
      packagesWithOverlaps: departureOverlaps.length,
      packagesMissingFields: packagesMissingData.length,
      packagesWithDuplicates: duplicateListItems.length,
      duplicateTrustedContacts: dupContacts[0]?.duplicates || 0,
      expiredCacheEntries: expiredCacheCount,
    },
    issues: {
      staleOpenDepartures: staleOpenDepartures.slice(0, 20),
      inventoryMismatches: inventoryMismatches.slice(0, 20),
      missingPriceDepartures: missingPriceDepartures.slice(0, 20),
      publishedWithoutUpcoming: publishedWithoutUpcoming.slice(0, 20),
      departureOverlaps: departureOverlaps.slice(0, 20),
      packagesMissingData: packagesMissingData.slice(0, 20),
      duplicateListItems: duplicateListItems.slice(0, 20),
    },
    recommendations,
    healthy: recommendations.length === 0,
  };
}

module.exports = {
  collapseWhitespace,
  dedupeStringsCaseInsensitive,
  dedupeIds,
  dedupeWaypoints,
  normalizeItineraryDays,
  detectOverlappingDepartures,
  runSystemDataHygieneAudit,
};
