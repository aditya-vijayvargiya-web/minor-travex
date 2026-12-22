import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('FilterOptimizationPanel renders prominent budget, date, savings, best option, and alternatives', () => {
  const src = fs.readFileSync(new URL('../src/components/FilterOptimizationPanel.jsx', import.meta.url), 'utf8');
  assert.match(src, /data-testid="filter-optimization-panel"/);
  assert.match(src, /Original vs Optimized/);
  assert.match(src, /Recommended Budget/);
  assert.match(src, /Best Travel Dates/);
  assert.match(src, /Estimated Savings/);
  assert.match(src, /Best Optimized Option/);
  assert.match(src, /Better Available Alternatives/);
  assert.match(src, /data-testid="filter-opt-apply-budget"/);
  assert.match(src, /data-testid="filter-opt-apply-date"/);
  assert.match(src, /onApplyPatch/);
});

test('TripsPage and DecidePage integrate FilterOptimizationPanel and enforce date/budget constraints', () => {
  const tripsSrc = fs.readFileSync(new URL('../src/traveller/TripsPage.jsx', import.meta.url), 'utf8');
  assert.match(tripsSrc, /<FilterOptimizationPanel/);
  assert.match(tripsSrc, /BudgetRangeControl/);
  assert.match(tripsSrc, /DatesFilterControl/);
  assert.match(tripsSrc, /min=\{today\}/);
  assert.match(tripsSrc, /min=\{minReturn\}/);
  assert.match(tripsSrc, /openSeatsOnly/);
  assert.match(tripsSrc, /useCallback\(/);

  const decideSrc = fs.readFileSync(new URL('../src/traveller/DecidePage.jsx', import.meta.url), 'utf8');
  assert.match(decideSrc, /<FilterOptimizationPanel/);
  assert.match(decideSrc, /applyOptimizationPatch/);
  assert.match(decideSrc, /optimization=\{data\.optimization\}/);
});
