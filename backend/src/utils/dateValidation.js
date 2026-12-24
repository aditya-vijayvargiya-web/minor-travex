/* Strict calendar-day date validation and IST-safe date math (zero dependencies).
   Uses UTC epoch arithmetic on explicit YYYY-MM-DD tuples so leap years, month boundaries,
   year rollovers, and IST (+05:30) server boundaries never drift or silently roll over. */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})(?:T|$)/;
const DEFAULT_TZ = 'Asia/Kolkata';
const IST_OFFSET = '+05:30';
const DAY_MS = 86400000;
const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

function isLeapYear(year) {
  const y = Number(year);
  return Number.isInteger(y) && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0);
}

function daysInMonth(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return 0;
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  if (m === 4 || m === 6 || m === 9 || m === 11) return 30;
  return 31;
}

function parseIsoDateParts(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (!ISO_DATE_RE.test(clean)) return null;
  const year = Number(clean.slice(0, 4));
  const month = Number(clean.slice(5, 7));
  const day = Number(clean.slice(8, 10));
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) return null;
  const maxDay = daysInMonth(year, month);
  if (!maxDay || !Number.isInteger(day) || day < 1 || day > maxDay) return null;
  return { year, month, day, iso: clean };
}

function isValidIsoDate(raw) {
  return parseIsoDateParts(raw) !== null;
}

function formatUtcParts(date) {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const IST_OFFSET_MS = 19800000;
const tzFormatterCache = new Map();

function getTzFormatter(tz) {
  let fmt = tzFormatterCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    tzFormatterCache.set(tz, fmt);
  }
  return fmt;
}

function todayIsoInTz(tz = DEFAULT_TZ, now = new Date()) {
  const dt = now instanceof Date ? now : new Date(now);
  const ms = dt.getTime();
  if (Number.isNaN(ms)) return todayIsoInTz(tz, new Date());
  // India Standard Time has no DST transitions since 1945; constant +05:30 offset avoids Intl overhead in hot loops.
  if (tz === DEFAULT_TZ && ms >= 0) {
    return formatUtcParts(new Date(ms + IST_OFFSET_MS));
  }
  try {
    const parts = getTzFormatter(tz).formatToParts(dt);
    const get = (type) => parts.find((p) => p.type === type)?.value || '';
    const iso = `${get('year')}-${get('month')}-${get('day')}`;
    if (isValidIsoDate(iso)) return iso;
  } catch {
    // Fall back to explicit IST offset if runtime lacks tz database support
  }
  return formatUtcParts(new Date(ms + IST_OFFSET_MS));
}

function parseIsoDateToIstStart(raw) {
  const parts = parseIsoDateParts(raw);
  if (!parts) return null;
  const d = new Date(`${parts.iso}T00:00:00.000${IST_OFFSET}`);
  return Number.isFinite(d.getTime()) ? d : null;
}

function parseIsoDateToIstEnd(raw) {
  const parts = parseIsoDateParts(raw);
  if (!parts) return null;
  const d = new Date(`${parts.iso}T23:59:59.999${IST_OFFSET}`);
  return Number.isFinite(d.getTime()) ? d : null;
}

function parseStrictDateInput(raw, { endOfDay = false } = {}) {
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? new Date(raw.getTime()) : null;
  }
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (!clean) return null;
  if (ISO_DATE_RE.test(clean)) {
    return endOfDay ? parseIsoDateToIstEnd(clean) : parseIsoDateToIstStart(clean);
  }
  const match = clean.match(ISO_DATETIME_DATE_PREFIX_RE);
  if (match) {
    // Reject impossible calendar dates embedded in ISO timestamps (e.g. 2026-02-29T10:00:00Z).
    if (!isValidIsoDate(match[1])) return null;
    const d = new Date(clean);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  return null;
}

function startOfTodayIst(now = new Date()) {
  return parseIsoDateToIstStart(todayIsoInTz(DEFAULT_TZ, now));
}

function addDaysIso(raw, deltaDays) {
  const parts = parseIsoDateParts(raw);
  if (!parts || !Number.isInteger(Number(deltaDays))) return '';
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + Number(deltaDays)));
  return formatUtcParts(dt);
}

function diffDaysIso(startRaw, endRaw) {
  const s = parseIsoDateParts(startRaw);
  const e = parseIsoDateParts(endRaw);
  if (!s || !e) return null;
  const sMs = Date.UTC(s.year, s.month - 1, s.day);
  const eMs = Date.UTC(e.year, e.month - 1, e.day);
  return Math.round((eMs - sMs) / DAY_MS);
}

function dayOfWeekIso(raw) {
  const parts = parseIsoDateParts(raw);
  if (!parts) return null;
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

// Hospitality weekend nights: Friday (5) and Saturday (6).
function isWeekendNightIso(raw) {
  const dow = dayOfWeekIso(raw);
  return dow === 5 || dow === 6;
}

// Calendar weekend days: Saturday (6) and Sunday (0).
function isWeekendDayIso(raw) {
  const dow = dayOfWeekIso(raw);
  return dow === 0 || dow === 6;
}

function enumerateStayDates(startRaw, count = 1) {
  const parts = parseIsoDateParts(startRaw);
  const n = Math.max(0, Math.min(60, Math.floor(Number(count) || 0)));
  if (!parts || n < 1) return [];
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + i));
    const iso = formatUtcParts(dt);
    const dow = dt.getUTCDay();
    out.push({
      iso,
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
      dayOfWeek: dow,
      isWeekendDay: dow === 0 || dow === 6,
      isWeekendNight: dow === 5 || dow === 6,
    });
  }
  return out;
}

function validateDateRange({
  startDate = '',
  endDate = '',
  requireFuture = false,
  allowSameDay = true,
  maxDays = 30,
  tz = DEFAULT_TZ,
  now = new Date(),
} = {}) {
  const s = String(startDate ?? '').trim();
  const e = String(endDate ?? '').trim();
  const today = todayIsoInTz(tz, now);

  if (s) {
    if (!ISO_DATE_RE.test(s)) {
      return { ok: false, errorCode: 'start_format', message: 'Start date must be in YYYY-MM-DD format' };
    }
    if (!isValidIsoDate(s)) {
      return { ok: false, errorCode: 'start_invalid_calendar', message: `Start date "${s}" is not a valid calendar date` };
    }
    if (requireFuture && s < today) {
      return { ok: false, errorCode: 'start_past', message: 'Start date cannot be in the past' };
    }
  }

  if (e) {
    if (!ISO_DATE_RE.test(e)) {
      return { ok: false, errorCode: 'end_format', message: 'End date must be in YYYY-MM-DD format' };
    }
    if (!isValidIsoDate(e)) {
      return { ok: false, errorCode: 'end_invalid_calendar', message: `End date "${e}" is not a valid calendar date` };
    }
    if (requireFuture && e < today) {
      return { ok: false, errorCode: 'end_past', message: 'End date cannot be in the past' };
    }
  }

  let days = null;
  if (s && e) {
    const diff = diffDaysIso(s, e);
    if (diff < 0 || (!allowSameDay && diff === 0)) {
      return { ok: false, errorCode: 'end_before_start', message: 'End date cannot be earlier than start date' };
    }
    days = diff + 1;
    if (maxDays != null && days > maxDays) {
      return { ok: false, errorCode: 'range_too_long', message: `Trip duration cannot exceed ${maxDays} days` };
    }
  }

  return { ok: true, startDate: s, endDate: e, days, today };
}

function toIstDateKey(value, tz = DEFAULT_TZ) {
  if (!value) return '';
  if (typeof value === 'string' && isValidIsoDate(value.trim())) return value.trim();
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  return todayIsoInTz(tz, dt);
}

module.exports = {
  ISO_DATE_RE,
  DEFAULT_TZ,
  IST_OFFSET,
  isLeapYear,
  daysInMonth,
  parseIsoDateParts,
  isValidIsoDate,
  todayIsoInTz,
  parseIsoDateToIstStart,
  parseIsoDateToIstEnd,
  parseStrictDateInput,
  startOfTodayIst,
  addDaysIso,
  diffDaysIso,
  dayOfWeekIso,
  isWeekendNightIso,
  isWeekendDayIso,
  enumerateStayDates,
  validateDateRange,
  toIstDateKey,
};
