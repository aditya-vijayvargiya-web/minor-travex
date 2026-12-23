/* Trip groups (signed-in users; membership re-checked on every request by services/groups.js).

     GET  /api/groups/mine                          groups I can open, with unread counts
     GET  /api/groups/:departureId                   group info: trip, departure, members, me
     GET  /api/groups/:departureId/messages          history; ?after=<iso> for polling, ?before= for older
     POST /api/groups/:departureId/messages          { body, kind?: 'announcement' (organiser only) }
     POST /api/groups/:departureId/read              mark read up to now
     POST /api/groups/:departureId/mute              { muted }
     POST /api/groups/:departureId/leave             travellers only
     POST /api/groups/:departureId/join              rejoin after leaving (if still eligible)
     POST /api/groups/:departureId/messages/:id/report  { reason, details }

   V0.1 uses polling (no real-time transport exists in this stack). */
const router = require('express').Router();
const mongoose = require('mongoose');
const { GroupMessage, GroupMember, TripGroup, TripAnnouncement, Report, User } = require('../models');
const { verifyToken } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, notFoundErr, forbidden } = require('../utils/http');
const { rateLimit } = require('../middleware/rateLimit');
const { access, members, groupsFor, displayName } = require('../services/groups');
const { fetchGroupMessages, postGroupMessage } = require('../services/groupMessages');
const { effectiveLang } = require('../utils/locale');
const { reqMsg } = require('../locales/messages');
const {
  emitMessageToDepartureRoom,
  registerSseStream,
  revokeDepartureMembership,
  roomForDeparture,
} = require('../realtime');

router.use(verifyToken);

const sendLimiter = rateLimit({ windowMs: 60000, max: Number(process.env.GROUP_MESSAGES_PER_MIN) || 12, name: 'group-send', key: (req) => String(req.user._id) });
const reportLimiter = rateLimit({ windowMs: 60000, max: 5, name: 'group-report', key: (req) => String(req.user._id) });

router.get('/mine', asyncHandler(async (req, res) => {
  const deps = await groupsFor(req.user);
  if (!deps.length) return res.json({ success: true, data: { items: [], unreadTotal: 0 } });
  const depIds = deps.map((d) => d._id);
  const [groups, memberships] = await Promise.all([
    TripGroup.find({ departure: { $in: depIds } }).populate('package', 'title slug').lean(),
    GroupMember.find({ user: req.user._id, departure: { $in: depIds } }).lean(),
  ]);
  const byDep = new Map(groups.map((g) => [String(g.departure), g]));
  const mm = new Map(memberships.map((m) => [String(m.departure), m]));
  const activeDeps = deps.filter((d) => !mm.get(String(d._id))?.leftAt);

  const activePairs = activeDeps
    .map((d) => ({ dep: d, g: byDep.get(String(d._id)), m: mm.get(String(d._id)) }))
    .filter((x) => Boolean(x.g));
  const activeGroupIds = activePairs.map((x) => x.g._id);

  let lastByGroup = new Map();
  let unreadByGroup = new Map();
  if (activeGroupIds.length) {
    const unreadClauses = activePairs.map(({ g, m }) => ({
      group: g._id,
      ...(m?.lastReadAt ? { createdAt: { $gt: m.lastReadAt } } : {}),
    }));
    const [lastAgg, unreadAgg] = await Promise.all([
      GroupMessage.aggregate([
        { $match: { group: { $in: activeGroupIds }, hidden: false } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$group', lastMessageAt: { $first: '$createdAt' } } },
      ]),
      GroupMessage.aggregate([
        { $match: { author: { $ne: req.user._id }, hidden: false, $or: unreadClauses } },
        { $group: { _id: '$group', count: { $sum: 1 } } },
      ]),
    ]);
    lastByGroup = new Map(lastAgg.map((r) => [String(r._id), r.lastMessageAt]));
    unreadByGroup = new Map(unreadAgg.map((r) => [String(r._id), r.count]));
  }

  const items = activeDeps.map((d) => {
    const g = byDep.get(String(d._id));
    const m = mm.get(String(d._id));
    return {
      departureId: d._id,
      trip: g?.package?.title || null,
      startDate: d.startDate,
      endDate: d.endDate,
      unread: g ? (unreadByGroup.get(String(g._id)) || 0) : 0,
      muted: Boolean(m?.muted),
      lastMessageAt: g ? (lastByGroup.get(String(g._id)) || null) : null,
    };
  });
  items.sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
  return res.json({ success: true, data: { items, unreadTotal: items.filter((i) => !i.muted).reduce((n, i) => n + i.unread, 0) } });
}));

router.get('/:departureId', asyncHandler(async (req, res) => {
  const ctx = await access(req.user, req.params.departureId, { lang: effectiveLang(req) });
  const [list, pinned] = await Promise.all([
    members(ctx),
    TripAnnouncement.find({ departure: ctx.dep._id, pinned: true }).sort({ createdAt: -1 }).limit(5).select('title body kind createdAt').lean(),
  ]);
  res.json({
    success: true,
    data: {
      departureId: ctx.dep._id,
      trip: { title: ctx.pkg?.title, slug: ctx.pkg?.slug, destination: ctx.pkg?.destination, coverImage: ctx.pkg?.coverImage },
      departure: { startDate: ctx.dep.startDate, endDate: ctx.dep.endDate, pickupPoint: ctx.dep.pickupPoint, reportingTime: ctx.dep.reportingTime, status: ctx.dep.status },
      organiser: { name: ctx.operator.businessName, slug: ctx.operator.slug },
      members: list,
      pinned,
      me: { role: ctx.role, muted: ctx.member.muted, canLeave: ctx.role === 'traveller' },
    },
  });
}));

router.get('/:departureId/events', asyncHandler(async (req, res) => {
  const ctx = await access(req.user, req.params.departureId, { lang: effectiveLang(req) });
  registerSseStream(req, res, roomForDeparture(ctx.dep._id));
}));

router.get('/:departureId/messages', asyncHandler(async (req, res) => {
  const data = await fetchGroupMessages({
    user: req.user,
    departureId: req.params.departureId,
    after: req.query.after,
    before: req.query.before,
    limit: req.query.limit,
    lang: effectiveLang(req),
  });
  res.json({
    success: true,
    data: {
      items: data.items,
      hasMore: data.hasMore,
      lastReadAt: data.lastReadAt,
      serverTime: data.serverTime,
    },
  });
}));

router.post('/:departureId/messages', sendLimiter, asyncHandler(async (req, res) => {
  const clientMessageId = req.body?.clientMessageId || '';
  const { ctx, message, rawDoc, duplicate } = await postGroupMessage({
    user: req.user,
    departureId: req.params.departureId,
    body: req.body?.body,
    kind: req.body?.kind,
    clientMessageId,
    lang: effectiveLang(req),
  });
  if (!duplicate) {
    const authorName = ctx.role === 'organiser' ? ctx.operator.businessName : displayName(req.user.name);
    await emitMessageToDepartureRoom({
      departureId: ctx.dep._id,
      rawDoc: rawDoc.toObject ? rawDoc.toObject() : rawDoc,
      authorName,
      clientMessageId,
    });
  }
  res.status(duplicate ? 200 : 201).json({ success: true, data: message, ...(duplicate ? { duplicate: true } : {}) });
}));

router.post('/:departureId/read', asyncHandler(async (req, res) => {
  const ctx = await access(req.user, req.params.departureId, { lang: effectiveLang(req) });
  await GroupMember.updateOne({ _id: ctx.member._id }, { $set: { lastReadAt: new Date() } });
  res.json({ success: true, data: { unread: 0 } });
}));

router.post('/:departureId/mute', asyncHandler(async (req, res) => {
  const ctx = await access(req.user, req.params.departureId, { lang: effectiveLang(req) });
  const muted = req.body?.muted === true;
  await GroupMember.updateOne({ _id: ctx.member._id }, { $set: { muted } });
  res.json({ success: true, data: { muted } });
}));

router.post('/:departureId/leave', asyncHandler(async (req, res) => {
  const ctx = await access(req.user, req.params.departureId, { lang: effectiveLang(req) });
  if (ctx.role === 'organiser') throw forbidden(reqMsg(req, 'groups.organisersStay'));
  await GroupMember.updateOne({ _id: ctx.member._id }, { $set: { leftAt: new Date() } });
  await revokeDepartureMembership(ctx.dep._id, req.user._id, 'You left this trip group');
  res.json({ success: true, data: { left: true } });
}));

router.post('/:departureId/join', asyncHandler(async (req, res) => {
  const ctx = await access(req.user, req.params.departureId, { allowLeft: true, lang: effectiveLang(req) });
  await GroupMember.updateOne({ _id: ctx.member._id }, { $set: { leftAt: null } });
  res.json({ success: true, data: { joined: true } });
}));

router.post('/:departureId/messages/:messageId/report', reportLimiter, asyncHandler(async (req, res) => {
  const ctx = await access(req.user, req.params.departureId, { lang: effectiveLang(req) });
  if (!mongoose.isValidObjectId(req.params.messageId)) throw notFoundErr(reqMsg(req, 'groups.messageNotFound'));
  const messageDoc = await GroupMessage.findOne({ _id: req.params.messageId, group: ctx.group._id }).lean();
  if (!messageDoc) throw notFoundErr(reqMsg(req, 'groups.messageNotFound'));
  if (String(messageDoc.author) === String(req.user._id)) throw badRequest(reqMsg(req, 'groups.cantReportOwn'));
  const reason = ['harassment', 'spam', 'safety', 'fraud', 'other'].includes(req.body?.reason) ? req.body.reason : null;
  if (!reason) throw badRequest(reqMsg(req, 'groups.chooseReason'));
  const report = await Report.create({ reporter: req.user._id, targetType: 'message', targetId: messageDoc._id, reason, details: String(req.body?.details || '').slice(0, 1000) });
  res.status(201).json({ success: true, data: { _id: report._id } });
}));

module.exports = router;
