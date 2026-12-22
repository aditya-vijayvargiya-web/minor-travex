// Shared form rules. They mirror the server (server/src/utils/text.js), which is the real check.
import i18n from '../i18n/index.js';
import { computeDynamicBudgetBounds, BUDGET_ABS_MAX_INR } from './budgetBounds.js';
import { getFormatLocale, isValidIsoDate, diffDaysIso } from './format.js';

const vt = (key, opts) => i18n.t(`common:validation.${key}`, opts);

// Optional leading +, 8-15 actual digits, total trimmed length 8-17 with spaces or hyphens.
// Mirrors backend/src/utils/text.js; rejects strings like "1-------" or "++123456".
export const PHONE_PATTERN = /^\+?\d[\d\s-]{6,15}\d$/;
export const PHONE_MAX_LENGTH = 17;
export const EMERGENCY_CONTACT_MAX_LENGTH = 120;

export const isPhone = (value) => {
  const s = String(value ?? '').trim();
  if (!PHONE_PATTERN.test(s)) return false;
  const digits = s.replace(/\D/g, '').length;
  return digits >= 8 && digits <= 15;
};

// For optional phone fields: blank is fine, anything else must look like a phone number.
export const optionalPhoneError = (value) =>
  String(value ?? '').trim() && !isPhone(value) ? vt('optionalPhone') : undefined;

export function coordinatePairErrors(latRaw, lngRaw, label) {
  const lbl = label || vt('locationDefault');
  const hasLat = latRaw !== '' && latRaw !== null && latRaw !== undefined;
  const hasLng = lngRaw !== '' && lngRaw !== null && lngRaw !== undefined;
  if (!hasLat && !hasLng) return {};
  if (hasLat !== hasLng) {
    return {
      lat: vt('coordBoth', { label: lbl.toLowerCase() }),
      lng: vt('coordPair'),
    };
  }
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  const errs = {};
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) errs.lat = vt('latRange');
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) errs.lng = vt('lngRange');
  return errs;
}

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'tempmail.com', 'temp-mail.org', '10minutemail.com', 'guerrillamail.com',
  'yopmail.com', 'trashmail.com', 'fakeinbox.com', 'throwawaymail.com', 'sharklasers.com',
  'getnada.com', 'dispostable.com', 'maildrop.cc', 'mintemail.com', 'mohmal.com',
]);

const TYPO_DOMAINS = {
  'gamil.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
};

const WEAK_PASSWORDS = new Set(['12345678', '123456789', '1234567890', 'qwertyui', 'abcdefgh', 'password']);
const NAME_ALLOWED_RE = /^[\p{L}\p{N}\s.'-]+$/u;
const HAS_TWO_LETTERS_RE = /\p{L}.*\p{L}/u;
const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;

export function nameError(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) return vt('nameMin');
  if (name.length > 100) return vt('nameMax');
  if (!NAME_ALLOWED_RE.test(name) || !HAS_TWO_LETTERS_RE.test(name)) {
    return vt('nameInvalidChars');
  }
  return undefined;
}

export function usernameError(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return undefined;
  if (!USERNAME_RE.test(raw)) {
    return vt('usernameLength');
  }
  if (/^\d+$/.test(raw)) {
    return vt('usernameLetter');
  }
  return undefined;
}

export function emailDomainError(value) {
  const clean = String(value ?? '').toLowerCase().trim();
  if (!clean || clean.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return vt('emailValid');
  }
  const [local, domain] = clean.split('@');
  if (!local || !domain || local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return vt('emailValid');
  }
  const labels = domain.split('.');
  const tld = labels[labels.length - 1];
  if (labels.some((l) => !l || l.startsWith('-') || l.endsWith('-')) || !/^[a-z]{2,24}$/.test(tld)) {
    return vt('emailDomainInvalid');
  }
  if (TYPO_DOMAINS[domain]) {
    return vt('emailTypo', { domain, suggestion: TYPO_DOMAINS[domain] });
  }
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return vt('emailDisposable');
  }
  return undefined;
}

export function loginIdentifierError(value) {
  const clean = String(value ?? '').trim();
  if (!clean) return vt('loginIdentifierRequired');
  if (clean.includes('@')) {
    if (clean.length > 254 || !/^[^\s@]+@(?:[^\s@]+\.[^\s@]+|travex)$/.test(clean.toLowerCase())) {
      return vt('loginEmailInvalid');
    }
    return undefined;
  }
  const digits = clean.replace(/\D/g, '');
  if (/^[\d+\s()-]+$/.test(clean) && digits.length >= 6) {
    return isPhone(clean) || (digits.length >= 8 && digits.length <= 15) ? undefined : vt('loginPhoneInvalid');
  }
  return usernameError(clean) ? vt('loginIdentifierInvalid') : undefined;
}

export function passwordError(value, { isLogin = false } = {}) {
  const pw = String(value ?? '');
  if (isLogin) return pw ? undefined : vt('passwordRequired');
  if (pw.length < 8) return vt('passwordMin');
  if (pw.length > 128) return vt('passwordMax');
  if (/^(.)\1+$/.test(pw) || WEAK_PASSWORDS.has(pw.toLowerCase())) {
    return vt('passwordWeak');
  }
  return undefined;
}

export function passwordStrength(value) {
  const pw = String(value ?? '');
  if (!pw) return { score: 0, label: '', color: '' };
  if (pw.length < 8 || /^(.)\1+$/.test(pw) || WEAK_PASSWORDS.has(pw.toLowerCase())) {
    return { score: 1, label: vt('strengthWeak'), color: 'bg-danger' };
  }
  let points = 1;
  if (pw.length >= 10) points += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) points += 1;
  if (/\d/.test(pw)) points += 1;
  if (/[^A-Za-z0-9]/.test(pw)) points += 1;
  if (points <= 2) return { score: 2, label: vt('strengthFair'), color: 'bg-warning' };
  if (points === 3) return { score: 3, label: vt('strengthGood'), color: 'bg-brand' };
  return { score: 4, label: vt('strengthStrong'), color: 'bg-success' };
}

export const TRIP_DAYS_MIN = 1;
export const TRIP_DAYS_MAX = 30;
export const TRAVELLERS_MIN = 1;
export const TRAVELLERS_MAX = 20;
export const BUDGET_MAX_INR = BUDGET_ABS_MAX_INR;

export function tripDaysError(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  if (!/^-?\d+$/.test(raw)) return vt('tripDaysWhole');
  const n = Number(raw);
  if (!Number.isInteger(n) || n < TRIP_DAYS_MIN) return vt('tripDaysMin');
  if (n > TRIP_DAYS_MAX) return vt('tripDaysMax', { max: TRIP_DAYS_MAX });
  return undefined;
}

export function travellersCountError(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return vt('travellersRequired');
  if (!/^-?\d+$/.test(raw)) return vt('travellersWhole');
  const n = Number(raw);
  if (!Number.isInteger(n) || n < TRAVELLERS_MIN || n > TRAVELLERS_MAX) {
    return vt('travellersRange', { min: TRAVELLERS_MIN, max: TRAVELLERS_MAX });
  }
  return undefined;
}

export function budgetLimitError(value, bounds = null) {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return vt('budgetInvalid');
  if (n < 0) return vt('budgetNegative');
  const effective = bounds && Number.isFinite(Number(bounds.minInr))
    ? bounds
    : computeDynamicBudgetBounds();
  const minInr = Math.max(1000, Number(effective.minInr) || 1000);
  const maxInr = Math.min(BUDGET_MAX_INR, Math.max(minInr + 5000, Number(effective.maxInr) || BUDGET_MAX_INR));
  const loc = getFormatLocale();
  const minFormatted = minInr.toLocaleString(loc);
  const maxFormatted = maxInr.toLocaleString(loc);
  if (n < minInr) {
    return effective.reason
      ? vt('budgetMinReason', { min: minFormatted, reason: effective.reason })
      : vt('budgetMin', { min: minFormatted });
  }
  if (n > maxInr) {
    return vt('budgetMax', { max: maxFormatted });
  }
  return undefined;
}

export function waypointStopError(value, idx = 0, { waypoints = [], fromText = '', toText = '', fromLoc = null, toLoc = null } = {}) {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  const stopLabel = vt('stopLabel', { n: idx + 1 });
  const baseErr = routePlaceError(clean, stopLabel);
  if (baseErr) return baseErr;
  const wpLoc = waypoints[idx]?.loc || null;
  if (sameRouteError(fromText, clean, fromLoc, wpLoc) || sameRouteError(toText, clean, toLoc, wpLoc)) {
    return vt('stopSameRoute', { n: idx + 1 });
  }
  const dup = waypoints.some((other, j) => j !== idx && String(other?.text || '').trim() && Boolean(sameRouteError(clean, other.text, wpLoc, other?.loc)));
  if (dup) {
    return vt('stopDuplicate', { n: idx + 1 });
  }
  return undefined;
}

export function startDateError(value, minDate) {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !isValidIsoDate(raw)) return vt('startDateInvalid');
  if (minDate && raw < minDate) return vt('startDatePast');
  return undefined;
}

export function endDateError(value, startDateValue, minDate, { maxDays = null } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !isValidIsoDate(raw)) return vt('endDateInvalid');
  if (minDate && raw < minDate) return vt('endDatePast');
  if (startDateValue && isValidIsoDate(startDateValue) && raw < startDateValue) return vt('endDateBeforeStart');
  if (maxDays != null && startDateValue && isValidIsoDate(startDateValue)) {
    const span = diffDaysIso(startDateValue, raw) + 1;
    if (span > maxDays) return vt('tripDaysMax', { max: maxDays });
  }
  return undefined;
}

export function safeEmailError(value, { required = false } = {}) {
  const clean = String(value ?? '').trim().toLowerCase();
  if (!clean) return required ? vt('emailValid') : undefined;
  if (clean.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return vt('emailValid');
  return undefined;
}

export function positivePriceError(value, { label = 'Price', required = false, allowZero = true, min = 0, max = BUDGET_MAX_INR } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return required ? `${label} is required` : undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return `${label} must be a valid number`;
  if (n < 0) return `${label} cannot be negative`;
  if (!allowZero && n <= 0) return `${label} must be greater than 0`;
  if (n < min) return `${label} must be at least ₹${Number(min).toLocaleString(getFormatLocale())}`;
  if (n > max) return `${label} cannot exceed ₹${Number(max).toLocaleString(getFormatLocale())}`;
  return undefined;
}

export function integerRangeError(value, { label = 'Value', required = false, min = 1, max = 500 } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return required ? `${label} is required` : undefined;
  if (!/^-?\d+$/.test(raw)) return `${label} must be a whole number`;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) return `${label} must be between ${min} and ${max}`;
  return undefined;
}

export function bookingDeadlineError(deadline, startDate, today) {
  const raw = String(deadline ?? '').trim();
  if (!raw) return undefined;
  if (!isValidIsoDate(raw)) return 'Enter a valid booking deadline date';
  if (today && raw < today) return 'Booking deadline cannot be in the past';
  if (startDate && isValidIsoDate(startDate) && raw > startDate) return 'Booking deadline must be on or before departure date';
  return undefined;
}

export function httpUrlError(value, { label = 'URL', required = false } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return required ? `${label} is required` : undefined;
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:'].includes(parsed.protocol)) return `${label} must start with http:// or https://`;
    return undefined;
  } catch {
    return `Enter a valid ${label.toLowerCase()}`;
  }
}

export function routePlaceError(value, label, { required = false } = {}) {
  const lbl = label || vt('locationDefault');
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return required ? vt('routeRequired', { label: lbl.toLowerCase() }) : undefined;
  if (clean.length < 2) return vt('routeMin', { label: lbl });
  if (clean.length > 120) return vt('routeMax', { label: lbl });
  if (!/\p{L}/u.test(clean) && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(clean)) {
    return vt('routeInvalid', { label: lbl.toLowerCase() });
  }
  return undefined;
}

export function sameRouteError(fromText, toText, fromLoc = null, toLoc = null) {
  const f = String(fromText ?? '').trim().toLowerCase();
  const t = String(toText ?? '').trim().toLowerCase();
  if (fromLoc?.lat != null && toLoc?.lat != null) {
    const dist = Math.hypot(Number(fromLoc.lat) - Number(toLoc.lat), Number(fromLoc.lng) - Number(toLoc.lng));
    if (dist < 0.005) return vt('sameLocation');
    return undefined;
  }
  if (f.length >= 2 && t.length >= 2 && f === t) {
    return vt('sameCity');
  }
  return undefined;
}

export function activityTextError(value) {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length < 2) return vt('activityMin');
  if (clean.length > 80) return vt('activityMax');
  if (!/[\p{L}\p{N}]/u.test(clean)) return vt('activityInvalid');
  return undefined;
}

export function aiInstructionError(value) {
  const clean = String(value ?? '').trim();
  if (clean.length < 2) return vt('aiMin');
  if (clean.length > 300) return vt('aiMax');
  return undefined;
}

export const TRAVELLER_AGE_MIN = 0;
export const TRAVELLER_AGE_MAX = 100;

export function classifyTravellerAge(value) {
  const clean = String(value ?? '').trim();
  if (!clean || !/^\d+$/.test(clean)) return null;
  const age = Number(clean);
  if (!Number.isInteger(age) || age < TRAVELLER_AGE_MIN || age > TRAVELLER_AGE_MAX) return null;
  if (age <= 17) {
    return {
      category: 'child',
      label: vt('ageChild'),
      shortLabel: age <= 4 ? vt('ageChild04') : age <= 11 ? vt('ageChild511') : vt('ageChild1217'),
      tone: 'brand',
    };
  }
  if (age >= 60) {
    return {
      category: 'senior',
      label: vt('ageSenior'),
      shortLabel: vt('ageSeniorShort'),
      tone: 'warning',
    };
  }
  return {
    category: 'adult',
    label: vt('ageAdult'),
    shortLabel: vt('ageAdultShort'),
    tone: 'neutral',
  };
}

export function travellerAgeError(value, memberNumber = null) {
  const clean = String(value ?? '').trim();
  const who = memberNumber ? vt('ageMember', { n: memberNumber }) : vt('ageThisMember');
  if (!clean) return vt('ageRequired', { who });
  if (!/^\d+$/.test(clean)) return vt('ageWhole');
  const age = Number(clean);
  if (!Number.isInteger(age) || age < TRAVELLER_AGE_MIN || age > TRAVELLER_AGE_MAX) {
    return vt('ageRange', { min: TRAVELLER_AGE_MIN, max: TRAVELLER_AGE_MAX });
  }
  return undefined;
}

export function summarizeTravellerAges(ages = []) {
  const list = Array.isArray(ages) ? ages : [];
  let children = 0;
  let infants = 0;
  let youngChildren = 0;
  let teens = 0;
  let adults = 0;
  let seniors = 0;
  let validCount = 0;

  for (const raw of list) {
    const info = classifyTravellerAge(raw);
    if (!info) continue;
    validCount += 1;
    const age = Number(raw);
    if (info.category === 'child') {
      children += 1;
      if (age <= 4) infants += 1;
      else if (age <= 11) youngChildren += 1;
      else teens += 1;
    } else if (info.category === 'senior') {
      seniors += 1;
    } else {
      adults += 1;
    }
  }

  const parts = [];
  if (adults) parts.push(vt('adultSummary', { count: adults }));
  if (children) parts.push(vt('childSummary', { count: children }));
  if (seniors) parts.push(vt('seniorSummary', { count: seniors }));

  const allValid = list.length > 0 && validCount === list.length;

  return {
    total: list.length,
    validCount,
    missingCount: Math.max(0, list.length - validCount),
    allValid,
    children,
    infants,
    youngChildren,
    teens,
    adults,
    seniors,
    hasMinorWithoutAdult: allValid && children > 0 && adults === 0 && seniors === 0,
    summaryLabel: parts.join(' · '),
  };
}

export function resizeTravellerAges(prevAges = [], nextCount = 1, { defaultAge = '' } = {}) {
  const safeCount = Math.max(TRAVELLERS_MIN, Math.min(TRAVELLERS_MAX, Number(nextCount) || TRAVELLERS_MIN));
  const base = Array.isArray(prevAges) ? prevAges.slice(0, safeCount).map((a) => String(a ?? '')) : [];
  while (base.length < safeCount) base.push(defaultAge);
  return base;
}

export function parseAgesList(rawAges, count, { defaultAge = '' } = {}) {
  const safeCount = Math.max(TRAVELLERS_MIN, Math.min(TRAVELLERS_MAX, Number(count) || TRAVELLERS_MIN));
  const items = Array.isArray(rawAges)
    ? rawAges
    : (typeof rawAges === 'string' && rawAges.trim() ? rawAges.split(',') : []);
  const out = items.slice(0, safeCount).map((s) => String(s ?? '').trim());
  while (out.length < safeCount) out.push(defaultAge);
  return out;
}
