const router = require('express').Router();
const {
  TripPackage, TripDeparture, Booking, PaymentRecord, TripAnnouncement, ListingView,
} = require('../../models');
const { loadOperator } = require('../../middleware/roleGuard');
const { asyncHandler } = require('../../middleware/errorHandler');
const { expireStaleBookings } = require('../../services/bookings');

/* Recent activity: real events only (booking status changes, recorded payments, announcements). */
async function recentActivity(opId, limit = 10) {
  const [bookings, payments, posts] = await Promise.all([
    Booking.find({ operator: opId }).sort({ updatedAt: -1 }).limit(limit).select('reference seats history package').populate('package', 'title').lean(),
    PaymentRecord.find({ operator: opId }).sort({ createdAt: -1 }).limit(limit).populate({ path: 'booking', select: 'reference package', populate: { path: 'package', select: 'title' } }).lean(),
    TripAnnouncement.find({ operator: opId }).sort({ createdAt: -1 }).limit(limit).populate('package', 'title').lean(),
  ]);
  const events = [];
  for (const b of bookings) {
    for (const h of b.history || []) {
      events.push({ kind: `booking_${h.status}`, at: h.at, bookingId: b._id, reference: b.reference, seats: b.seats, trip: b.package?.title || '' });
    }
  }
  for (const p of payments) events.push({ kind: 'payment_recorded', at: p.createdAt, bookingId: p.booking?._id, reference: p.booking?.reference, amount: p.amount, currency: p.currency, method: p.method, trip: p.booking?.package?.title || '' });
  for (const a of posts) events.push({ kind: 'announcement_posted', at: a.createdAt, departureId: a.departure, title: a.title, trip: a.package?.title || '' });
  return events.filter((e) => e.at).sort((x, y) => new Date(y.at) - new Date(x.at)).slice(0, limit);
}

router.get('/stats', loadOperator(), asyncHandler(async (req, res) => {
  await expireStaleBookings({ maxAgeMs: 20_000 });
  const opFilter = { $in: req.operatorIds };
  const now = new Date();
  const [published, drafts, upcomingDepartures, bookingsByStatus, payments, recent, nextDeps, upcomingIds, archived, activity] = await Promise.all([
    TripPackage.countDocuments({ operator: opFilter, status: 'published' }),
    TripPackage.countDocuments({ operator: opFilter, status: { $in: ['draft', 'unpublished'] } }),
    TripDeparture.countDocuments({ operator: opFilter, status: { $ne: 'cancelled' }, startDate: { $gte: now } }),
    Booking.aggregate([{ $match: { operator: opFilter } }, { $group: { _id: '$status', count: { $sum: 1 }, seats: { $sum: '$seats' } } }]),
    PaymentRecord.aggregate([{ $match: { operator: opFilter } }, { $group: { _id: '$currency', total: { $sum: '$amount' }, count: { $sum: 1 } } }]),
    Booking.find({ operator: opFilter }).sort({ createdAt: -1 }).limit(6).populate('package', 'title slug').populate('departure', 'startDate').lean(),
    TripDeparture.find({ operator: opFilter, status: { $ne: 'cancelled' }, startDate: { $gte: now } }).sort({ startDate: 1 }).limit(5).populate('package', 'title').lean(),
    TripDeparture.find({ operator: opFilter, status: { $ne: 'cancelled' }, startDate: { $gte: now } }).distinct('_id'),
    TripPackage.countDocuments({ operator: opFilter, status: 'archived' }),
    recentActivity(opFilter),
  ]);
  const by = Object.fromEntries(bookingsByStatus.map((b) => [b._id, b]));
  const travellers = upcomingIds.length
    ? await Booking.aggregate([{ $match: { operator: opFilter, status: 'confirmed', departure: { $in: upcomingIds } } }, { $group: { _id: null, seats: { $sum: '$seats' } } }])
    : [];
  res.json({
    success: true,
    data: {
      publishedTrips: published,
      draftTrips: drafts,
      upcomingDepartures,
      totalReservations: bookingsByStatus.reduce((s, b) => s + b.count, 0),
      pendingRequests: by.requested?.count || 0,
      confirmedBookings: by.confirmed?.count || 0,
      confirmedSeats: by.confirmed?.seats || 0,
      // Only money the operator has actually recorded as received.
      recordedPayments: payments.map((p) => ({ currency: p._id, total: p.total, count: p.count })),
      recentBookings: recent,
      nextDepartures: nextDeps,
      archivedTrips: archived,
      // Travellers on confirmed bookings for departures that haven't started yet.
      confirmedTravellersUpcoming: travellers[0]?.seats || 0,
      recentActivity: activity,
    },
  });
}));

const istDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// Only metrics backed by recorded events: public listing views, booking requests, confirmations
// and departure occupancy. No revenue projections or conversion scores.
router.get('/insights', loadOperator(), asyncHandler(async (req, res) => {
  await expireStaleBookings({ maxAgeMs: 20_000 });
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const opFilter = { $in: req.operatorIds };
  const since = new Date(Date.now() - days * 86400000);
  const sinceDay = istDay(since);
  const [pkgs, views, requests, confirmed, deps] = await Promise.all([
    TripPackage.find({ operator: opFilter, status: { $ne: 'removed' } }, 'title slug status').lean(),
    ListingView.aggregate([{ $match: { operator: opFilter, day: { $gte: sinceDay } } }, { $group: { _id: '$package', views: { $sum: '$count' } } }]),
    Booking.aggregate([{ $match: { operator: opFilter, createdAt: { $gte: since } } }, { $group: { _id: '$package', count: { $sum: 1 } } }]),
    Booking.aggregate([
      { $match: { operator: opFilter } },
      { $unwind: '$history' },
      { $match: { 'history.status': 'confirmed', 'history.at': { $gte: since } } },
      { $group: { _id: '$package', count: { $sum: 1 } } },
    ]),
    TripDeparture.find({ operator: opFilter, status: { $ne: 'cancelled' }, startDate: { $gte: new Date() } }).sort({ startDate: 1 }).limit(50).populate('package', 'title').lean(),
  ]);
  const m = (rows, key) => new Map(rows.map((r) => [String(r._id), r[key]]));
  const vm = m(views, 'views'); const rm = m(requests, 'count'); const cm = m(confirmed, 'count');
  const perPackage = pkgs.map((p) => ({ _id: p._id, title: p.title, slug: p.slug, status: p.status, views: vm.get(String(p._id)) || 0, requests: rm.get(String(p._id)) || 0, confirmed: cm.get(String(p._id)) || 0 }))
    .sort((a, b) => b.views - a.views || b.requests - a.requests);
  const sum = (k) => perPackage.reduce((t, p) => t + p[k], 0);
  res.json({
    success: true,
    data: {
      days,
      totals: { views: sum('views'), requests: sum('requests'), confirmed: sum('confirmed') },
      perPackage,
      occupancy: deps.map((d) => {
        const confirmedSeats = d.confirmedSeats || 0;
        const held = Math.max(0, d.totalCapacity - d.seatsAvailable - confirmedSeats); // requested, awaiting you
        return { _id: d._id, trip: d.package?.title, startDate: d.startDate, totalCapacity: d.totalCapacity, confirmedSeats, requestedSeats: held, seatsAvailable: d.seatsAvailable, status: d.status };
      }),
    },
  });
}));

module.exports = router;
