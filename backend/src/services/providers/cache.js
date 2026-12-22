/* Multi-tier external API response cache: L1 (in-memory LRU), L2 (Redis/Valkey when active),
   and L3 (MongoDB ExternalCache TTL collection). Tracks live vs cached provenance cleanly. */
const mongoose = require('mongoose');
const { ExternalCache } = require('../../models');
const { getJson, setJson, invalidatePrefix } = require('../cache');

async function getCached(key) {
  const cacheKey = `ext:${key}`;
  const fast = await getJson(cacheKey);
  if (fast && fast.data !== undefined) {
    return {
      hit: true,
      data: fast.data,
      fetchedAt: fast.fetchedAt,
      provider: fast.provider,
    };
  }

  const now = Date.now();
  if (mongoose.connection.readyState === 1) {
    try {
      const doc = await ExternalCache.findOne({ key, expiresAt: { $gt: new Date(now) } }).lean();
      if (doc) {
        const fetchedAt = new Date(doc.fetchedAt).toISOString();
        const remainingSec = Math.max(5, Math.floor((new Date(doc.expiresAt).getTime() - now) / 1000));
        await setJson(cacheKey, { data: doc.data, fetchedAt, provider: doc.provider }, remainingSec);
        return { hit: true, data: doc.data, fetchedAt, provider: doc.provider };
      }
    } catch {
      // Cache lookup failure should never block live provider fetches.
    }
  }
  return { hit: false };
}

async function setCached(key, { provider, data, ttlMs }) {
  const now = Date.now();
  const fetchedAt = new Date(now).toISOString();
  const expiresAt = now + Math.max(1000, ttlMs);
  const ttlSec = Math.max(5, Math.round((expiresAt - now) / 1000));

  await setJson(`ext:${key}`, { data, fetchedAt, provider }, ttlSec);

  if (mongoose.connection.readyState === 1) {
    try {
      await ExternalCache.findOneAndUpdate(
        { key },
        { key, provider, data, fetchedAt: new Date(now), expiresAt: new Date(expiresAt) },
        { upsert: true }
      );
    } catch {
      // Non-fatal cache write failure.
    }
  }
  return { fetchedAt };
}

const extInFlight = new Map();

async function cachedFetch(key, { provider, ttlMs, fetcher }) {
  const cached = await getCached(key);
  if (cached.hit) {
    return {
      ok: true,
      data: cached.data,
      dataStatus: 'cached',
      provider: cached.provider || provider,
      fetchedAt: cached.fetchedAt,
    };
  }

  if (extInFlight.has(key)) return extInFlight.get(key);

  const task = (async () => {
    try {
      const fresh = await fetcher();
      if (!fresh || fresh.ok === false) {
        return {
          ok: false,
          data: fresh?.data ?? null,
          error: fresh?.error || 'Provider unavailable',
          provider,
          dataStatus: 'unavailable',
          fetchedAt: null,
        };
      }

      const payload = fresh.data !== undefined ? fresh.data : fresh;
      const effectiveProvider = fresh.provider || provider;
      const { fetchedAt } = await setCached(key, { provider: effectiveProvider, data: payload, ttlMs });
      return {
        ok: true,
        data: payload,
        dataStatus: 'live',
        provider: effectiveProvider,
        fetchedAt,
      };
    } finally {
      extInFlight.delete(key);
    }
  })();

  extInFlight.set(key, task);
  return task;
}

function clearMemoryCache() {
  extInFlight.clear();
  return invalidatePrefix('ext:');
}

module.exports = { getCached, setCached, cachedFetch, clearMemoryCache };
