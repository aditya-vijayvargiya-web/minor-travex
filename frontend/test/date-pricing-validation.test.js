import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isLeapYear,
  daysInMonth,
  isValidIsoDate,
  addDaysIso,
  diffDaysIso,
  isWeekendDayIso,
} from '../src/lib/format.js';
import {
  isPhone,
  startDateError,
  endDateError,
  positivePriceError,
  integerRangeError,
  bookingDeadlineError,
  safeEmailError,
  httpUrlError,
} from '../src/lib/validation.js';

test('calendar date helpers handle leap years, month ends, and year rollovers', () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(2028), true);
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(isLeapYear(2026), false);

  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2026, 4), 30);
  assert.equal(daysInMonth(2026, 12), 31);

  assert.equal(isValidIsoDate('2028-02-29'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false);
  assert.equal(isValidIsoDate('2026-02-31'), false);
  assert.equal(isValidIsoDate('2026-04-31'), false);
  assert.equal(isValidIsoDate('2026-13-01'), false);
  assert.equal(isValidIsoDate('1900-02-29'), false);

  assert.equal(addDaysIso('2028-02-28', 1), '2028-02-29');
  assert.equal(addDaysIso('2028-02-28', 2), '2028-03-01');
  assert.equal(addDaysIso('2026-02-28', 1), '2026-03-01');
  assert.equal(addDaysIso('2026-04-30', 1), '2026-05-01');
  assert.equal(addDaysIso('2026-12-30', 4), '2027-01-03');
  assert.equal(diffDaysIso('2026-12-30', '2027-01-03'), 4);
  assert.equal(diffDaysIso('2028-02-28', '2028-03-01'), 2);
  assert.equal(isWeekendDayIso('2026-12-26'), true); // Saturday
  assert.equal(isWeekendDayIso('2026-12-25'), false); // Friday
});

test('validators reject impossible dates, punctuation-only phones, negative prices, and bad URLs', () => {
  assert.ok(startDateError('2026-02-29', '2026-12-19'));
  assert.ok(startDateError('2026-02-31', '2026-12-19'));
  assert.equal(startDateError('2028-02-29', '2026-12-19'), undefined);
  assert.ok(endDateError('2026-04-31', '2026-04-20', '2026-04-01'));
  assert.ok(endDateError('2027-02-10', '2027-01-01', '2026-12-19', { maxDays: 30 }));

  assert.equal(isPhone('1-------'), false);
  assert.equal(isPhone('--------'), false);
  assert.equal(isPhone('++919876543210'), false);
  assert.equal(isPhone('+91 98765 43210'), true);
  assert.equal(isPhone('+44-20-7946-0958'), true);

  assert.ok(positivePriceError('-100', { label: 'Price' }));
  assert.ok(positivePriceError('0', { label: 'Price', allowZero: false }));
  assert.equal(positivePriceError('0', { label: 'Price', allowZero: true }), undefined);
  assert.ok(positivePriceError('abc', { label: 'Price' }));
  assert.ok(integerRangeError('2.5', { label: 'Seats', min: 1, max: 500 }));
  assert.ok(integerRangeError('0', { label: 'Days', min: 1, max: 60 }));
  assert.equal(integerRangeError('12', { label: 'Seats', min: 1, max: 500 }), undefined);

  assert.ok(bookingDeadlineError('2026-12-10', '2026-12-25', '2026-12-19'));
  assert.ok(bookingDeadlineError('2026-12-28', '2026-12-25', '2026-12-19'));
  assert.equal(bookingDeadlineError('2026-12-22', '2026-12-25', '2026-12-19'), undefined);

  assert.ok(safeEmailError('bad-email', { required: true }));
  assert.equal(safeEmailError('user@example.com', { required: true }), undefined);
  assert.ok(httpUrlError('javascript:alert(1)', { label: 'Website' }));
  assert.equal(httpUrlError('https://travex.example.com', { label: 'Website' }), undefined);
});

test('TripPlannerPage debounces pricing refreshes and removes duplicate syncLiveBudget calls', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/traveller/TripPlannerPage.jsx', import.meta.url), 'utf8');
  assert.match(src, /pricingDebounceRef/);
  assert.match(src, /schedulePackagePricingRefresh/);
  assert.match(src, /optimization=\{optimization\}/);
  // Ensure no handler fires syncLiveBudget and refreshPackagePricing back-to-back
  assert.doesNotMatch(src, /syncLiveBudget\([^)]*\);\s*refreshPackagePricing\(/);
  assert.doesNotMatch(src, /if \(!errMsg\) refreshPackagePricing/);
});
