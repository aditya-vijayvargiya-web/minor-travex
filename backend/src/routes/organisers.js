const router = require('express').Router();
const { Operator, Review, TripPackage } = require('../models');
const { asyncHandler } = require('../middleware/errorHandler');
const { notFoundErr } = require('../utils/http');
const { listCards, publicOperator } = require('../services/trips');
const { reqMsg } = require('../locales/messages');

router.get('/', asyncHandler(async (req, res) => {
  const ops = await Operator.find({ status: 'approved' }).sort({ verifiedAt: -1, createdAt: 1 }).limit(24).lean();
  const counts = await TripPackage.aggregate([
    { $match: { status: 'published', approvalStatus: { $ne: 'rejected' }, operator: { $in: ops.map((o) => o._id) } } },
    { $group: { _id: '$operator', count: { $sum: 1 } } },
  ]);
  const cm = new Map(counts.map((c) => [String(c._id), c.count]));
  res.json({
    success: true,
    data: ops.map((op) => ({
      ...publicOperator(op),
      description: op.description,
      foundedYear: op.foundedYear,
      tripCount: cm.get(String(op._id)) || 0,
    })),
  });
}));

router.get('/:slug', asyncHandler(async (req, res) => {
  const op = await Operator.findOne({ slug: req.params.slug, status: 'approved' }).lean();
  if (!op) throw notFoundErr(reqMsg(req, 'misc.organiserNotFound'));
  const rows = await listCards({ operator: op._id });
  const reviews = await Review.find({ operator: op._id, hidden: false }).lean();
  const avg = reviews.length ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10 : null;
  res.json({
    success: true,
    data: {
      ...publicOperator(op),
      description: op.description,
      contactEmail: op.contactEmail,
      contactPhone: op.contactPhone,
      instagram: op.instagram,
      website: op.website,
      foundedYear: op.foundedYear,
      memberSince: op.createdAt,
      rating: { average: avg, count: reviews.length },
      trips: rows.map((r) => r.card),
    },
  });
}));

module.exports = router;
