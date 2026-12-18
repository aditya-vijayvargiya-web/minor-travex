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
