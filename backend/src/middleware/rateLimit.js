const mongoose = require('mongoose');
const { incrRateBucket, isRedisReady } = require('../services/cache');
const { msg } = require('../locales/messages');
const { resolveRequestLang } = require('../utils/locale');

const rateLimitMsg = (req, key) => msg(req?.lang || resolveRequestLang(req), key);

/* Fixed-window rate limiter supporting distributed atomic Redis/Valkey counters when configured,
   MongoDB persistence when connected, and automatic in-memory fallback when offline or in DB-less unit tests. */
function rateLimit({ windowMs = 60000, max = 20, name = 'default', key = (req) => req.ip, onlyFailures = false, store = 'auto' } = {}) {
  const hits = new Map(); // fallback: bucketKey -> { count, reset }
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs);
  sweep.unref?.();

  let RateLimitBucket = null;
  const getBucketModel = () => {
    if (!RateLimitBucket) {
      RateLimitBucket = require('../models/RateLimitBucket');
    }
    return RateLimitBucket;
  };

  async function incrementMongoBucket(bucketKey, resetAt) {
    const Model = getBucketModel();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop -- single retry on initial upsert race
        return await Model.findOneAndUpdate(
          { key: bucketKey },
          { $inc: { count: 1 }, $setOnInsert: { resetAt } },
          { upsert: true, returnDocument: 'after' }
        ).lean();
      } catch (err) {
        if (err?.code === 11000 && attempt === 0) continue;
        throw err;
      }
    }
    return null;
  }

  function runMemory(k, now, req, res, next) {
    let entry = hits.get(k);
    if (!entry || entry.reset <= now) { entry = { count: 0, reset: now + windowMs }; hits.set(k, entry); }
    if (onlyFailures) {
      if (entry.count >= max) {
        res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
        return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: rateLimitMsg(req, 'http.rateLimitedAttempts') });
      }
      const counted = entry;
      res.on?.('finish', () => { if (res.statusCode >= 400) counted.count += 1; });
      return next();
    }
    entry.count += 1;
    res.set('RateLimit-Limit', String(max));
    res.set('RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: rateLimitMsg(req, 'http.rateLimitedShort') });
    }
    return next();
  }

  return function limiter(req, res, next) {
    if (process.env.RATE_LIMIT === 'off') return next();
    const now = Date.now();
    const rawKey = `${name}:${key(req)}`;
    const expressLike = Boolean(req?.app || typeof res?.on === 'function');
    const windowId = Math.floor(now / windowMs);
    const resetMs = (windowId + 1) * windowMs;
    const resetAt = new Date(resetMs);
    const bucketKey = `${rawKey}:${windowId}`;

    if (store !== 'memory' && store !== 'mongo' && expressLike && isRedisReady() && !onlyFailures) {
      return incrRateBucket(bucketKey, windowMs)
        .then((r) => {
          if (!r) return runMemory(rawKey, now, req, res, next);
          res.set('RateLimit-Limit', String(max));
          res.set('RateLimit-Remaining', String(Math.max(0, max - r.count)));
          if (r.count > max) {
            res.set('Retry-After', String(Math.max(1, Math.ceil(r.pttlMs / 1000))));
            return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: rateLimitMsg(req, 'http.rateLimitedShort') });
          }
          return next();
        })
        .catch(() => runMemory(rawKey, now, req, res, next));
    }

    // Explicit 'fast' avoids Atlas round-trips on read/search endpoints when Redis is unconfigured.
    if (store === 'fast') {
      return runMemory(rawKey, now, req, res, next);
    }

    const useMongo = mongoose.connection?.readyState === 1
      && (store === 'mongo' || (store !== 'memory' && expressLike));
    if (!useMongo) return runMemory(rawKey, now, req, res, next);

    const Model = getBucketModel();

    if (onlyFailures) {
      return Model.findOne({ key: bucketKey }).lean()
        .then((existing) => {
          if (existing && existing.count >= max) {
            res.set('Retry-After', String(Math.max(1, Math.ceil((resetMs - now) / 1000))));
            return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: rateLimitMsg(req, 'http.rateLimitedAttempts') });
          }
          res.on?.('finish', () => {
            if (res.statusCode >= 400) {
              incrementMongoBucket(bucketKey, resetAt).catch(() => { });
            }
          });
          return next();
        })
        .catch(() => runMemory(rawKey, now, req, res, next));
    }

    return incrementMongoBucket(bucketKey, resetAt)
      .then((doc) => {
        const count = doc?.count || 1;
        res.set('RateLimit-Limit', String(max));
        res.set('RateLimit-Remaining', String(Math.max(0, max - count)));
        if (count > max) {
          res.set('Retry-After', String(Math.max(1, Math.ceil((resetMs - now) / 1000))));
          return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: rateLimitMsg(req, 'http.rateLimitedShort') });
        }
        return next();
      })
      .catch(() => runMemory(rawKey, now, req, res, next));
  };
}

module.exports = { rateLimit };
