import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readRecentRoutes, pushRecentRoute, clearRecentRoutes } from '../src/lib/plannerStorage.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('plannerStorage: recent routes deduplicate case-insensitively, cap at 8, and ignore incomplete pairs', () => {
  const store = createMemoryStorage();
  assert.deepEqual(readRecentRoutes(store), []);
  assert.deepEqual(pushRecentRoute('Indore', '', store), []);

  pushRecentRoute('Indore', 'Manali', store);
  pushRecentRoute('Bhopal', 'Goa', store);
  pushRecentRoute('indore', 'manali', store);

  const list = readRecentRoutes(store);
  assert.equal(list.length, 2);
  assert.equal(list[0].from, 'indore');
  assert.equal(list[0].to, 'manali');

  for (let i = 0; i < 10; i += 1) {
    pushRecentRoute(`CityA${i}`, `CityB${i}`, store);
  }
  assert.equal(readRecentRoutes(store).length, 8);

  clearRecentRoutes(store);
  assert.deepEqual(readRecentRoutes(store), []);
});

test('travelDraft never preserves selections across reloads and catalog coalesces duplicate requests', async () => {
  const { readTravelDraft, writeTravelDraft } = await import('../src/lib/travelDraft.js');
  const { default: api } = await import('../src/lib/api.js');
  const { getLandscapes, listTrips, clearCatalogCache } = await import('../src/lib/catalog.js');

  const initial = readTravelDraft();
  assert.equal(initial.from, '');
  assert.equal(initial.to, '');
  assert.equal(initial.days, '');
  assert.equal(initial.travellers, '');
  assert.deepEqual(initial.travellerAges, []);

  writeTravelDraft({ from: 'Indore', to: 'Manali', days: '4', travellers: '2', travellerAges: ['28', '30'] });
  const afterWrite = readTravelDraft();
  assert.equal(afterWrite.from, '');
  assert.equal(afterWrite.to, '');
  assert.deepEqual(afterWrite.travellerAges, []);

  clearCatalogCache();
  const origAdapter = api.defaults.adapter;
  let networkHits = 0;
  api.defaults.adapter = async (config) => {
    networkHits += 1;
    return {
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: { success: true, data: config.url === '/india/landscapes' ? [{ slug: 'himalayas' }] : { items: [], total: 0 } },
    };
  };
  try {
    const [l1, l2] = await Promise.all([getLandscapes(), getLandscapes()]);
    assert.deepEqual(l1, [{ slug: 'himalayas' }]);
    assert.deepEqual(l2, l1);
    assert.equal(networkHits, 1);

    await listTrips({ available: true, limit: 6, optimize: false });
    await listTrips({ available: true, limit: 6, optimize: false });
    assert.equal(networkHits, 2);
  } finally {
    api.defaults.adapter = origAdapter;
    clearCatalogCache();
  }
});
