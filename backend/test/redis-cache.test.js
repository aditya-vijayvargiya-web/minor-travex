const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-redis-cache-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'redis-cache-test-secret-0123456789abcdef';

const { connectDB, disconnectDB } = require('../src/config/db');
const { seedIfEmpty, DEFAULT_DEMO_USER_EMAIL, DEFAULT_DEMO_USER_PASSWORD } = require('../src/seedData');
const { runFoundation } = require('../src/migrations/v0_1');
const app = require('../src/app');
const cache = require('../src/services/cache');
const { rateLimit } = require('../src/middleware/rateLimit');

let server;
let base;

function createMockRedisClient({ failMode = false } = {}) {
  const store = new Map();
  return {
    status: 'ready',
    isReady: true,
    _store: store,
    async get(k) {
      if (failMode) throw new Error('Simulated Redis timeout');
      return store.has(k) ? store.get(k) : null;
    },
    async set(k, v) {
      if (failMode) throw new Error('Simulated Redis write fail');
      store.set(k, v);
      return 'OK';
    },
    async del(...keys) {
      let n = 0;
      for (const k of keys) if (store.delete(k)) n += 1;
      return n;
    },
    async unlink(...keys) {
      return this.del(...keys);
    },
    async scan(cursor, _m, pattern) {
      const rx = new RegExp(`^${String(pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
      const matched = [...store.keys()].filter((k) => rx.test(k));
      return ['0', matched];
    },
    async eval(_script, _n, key) {
      if (failMode) throw new Error('Simulated Redis eval fail');
      const cur = (Number(store.get(key)) || 0) + 1;
      store.set(key, String(cur));
      return [cur, 60000];
    },
    async quit() {
      this.status = 'end';
      this.isReady = false;
    },
  };
}

function makeClient() {
  const jar = new Map();
  let csrf = '';
  const updateCookies = (res) => {
    for (const c of (res.headers.getSetCookie?.() || [])) {
      const nv = c.split(';')[0];
      const eq = nv.indexOf('=');
      if (eq > 0) jar.set(nv.slice(0, eq).trim(), nv.slice(eq + 1).trim());
    }
    const h = res.headers.get('x-csrf-token');
    if (h) csrf = h;
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  return {
    async post(p, body) {
      if (!csrf) updateCookies(await fetch(`${base}/api/auth/csrf`, { headers: { cookie: cookieHeader() } }));
      const res = await fetch(`${base}${p}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:5173',
          ...(cookieHeader() ? { cookie: cookieHeader() } : {}),
          ...(csrf ? { 'x-csrf-token': csrf } : {}),
        },
        body: JSON.stringify(body),
      });
      updateCookies(res);
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    },
    async get(p) {
      const res = await fetch(`${base}${p}`, { headers: cookieHeader() ? { cookie: cookieHeader() } : {} });
      updateCookies(res);
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    },
  };
}

before(async () => {
  await connectDB();
  await seedIfEmpty();
  await runFoundation({ log: () => {} });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

afterEach(async () => {
  await cache.closeRedis();
  cache.clearL1Cache();
  cache.resetCacheStats();
});

after(async () => {
  await cache.closeRedis();
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('L1 local fallback caches /api/trips/meta and /api/india/places when Redis is absent without caching seat availability', async () => {
  assert.equal(cache.isRedisReady(), false);
  assert.throws(() => cache.scopeUserKey('', 'prefs'), /userId/);
  assert.equal(cache.scopeUserKey('u1', 'prefs'), 'user:u1:prefs');

  const meta1 = await (await fetch(`${base}/api/trips/meta`)).json();
  const meta2 = await (await fetch(`${base}/api/trips/meta`)).json();
  assert.equal(meta1.success, true);
  assert.equal(meta2.data.totalTrips, meta1.data.totalTrips);

  const places1 = await (await fetch(`${base}/api/india/places`)).json();
  const places2 = await (await fetch(`${base}/api/india/places`)).json();
  assert.equal(places1.success, true);
  assert.equal(places2.data.length, places1.data.length);

  const st = cache.getCacheStats();
  assert.equal(st.backend, 'memory');
  assert.ok(st.l1Hits >= 2);
  assert.equal(st.misses, 2);

  // Verify live trip detail seats are never cached when a booking reserves seats
  const c = makeClient();
  const list = await c.get('/api/trips');
  const tripsArr = Array.isArray(list.data) ? list.data : (list.data?.items || []);
  const firstTrip = tripsArr.find((t) => t.nextDeparture && t.nextDeparture.seatsAvailable >= 2);
  assert.ok(firstTrip);
  const slug = firstTrip.slug;
  const beforeDetail = await c.get(`/api/trips/${slug}`);
  const seatsBefore = beforeDetail.data.departures[0].seatsAvailable;

  assert.equal((await c.post('/api/auth/login', { identifier: DEFAULT_DEMO_USER_EMAIL, password: DEFAULT_DEMO_USER_PASSWORD })).status, 200);
  const depId = beforeDetail.data.departures[0]._id;
  const bRes = await c.post('/api/bookings', {
    departureId: depId,
    seats: 1,
    contact: { name: 'Cache Guard', email: 'cacheguard@example.com', phone: '+91 98765 43210' },
    travelers: [{ fullName: 'Cache Guard', age: 29 }],
  });
  assert.equal(bRes.status, 201);

  const afterDetail = await c.get(`/api/trips/${slug}`);
  assert.equal(afterDetail.data.departures[0].seatsAvailable, seatsBefore - 1, 'live seat count must never be stale');

  // Cleanup booking cleanly
  assert.equal((await c.post(`/api/bookings/${bRes.data._id}/cancel`, { reason: 'test cleanup' })).status, 200);
});

test('Distributed Redis L2 caching, cross-instance cache reads, prefix invalidation, failure resilience, and Redis rate limiting work', async () => {
  const mockRedis = createMockRedisClient();
  await cache.initRedis({ client: mockRedis });
  assert.equal(cache.isRedisReady(), true);

  // Cold miss populates both L1 and Redis L2
  const r1 = await (await fetch(`${base}/api/trips/meta`)).json();
  assert.equal(r1.success, true);
  assert.ok(mockRedis._store.has('travex:trips:meta'));

  // Simulate another server instance by clearing local L1: should hit L2 Redis
  cache.clearL1Cache();
  const r2 = await (await fetch(`${base}/api/trips/meta`)).json();
  assert.equal(r2.data.totalTrips, r1.data.totalTrips);
  assert.equal(cache.getCacheStats().l2Hits, 1);

  // Prefix invalidation removes both L1 and Redis L2 keys cleanly
  await cache.invalidatePublicTravelCache();
  assert.equal(mockRedis._store.has('travex:trips:meta'), false);

  // Health endpoint exposes safe cache telemetry without leaking credentials
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.data.cache.backend, 'redis');
  assert.equal(health.data.cache.redisConnected, true);

  // Redis rate limiting increments atomically via Lua script
  const rl = rateLimit({ windowMs: 60000, max: 2, name: 'redis-test' });
  const runMiddleware = () => new Promise((resolve) => {
    const hdr = {};
    const req = { app: {}, ip: '10.0.0.5' };
    const res = {
      statusCode: 200,
      set(k, v) { hdr[k] = v; },
      on() {},
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ code: this.statusCode, hdr, body }); },
    };
    rl(req, res, () => resolve({ code: 200, hdr }));
  });
  assert.equal((await runMiddleware()).code, 200);
  assert.equal((await runMiddleware()).code, 200);
  const blocked = await runMiddleware();
  assert.equal(blocked.code, 429);

  // Simulated Redis failure must fall back cleanly to L1/fetcher/memory rate-limit without throwing 500
  const brokenRedis = createMockRedisClient({ failMode: true });
  await cache.closeRedis();
  cache.clearL1Cache();
  await cache.initRedis({ client: brokenRedis });
  const fallbackRes = await (await fetch(`${base}/api/india/places`)).json();
  assert.equal(fallbackRes.success, true);
  assert.ok(cache.getCacheStats().errors >= 1);

  const rlFallback = rateLimit({ windowMs: 60000, max: 2, name: 'redis-fallback-test' });
  const runRlFallback = () => new Promise((resolve) => {
    const hdr = {};
    const req = { app: {}, ip: '10.0.0.9' };
    const res = {
      statusCode: 200,
      set(k, v) { hdr[k] = v; },
      on() {},
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ code: this.statusCode, hdr, body }); },
    };
    rlFallback(req, res, () => resolve({ code: 200, hdr }));
  });
  assert.equal((await runRlFallback()).code, 200);
  assert.equal((await runRlFallback()).code, 200);
  assert.equal((await runRlFallback()).code, 429);

  // Mid-flight disconnect drops status back to L1 memory without crashing
  brokenRedis.status = 'end';
  brokenRedis.isReady = false;
  assert.equal(cache.isRedisReady(), false);
  assert.equal(cache.getCacheStats().backend, 'memory');

  // Stale-while-revalidate serves warm cached payload immediately and refreshes once in background
  await cache.closeRedis();
  cache.clearL1Cache();
  let swrCount = 0;
  const firstSwr = await cache.wrapCached('trips:swr_test', {
    ttlSec: 1,
    staleTtlSec: 5,
    fetcher: async () => {
      swrCount += 1;
      return { v: swrCount };
    },
  });
  assert.deepEqual(firstSwr, { v: 1 });
  await new Promise((r) => setTimeout(r, 1080));
  const staleServed = await cache.wrapCached('trips:swr_test', {
    ttlSec: 1,
    staleTtlSec: 5,
    fetcher: async () => {
      swrCount += 1;
      return { v: swrCount };
    },
  });
  assert.deepEqual(staleServed, { v: 1 });
  await new Promise((r) => setTimeout(r, 30));
  const refreshedSwr = await cache.wrapCached('trips:swr_test', {
    ttlSec: 5,
    staleTtlSec: 5,
    fetcher: async () => {
      swrCount += 1;
      return { v: swrCount };
    },
  });
  assert.deepEqual(refreshedSwr, { v: 2 });
  assert.equal(swrCount, 2);

  await cache.invalidatePublicTravelCache();
  const afterInvalidation = await cache.wrapCached('trips:swr_test', {
    ttlSec: 5,
    staleTtlSec: 5,
    fetcher: async () => {
      swrCount += 1;
      return { v: swrCount };
    },
  });
  assert.deepEqual(afterInvalidation, { v: 3 });
});
