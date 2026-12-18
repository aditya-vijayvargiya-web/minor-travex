/* Destination seasonal guidance with localized season labels, ideal calendar months,
   and upcoming recommended date windows for both curated Indian destinations and dynamic queries. */
const mongoose = require('mongoose');
const { TravelDestination, Place } = require('../../models');
const { INDIA_DESTINATIONS_CATALOG } = require('../../datasets/indiaCatalog');
const { getBcp47, normalizeLanguage } = require('../../utils/locale');
const { escapeRegex } = require('../../utils/text');

const MONTH_ABBR_TO_NUM = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const SEASON_LABELS = {
  en: {
    winter: 'Winter',
    spring: 'Spring',
    summer: 'Summer',
    monsoon: 'Monsoon',
    autumn: 'Autumn',
    allYear: 'All Seasons',
    separator: ' & ',
    notes: {
      high_altitude: 'Mountain passes open with clear sunny skies; avoid winter snow closures.',
      mountain: 'Pleasant valley days and crisp views; avoid peak monsoon landslides.',
      coastal: 'Dry sunny coastline and calm seas with gentle evening breezes.',
      monsoon_lush: 'Lush greenery, waterfalls, and cool misty evenings across lakes and hills.',
      all_year: 'Mild climate year-round; peak views arrive between autumn and spring.',
      default: 'Cool comfortable daytime sightseeing with pleasant evenings.',
    },
  },
  hi: {
    winter: 'सर्दियाँ',
    spring: 'वसंत',
    summer: 'गर्मियाँ',
    monsoon: 'मानसून',
    autumn: 'शरद ऋतु',
    allYear: 'सभी मौसम',
    separator: ' व ',
    notes: {
      high_altitude: 'पहाड़ी दर्रे खुले रहते हैं और धूप साफ़ रहती है; भारी बर्फ़बारी के महीनों से बचें।',
      mountain: 'घाटियों में सुहावना मौसम और साफ़ दृश्य; तेज़ मानसून से बचें।',
      coastal: 'सुखद धूप, शांत समुद्र और हल्की तटीय हवा का आनंद लें।',
      monsoon_lush: 'झीलें, झरने और हरियाली अपने चरम पर रहते हैं।',
      all_year: 'साल भर सुहावना मौसम; शरद से वसंत तक सबसे अच्छा समय।',
      default: 'दर्शनीय स्थलों की सैर के लिए दिन का मौसम आरामदायक और सुखद रहता है।',
    },
  },
  mr: {
    winter: 'हिवाळा',
    spring: 'वसंत',
    summer: 'उन्हाळा',
    monsoon: 'पावसाळा',
    autumn: 'शरद',
    allYear: 'सर्व ऋतू',
    separator: ' आणि ',
    notes: {
      high_altitude: 'खिंडी वाहतुकीसाठी खुल्या असतात आणि आकाश स्वच्छ असते; बर्फवृष्टीचे महिने टाळा.',
      mountain: 'दऱ्यांमध्ये आल्हाददायक हवामान आणि स्वच्छ दृश्ये; अतिवृष्टी टाळा.',
      coastal: 'स्वच्छ सूर्यप्रकाश, शांत समुद्र आणि सुखद किनारी वारा.',
      monsoon_lush: 'हिरवाई, धबधबे आणि तलावांच्या सान्निध्यासाठी सर्वोत्तम काळ.',
      all_year: 'वर्षभर सुखद हवामान; शरद ते वसंत सर्वोत्तम काळ.',
      default: 'प्रेक्षणीय स्थळे पाहण्यासाठी दिवसभर आल्हाददायक हवामान असते.',
    },
  },
  te: {
    winter: 'శీతాకాలం',
    spring: 'వసంతం',
    summer: 'వేసవి',
    monsoon: 'వర్షాకాలం',
    autumn: 'శరదృతువు',
    allYear: 'అన్ని కాలాలు',
    separator: ' & ',
    notes: {
      high_altitude: 'పర్వత మార్గాలు తెరిచి ఉండి ఆకాశం నిర్మలంగా ఉంటుంది; భారీ మంచు నెలలు నివారించండి.',
      mountain: 'లోయల్లో ఆహ్లాదకరమైన వాతావరణం; భారీ వర్షాలను నివారించండి.',
      coastal: 'ఆహ్లాదకరమైన తీర గాలి, ప్రశాంతమైన సముద్రం మరియు ఎండ రోజులు.',
      monsoon_lush: 'పచ్చదనం, జలపాతాలు మరియు సరస్సుల అందాలు అద్భుతంగా ఉంటాయి.',
      all_year: 'ఏడాదంతా అనుకూల వాతావరణం; శరదృతువు నుండి వసంతం వరకు ఉత్తమం.',
      default: 'పర్యటనలకు పగటిపూట చల్లగా మరియు సౌకర్యవంతంగా ఉంటుంది.',
    },
  },
  ml: {
    winter: 'ശൈത്യകാലം',
    spring: 'വസന്തം',
    summer: 'വേനൽ',
    monsoon: 'മഴക്കാലം',
    autumn: 'ശരത്കാലം',
    allYear: 'എല്ലാ സീസണും',
    separator: ' & ',
    notes: {
      high_altitude: 'ചുരങ്ങൾ തുറന്നിരിക്കുന്ന തെളിഞ്ഞ കാലാവസ്ഥ; കനത്ത മഞ്ഞുവീഴ്ചയുള്ള മാസങ്ങൾ ഒഴിവാക്കുക.',
      mountain: 'താഴ്‌വരകളിൽ സുഖകരമായ കാലാവസ്ഥ; ശക്തമായ മഴ ഒഴിവാക്കുക.',
      coastal: 'തെളിഞ്ഞ ആകാശവും ശാന്തമായ കടലും സുഖകരമായ തീരദേശ കാറ്റും.',
      monsoon_lush: 'പച്ചപ്പും വെള്ളച്ചാട്ടങ്ങളും തടാകങ്ങളും ഏറ്റവും മനോഹരമായി കാണാം.',
      all_year: 'വർഷം മുഴുവൻ മിതമായ കാലാവസ്ഥ; ഒക്ടോബർ മുതൽ മേയ് വരെ മികച്ച സമയം.',
      default: 'യാത്രയ്ക്കും കാഴ്ചകൾ കാണാനും സുഖകരമായ കാലാവസ്ഥയാണ്.',
    },
  },
  gu: {
    winter: 'શિયાળો',
    spring: 'વસંત',
    summer: 'ઉનાળો',
    monsoon: 'ચોમાસું',
    autumn: 'શરદ',
    allYear: 'બધી ઋતુઓ',
    separator: ' અને ',
    notes: {
      high_altitude: 'પર્વતીય માર્ગો ખુલ્લા અને આકાશ સ્વચ્છ રહે છે; ભારે હિમવર્ષાના મહિનાઓ ટાળો.',
      mountain: 'ખીણોમાં ખુશનુમા હવામાન અને સ્પષ્ટ દ્રશ્યો; ભારે વરસાદ ટાળો.',
      coastal: 'સુખદ દરિયાઈ પવન, શાંત સમુદ્ર અને તડકાવાળા દિવસો.',
      monsoon_lush: 'હરિયાળી, ધોધ અને તળાવોનો નજારો શ્રેષ્ઠ રહે છે.',
      all_year: 'આખું વર્ષ સુખદ હવામાન; શરદથી વસંત શ્રેષ્ઠ સમય.',
      default: 'ફરવા માટે દિવસ દરમિયાન આરામદાયક અને ખુશનુમા હવામાન રહે છે.',
    },
  },
};

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month] || 30;
}

function toUtcMs(year, month, day) {
  return Date.UTC(year, month - 1, day, 12, 0, 0);
}

function toIsoDateFromParts(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function toIsoDateFromMs(ms) {
  const d = new Date(ms);
  return toIsoDateFromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function addDaysIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number);
  return toIsoDateFromMs(toUtcMs(y, m, d) + deltaDays * 86400000);
}

function formatMonthName(monthNum, lang, style = 'long') {
  const bcp = getBcp47(lang);
  return new Intl.DateTimeFormat(bcp, { month: style, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, monthNum - 1, 15, 12, 0, 0)),
  );
}

function formatDateReadable(iso, lang) {
  const [y, m, d] = iso.split('-').map(Number);
  const bcp = getBcp47(lang);
  return new Intl.DateTimeFormat(bcp, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(toUtcMs(y, m, d)));
}

function parseExplicitMonthRanges(rawText) {
  const s = String(rawText || '').trim().toLowerCase();
  if (!s || /all|year/.test(s)) return null;
  const rx = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/g;
  const ranges = [];
  for (const part of s.split(/[,/&;]+|\band\b/i)) {
    const found = [...part.matchAll(rx)].map((m) => MONTH_ABBR_TO_NUM[m[1]]).filter(Boolean);
    if (found.length >= 2) {
      ranges.push({ startMonth: found[0], endMonth: found[1], startDay: 1 });
    }
  }
  if (ranges.length) return ranges;
  const allFound = [...s.matchAll(rx)].map((m) => MONTH_ABBR_TO_NUM[m[1]]).filter(Boolean);
  if (allFound.length >= 2) {
    return [{ startMonth: allFound[0], endMonth: allFound[1], startDay: 1 }];
  }
  return null;
}

function expandMonthsForWindow(startMonth, endMonth) {
  const out = [];
  let cur = startMonth;
  for (let i = 0; i < 12; i += 1) {
    out.push(cur);
    if (cur === endMonth) break;
    cur = cur === 12 ? 1 : cur + 1;
  }
  return out;
}

function inferWindows({ name, state, tags, bestSeasons, recommendedSeasonText }) {
  const hay = `${name || ''} ${state || ''} ${(tags || []).join(' ')}`.toLowerCase();
  const tokenSet = new Set((bestSeasons || []).map((t) => String(t).toLowerCase()));

  if (/(leh|ladakh|spiti|kaza|nubra|zanskar|pangong|tawang|kedarnath|badrinath|hemis)/.test(hay)) {
    return {
      windows: [{ startMonth: 5, startDay: 15, endMonth: 9, endDay: 25 }],
      seasonTokens: ['summer', 'autumn'],
      noteKey: 'high_altitude',
    };
  }

  const parsedRanges = parseExplicitMonthRanges(recommendedSeasonText);
  if (parsedRanges) {
    return {
      windows: parsedRanges,
      seasonTokens: tokenSet.size ? [...tokenSet] : ['winter', 'autumn'],
      noteKey: tokenSet.has('monsoon') ? 'monsoon_lush' : (tags.includes('coastal') ? 'coastal' : (tags.includes('mountain') ? 'mountain' : 'default')),
    };
  }

  const isMountain = tags.includes('mountain') || /(manali|shimla|mussoorie|nainital|darjeeling|gangtok|shillong|sohra|pachmarhi|munnar|ooty|coorg|rishikesh|dharamshala|kasol)/.test(hay);
  const isCoastal = tags.includes('coastal') || tags.includes('beach') || /(goa|kochi|alleppey|gokarna|varkala|puducherry|andaman|puri|kovalam|mumbai)/.test(hay);

  if (isMountain && tokenSet.has('summer') && tokenSet.has('spring') && !tokenSet.has('monsoon')) {
    return {
      windows: [
        { startMonth: 3, startDay: 1, endMonth: 6, endDay: 25 },
        { startMonth: 10, startDay: 1, endMonth: 1, endDay: 25 },
      ],
      seasonTokens: ['spring', 'summer', 'winter'],
      noteKey: 'mountain',
    };
  }

  if (isMountain && tokenSet.has('spring') && tokenSet.has('autumn') && tokenSet.has('winter')) {
    return {
      windows: [
        { startMonth: 10, startDay: 1, endMonth: 12, endDay: 28 },
        { startMonth: 3, startDay: 1, endMonth: 5, endDay: 31 },
      ],
      seasonTokens: ['spring', 'autumn', 'winter'],
      noteKey: 'mountain',
    };
  }

  if (tokenSet.has('monsoon') && tokenSet.has('winter') && tokenSet.has('autumn')) {
    return {
      windows: [{ startMonth: 8, startDay: 1, endMonth: 3, endDay: 15 }],
      seasonTokens: ['monsoon', 'autumn', 'winter'],
      noteKey: 'monsoon_lush',
    };
  }

  if (tokenSet.has('summer') && tokenSet.has('winter') && tokenSet.has('spring') && tokenSet.has('autumn')) {
    return {
      windows: [{ startMonth: 9, startDay: 1, endMonth: 5, endDay: 31 }],
      seasonTokens: ['autumn', 'winter', 'spring', 'summer'],
      noteKey: 'all_year',
    };
  }

  if (isCoastal) {
    return {
      windows: [{ startMonth: 11, startDay: 1, endMonth: 3, endDay: 15 }],
      seasonTokens: tokenSet.size ? [...tokenSet] : ['winter', 'autumn'],
      noteKey: 'coastal',
    };
  }

  if (tokenSet.has('spring') && tokenSet.has('winter')) {
    return {
      windows: [{ startMonth: 10, startDay: 1, endMonth: 3, endDay: 25 }],
      seasonTokens: [...tokenSet],
      noteKey: isMountain ? 'mountain' : 'default',
    };
  }

  if (tokenSet.has('autumn') && tokenSet.has('winter')) {
    return {
      windows: [{ startMonth: 10, startDay: 1, endMonth: 2, endDay: null }],
      seasonTokens: [...tokenSet],
      noteKey: 'default',
    };
  }

  if (isMountain) {
    return {
      windows: [
        { startMonth: 3, startDay: 1, endMonth: 6, endDay: 20 },
        { startMonth: 10, startDay: 1, endMonth: 1, endDay: 25 },
      ],
      seasonTokens: ['spring', 'summer', 'winter'],
      noteKey: 'mountain',
    };
  }

  return {
    windows: [{ startMonth: 10, startDay: 1, endMonth: 3, endDay: 15 }],
    seasonTokens: ['autumn', 'winter', 'spring'],
    noteKey: 'default',
  };
}

function resolveWindowInstance(win, year, todayIso, minDaysNeeded) {
  const sDay = win.startDay || 1;
  const wraps = win.startMonth > win.endMonth;
  const endYear = wraps ? year + 1 : year;
  const eDay = win.endDay || daysInMonth(endYear, win.endMonth);
  const startIso = toIsoDateFromParts(year, win.startMonth, sDay);
  const endIso = toIsoDateFromParts(endYear, win.endMonth, eDay);
  if (endIso < todayIso) return null;

  const activeNow = todayIso >= startIso && todayIso <= endIso;
  const idealStart = activeNow ? addDaysIso(todayIso, 3) : startIso;
  const suggestedEnd = addDaysIso(idealStart, Math.max(0, minDaysNeeded - 1));
  if (suggestedEnd > endIso) {
    return null;
  }
  return {
    windowStartDate: startIso,
    windowEndDate: endIso,
    displayStartDate: activeNow ? todayIso : startIso,
    displayEndDate: endIso,
    suggestedStartDate: idealStart,
    suggestedEndDate: suggestedEnd,
    inBestSeasonNow: activeNow,
  };
}

function pickNextSeasonWindow(windows, nowDate, tripDays) {
  const d = nowDate instanceof Date && Number.isFinite(nowDate.getTime()) ? nowDate : new Date();
  const todayIso = toIsoDateFromParts(d.getFullYear(), d.getMonth() + 1, d.getDate());
  const baseYear = d.getFullYear();

  const candidates = [];
  for (const w of windows) {
    for (const yr of [baseYear - 1, baseYear, baseYear + 1, baseYear + 2]) {
      const inst = resolveWindowInstance(w, yr, todayIso, tripDays);
      if (inst) {
        candidates.push(inst);
        break;
      }
    }
  }

  candidates.sort((a, b) => (a.displayStartDate < b.displayStartDate ? -1 : a.displayStartDate > b.displayStartDate ? 1 : 0));
  return candidates[0] || resolveWindowInstance(windows[0], baseYear + 1, todayIso, 1);
}

function matchCatalogDestination(query) {
  const lower = String(query || '').trim().toLowerCase();
  if (!lower) return null;
  return INDIA_DESTINATIONS_CATALOG.find(
    (d) =>
      d.name.toLowerCase() === lower
      || d.slug.toLowerCase() === lower
      || (d.aliases || []).some((a) => a.toLowerCase() === lower)
      || lower.includes(d.name.toLowerCase()),
  ) || null;
}

async function lookupMetadataForDestination(nameOrObj) {
  const qName = typeof nameOrObj === 'string' ? nameOrObj.trim() : String(nameOrObj?.name || '').trim();
  const qState = typeof nameOrObj === 'object' ? String(nameOrObj?.state || '').trim() : '';
  const catalogMatch = matchCatalogDestination(qName);

  let dbDest = null;
  let dbPlace = null;
  if (mongoose.connection.readyState === 1 && qName) {
    const rx = new RegExp(`^${escapeRegex(qName)}$`, 'i');
    const lower = qName.toLowerCase();
    [dbDest, dbPlace] = await Promise.all([
      TravelDestination.findOne(
        { $or: [{ normalizedName: lower }, { slug: lower }, { aliases: lower }, { name: rx }] },
        'name state country slug destinationType destinationTypes bestSeasons recommendedSeasonText',
      ).lean().catch(() => null),
      Place.findOne(
        { contentStatus: 'published', $or: [{ slug: lower }, { aliases: lower }, { name: rx }] },
        'name state country placeType experiences',
      ).lean().catch(() => null),
    ]);
  }

  return {
    name: dbDest?.name || dbPlace?.name || catalogMatch?.name || qName || 'Selected destination',
    state: dbDest?.state || dbPlace?.state || catalogMatch?.state || qState,
    tags: [
      ...(dbDest?.destinationTypes || []),
      ...(catalogMatch?.destinationTypes || []),
      ...(dbPlace?.placeType ? [dbPlace.placeType] : []),
      ...(dbPlace?.experiences || []),
    ],
    bestSeasons: dbDest?.bestSeasons?.length
      ? dbDest.bestSeasons
      : (catalogMatch?.bestSeasons || []),
    recommendedSeasonText: dbDest?.recommendedSeasonText || '',
  };
}

function buildSeasonDetails({
  name,
  state = '',
  tags = [],
  bestSeasons = [],
  recommendedSeasonText = '',
  days = 4,
  lang = 'en',
  now = new Date(),
}) {
  const code = normalizeLanguage(lang);
  const copy = SEASON_LABELS[code] || SEASON_LABELS.en;
  const safeDays = Math.max(1, Math.min(30, Number(days) || 4));
  const inferred = inferWindows({
    name,
    state,
    tags,
    bestSeasons,
    recommendedSeasonText,
  });

  const windowObj = pickNextSeasonWindow(inferred.windows, now, safeDays);
  const monthOrder = [];
  for (const w of inferred.windows) {
    for (const m of expandMonthsForWindow(w.startMonth, w.endMonth)) {
      if (!monthOrder.includes(m)) monthOrder.push(m);
    }
  }

  const orderedTokens = [];
  const tokenOrder = ['spring', 'summer', 'monsoon', 'autumn', 'winter'];
  for (const tok of tokenOrder) {
    if (inferred.seasonTokens.includes(tok)) orderedTokens.push(tok);
  }
  const seasonLabel = orderedTokens.length
    ? orderedTokens.map((t) => copy[t] || t).join(copy.separator)
    : copy.allYear;

  const monthsRangeParts = inferred.windows.map(
    (w) => `${formatMonthName(w.startMonth, code, 'long')} – ${formatMonthName(w.endMonth, code, 'long')}`,
  );

  return {
    destinationName: name,
    state: state || '',
    seasonTokens: orderedTokens,
    seasonLabel,
    bestMonths: monthOrder,
    monthNamesShort: monthOrder.map((m) => formatMonthName(m, code, 'short')),
    monthsLabel: monthsRangeParts.join(' · '),
    inBestSeasonNow: Boolean(windowObj?.inBestSeasonNow),
    windowStartDate: windowObj?.displayStartDate || '',
    windowEndDate: windowObj?.displayEndDate || '',
    windowDatesLabel: windowObj
      ? `${formatDateReadable(windowObj.displayStartDate, code)} – ${formatDateReadable(windowObj.displayEndDate, code)}`
      : '',
    suggestedStartDate: windowObj?.suggestedStartDate || '',
    suggestedEndDate: windowObj?.suggestedEndDate || '',
    suggestedDatesLabel: windowObj
      ? `${formatDateReadable(windowObj.suggestedStartDate, code)} – ${formatDateReadable(windowObj.suggestedEndDate, code)}`
      : '',
    days: safeDays,
    note: copy.notes[inferred.noteKey] || copy.notes.default,
  };
}

async function getDestinationSeasonAdvice({ destination, days = 4, lang = 'en', now = new Date() }) {
  const meta = await lookupMetadataForDestination(destination);
  return buildSeasonDetails({
    ...meta,
    days,
    lang,
    now,
  });
}

module.exports = {
  buildSeasonDetails,
  getDestinationSeasonAdvice,
  inferWindows,
};
