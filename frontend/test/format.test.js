import test from 'node:test';
import assert from 'node:assert/strict';
import {
  date,
  dateRange,
  distanceFormat,
  duration,
  durationLong,
  getFormatLocale,
  money,
  numberFormat,
  percentFormat,
  setFormatLanguage,
  shortDate,
  time,
} from '../src/lib/format.js';

test('getFormatLocale resolves regional Indian locales cleanly', () => {
  setFormatLanguage('mr');
  assert.equal(getFormatLocale(), 'mr-IN');
  setFormatLanguage('te-IN');
  assert.equal(getFormatLocale(), 'te-IN');
  setFormatLanguage('ml');
  assert.equal(getFormatLocale(), 'ml-IN');
  setFormatLanguage('gu');
  assert.equal(getFormatLocale(), 'gu-IN');
  setFormatLanguage('en');
  assert.equal(getFormatLocale(), 'en-IN');
});

test('money handles zero, valid numbers, invalid values, and multiple languages', () => {
  setFormatLanguage('en');
  assert.equal(money(0), '₹0');
  assert.equal(money(12999), '₹12,999');
  assert.equal(money(125000), '₹1,25,000');
  assert.equal(money(null), '—');
  assert.equal(money(undefined), '—');
  assert.equal(money(Number.NaN), '—');
  assert.equal(money(1500.49), '₹1,500');

  setFormatLanguage('mr');
  assert.ok(money(125000).includes('₹'));
  assert.notEqual(money(125000), '');
  assert.ok(numberFormat(125000).length > 0);
  setFormatLanguage('en');
});

test('percentFormat and distanceFormat format values safely across languages', () => {
  setFormatLanguage('en');
  assert.equal(percentFormat(24), '24%');
  assert.equal(distanceFormat(420), '420 km');
  assert.equal(distanceFormat(null), '—');

  setFormatLanguage('te');
  assert.ok(distanceFormat(420).includes('420'));
  assert.ok(percentFormat(24).includes('%'));
  setFormatLanguage('en');
});

test('date, shortDate, time, and dateRange format ISO timestamps across locales', () => {
  setFormatLanguage('en');
  assert.equal(date(null), '—');
  assert.equal(date('invalid-date'), '—');
  assert.match(date('2026-12-10T00:00:00Z'), /2026/);
  assert.match(shortDate('2026-12-10T00:00:00Z'), /Dec|2026|10/);
  assert.notEqual(time('2026-12-10T06:30:00Z'), '—');
  assert.equal(dateRange('2026-12-10', '2026-12-10'), date('2026-12-10'));
  assert.ok(dateRange('2026-12-10', '2026-12-14').includes('–'));

  for (const lang of ['mr', 'te', 'ml', 'gu']) {
    setFormatLanguage(lang);
    assert.notEqual(date('2026-12-10T00:00:00Z'), '—');
    assert.notEqual(shortDate('2026-12-10T00:00:00Z'), '—');
    assert.notEqual(time('2026-12-10T06:30:00Z'), '—');
  }
  setFormatLanguage('en');
});

test('duration and durationLong cover short, mixed, multi-day, and localized labels', () => {
  setFormatLanguage('en');
  assert.equal(duration(1), '1D');
  assert.equal(duration(4), '4D');
  assert.equal(duration(1, 2), '1D / 2N');
  assert.equal(duration(4, 3), '4D / 3N');
  assert.equal(duration(4, 0), '4D / 0N');
  assert.match(durationLong(1, 0), /1 day/);
  assert.match(durationLong(4, 3), /4 days/);
  assert.match(durationLong(4, 3), /3 nights/);

  setFormatLanguage('gu');
  assert.ok(duration(4).includes('4'));
  assert.ok(durationLong(4, 3).includes('4') && durationLong(4, 3).includes('3'));
  setFormatLanguage('en');
});
