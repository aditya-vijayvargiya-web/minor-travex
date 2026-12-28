/* Reusable distributed L1 (in-process LRU) + L2 (Redis / Valkey via ioredis) caching service.
   - Supports Render Key Value (`REDIS_URL`), Valkey (`VALKEY_URL`), TLS (`rediss://`), and mock Redis injection for tests.
   - Falls back cleanly to in-process L1 LRU when Redis is unset or offline without crashing callers.
   - Never shares private user data across accounts (`scopeUserKey` enforces strict userId prefixing). */

const Redis = require('ioredis');
const { cleanEnv } = require('../../config/sentinel');
const { recordCacheFailure } = require('../observability');
const { onInvalidate } = require('./invalidationHub');
const { clearCatalogCache } = require('./catalogCache');

const KEY_PREFIX = cleanEnv(process.env.CACHE_PREFIX) || 'travex:';
const MAX_L1_ENTRIES = Math.max(100, Number(process.env.CACHE_MAX_MEMORY_ITEMS) || 1000);

const l1Store = new Map();
const l1FreshUntil = new Map();
const inFlight = new Map();

let redisClient = null;
let redisReady = false;
let initPromise = null;

const stats = {
  hits: 0,
  misses: 0,
  l1Hits: 0,
  l2Hits: 0,
  sets: 0,
  invalidations: 0,
  errors: 0,
  lastError: '',
};

function pruneL1() {
  while (l1Store.size > MAX_L1_ENTRIES) {
    const oldest = l1Store.keys().next().value;
    if (oldest === undefined) break;
    l1Store.delete(oldest);
    l1FreshUntil.delete(oldest);
  }
}

function getL1(fullKey) {
  const entry = l1Store.get(fullKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    l1Store.delete(fullKey);
    l1FreshUntil.delete(fullKey);
    return null;
  }
  // Refresh LRU insertion order
  l1Store.delete(fullKey);
  l1Store.set(fullKey, entry);
  return entry.value;
}

function setL1(fullKey, value, ttlSec) {
  const ttlMs = Math.max(1000, Math.round(Number(ttlSec) || 60) * 1000);
  if (l1Store.has(fullKey)) l1Store.delete(fullKey);
  l1Store.set(fullKey, { value, expiresAt: Date.now() + ttlMs });
  pruneL1();
}

function buildKey(key) {
  const clean = String(key || '').replace(/^:+/, '');
  return clean.startsWith(KEY_PREFIX) ? clean : `${KEY_PREFIX}${clean}`;
}

function scopeUserKey(userId, suffix) {
  const uid = String(userId || '').trim();
  if (!uid) throw new Error('User-scoped cache key requires a non-empty userId');
  return `user:${uid}:${String(suffix || '').replace(/^:+/, '')}`;
}

function resolveRedisUrl(env = process.env) {
  return cleanEnv(env.REDIS_URL || env.VALKEY_URL || '');
}

async function initRedis({ url, client = null, env = process.env } = {}) {
  if (client) {
    redisClient = client;
    redisReady = client.status === 'ready' || Boolean(client.isReady);
    return { enabled: true, connected: redisReady };
  }

  const targetUrl = url !== undefined ? cleanEnv(url) : resolveRedisUrl(env);
  if (!targetUrl) {
    redisClient = null;
    redisReady = false;
    return { enabled: false, connected: false };
  }

  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const tls = targetUrl.startsWith('rediss://') ? { rejectUnauthorized: env.REDIS_TLS_REJECT_UNAUTHORIZED !== 'false' } : undefined;
      const instance = new Redis(targetUrl, {
        lazyConnect: true,
        connectTimeout: 1500,
        commandTimeout: 1200,
        keepAlive: 10000,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        retryStrategy: (times) => {
          if (env.VERCEL || env.NODE_ENV === 'test') {
            return times > 3 ? null : Math.min(1500, times * 250);
          }
          return Math.min(30_000, times * 1000);
        },
        ...(tls ? { tls } : {}),
      });

      instance.on('ready', () => { redisReady = true; });
      instance.on('end', () => { redisReady = false; });
      instance.on('close', () => { redisReady = false; });
      instance.on('error', (err) => {
        redisReady = false;
        stats.errors += 1;
        stats.lastError = err?.message || 'Redis error';
        recordCacheFailure(err, 'redis_event');
      });

      redisClient = instance;
      await instance.connect();
      redisReady = instance.status === 'ready';
      return { enabled: true, connected: redisReady };
    } catch (err) {
      redisReady = false;
      stats.errors += 1;
      stats.lastError = err?.message || 'Redis connection failed';
      recordCacheFailure(err, 'redis_connect');
      console.warn(`[cache] Redis/Valkey unavailable (${stats.lastError}); running cleanly with L1 in-memory fallback.`);
      return { enabled: true, connected: false, error: stats.lastError };
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

async function closeRedis() {
  const c = redisClient;
  redisClient = null;
  redisReady = false;
  inFlight.clear();
  if (!c) return;
  try {
    if (typeof c.quit === 'function') await c.quit();
    else if (typeof c.disconnect === 'function') c.disconnect();
  } catch {
    try { c.disconnect?.(); } catch { /* ignore shutdown close error */ }
  }
}

function isRedisReady() {
  if (!redisClient) return false;
  if (typeof redisClient.status === 'string') {
    return redisClient.status === 'ready';
  }
  return Boolean(redisReady || redisClient.isReady);
}

function getRedisClient() {
  return isRedisReady() ? redisClient : null;
}

async function getJson(key) {
  const fullKey = buildKey(key);
  const local = getL1(fullKey);
  if (local !== null) {
    stats.hits += 1;
    stats.l1Hits += 1;
    return local;
  }

  const client = getRedisClient();
  if (client) {
    try {
      const raw = await client.get(fullKey);
      if (raw != null) {
        const parsed = JSON.parse(raw);
        setL1(fullKey, parsed, 10);
        stats.hits += 1;
        stats.l2Hits += 1;
        return parsed;
      }
    } catch (err) {
      stats.errors += 1;
      stats.lastError = err?.message || 'Redis get failed';
    }
  }

  stats.misses += 1;
  return null;
}

async function setJson(key, value, ttlSec = 180) {
  const fullKey = buildKey(key);
  const ttl = Math.max(1, Math.round(Number(ttlSec) || 180));
  setL1(fullKey, value, ttl);
  stats.sets += 1;

  const client = getRedisClient();
  if (client) {
    try {
      await client.set(fullKey, JSON.stringify(value), 'EX', ttl);
    } catch (err) {
      stats.errors += 1;
      stats.lastError = err?.message || 'Redis set failed';
    }
  }
}

async function delCache(key) {
  const fullKey = buildKey(key);
  l1Store.delete(fullKey);
  l1FreshUntil.delete(fullKey);
  stats.invalidations += 1;

  const client = getRedisClient();
  if (client) {
    try {
      await client.del(fullKey);
    } catch (err) {
      stats.errors += 1;
      stats.lastError = err?.message || 'Redis del failed';
    }
  }
}

async function invalidatePrefix(prefix) {
  const fullPrefix = buildKey(prefix);
  for (const k of [...l1Store.keys()]) {
    if (k.startsWith(fullPrefix)) {
      l1Store.delete(k);
      l1FreshUntil.delete(k);
    }
  }
  stats.invalidations += 1;

  const client = getRedisClient();
  if (!client || typeof client.scan !== 'function') return;

  try {
    let cursor = '0';
    let guard = 0;
    do {
      // eslint-disable-next-line no-await-in-loop -- cursor-based SCAN loop
      const [nextCursor, keys] = await client.scan(cursor, 'MATCH', `${fullPrefix}*`, 'COUNT', 100);
      cursor = String(nextCursor || '0');
      if (Array.isArray(keys) && keys.length) {
        if (typeof client.unlink === 'function') {
          // eslint-disable-next-line no-await-in-loop -- non-blocking Redis UNLINK batch
          await client.unlink(...keys);
        } else {
          // eslint-disable-next-line no-await-in-loop -- fallback Redis DEL batch
          await client.del(...keys);
        }
      }
      guard += 1;
    } while (cursor !== '0' && guard < 100);
  } catch (err) {
    stats.errors += 1;
    stats.lastError = err?.message || 'Redis invalidatePrefix failed';
  }
}

async function invalidatePublicTravelCache() {
  clearCatalogCache();
  await Promise.all([
    invalidatePrefix('trips:'),
    invalidatePrefix('india:'),
    invalidatePrefix('discover:'),
  ]).catch(() => {});
}

onInvalidate('public', () => {
  // Synchronously clear L1 maps on DB mutation; schedule Redis prefix cleanup cleanly when ready.
  for (const key of l1Store.keys()) {
    const raw = KEY_PREFIX && key.startsWith(KEY_PREFIX) ? key.slice(KEY_PREFIX.length) : key;
    if (raw.startsWith('trips:') || raw.startsWith('india:') || raw.startsWith('discover:')) {
      l1Store.delete(key);
      l1FreshUntil.delete(key);
    }
  }
  clearCatalogCache();
  if (isRedisReady()) {
    invalidatePrefix('trips:').catch(() => {});
    invalidatePrefix('india:').catch(() => {});
    invalidatePrefix('discover:').catch(() => {});
  }
});

onInvalidate('departures', () => {
  // Seat/departure changes only affect trip listings, details, facets, and snapshots — keep
  // static Place/Landscape/Geo directory and planner caches warm.
  for (const key of l1Store.keys()) {
    const raw = KEY_PREFIX && key.startsWith(KEY_PREFIX) ? key.slice(KEY_PREFIX.length) : key;
    if (raw.startsWith('trips:')) {
      l1Store.delete(key);
      l1FreshUntil.delete(key);
    }
  }
  if (isRedisReady()) {
    invalidatePrefix('trips:').catch(() => {});
  }
});

async function wrapCached(key, { ttlSec = 180, staleTtlSec = 0, fetcher } = {}) {
  const fullKey = buildKey(key);
  const existing = await getJson(key);
  const freshSec = Math.max(1, Math.round(Number(ttlSec) || 180));
  const staleSec = Math.max(0, Math.round(Number(staleTtlSec) || 0));
  const storeTtlSec = freshSec + staleSec;

  const runFetch = () => {
    if (inFlight.has(fullKey)) return inFlight.get(fullKey);
    const p = (async () => {
      try {
        const value = await fetcher();
        if (value !== undefined && value !== null) {
          l1FreshUntil.set(fullKey, Date.now() + freshSec * 1000);
          await setJson(key, value, storeTtlSec);
        }
        return value;
      } finally {
        inFlight.delete(fullKey);
      }
    })();
    inFlight.set(fullKey, p);
    return p;
  };

  if (existing !== null) {
    if (staleSec > 0) {
      const freshUntil = l1FreshUntil.get(fullKey);
      if (freshUntil && Date.now() > freshUntil && !inFlight.has(fullKey)) {
        runFetch().catch(() => {});
      }
    }
    return existing;
  }

  return runFetch();
}

const RATE_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local pttl = redis.call('PTTL', KEYS[1])
return { current, pttl }
`;

async function incrRateBucket(bucketKey, windowMs) {
  const client = getRedisClient();
  if (!client) return null;
  const fullKey = buildKey(`rl:${bucketKey}`);
  const win = Math.max(1000, Number(windowMs) || 60000);
  try {
    let res;
    if (typeof client.eval === 'function') {
      res = await client.eval(RATE_LUA, 1, fullKey, String(win));
    } else if (typeof client.incr === 'function') {
      const count = await client.incr(fullKey);
      if (count === 1 && typeof client.pexpire === 'function') await client.pexpire(fullKey, win);
      res = [count, win];
    } else {
      return null;
    }
    const count = Number(Array.isArray(res) ? res[0] : res) || 1;
    const pttlMs = Math.max(1000, Number(Array.isArray(res) ? res[1] : win) || win);
    return { count, pttlMs };
  } catch (err) {
    stats.errors += 1;
    stats.lastError = err?.message || 'Redis rate limit failed';
    return null;
  }
}

function clearL1Cache() {
  l1Store.clear();
  l1FreshUntil.clear();
  clearCatalogCache();
}

function resetCacheStats() {
  stats.hits = 0;
  stats.misses = 0;
  stats.l1Hits = 0;
  stats.l2Hits = 0;
  stats.sets = 0;
  stats.invalidations = 0;
  stats.errors = 0;
  stats.lastError = '';
}

function getCacheStats() {
  const total = stats.hits + stats.misses;
  return {
    backend: isRedisReady() ? 'redis' : 'memory',
    redisConfigured: Boolean(resolveRedisUrl()),
    redisConnected: isRedisReady(),
    l1Entries: l1Store.size,
    hits: stats.hits,
    misses: stats.misses,
    l1Hits: stats.l1Hits,
    l2Hits: stats.l2Hits,
    sets: stats.sets,
    invalidations: stats.invalidations,
    errors: stats.errors,
    hitRatioPct: total > 0 ? Number(((stats.hits / total) * 100).toFixed(1)) : 0,
  };
}

module.exports = {
  initRedis,
  closeRedis,
  isRedisReady,
  getRedisClient,
  getJson,
  setJson,
  delCache,
  invalidatePrefix,
  invalidatePublicTravelCache,
  wrapCached,
  incrRateBucket,
  scopeUserKey,
  clearL1Cache,
  resetCacheStats,
  getCacheStats,
};
