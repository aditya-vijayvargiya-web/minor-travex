const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateRoutePrices } = require('../src/services/discovery/transportEstimate');
const { getDestinationWeather } = require('../src/services/discovery/weather');

test('estimateRoutePrices returns bus, train, and flight options for a known route', async () => {
  const out = await estimateRoutePrices({ from: 'Delhi', to: 'Manali' });
  assert.equal(out.from, 'Delhi');
  assert.equal(out.to, 'Manali');
  assert.equal(out.currency, 'INR');
  assert.ok(out.distanceKm > 300);
  assert.equal(out.modes.length, 3);
  const bus = out.modes.find((m) => m.mode === 'bus');
  const train = out.modes.find((m) => m.mode === 'train');
  const flight = out.modes.find((m) => m.mode === 'flight');
  assert.ok(bus.available && bus.minPrice < bus.maxPrice);
  assert.ok(train.available && train.minPrice < train.maxPrice);
  assert.ok(flight.available && flight.minPrice < flight.maxPrice);
  assert.ok(['bus', 'train', 'flight'].includes(out.cheapestMode));
  assert.ok(['bus', 'train', 'flight'].includes(out.fastestMode));
});

test('estimateRoutePrices marks flight as not recommended on very short routes', async () => {
  const out = await estimateRoutePrices({ from: 'Delhi', to: 'Agra' });
  const flight = out.modes.find((m) => m.mode === 'flight');
  assert.equal(flight.available, false);
  assert.equal(flight.minPrice, null);
});

test('estimateRoutePrices handles same origin and destination gracefully', async () => {
  const out = await estimateRoutePrices({ from: 'Delhi', to: 'Delhi' });
  assert.equal(out.distanceKm, 0);
  assert.equal(out.cheapestMode, null);
  assert.ok(out.modes.every((m) => m.available === false));
});

test('getDestinationWeather handles empty and unknown places gracefully', async () => {
  const empty = await getDestinationWeather('');
  assert.equal(empty.available, false);
  const unknown = await getDestinationWeather('NonExistentAtlantis12345');
  assert.equal(unknown.available, false);
});
