/* Background L1/Redis pre-warmer run once right after database readiness on server boot.
   Populates hot public catalog, directory, and filter-facet caches so first visitor requests
   return immediately from memory without waiting on cold MongoDB aggregations. */

const { wrapCached } = require('./index');
const { queryTripCards } = require('../trips');
const { optimizeFilterResults } = require('../optimizer/filterOptimizer');

async function warmPublicCatalogCache({ log = console.log } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.DISABLE_CACHE_WARMUP === 'true') return;
  const started = Date.now();
  const tripsRouter = require('../../routes/trips');
  const indiaRouter = require('../../routes/india');

  // Stage 1: warm landing & filter facets first so initial visitor traffic avoids Atlas contention.
  await Promise.allSettled([
    tripsRouter.getHomeBundleData?.('en'),
    tripsRouter.getTripsMetaData?.(),
  ]);

  // Stage 2: warm secondary listing, explore bundle, and filter optimizer in background.
  await Promise.allSettled([
    wrapCached('trips:list:en:limit=12', {
      ttlSec: 120,
      staleTtlSec: 900,
      fetcher: async () => {
        const [result, optimization] = await Promise.all([
          queryTripCards({}, { availableOnly: false, sort: 'departure', page: 1, limit: 12, lang: 'en' }),
          optimizeFilterResults({ mode: 'catalog', filters: { availableOnly: false, sort: 'departure' } }).catch(() => null),
        ]);
        return { ...result, ...(optimization ? { optimization } : {}) };
      },
    }),
    wrapCached('trips:list:en:limit=12&optimize=false', {
      ttlSec: 120,
      staleTtlSec: 900,
      fetcher: () => queryTripCards({}, { availableOnly: false, sort: 'departure', page: 1, limit: 12, lang: 'en' }),
    }),
    wrapCached('trips:list:en:limit=6', {
      ttlSec: 120,
      staleTtlSec: 900,
      fetcher: async () => {
        const [result, optimization] = await Promise.all([
          queryTripCards({}, { availableOnly: false, sort: 'departure', page: 1, limit: 6, lang: 'en' }),
          optimizeFilterResults({ mode: 'catalog', filters: { availableOnly: false, sort: 'departure' } }).catch(() => null),
        ]);
        return { ...result, ...(optimization ? { optimization } : {}) };
      },
    }),
    indiaRouter.getExploreBundleData?.(),
    optimizeFilterResults({ mode: 'catalog', filters: {} }),
  ]);
  log(`[cache] warmed public catalog in ${Date.now() - started}ms`);
}

module.exports = { warmPublicCatalogCache };
