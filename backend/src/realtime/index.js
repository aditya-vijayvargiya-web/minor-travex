const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const Redis = require('ioredis');
const { User } = require('../models');
const { isOriginAllowed } = require('../config/origins');
const { cleanEnv } = require('../config/sentinel');
const { access, displayName } = require('../services/groups');
const { fetchGroupMessages, postGroupMessage, presentMessage, redactSensitiveText } = require('../services/groupMessages');
const { captureException } = require('../services/observability');

let ioInstance = null;
let redisPubClient = null;
let redisSubClient = null;
let adapterMode = 'memory';

// Per-user sliding window for socket sends & typing events
const socketRateBuckets = new Map();
const sseSubscribers = new Map(); // channelKey -> Set<res>

function parseCookieHeader(cookieStr) {
  const out = {};
  for (const part of String(cookieStr || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      const k = part.slice(0, eq).trim();
      const v = part.slice(eq + 1).trim();
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

async function authenticateHandshake(handshake) {
  const cookies = parseCookieHeader(handshake.headers?.cookie);
  const authHeader = String(handshake.headers?.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const token = cookies.token || handshake.auth?.token || bearer;
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('_id name role status tokenVersion suspendedReason').lean();
    if (!user) return null;
    if (user.status === 'suspended') return null;
    if ((user.tokenVersion || 0) !== (decoded.tv ?? 0)) return null;
    return user;
  } catch {
    return null;
  }
}

function allowSocketRate(userId, bucket, maxPerWindow, windowMs = 60_000) {
  const key = `${bucket}:${userId}`;
  const now = Date.now();
  const list = (socketRateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= maxPerWindow) {
    socketRateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  socketRateBuckets.set(key, list);
  if (socketRateBuckets.size > 2000) {
    for (const [k, v] of socketRateBuckets.entries()) {
      if (!v.some((t) => now - t < windowMs)) socketRateBuckets.delete(k);
    }
  }
  return true;
}

const roomForDeparture = (departureId) => `group:${String(departureId)}`;
const roomForUser = (userId) => `user:${String(userId)}`;

function publishSseEvent(channelKey, eventName, data) {
  const clients = sseSubscribers.get(channelKey);
  if (!clients || !clients.size) return;
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

function registerSseStream(req, res, channelKey) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let set = sseSubscribers.get(channelKey);
  if (!set) { set = new Set(); sseSubscribers.set(channelKey, set); }
  set.add(res);

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, adapterMode })}\n\n`);
  const heartbeat = setInterval(() => {
    try { res.write(': keepalive\n\n'); } catch { clearInterval(heartbeat); }
  }, 25_000);
  heartbeat.unref?.();

  let cleaned = false;
  let maxWindowTimer = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    if (maxWindowTimer) clearTimeout(maxWindowTimer);
    set.delete(res);
    if (!set.size) sseSubscribers.delete(channelKey);
  };

  if (process.env.VERCEL) {
    maxWindowTimer = setTimeout(() => {
      cleanup();
      try {
        res.write(`event: reconnect\ndata: ${JSON.stringify({ ok: true, reason: 'serverless_window' })}\n\n`);
        res.end();
      } catch {
        // Client connection already closed
      }
    }, 20_000);
    maxWindowTimer.unref?.();
  }

  req.on('close', cleanup);
}

async function emitMessageToDepartureRoom({ departureId, rawDoc, authorName, clientMessageId = '' }) {
  const depRoom = roomForDeparture(departureId);
  const safeBody = rawDoc.hidden ? 'This message was removed by moderators.' : redactSensitiveText(rawDoc.body);

  const buildPayloadFor = (recipientUserId) => ({
    ...presentMessage({ ...rawDoc, body: safeBody }, recipientUserId, new Map([[String(rawDoc.author), authorName]])),
    departureId: String(departureId),
    ...(clientMessageId ? { clientMessageId } : {}),
  });

  if (ioInstance) {
    try {
      const sockets = await ioInstance.in(depRoom).fetchSockets();
      for (const s of sockets) {
        s.emit('group:message', buildPayloadFor(s.data?.user?._id));
      }
    } catch {
      // Fall back quietly if room fetch temporarily fails
    }
    ioInstance.to(depRoom).emit('group:unread', { departureId: String(departureId) });
  }

  publishSseEvent(depRoom, 'group:message', buildPayloadFor(null));
}

function emitModerationUpdate({ departureId, messageId, hidden }) {
  const payload = {
    departureId: String(departureId),
    messageId: String(messageId),
    hidden: Boolean(hidden),
    body: hidden ? 'This message was removed by moderators.' : undefined,
  };
  const depRoom = roomForDeparture(departureId);
  if (ioInstance) {
    ioInstance.to(depRoom).emit('group:message_moderated', payload);
  }
  publishSseEvent(depRoom, 'group:message_moderated', payload);
}

function emitAnnouncementEvent({ departureId, announcement }) {
  const depRoom = roomForDeparture(departureId);
  const safePayload = {
    departureId: String(departureId),
    announcement: {
      _id: announcement._id,
      title: redactSensitiveText(announcement.title),
      body: redactSensitiveText(announcement.body),
      kind: announcement.kind,
      pinned: Boolean(announcement.pinned),
      createdAt: announcement.createdAt,
    },
  };
  if (ioInstance) ioInstance.to(depRoom).emit('group:announcement', safePayload);
  publishSseEvent(depRoom, 'group:announcement', safePayload);
}

function emitUserNotification({ userId, notification, unreadCount = null }) {
  if (!userId || !notification) return;
  const userRoom = roomForUser(userId);
  const payload = {
    notification: typeof notification.toObject === 'function' ? notification.toObject() : notification,
    ...(unreadCount != null ? { unreadCount } : {}),
  };
  if (ioInstance) ioInstance.to(userRoom).emit('notification:new', payload);
  publishSseEvent(userRoom, 'notification:new', payload);
}

function emitNotificationReadSync({ userId, notificationId = null, unreadCount = 0 }) {
  if (!userId) return;
  const userRoom = roomForUser(userId);
  const payload = { notificationId: notificationId ? String(notificationId) : null, unreadCount };
  if (ioInstance) ioInstance.to(userRoom).emit('notification:read', payload);
  publishSseEvent(userRoom, 'notification:read', payload);
}

function registerUserNotificationStream(req, res, userId) {
  return registerSseStream(req, res, roomForUser(userId));
}

async function revokeDepartureMembership(departureId, userId, reason = 'Group membership revoked') {
  if (!ioInstance) return;
  const depRoom = roomForDeparture(departureId);
  try {
    const sockets = await ioInstance.in(depRoom).fetchSockets();
    for (const s of sockets) {
      if (String(s.data?.user?._id) === String(userId)) {
        s.emit('group:revoked', { departureId: String(departureId), reason });
        s.leave?.(depRoom);
        ioInstance.sockets.sockets.get(s.id)?.leave(depRoom);
      }
    }
  } catch { /* ignore */ }
}

async function setupRedisAdapterIfConfigured(io, env = process.env, { skipRedisIfFailed = false } = {}) {
  if (skipRedisIfFailed) {
    adapterMode = 'memory';
    return 'memory';
  }
  const redisUrl = cleanEnv(env.REDIS_URL || env.VALKEY_URL || '');
  if (!redisUrl) {
    adapterMode = 'memory';
    return 'memory';
  }
  try {
    const tls = redisUrl.startsWith('rediss://') ? { rejectUnauthorized: env.REDIS_TLS_REJECT_UNAUTHORIZED !== 'false' } : undefined;
    const opts = { lazyConnect: true, connectTimeout: 1500, commandTimeout: 1500, maxRetriesPerRequest: 1, enableOfflineQueue: false, ...(tls ? { tls } : {}) };
    redisPubClient = new Redis(redisUrl, opts);
    redisSubClient = redisPubClient.duplicate();
    redisPubClient.on('error', () => {});
    redisSubClient.on('error', () => {});
    await Promise.all([redisPubClient.connect(), redisSubClient.connect()]);
    io.adapter(createAdapter(redisPubClient, redisSubClient));
    adapterMode = 'redis';
    return 'redis';
  } catch (err) {
    captureException(err, { subsystem: 'realtime_redis_adapter', statusCode: 503 });
    await Promise.all([
      redisPubClient?.quit?.().catch(() => redisPubClient?.disconnect?.()),
      redisSubClient?.quit?.().catch(() => redisSubClient?.disconnect?.()),
    ]);
    redisPubClient = null;
    redisSubClient = null;
    adapterMode = 'memory';
    return 'memory';
  }
}

async function attachRealtime(httpServer, env = process.env, { skipRedisIfFailed = false } = {}) {
  const checkOrigin = (req, cb) => cb(null, isOriginAllowed(req, req?.headers?.origin, env));
  const io = new Server(httpServer, {
    path: '/socket.io',
    allowRequest: (req, cb) => {
      const ok = isOriginAllowed(req, req?.headers?.origin, env);
      cb(ok ? null : 'Origin not allowed', ok);
    },
    cors: (req, cb) => checkOrigin(req, (_err, ok) => cb(null, { origin: ok, credentials: true })),
    pingTimeout: 20000,
    pingInterval: 25000,
  });

  await setupRedisAdapterIfConfigured(io, env, { skipRedisIfFailed });

  io.use(async (socket, next) => {
    const user = await authenticateHandshake(socket.handshake);
    if (!user) return next(new Error('Authentication required'));
    socket.data.user = user;
    return next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    socket.join(roomForUser(user._id));
    socket.emit('realtime:ready', { adapterMode });

    socket.on('group:join', async (payload = {}, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const { departureId, since } = payload;
        const ctx = await access(user, departureId);
        const room = roomForDeparture(ctx.dep._id);
        await socket.join(room);

        let missed = [];
        if (since) {
          const sync = await fetchGroupMessages({ user, departureId: ctx.dep._id, after: since, limit: 100 });
          missed = sync.items;
        }
        reply({ ok: true, departureId: String(ctx.dep._id), missed, serverTime: new Date().toISOString() });
      } catch (err) {
        reply({ ok: false, status: err.statusCode || 403, code: err.details?.code || 'GROUP_ACCESS_DENIED', message: err.message });
      }
    });

    socket.on('group:leave', async (payload = {}, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const room = payload?.departureId ? roomForDeparture(payload.departureId) : null;
      if (room) {
        await socket.leave(room);
        socket.to(room).emit('group:typing', {
          departureId: String(payload.departureId),
          name: displayName(user.name),
          typing: false,
        });
      }
      reply({ ok: true });
    });

    socket.on('group:typing', async (payload = {}) => {
      const depId = payload?.departureId;
      if (!depId) return;
      const room = roomForDeparture(depId);
      if (!socket.rooms.has(room)) return;
      if (!allowSocketRate(user._id, 'typing', 30, 30_000)) return;
      socket.to(room).emit('group:typing', {
        departureId: String(depId),
        name: displayName(user.name),
        typing: Boolean(payload.typing),
      });
    });

    socket.on('group:send', async (payload = {}, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const maxPerMin = Number(process.env.GROUP_MESSAGES_PER_MIN) || 12;
        if (!allowSocketRate(user._id, 'send', maxPerMin, 60_000)) {
          return reply({ ok: false, status: 429, message: 'You are sending messages too quickly. Please pause briefly.' });
        }
        const { departureId, body, kind, clientMessageId } = payload || {};
        const { ctx, message, rawDoc, duplicate } = await postGroupMessage({
          user,
          departureId,
          body,
          kind,
          clientMessageId,
        });
        if (!duplicate) {
          const authorName = ctx.role === 'organiser' ? ctx.operator.businessName : displayName(user.name);
          await emitMessageToDepartureRoom({
            departureId: ctx.dep._id,
            rawDoc: rawDoc.toObject ? rawDoc.toObject() : rawDoc,
            authorName,
            clientMessageId: clientMessageId || '',
          });
        }
        return reply({ ok: true, message, duplicate });
      } catch (err) {
        return reply({ ok: false, status: err.statusCode || 400, message: err.message });
      }
    });
  });

  ioInstance = io;
  return io;
}

async function closeRealtime() {
  for (const set of sseSubscribers.values()) {
    for (const res of set) {
      try { res.end(); } catch { /* ignore */ }
    }
    set.clear();
  }
  sseSubscribers.clear();
  socketRateBuckets.clear();

  const io = ioInstance;
  ioInstance = null;
  if (io) {
    await new Promise((resolve) => io.close(() => resolve()));
  }
  await Promise.all([
    redisPubClient?.quit?.().catch(() => redisPubClient?.disconnect?.()),
    redisSubClient?.quit?.().catch(() => redisSubClient?.disconnect?.()),
  ]);
  redisPubClient = null;
  redisSubClient = null;
  adapterMode = 'memory';
}

const getRealtimeInfo = () => ({ active: Boolean(ioInstance), adapterMode });

module.exports = {
  attachRealtime,
  closeRealtime,
  getRealtimeInfo,
  registerSseStream,
  registerUserNotificationStream,
  emitMessageToDepartureRoom,
  emitModerationUpdate,
  emitAnnouncementEvent,
  emitUserNotification,
  emitNotificationReadSync,
  revokeDepartureMembership,
  roomForDeparture,
  roomForUser,
};
