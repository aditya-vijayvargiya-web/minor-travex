const SUPPORTED_LOCALE_MAP = {
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
  te: 'te-IN',
  ml: 'ml-IN',
  gu: 'gu-IN',
};

let activeLang = 'en';

export function normalizeFormatLang(lang) {
  const s = String(lang || '').trim().toLowerCase();
  const short = s.split(/[-_]/)[0];
  return Object.hasOwn(SUPPORTED_LOCALE_MAP, short) ? short : 'en';
}

export function setFormatLanguage(lang) {
  activeLang = normalizeFormatLang(lang);
}

export function getFormatLocale(langOverride) {
  const code = langOverride ? normalizeFormatLang(langOverride) : activeLang;
  return SUPPORTED_LOCALE_MAP[code] || 'en-IN';
}

export function numberFormat(value, locale) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat(getFormatLocale(locale), { maximumFractionDigits: 0 }).format(Number(value));
}

export function percentFormat(value, locale) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const ratio = Number(value) > 1 ? Number(value) / 100 : Number(value);
  return new Intl.NumberFormat(getFormatLocale(locale), { style: 'percent', maximumFractionDigits: 0 }).format(ratio);
}

const KM_UNIT = {
  en: 'km',
  hi: 'कि.मी.',
  mr: 'कि.मी.',
  te: 'కి.మీ.',
  ml: 'കി.മീ.',
  gu: 'કિ.મી.',
};

export function distanceFormat(km, langOverride) {
  if (km == null || Number.isNaN(Number(km))) return '—';
  const code = langOverride ? normalizeFormatLang(langOverride) : activeLang;
  return `${numberFormat(Math.round(Number(km)), code)} ${KM_UNIT[code] || 'km'}`;
}

export function money(amount, currency = 'INR', locale) {
  if (amount == null || Number.isNaN(Number(amount))) return '—';
  const loc = getFormatLocale(locale);
  const numFmt = new Intl.NumberFormat(loc, { maximumFractionDigits: 0 });
  if (currency === 'INR') return `₹${numFmt.format(amount)}`;
  try {
    return new Intl.NumberFormat(loc, { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${currency} ${numFmt.format(amount)}`;
  }
}

function validDate(d) {
  if (!d) return null;
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? null : x;
}

export const date = (d, opts = { day: 'numeric', month: 'short', year: 'numeric' }, locale) => {
  const x = validDate(d);
  return x ? x.toLocaleDateString(getFormatLocale(locale), opts) : '—';
};
export const shortDate = (d, locale) => date(d, { day: 'numeric', month: 'short' }, locale);
export const weekdayDate = (d, locale) => date(d, { weekday: 'short', day: 'numeric', month: 'short' }, locale);
export const time = (d, locale) => {
  const x = validDate(d);
  return x ? x.toLocaleTimeString(getFormatLocale(locale), { hour: 'numeric', minute: '2-digit' }) : '—';
};
export const dateTime = (d, locale) => {
  const x = validDate(d);
  return x
    ? x.toLocaleString(getFormatLocale(locale), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '—';
};

export function dateRange(a, b, locale) {
  const s = validDate(a);
  if (!s) return '—';
  const code = locale ? normalizeFormatLang(locale) : activeLang;
  const loc = getFormatLocale(code);
  const e = validDate(b);
  if (!e) return date(s, undefined, loc);
  const sameYear = s.getFullYear() === e.getFullYear();
  const sameMonth = sameYear && s.getMonth() === e.getMonth();
  if (sameMonth) {
    if (s.getDate() === e.getDate()) return date(s, undefined, loc);
    if (code === 'en') {
      return `${s.getDate()}–${e.getDate()} ${s.toLocaleDateString(loc, { month: 'short', year: 'numeric' })}`;
    }
    return `${shortDate(s, loc)} – ${date(e, undefined, loc)}`;
  }
  return `${date(s, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }, loc)} – ${date(e, undefined, loc)}`;
}

const DURATION_SHORT = {
  en: (d, n) => `${d}D${n != null ? ` / ${n}N` : ''}`,
  hi: (d, n) => `${numberFormat(d, 'hi')} दि${n != null ? ` / ${numberFormat(n, 'hi')} रा` : ''}`,
  mr: (d, n) => `${numberFormat(d, 'mr')} दि${n != null ? ` / ${numberFormat(n, 'mr')} रा` : ''}`,
  te: (d, n) => `${numberFormat(d, 'te')} రో${n != null ? ` / ${numberFormat(n, 'te')} రా` : ''}`,
  ml: (d, n) => `${numberFormat(d, 'ml')} ദി${n != null ? ` / ${numberFormat(n, 'ml')} രാ` : ''}`,
  gu: (d, n) => `${numberFormat(d, 'gu')} દિ${n != null ? ` / ${numberFormat(n, 'gu')} રા` : ''}`,
};

const DURATION_UNSET = {
  en: 'Duration not set',
  hi: 'अवधि तय नहीं',
  mr: 'कालावधी निश्चित नाही',
  te: 'వ్యవధి సెట్ చేయలేదు',
  ml: 'ദൈർഘ്യം നിശ്ചയിച്ചിട്ടില്ല',
  gu: 'સમયગાળો નક્કી નથી',
};

const DURATION_LONG = {
  en: (d, n) => `${d} day${d > 1 ? 's' : ''}${n != null ? `, ${n} night${n === 1 ? '' : 's'}` : ''}`,
  hi: (d, n) => `${numberFormat(d, 'hi')} दिन${n != null ? `, ${numberFormat(n, 'hi')} ${n === 1 ? 'रात' : 'रातें'}` : ''}`,
  mr: (d, n) => `${numberFormat(d, 'mr')} ${d === 1 ? 'दिवस' : 'दिवस'}${n != null ? `, ${numberFormat(n, 'mr')} ${n === 1 ? 'रात्र' : 'रात्री'}` : ''}`,
  te: (d, n) => `${numberFormat(d, 'te')} ${d === 1 ? 'రోజు' : 'రోజులు'}${n != null ? `, ${numberFormat(n, 'te')} ${n === 1 ? 'రాత్రి' : 'రాత్రులు'}` : ''}`,
  ml: (d, n) => `${numberFormat(d, 'ml')} ദിവസം${n != null ? `, ${numberFormat(n, 'ml')} രാത്രി` : ''}`,
  gu: (d, n) => `${numberFormat(d, 'gu')} દિવસ${n != null ? `, ${numberFormat(n, 'gu')} રાત` : ''}`,
};

export const duration = (d, n, lang = activeLang) => {
  if (!d) return '—';
  const code = normalizeFormatLang(lang);
  return (DURATION_SHORT[code] || DURATION_SHORT.en)(d, n);
};

export const durationLong = (d, n, lang = activeLang) => {
  const code = normalizeFormatLang(lang);
  if (!d) return DURATION_UNSET[code] || DURATION_UNSET.en;
  return (DURATION_LONG[code] || DURATION_LONG.en)(d, n);
};

export const toInputDate = (d) => {
  if (!d) return '';
  const x = new Date(d);
  const off = x.getTimezoneOffset();
  return new Date(x.getTime() - off * 60000).toISOString().slice(0, 10);
};

export const todayInputDate = () => toInputDate(new Date());

export const clampFutureDate = (val, minDate = todayInputDate()) => {
  if (!val) return '';
  return val < minDate ? minDate : val;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isLeapYear(year) {
  const y = Number(year);
  return Number.isInteger(y) && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0);
}

export function daysInMonth(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return 0;
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  if (m === 4 || m === 6 || m === 9 || m === 11) return 30;
  return 31;
}

export function isValidIsoDate(raw) {
  if (typeof raw !== 'string') return false;
  const clean = raw.trim();
  if (!ISO_DATE_RE.test(clean)) return false;
  const year = Number(clean.slice(0, 4));
  const month = Number(clean.slice(5, 7));
  const day = Number(clean.slice(8, 10));
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return false;
  const maxDay = daysInMonth(year, month);
  return Boolean(maxDay && day >= 1 && day <= maxDay);
}

export function addDaysIso(raw, deltaDays) {
  if (!isValidIsoDate(raw) || !Number.isInteger(Number(deltaDays))) return '';
  const clean = raw.trim();
  const dt = new Date(Date.UTC(Number(clean.slice(0, 4)), Number(clean.slice(5, 7)) - 1, Number(clean.slice(8, 10)) + Number(deltaDays)));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function diffDaysIso(startRaw, endRaw) {
  if (!isValidIsoDate(startRaw) || !isValidIsoDate(endRaw)) return null;
  const s = startRaw.trim();
  const e = endRaw.trim();
  const sMs = Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  const eMs = Date.UTC(Number(e.slice(0, 4)), Number(e.slice(5, 7)) - 1, Number(e.slice(8, 10)));
  return Math.round((eMs - sMs) / 86400000);
}

export function isWeekendDayIso(raw) {
  if (!isValidIsoDate(raw)) return false;
  const clean = raw.trim();
  const dow = new Date(Date.UTC(Number(clean.slice(0, 4)), Number(clean.slice(5, 7)) - 1, Number(clean.slice(8, 10)))).getUTCDay();
  return dow === 0 || dow === 6;
}

export const CATEGORY_LABELS = {
  weekend: 'Weekend getaways', mountains: 'Mountain escapes', adventure: 'Adventure', international: 'International',
  cultural: 'Culture & heritage', beach: 'Beaches', wildlife: 'Wildlife', spiritual: 'Spiritual', trek: 'Treks', family: 'Family travel',
};

const CATEGORY_TRANSLATIONS = {
  hi: { weekend: 'सप्ताहांत यात्राएँ', mountains: 'पर्वतीय भ्रमण', adventure: 'रोमांच', international: 'अंतर्राष्ट्रीय', cultural: 'संस्कृति और विरासत', beach: 'समुद्र तट', wildlife: 'वन्यजीव', spiritual: 'आध्यात्मिक', trek: 'ट्रेक', family: 'पारिवारिक यात्रा' },
  mr: { weekend: 'वीकेंड सहली', mountains: 'डोंगराळ सहली', adventure: 'साहस', international: 'आंतरराष्ट्रीय', cultural: 'संस्कृती आणि वारसा', beach: 'समुद्रकिनारे', wildlife: 'वन्यजीव', spiritual: 'आध्यात्मिक', trek: 'ट्रेक', family: 'कौटुंबिक प्रवास' },
  te: { weekend: 'వారాంతపు విహారాలు', mountains: 'పర్వత విహారాలు', adventure: 'సాహసం', international: 'అంతర్జాతీయం', cultural: 'సంస్కృతి & వారసత్వం', beach: 'బీచ్‌లు', wildlife: 'వన్యప్రాణి', spiritual: 'ఆధ్యాత్మికం', trek: 'ట్రెక్స్', family: 'కుటుంబ ప్రయాణం' },
  ml: { weekend: 'വാരാന്ത്യ യാത്രകൾ', mountains: 'മലയോര യാത്രകൾ', adventure: 'സാഹസികം', international: 'അന്താരാഷ്ട്രം', cultural: 'സംസ്കാരവും പൈതൃകവും', beach: 'ബീച്ചുകൾ', wildlife: 'വന്യജീവി', spiritual: 'ആത്മീയം', trek: 'ട്രെക്കുകൾ', family: 'കുടുംബ യാത്ര' },
  gu: { weekend: 'વીકએન્ડ પ્રવાસો', mountains: 'પર્વતીય સફર', adventure: 'સાહસ', international: 'આંતરરાષ્ટ્રીય', cultural: 'સંસ્કૃતિ અને વારસો', beach: 'દરિયાકિનારા', wildlife: 'વન્યજીવન', spiritual: 'આધ્યાત્મિક', trek: 'ટ્રેક', family: 'પારિવારિક પ્રવાસ' },
};

export const getCategoryLabel = (category, lang = activeLang) => {
  const code = normalizeFormatLang(lang);
  return CATEGORY_TRANSLATIONS[code]?.[category] || CATEGORY_LABELS[category] || category;
};

// True only when the URL's host really is Unsplash's image CDN (not just a URL containing that text).
export const WIKIMEDIA_WIDTHS = [330, 500, 960, 1280];

export function isUnsplash(url) {
  try { return new URL(url).hostname === 'images.unsplash.com'; } catch { return false; }
}

export function isWikimedia(url) {
  try {
    const u = new URL(url);
    return (u.hostname === 'upload.wikimedia.org' || u.hostname === 'thumb.wikimedia.org')
      && u.pathname.includes('/thumb/');
  } catch {
    return false;
  }
}

function nearestWikimediaWidth(w) {
  const n = Number(w) || 960;
  for (const bucket of WIKIMEDIA_WIDTHS) {
    if (n <= bucket) return bucket;
  }
  return WIKIMEDIA_WIDTHS[WIKIMEDIA_WIDTHS.length - 1];
}

// Request a resized Unsplash or Wikimedia Commons image; other URLs pass through unchanged.
export function sized(url, w) {
  if (!url) return url;
  if (isUnsplash(url)) return url.replace(/([?&])w=\d+/, `$1w=${w}`);
  if (isWikimedia(url)) {
    const m = url.match(/\/([^/?#]*?)(\d+)px-([^/?#]+)(?=[?#]|$)/);
    if (!m) return url;
    const [, prefix, curRaw, rest] = m;
    const curW = Number(curRaw);
    const targetW = Math.min(curW, nearestWikimediaWidth(w));
    return url.replace(/\/([^/?#]*?)(\d+)px-([^/?#]+)(?=[?#]|$)/, `/${prefix}${targetW}px-${rest}`);
  }
  return url;
}

export const daysUntil = (d) => Math.ceil((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
