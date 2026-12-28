const router = require('express').Router();
const { Operator, Review, TripPackage } = require('../models');
const { asyncHandler } = require('../middleware/errorHandler');
const { notFoundErr } = require('../utils/http');
const { listCards, publicOperator } = require('../services/trips');
const { wrapCached } = require('../services/cache');
const { reqMsg } = require('../locales/messages');

async function getOrganisersListData() {
  const compute = async () => {
    const ops = await Operator.find({ status: 'approved' }).sort({ verifiedAt: -1, createdAt: 1 }).limit(24).lean();
    const counts = await TripPackage.aggregate([
      { $match: { status: 'published', approvalStatus: { $ne: 'rejected' }, operator: { $in: ops.map((o) => o._id) } } },
      { $group: { _id: '$operator', count: { $sum: 1 } } },
    ]);
    const cm = new Map(counts.map((c) => [String(c._id), c.count]));
    return ops.map((op) => ({
      ...publicOperator(op),
      description: op.description,
      foundedYear: op.foundedYear,
      tripCount: cm.get(String(op._id)) || 0,
    }));
  };
  return process.env.NODE_ENV === 'test'
    ? compute()
    : wrapCached('trips:organisers_list', { ttlSec: 120, staleTtlSec: 600, fetcher: compute });
}

router.get('/', asyncHandler(async (req, res) => {
  const data = await getOrganisersListData();
  res.set('Cache-Control', 'public, max-age=30, s-maxage=120, stale-while-revalidate=300');
  res.json({ success: true, data });
}));

router.get('/:slug', asyncHandler(async (req, res) => {
  const slug = String(req.params.slug || '').trim();
  const compute = async () => {
    const op = await Operator.findOne({ slug, status: 'approved' }).lean();
    if (!op) throw notFoundErr(reqMsg(req, 'misc.organiserNotFound'));
    const [rows, reviewAgg] = await Promise.all([
      listCards({ operator: op._id }),
      Review.aggregate([
        { $match: { operator: op._id, hidden: false } },
        { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
      ]),
    ]);
    const stats = reviewAgg[0];
    const avg = stats?.count ? Math.round(stats.average * 10) / 10 : null;
    return {
      ...publicOperator(op),
      description: op.description,
      contactEmail: op.contactEmail,
      contactPhone: op.contactPhone,
      instagram: op.instagram,
      website: op.website,
      foundedYear: op.foundedYear,
      memberSince: op.createdAt,
      rating: { average: avg, count: stats?.count || 0 },
      trips: rows.map((r) => r.card),
    };
  };
  const data = process.env.NODE_ENV === 'test'
    ? await compute()
    : await wrapCached(`trips:organiser:${slug}`, { ttlSec: 60, fetcher: compute });
  res.set('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=180');
  res.json({ success: true, data });
}));

router.getOrganisersListData = getOrganisersListData;
module.exports = router;
