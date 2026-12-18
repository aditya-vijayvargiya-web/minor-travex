const mongoose = require('mongoose');
const router = require('express').Router();
const { UserNotification } = require('../models');
const { verifyToken } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { notFoundErr } = require('../utils/http');
const { mailStatus } = require('../services/email.service');
const { smsStatus } = require('../services/notifications/sms');
const { emitNotificationReadSync, registerUserNotificationStream } = require('../realtime');
const { reqMsg } = require('../locales/messages');

router.use(verifyToken);

router.get('/stream', (req, res) => {
  registerUserNotificationStream(req, res, req.user._id);
});

router.get('/unread-count', asyncHandler(async (req, res) => {
  const unreadCount = await UserNotification.countDocuments({ user: req.user._id, readAt: null });
  res.json({ success: true, data: { unreadCount } });
}));

router.get('/', asyncHandler(async (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
  const filter = { user: req.user._id };
  const eventType = String(req.query.type || '').trim();
  if (eventType) filter.eventType = eventType;

  const [items, unreadCount, total] = await Promise.all([
    UserNotification.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit).lean(),
    UserNotification.countDocuments({ user: req.user._id, readAt: null }),
    UserNotification.countDocuments(filter),
  ]);

  res.json({
    success: true,
    data: {
      items,
      unreadCount,
      total,
      contacts: {
        email: req.user.email || '',
        emailVerified: Boolean(req.user.emailVerified),
        phone: req.user.phone || '',
        phoneVerified: Boolean(req.user.phoneVerified),
      },
      capabilities: {
        email: mailStatus(),
        sms: smsStatus(),
      },
    },
  });
}));

router.post('/read-all', asyncHandler(async (req, res) => {
  const now = new Date();
  const out = await UserNotification.updateMany(
    { user: req.user._id, readAt: null },
    { $set: { readAt: now } }
  );
  emitNotificationReadSync({ userId: req.user._id, notificationId: null, unreadCount: 0 });
  res.json({ success: true, data: { modifiedCount: out.modifiedCount || 0, unreadCount: 0 } });
}));

router.post('/:id/read', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(reqMsg(req, 'misc.notificationNotFound'));
  const doc = await UserNotification.findOneAndUpdate(
    { _id: req.params.id, user: req.user._id },
    [{ $set: { readAt: { $ifNull: ['$readAt', new Date()] } } }],
    { returnDocument: 'after', updatePipeline: true }
  );
  if (!doc) throw notFoundErr(reqMsg(req, 'misc.notificationNotFound'));
  const unreadCount = await UserNotification.countDocuments({ user: req.user._id, readAt: null });
  emitNotificationReadSync({ userId: req.user._id, notificationId: doc._id, unreadCount });
  res.json({ success: true, data: { notification: doc, unreadCount } });
}));

module.exports = router;
