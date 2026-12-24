/* Bounded in-memory LRU cache with TTL and in-flight promise coalescing.
   Used for internal high-frequency lookups without mutating public wrapCached telemetry. */

function createLocalCache({ max = 500, defaultTtlMs = 60_000 } = {}) {
  const store = new Map();
  const inflight = new Map();

  function get(key) {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      store.delete(key);
      return undefined;
    }
    store.delete(key);
    store.set(key, entry);
    return entry.value;
  }

  function set(key, value, ttlMs = defaultTtlMs) {
    if (store.has(key)) store.delete(key);
    while (store.size >= max) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
    store.set(key, {
      value,
      expiresAt: Date.now() + Math.max(1, ttlMs),
    });
    return value;
  }

  function del(key) {
    inflight.delete(key);
    return store.delete(key);
  }

  function clearByPrefix(prefix) {
    for (const k of store.keys()) {
      if (k.startsWith(prefix)) store.delete(k);
    }
    for (const k of inflight.keys()) {
      if (k.startsWith(prefix)) inflight.delete(k);
    }
  }

  function clear() {
    store.clear();
    inflight.clear();
  }

  async function wrap(key, fn, { ttlMs = defaultTtlMs } = {}) {
    const hit = get(key);
    if (hit !== undefined) return hit;

    if (inflight.has(key)) {
      return inflight.get(key);
    }

    const p = (async () => {
      const val = await fn();
      if (val !== undefined) set(key, val, ttlMs);
      return val;
    })().finally(() => {
      if (inflight.get(key) === p) inflight.delete(key);
    });

    inflight.set(key, p);
    return p;
  }

  return { get, set, del, clearByPrefix, clear, wrap, size: () => store.size };
}

module.exports = { createLocalCache };
