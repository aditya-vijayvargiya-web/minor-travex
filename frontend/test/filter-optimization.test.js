import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('TripsPage and DecidePage omit FilterOptimizationPanel and enforce date/budget constraints', () => {
  assert.equal(fs.existsSync(new URL('../src/components/FilterOptimizationPanel.jsx', import.meta.url)), false);

  const tripsSrc = fs.readFileSync(new URL('../src/traveller/TripsPage.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(tripsSrc, /FilterOptimizationPanel/);
  assert.match(tripsSrc, /BudgetRangeControl/);
  assert.match(tripsSrc, /data-testid="budget-range-slider"/);
  assert.match(tripsSrc, /data-testid="budget-slider-min"/);
  assert.match(tripsSrc, /data-testid="budget-slider-max"/);
  assert.match(tripsSrc, /data-testid="budget-slider-readout"/);
  assert.match(tripsSrc, /data-testid="trips-main-panel"/);
  assert.doesNotMatch(tripsSrc, /trips-main-panel[\s\S]{0,120}overflow-y-auto/);
  assert.match(tripsSrc, /DatesFilterControl/);
  assert.match(tripsSrc, /min=\{today\}/);
  assert.match(tripsSrc, /min=\{minReturn\}/);
  assert.match(tripsSrc, /openSeatsOnly/);
  assert.match(tripsSrc, /useCallback\(/);

  const decideSrc = fs.readFileSync(new URL('../src/traveller/DecidePage.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(decideSrc, /FilterOptimizationPanel/);
});
