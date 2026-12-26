const { createLocalCache } = require('./localCache');
const { onInvalidate } = require('./invalidationHub');

// Internal L1 cache for lightweight catalog/entity/location lookups (does not mutate wrapCached metrics).
const catalogCache = createLocalCache({ max: 600, defaultTtlMs: 60_000 });

onInvalidate('public', () => {
  catalogCache.clear();
});

onInvalidate('departures', () => {
  catalogCache.clearByPrefix('trips:catalogLight');
  catalogCache.clearByPrefix('trips:listAll:');
});

module.exports = {
  catalogCache,
  clearCatalogCache: () => catalogCache.clear(),
};
