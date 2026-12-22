/* Deterministic Date-Based Pricing Rules Engine (zero randomness, zero fake fallbacks).
   Evaluates every calendar day & stay night across multi-month, leap-year, and year-boundary
   ranges to calculate seasonal factors, weekday vs weekend stay rates, public/special-date
   surcharges, group discounts, and itemized taxes. */

const { enumerateStayDates, isValidIsoDate, addDaysIso } = require('../../utils/dateValidation');

// Transparent pricing rule constants for estimate-based route packages.
// Verified MongoDB TripDeparture prices are NEVER altered by these rules.
const PRICING_RULES = Object.freeze({
  peakSeasonFactor: 1.08,
  offPeakSeasonFactor: 0.94,
  holidayMonthFactor: 1.06,
  holidayMonths: Object.freeze([5, 6, 10, 11, 12]),
  weekendStaySurchargeRate: 0.15, // +15% on Friday & Saturday hotel/stay nights
  holidayStaySurchargeRate: 0.10, // +10% on major national holiday / peak event nights
  groupDiscountMinTravellers: 6,
  groupDiscountRate: 0.05, // 5% discount on base stay + activities + local for groups of 6+
  gstRate: 0.05, // 5% estimated GST on travel package subtotal
  serviceBufferRate: 0.03, // 3% estimated local fee / booking buffer
});

// Fixed Indian national & peak travel-holiday dates (MM-DD) used deterministically when
// external holiday APIs (e.g. Nager.Date for IN) do not publish regional data.
const FIXED_SPECIAL_DATES_IN = Object.freeze({
  '01-01': "New Year's Day",
  '01-26': 'Republic Day',
  '08-15': 'Independence Day',
  '10-02': 'Gandhi Jayanti',
  '12-25': 'Christmas Day',
  '12-31': "New Year's Eve",
});

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildHolidayMap(externalHolidays = []) {
  const map = new Map();
  if (Array.isArray(externalHolidays)) {
    for (const h of externalHolidays) {
      if (h && isValidIsoDate(String(h.date || ''))) {
        const label = String(h.name || h.localName || 'Public Holiday').trim();
        if (label) map.set(String(h.date).trim(), label);
      }
    }
  }
  return map;
}

function getSpecialDateName(iso, holidayMap) {
  if (holidayMap.has(iso)) return holidayMap.get(iso);
  const mmdd = iso.slice(5, 10);
  if (Object.hasOwn(FIXED_SPECIAL_DATES_IN, mmdd)) return FIXED_SPECIAL_DATES_IN[mmdd];
  return '';
}

function evaluateSeasonForMonth(month, bestMonths = []) {
  if (bestMonths.length) {
    if (bestMonths.includes(month)) {
      return { factor: PRICING_RULES.peakSeasonFactor, tier: 'peak', label: 'Peak season' };
    }
    return { factor: PRICING_RULES.offPeakSeasonFactor, tier: 'off_peak', label: 'Off-peak season' };
  }
  if (PRICING_RULES.holidayMonths.includes(month)) {
    return { factor: PRICING_RULES.holidayMonthFactor, tier: 'high_demand', label: 'High-demand month' };
  }
  return { factor: 1, tier: 'standard', label: 'Standard season' };
}

/**
 * Computes date-aware pricing factors & calendar schedule for a trip.
 * Safe across leap years (Feb 28/29 -> Mar 1), month transitions, and year rollovers (Dec -> Jan).
 */
function computeDatePricingProfile({
  startDate = '',
  days = 3,
  nights = null,
  exploreData = null,
  externalHolidays = [],
  countryCode = 'IN',
} = {}) {
  const nDays = Math.max(1, Math.min(30, Number(days) || 3));
  const nNights = nights != null ? Math.max(1, Math.min(30, Number(nights))) : Math.max(1, nDays - 1);
  const cleanStart = String(startDate || '').trim();
  const hasValidDate = isValidIsoDate(cleanStart);
  const bestMonths = Array.isArray(exploreData?.profile?.bestMonths)
    ? exploreData.profile.bestMonths.map(Number).filter((m) => m >= 1 && m <= 12)
    : [];

  if (!hasValidDate) {
    return {
      hasDates: false,
      startDate: '',
      endDate: '',
      days: nDays,
      nights: nNights,
      seasonFactor: 1,
      seasonDeltaRate: 0,
      seasonLabel: 'Flexible dates (standard rate)',
      seasonBreakdown: [],
      monthsCovered: [],
      weekdayNights: nNights,
      weekendNights: 0,
      weekendNightShare: 0,
      weekendStaySurchargeRate: 0,
      holidayNights: 0,
      holidayDays: 0,
      specialDates: [],
      holidayNote: '',
      spansYearBoundary: false,
      includesLeapDay: false,
      dailySchedule: [],
      holidayDataSource: 'none',
    };
  }

  const endDate = addDaysIso(cleanStart, nDays - 1);
  const dayEntries = enumerateStayDates(cleanStart, nDays);
  const nightEntries = enumerateStayDates(cleanStart, nNights);
  const holidayMap = buildHolidayMap(externalHolidays);
  const useIndiaFixed = !countryCode || String(countryCode).toUpperCase() === 'IN';

  const lookupHoliday = (iso) => (useIndiaFixed ? getSpecialDateName(iso, holidayMap) : (holidayMap.get(iso) || ''));

  const monthCounts = new Map();
  let seasonSum = 0;
  let holidayDays = 0;
  let includesLeapDay = false;
  const specialDates = [];
  const dailySchedule = dayEntries.map((entry, idx) => {
    const seasonInfo = evaluateSeasonForMonth(entry.month, bestMonths);
    seasonSum += seasonInfo.factor;
    const holidayName = lookupHoliday(entry.iso);
    const isHoliday = Boolean(holidayName);
    if (isHoliday) {
      holidayDays += 1;
      specialDates.push({ date: entry.iso, name: holidayName });
    }
    if (entry.month === 2 && entry.day === 29) includesLeapDay = true;
    const mKey = `${entry.year}-${String(entry.month).padStart(2, '0')}`;
    const existing = monthCounts.get(mKey) || {
      month: entry.month,
      year: entry.year,
      label: `${MONTH_NAMES[entry.month - 1]} ${entry.year}`,
      tier: seasonInfo.tier,
      seasonLabel: seasonInfo.label,
      factor: seasonInfo.factor,
      days: 0,
    };
    existing.days += 1;
    monthCounts.set(mKey, existing);
    return {
      dayNumber: idx + 1,
      date: entry.iso,
      dayName: DAY_NAMES[entry.dayOfWeek],
      isWeekendDay: entry.isWeekendDay,
      isWeekendNight: idx < nNights ? entry.isWeekendNight : false,
      isHoliday,
      holidayName,
      seasonTier: seasonInfo.tier,
      seasonFactor: seasonInfo.factor,
      seasonLabel: seasonInfo.label,
    };
  });

  let weekendNights = 0;
  let weekdayNights = 0;
  let holidayNights = 0;
  for (const nEntry of nightEntries) {
    if (nEntry.isWeekendNight) weekendNights += 1;
    else weekdayNights += 1;
    if (lookupHoliday(nEntry.iso)) holidayNights += 1;
  }

  const seasonFactor = Number((seasonSum / dayEntries.length).toFixed(4));
  const seasonDeltaRate = Number((seasonFactor - 1).toFixed(4));
  const seasonBreakdown = [...monthCounts.values()];
  const spansYearBoundary = seasonBreakdown.length > 1 && new Set(seasonBreakdown.map((m) => m.year)).size > 1;

  let seasonLabel = 'Standard seasonal pricing';
  if (seasonBreakdown.length > 1) {
    const pct = Math.round(seasonDeltaRate * 100);
    const pctStr = pct > 0 ? `+${pct}%` : pct < 0 ? `${pct}%` : '0%';
    seasonLabel = `Blended seasonal rate across ${seasonBreakdown.map((m) => m.label).join(' → ')} (${pctStr})`;
  } else if (seasonDeltaRate > 0) {
    const pct = Math.round(seasonDeltaRate * 100);
    seasonLabel = `${seasonBreakdown[0].seasonLabel} demand (+${pct}%)`;
  } else if (seasonDeltaRate < 0) {
    const pct = Math.abs(Math.round(seasonDeltaRate * 100));
    seasonLabel = `${seasonBreakdown[0].seasonLabel} savings (-${pct}%)`;
  }

  const holidayNote = specialDates.length
    ? `Includes special date${specialDates.length > 1 ? 's' : ''}: ${specialDates.map((d) => `${d.name} (${d.date})`).join(', ')}`
    : '';

  return {
    hasDates: true,
    startDate: cleanStart,
    endDate,
    days: nDays,
    nights: nNights,
    seasonFactor,
    seasonDeltaRate,
    seasonLabel,
    seasonBreakdown,
    monthsCovered: seasonBreakdown.map((m) => m.label),
    weekdayNights,
    weekendNights,
    weekendNightShare: nNights > 0 ? Number((weekendNights / nNights).toFixed(4)) : 0,
    weekendStaySurchargeRate: weekendNights > 0 ? PRICING_RULES.weekendStaySurchargeRate : 0,
    holidayNights,
    holidayDays,
    specialDates,
    holidayNote,
    spansYearBoundary,
    includesLeapDay,
    dailySchedule,
    holidayDataSource: externalHolidays.length > 0 ? 'nager_and_fixed_in' : (useIndiaFixed ? 'fixed_in_calendar' : 'none'),
  };
}

module.exports = {
  PRICING_RULES,
  FIXED_SPECIAL_DATES_IN,
  computeDatePricingProfile,
};
