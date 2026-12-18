const { Place, User, SavedItinerary, TripPackage, Operator, ItineraryTemplate, TravelActivity } = require('../../models');
const { normalizeLanguage, getBcp47 } = require('../../utils/locale');
const { resolveLocation } = require('../providers/geocoding');
const { computeRoute } = require('../providers/routing');
const { exploreDestination } = require('../planner/exploreService');
const { compareRouteModes } = require('../planner/comparisonService');
const { getDynamicAddOns } = require('../planner/addonsService');
const { buildDayList } = require('../planner/itineraryService');
const { calculateTripBudget } = require('../planner/budgetService');
const { formatInr, LANGUAGE_NAMES } = require('../planner/i18n');
const { interpret } = require('../discovery/interpret');
const { normalisePrefs } = require('../discovery/prefs');
const { searchTrips } = require('../discovery/engine');
const { suggestPlaces } = require('../discovery/suggest');
const { recommendDestinations } = require('../discovery/recommender');
const { listCards } = require('../trips');
const { callStructured, getConfig } = require('../ai/provider');
const { getSession, appendTurn } = require('./sessionStore');
const { getCopy, interpolate, toSpokenText: baseToSpokenText } = require('./i18n');

const NLU_SCHEMA = {
  type: 'object',
  properties: {
    intent: {
      type: 'string',
      enum: [
        'plan_trip', 'itinerary', 'compare_modes', 'explore_places',
        'budget_calculate', 'accommodation_addons', 'discover_group_trips',
        'saved_trips', 'save_itinerary', 'compare_saved',
        'follow_up_second_option', 'follow_up_hotel', 'navigate',
        'clarify_answer', 'greeting', 'payment_blocked', 'general_help',
      ],
    },
    from: { type: ['string', 'null'] },
    to: { type: ['string', 'null'] },
    changeDestination: { type: 'boolean' },
    days: { type: ['integer', 'null'] },
    daysDelta: { type: ['integer', 'null'] },
    travellers: { type: ['integer', 'null'] },
    budget: { type: ['number', 'null'] },
    makeMoreAffordable: { type: 'boolean' },
    style: { type: ['string', 'null'], enum: ['budget', 'balanced', 'comfort', 'luxury', null] },
    interests: { type: 'array', items: { type: 'string' } },
    navigationTarget: {
      type: ['string', 'null'],
      enum: ['explore', 'trips', 'compare', 'plan_compare', 'plan_itinerary', 'plan_budget', 'decide', 'suggestions', 'my_trips', 'saved_plans', 'settings', null],
    },
  },
  required: ['intent', 'from', 'to', 'days', 'travellers', 'budget', 'style', 'interests', 'navigationTarget'],
};

const DIGIT_RANGES = [
  [0x0966, 0x096f], // Devanagari
  [0x0c66, 0x0c6f], // Telugu
  [0x0d66, 0x0d6f], // Malayalam
  [0x0ae6, 0x0aef], // Gujarati
];

function normalizeDigits(input) {
  let out = '';
  for (const ch of String(input || '')) {
    const code = ch.charCodeAt(0);
    let mapped = ch;
    for (const [start, end] of DIGIT_RANGES) {
      if (code >= start && code <= end) {
        mapped = String(code - start);
        break;
      }
    }
    out += mapped;
  }
  return out;
}

const NUMBER_WORDS = new Map([
  ['one', 1], ['ek', 1], ['एक', 1], ['ఒక', 1], ['ഒരു', 1], ['એક', 1],
  ['two', 2], ['do', 2], ['दोन', 2], ['రెండు', 2], ['രണ്ട്', 2], ['બે', 2],
  ['three', 3], ['teen', 3], ['तीन', 3], ['మూడు', 3], ['മൂന്ന്', 3], ['ત્રણ', 3],
  ['four', 4], ['char', 4], ['चार', 4], ['నాలుగు', 4], ['നാല്', 4], ['ચાર', 4],
  ['five', 5], ['paanch', 5], ['पाच', 5], ['पाँच', 5], ['ఐదు', 5], ['അഞ്ച്', 5], ['પાંચ', 5],
  ['six', 6], ['chhah', 6], ['सहा', 6], ['ఆరు', 6], ['ആറ്', 6], ['છ', 6],
  ['seven', 7], ['saat', 7], ['सात', 7], ['ఏడు', 7], ['ഏഴ്', 7], ['સાત', 7],
  ['eight', 8], ['aath', 8], ['आठ', 8], ['ఎనిమిది', 8], ['എട്ട്', 8], ['આઠ', 8],
  ['nine', 9], ['nau', 9], ['नऊ', 9], ['తొమ్మిది', 9], ['ഒമ്പത്', 9], ['નવ', 9],
  ['ten', 10], ['das', 10], ['दहा', 10], ['పది', 10], ['പത്ത്', 10], ['દસ', 10],
  ['eleven', 11], ['twelve', 12], ['thirteen', 13], ['fourteen', 14], ['fifteen', 15],
]);

function stripConversationalFiller(input) {
  return String(input || '')
    .trim()
    .replace(/^(?:(?:hey|hi|hello|ok|okay|yo|dear|excuse\s+me)\s+)?(?:travion|assistant)[\s,:-]*/i, '')
    .replace(/^(?:please|can\s+you|could\s+you|would\s+you|will\s+you|i\s+want\s+to|i'd\s+like\s+to|i\s+would\s+like\s+to|please\s+help\s+me(?:\s+to)?)\s+/i, '')
    .replace(/\b(?:please|kindly)\b[?!.]*$/i, '')
    .trim();
}

function extractWordNumberBefore(text, unitRegex) {
  const tokens = normalizeDigits(text)
    .toLowerCase()
    .split(/[\s,?.!।॥-]+/)
    .filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    const val = NUMBER_WORDS.get(tokens[i]);
    if (val != null && i + 1 < tokens.length && unitRegex.test(tokens[i + 1])) {
      return val;
    }
  }
  return null;
}

const DAY_UNIT_RE = /^(days?|d|nights?|दिवस|दिवसांचा|दिवसांची|రోజులు|రోజుల|ദിവസം|ദിവസത്തെ|દિવસ|દિવસની)$/i;
const PEOPLE_UNIT_RE = /^(people|persons?|travellers?|travelers?|adults?|pax|जण|प्रवासी|మంది|ప్రయాణికులు|പേർ|യാത്രക്കാർ|લોકો|પ્રવાસી)$/i;

function extractDays(text) {
  const clean = normalizeDigits(text);
  const direct = clean.match(/(\d{1,2})\s*-?\s*(?:days?|nights?|दिवस|दिवसां|రోజులు|రోజుల|ദിവസം|દિવસ)/i);
  if (direct) {
    const n = Number(direct[1]);
    if (n >= 1 && n <= 30) return n;
  }
  const weekMatch = clean.match(/(\d{1,2})\s*weeks?\b/i);
  if (weekMatch) {
    const n = Number(weekMatch[1]) * 7;
    if (n >= 1 && n <= 30) return n;
  }
  if (/\b(?:a|one)\s+week\b/i.test(clean)) return 7;
  if (/\blong\s+weekend\b/i.test(clean)) return 3;
  if (/\bweekend\b/i.test(clean)) return 2;
  const wordVal = extractWordNumberBefore(clean, DAY_UNIT_RE);
  if (wordVal) return wordVal;
  return null;
}

function extractTravellers(text) {
  const clean = normalizeDigits(text);
  const m = clean.match(/(\d{1,2})\s*(?:people|persons?|travellers?|travelers?|adults?|pax|जण|प्रवासी|మంది|പേർ|લોકો)/i);
  if (m) return Math.min(20, Math.max(1, Number(m[1])));
  const wordVal = extractWordNumberBefore(clean, PEOPLE_UNIT_RE);
  if (wordVal) return wordVal;
  if (/\bsolo\b/i.test(clean)) return 1;
  if (/\bcouple\b/i.test(clean)) return 2;
  if (/\bfamily\b/i.test(clean)) return 4;
  return null;
}

function extractBudget(text) {
  const clean = normalizeDigits(text).toLowerCase();
  const kMatch = clean.match(/(\d+(?:\.\d+)?)\s*k\b/);
  if (kMatch) return Math.round(Number(kMatch[1]) * 1000);
  const fullMatch = clean.match(/(?:₹|rs\.?|inr|budget|around|under|below|max|बजेट|खर्च|बजट)\s*[:₹]?\s*(\d[\d,]{2,6})/i)
    || clean.match(/(\d{1,3}(?:,\d{2,3})+|\d{4,6})\s*(?:₹|rs|inr|rupees)?/i);
  if (fullMatch) {
    const val = Number(fullMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val >= 500 && val <= 1000000) return val;
  }
  return null;
}

function cleanPlaceToken(raw) {
  return String(raw || '')
    .trim()
    .replace(/\b(?:for|with|in|under|below|around|about|budget|cost|price|expenses?|charge|days?|nights?|people|travellers?|travelers?|please|this\s+journey|trips?|routes?|packages?|tours?|weekend|today|tomorrow|next\s+week|this\s+weekend|by\s+(?:train|flight|bus|car|cab|road))\b.*$/i, '')
    .replace(/[?.!,]+$/g, '')
    .trim();
}

const PLACE_SPAN_LAZY = '(?:\\p{L}|\\p{M}|[\\s.-]){2,40}?';
const PLACE_SPAN = '(?:\\p{L}|\\p{M}|[\\s.-]){2,40}';
const FROM_TO_RE = new RegExp(`(?:from|starting(?:\\s+from)?)\\s+(${PLACE_SPAN_LAZY})\\s+(?:to|->|→)\\s+(${PLACE_SPAN})`, 'iu');
const DEST_FROM_RE = new RegExp(`(?:reach|travel\\s+to|go\\s+to|going\\s+to|visit(?:ing)?|trip\\s+to|trips?\\s+(?:to|in|for)|packages?\\s+(?:to|in|for)|places\\s+(?:near|in)|explore|itinerary\\s+for|hotels?\\s+(?:at|in|near))\\s+(${PLACE_SPAN_LAZY})\\s+from\\s+(${PLACE_SPAN})`, 'iu');
const INDIC_FROM_TO_RE = new RegExp(`(${PLACE_SPAN_LAZY})\\s*(?:ते|पासून|वरून|से|થી|నుండి|മുതൽ|നിന്ന്)\\s*(${PLACE_SPAN})`, 'iu');
const SINGLE_DEST_RE = new RegExp(`(?:change\\s+(?:the\\s+)?destination\\s+to|destination\\s+(?:to|as)|instead(?:\\s+go)?\\s+to|travel\\s+to|trip\\s+to|trips?\\s+(?:to|for|in|around)|packages?\\s+(?:to|for|in)|tours?\\s+(?:to|for|of|in)|getaway\\s+to|vacation\\s+(?:in|to)|holiday\\s+(?:in|to)|visit(?:ing)?|heading\\s+to|go(?:ing)?\\s+to|reach|tell\\s+me\\s+about|weather\\s+(?:in|at|of)|what\\s+to\\s+(?:see|do)\\s+in|things\\s+to\\s+do\\s+in|explore(?:\\s+places)?(?:\\s+near|\\s+in|\\s+around)?|places\\s+(?:near|in|around)|itinerary\\s+(?:for|to)|hotels?\\s+(?:at|in|near)|stay\\s+(?:at|in|near)|for)\\s+((?:\\p{L}|\\p{M}|[\\s.-]){2,36})`, 'iu');
const TRAILING_FROM_RE = new RegExp(`(?:from)\\s+((?:\\p{L}|\\p{M}|[\\s.-]){2,30})$`, 'iu');

function extractRouteNames(text, knownPlaces = []) {
  const raw = normalizeDigits(text);

  // Explicit "from X to Y"
  const fromTo = raw.match(FROM_TO_RE);
  if (fromTo) {
    return { from: cleanPlaceToken(fromTo[1]), to: cleanPlaceToken(fromTo[2]) };
  }

  // Explicit "reach Goa from Bhopal" / "hotels in Manali from Indore"
  const destFrom = raw.match(DEST_FROM_RE);
  if (destFrom) {
    return { from: cleanPlaceToken(destFrom[2]), to: cleanPlaceToken(destFrom[1]) };
  }

  // Regional "X ते/થી/నుండి/മുതൽ Y" patterns
  const indicPair = raw.match(INDIC_FROM_TO_RE);
  if (indicPair) {
    return { from: cleanPlaceToken(indicPair[1]), to: cleanPlaceToken(indicPair[2]) };
  }

  // Explicit "change destination to X" / "go to X" / "trip to X" / "visit X" / "for X"
  const singleDest = raw.match(SINGLE_DEST_RE);
  if (singleDest) {
    const candidate = cleanPlaceToken(singleDest[1]);
    if (candidate && !/^(my\s+destination|this\s+journey|a\s+trip|trips?|packages?|tours?|me|us|you|them|myself|family|friends|some\s+places|good\s+places|budget|affordable|cheap|summer|winter|monsoon|spring|autumn|three\s+people|two\s+people|\d+\s*(?:days?|people|travellers?))$/i.test(candidate)) {
      const fromPart = raw.match(TRAILING_FROM_RE);
      return {
        from: fromPart ? cleanPlaceToken(fromPart[1]) : null,
        to: candidate,
      };
    }
  }

  // Directory match fallback inside arbitrary mixed-language sentence
  const lower = raw.toLowerCase();
  const hits = [];
  for (const p of knownPlaces) {
    const candidates = [p.name, ...(p.aliases || [])].filter((n) => n && n.length >= 3);
    for (const c of candidates) {
      const idx = lower.indexOf(c.toLowerCase());
      if (idx !== -1) {
        hits.push({ name: p.name, kind: p.kind, idx });
        break;
      }
    }
  }
  hits.sort((a, b) => a.idx - b.idx);
  if (hits.length >= 2) return { from: hits[0].name, to: hits[hits.length - 1].name };
  if (hits.length === 1) return { from: null, to: hits[0].name };
  return { from: null, to: null };
}

function detectNavigation(text) {
  const s = String(text || '').toLowerCase().trim();
  const isNavVerb = /(?:^|\s)(?:open|go\s+to|take\s+me\s+to|show\s+me|switch\s+to|navigate\s+to|खोलो|खोलें|दिखाओ|दिखाएँ|जाओ|चलो|उघडा|दाखवा|తెరవండి|చూపించు|തുറക്കൂ|കാണിക്കൂ|ખોલો|બતાવો)(?:$|\s)/i.test(s);
  if (!isNavVerb && !/^(?:my\s+trips|मेरी\s*ट्रिप्स|माझ्या\s*ट्रिप्स|నా\s*ట్రిప్‌లు|എന്റെ\s*യാത്രകൾ|મારી\s*ટ્રિપ્સ)$/i.test(s)) return null;

  if (/explore\s*(india|trips)|भारत\s*दर्शन|एक्सप्लोर|భారతదేశాన్ని/i.test(s)) return 'explore';
  if (/trip\s*comparison|compare\s*trips|compare\s*page|तुलना/i.test(s)) return 'compare';
  if (/budget\s*calc|बजट|బడ్జెట్|ബജറ്റ്|બજેટ/i.test(s)) return 'plan_budget';
  if (/my\s*itinerary|itinerary\s*tab|यात्रा\s*कार्यक्रम|आराखडा/i.test(s)) return 'plan_itinerary';
  if (/language\s*setting|profile|settings|भाषा|सेटिंग|प्रोफ़ाइल|प्रोफाइल/i.test(s)) return 'settings';
  if (/personal\s*suggestion|सुझाव|वैयक्तिक/i.test(s)) return 'suggestions';
  if (/help\s*me\s*decide|\bdecide\b/i.test(s)) return 'decide';
  if (/saved\s*itinerar|saved\s*plans|सहेजे/i.test(s)) return 'saved_plans';
  if (/my\s*trips|मेरी\s*ट्रिप्स|મારી\s*ટ્રિપ્સ|माझ्या\s*ट्रिप्स|నా\s*ట్రిప్‌లు|എന്റെ\s*യാത്രകൾ/i.test(s)) return 'my_trips';

  // Only treat "trips" as a page navigation when the user explicitly asks to open the trips directory page
  if (/^(?:open|go\s+to|switch\s+to|navigate\s+to|show\s+me)\s+(?:the\s+)?(?:all\s+|group\s+)?trips(?:\s+page)?$/i.test(s)) return 'trips';
  return null;
}

function isPureGreeting(text) {
  const s = String(text || '').toLowerCase().trim();
  if (!s) return false;
  const withoutBrand = s.replace(/\b(?:travion|ai|assistant)\b/gi, '').replace(/[!?.,।\s]+/g, ' ').trim();
  if (!withoutBrand && /\btravion\b/i.test(s)) return true;
  return /^(?:hey|hi|hello|hii+|namaste|namaskar|good\s+(?:morning|afternoon|evening)|who\s+are\s+you|what\s+is\s+your\s+name|what's\s+your\s+name|what\s+can\s+you\s+do|introduce\s+yourself|how\s+can\s+you\s+help|नमस्ते|हैलो|हेलो|आप\s*कौन\s*हैं|नमस्कार|हॅलो|హలో|నమస్కారం|ഹലോ|നമസ്കാരം|હેલો|નમસ્તે)$/i.test(withoutBrand);
}

function parseRuleNlu(text, session, knownPlaces) {
  const raw = normalizeDigits(text).trim();
  const stripped = stripConversationalFiller(raw) || raw;
  const lower = stripped.toLowerCase();

  // Safety guard: never allow voice payment/checkout/account deletion without explicit UI checkout/confirmation
  if (/\b(pay\s+now|make\s+payment|charge\s+my\s+card|book\s+(?:the\s+)?ticket|confirm\s+payment|checkout\s+now|buy\s+(?:the\s+)?ticket|delete\s+my\s+account)\b/i.test(raw)) {
    return { intent: 'payment_blocked', slots: {} };
  }

  const navTarget = detectNavigation(stripped);
  if (navTarget) return { intent: 'navigate', navigationTarget: navTarget, slots: {} };

  if (/\b(second\s+option|2nd\s+option|option\s+2|दुसरा\s+पर्याय|రెండవ\s+ఎంపిక|രണ്ടാമത്തെ|બીજો\s+વિકલ્પ)\b/i.test(lower)) {
    return { intent: 'follow_up_second_option', slots: {} };
  }
  if (/\b(explain\s+that\s+hotel|that\s+hotel|hotel\s+again|हॉटेलबद्दल|హోటల్\s+గురించి|ഹോട്ടലിനെക്കുറിച്ച്|હોટલ\s+વિશે)\b/i.test(lower)) {
    return { intent: 'follow_up_hotel', slots: {} };
  }

  const routePrimary = extractRouteNames(stripped, knownPlaces);
  const routeFallback = (!routePrimary.from && !routePrimary.to && stripped !== raw)
    ? extractRouteNames(raw, knownPlaces)
    : routePrimary;
  let { from, to } = routePrimary.to || routePrimary.from ? routePrimary : routeFallback;

  let days = extractDays(stripped) ?? extractDays(raw);
  const travellers = extractTravellers(stripped) ?? extractTravellers(raw);
  let budget = extractBudget(stripped) ?? extractBudget(raw);
  const awaiting = session.tripState?.awaitingSlot;

  // Resolve concise spoken follow-up answers when Travion explicitly asked a clarifying question
  if (awaiting === 'days' && days == null) {
    const numMatch = lower.match(/^\s*(\d{1,2})\b/) || (budget == null ? lower.match(/\b(\d{1,2})\b/) : null);
    if (numMatch) {
      const val = Number(numMatch[1]);
      if (val >= 1 && val <= 30) days = val;
    } else {
      const firstWord = lower.split(/[\s,?.!]+/).find((w) => NUMBER_WORDS.has(w));
      if (firstWord) days = NUMBER_WORDS.get(firstWord);
    }
  } else if (awaiting === 'budget' && budget == null) {
    const bareBudget = lower.match(/^\s*(?:₹|rs\.?)?\s*(\d{3,6})\s*$/);
    if (bareBudget) {
      const val = Number(bareBudget[1]);
      if (val >= 500 && val <= 1000000) budget = val;
    }
  } else if ((awaiting === 'to' || awaiting === 'from') && !to && !from && stripped.split(/\s+/).length <= 4) {
    const stopWords = /^(?:no|nope|none|cancel|stop|skip|nothing|help|hi|hello|yes|yeah|ok|okay|sure)$/i;
    const candidate = cleanPlaceToken(stripped);
    if (candidate && candidate.length >= 2 && !stopWords.test(candidate) && days == null && budget == null) {
      if (awaiting === 'from') from = candidate;
      else to = candidate;
    }
  }

  const addDay = /\b(add\s+(?:one|1)\s+more\s+day|one\s+more\s+day|extend\s+by\s+a?\s*day|एक\s+दिवस\s+वाढवा)\b/i.test(lower);
  const moreAffordable = /\b(more\s+affordable|cheaper|lower\s+budget|cut\s+cost|budget\s+friendly|स्वस्त|કિફાયતી|તక్కువ\s+ఖర్చు|చౌక|ചെലവ്\s+കുറഞ്ഞ)\b/i.test(lower);
  const changeDest = /\b(change\s+(?:the\s+)?destination|instead|switch\s+destination|गंतव्य\s+बदला|మార్చండి|മാറ്റൂ|બદલો)\b/i.test(lower);

  const style = moreAffordable || /\b(budget|cheap|affordable)\b/i.test(lower)
    ? 'budget'
    : /\b(luxury|premium|5\s*star)\b/i.test(lower)
      ? 'luxury'
      : /\b(comfort|moderate|balanced)\b/i.test(lower)
        ? 'balanced'
        : null;

  const interests = [];
  if (/\b(both)\b/i.test(lower) && session.tripState?.awaitingSlot === 'interests') {
    interests.push('heritage', 'adventure', 'nature');
  } else {
    if (/\b(sightseeing|nature|scenic|hills|mountains|beach|beaches|valley)\b/i.test(lower)) interests.push('nature');
    if (/\b(adventure|trek|trekking|rafting|ski|camping)\b/i.test(lower)) interests.push('adventure');
    if (/\b(heritage|fort|palace|history|culture)\b/i.test(lower)) interests.push('heritage');
    if (/\b(temple|spiritual|ghat|meditation|peaceful)\b/i.test(lower)) interests.push('spiritual');
    if (/\b(food|cuisine|cafe|street\s+food)\b/i.test(lower)) interests.push('food');
  }

  // Classify main intent
  let intent = 'general_help';
  if (!from && !to && days == null && !budget && !travellers && isPureGreeting(raw)) {
    intent = 'greeting';
  } else if (/\b(compare.*saved|saved.*compare)\b/i.test(lower)) {
    intent = 'compare_saved';
  } else if (/\b(save\s+(?:this\s+|the\s+|my\s+)?(?:itinerary|plan|trip)|जतन\s+करा|సేవ్\s+చేయండి|സേവ്\s+ചെയ്യൂ|સેવ\s+કરો)\b/i.test(lower)) {
    intent = 'save_itinerary';
  } else if (/\b(my\s+saved|saved\s+trips|saved\s+itinerar|previous\s+itinerar|my\s+plans|सेव्ह\s+केलेल्या)\b/i.test(lower)) {
    intent = 'saved_trips';
  } else if (/\b(cost|budget|how\s+much|expense|breakdown|खर्च|बजेट|ఖర్చు|ബജറ്റ്|ખર્ચ)\b/i.test(lower) && !/\bitinerary\b/i.test(lower)) {
    intent = 'budget_calculate';
  } else if (/\b(hotel|hotels|stay|stays|accommodation|resorts?|add-?ons?|rentals?|हॉटेल|रहाणे|హోటల్|ഹോട്ടൽ|હોટલ)\b/i.test(lower)) {
    intent = 'accommodation_addons';
  } else if (/\b(cheapest\s+way|fastest\s+way|best\s+way\s+to\s+reach|how\s+(?:to|can\s+i)\s+reach|compare.*(?:flight|train|bus|cab)|flights?\s+and\s+trains?|transport\s+options|तुलना|పోల్చండి|താരതമ്യം|તુલના)\b/i.test(lower)) {
    intent = 'compare_modes';
  } else if (/\b(itinerary|schedule|day-?wise|वेळापत्रक|ప్రణాళిక|പദ്ധതി|કાર્યક્રમ)\b/i.test(lower)) {
    intent = 'itinerary';
  } else if (/\b(explore|places?\s+(?:near|in|around)|attractions?|sightseeing|suggest\s+(?:some\s+)?(?:beautiful\s+)?places|what\s+to\s+(?:see|do)\s+in|things\s+to\s+do\s+in|tell\s+me\s+about|weather\s+(?:in|at|of)|best\s+time\s+to\s+visit|पर्यटन\s+स्थळे|ప్రదేశాలు|സ്ഥലങ്ങൾ|સ્થળો)\b/i.test(lower)) {
    intent = 'explore_places';
  } else if (/\b(group\s+trips?|fixed\s+departures?|tour\s+packages?|curated\s+trips?|upcoming\s+departures?|(?:find|show|search|list|suggest|any|available|browse|get)\s+(?:me\s+)?(?:\w+\s+){0,4}(?:trips|packages|tours))\b/i.test(lower)) {
    intent = 'discover_group_trips';
  } else if (from || to || days || changeDest || addDay || moreAffordable || session.tripState?.awaitingSlot) {
    intent = session.tripState?.lastIntent && ['compare_modes', 'itinerary', 'budget_calculate', 'explore_places'].includes(session.tripState.lastIntent)
      ? session.tripState.lastIntent
      : 'plan_trip';
  }

  return {
    intent,
    slots: { from, to, days, daysDelta: addDay ? 1 : null, travellers, budget, makeMoreAffordable: moreAffordable, changeDestination: changeDest, style, interests },
  };
}

async function enhanceNluWithAi(text, session, lang, knownPlaces) {
  if (!getConfig()) return null;
  try {
    const placeNames = knownPlaces.slice(0, 25).map((p) => p.name).join(', ');
    const stateSummary = JSON.stringify({
      from: session.tripState.from?.name || session.tripState.from,
      to: session.tripState.to?.name || session.tripState.to,
      days: session.tripState.days,
      travellers: session.tripState.travellers,
      budget: session.tripState.budget,
      style: session.tripState.style,
      lastIntent: session.tripState.lastIntent,
      awaitingSlot: session.tripState.awaitingSlot || null,
    });
    const historyText = session.messages.slice(-4).map((m) => `${m.role}: ${m.text}`).join('\n');
    const system = `You are Travion, the intelligent multilingual NLU intent & slot extractor for TraveX, an Indian travel planning platform.
User language: ${LANGUAGE_NAMES[lang] || 'English'}. Known destinations: ${placeNames}.
Current trip context: ${stateSummary}.
Recent dialogue:\n${historyText}
Rules:
- Extract structured intent and slots accurately from natural or mixed-language (Hindi/Marathi/Telugu/Malayalam/Gujarati + English) queries.
- Never alter destination names into unrelated cities. Copy destination names in English script when clearly named, or keep user's script.
- Only set daysDelta when the user says "add one more day", "one day shorter", etc.
- Only set makeMoreAffordable=true when user asks to make the trip cheaper or more affordable.
- Never invent prices or availability.`;

    const { data } = await callStructured({
      system,
      user: `Traveller message:\n"""${String(text).slice(0, 500)}"""`,
      schema: NLU_SCHEMA,
      name: 'assistant_nlu',
      maxTokens: 500,
      timeoutMs: 3500,
    });
    return data;
  } catch {
    return null;
  }
}

function buildPlanDeepLink(state, tab = 'compare') {
  const q = new URLSearchParams();
  if (state.from) q.set('from', state.from.name || state.from);
  if (state.to) q.set('to', state.to.name || state.to);
  if (state.days) q.set('days', String(state.days));
  if (state.travellers) q.set('travellers', String(state.travellers));
  if (Array.isArray(state.travellerAges) && state.travellerAges.length === Number(state.travellers || state.travellerAges.length)) {
    q.set('ages', state.travellerAges.join(','));
  }
  if (state.budget) q.set('budget', String(state.budget));
  if (state.style) q.set('style', state.style);
  if (tab) q.set('tab', tab);
  return `/plan?${q.toString()}`;
}

function buildNavRoute(target, tripState) {
  switch (target) {
    case 'explore': return '/india';
    case 'trips': return '/trips';
    case 'compare': return '/compare';
    case 'plan_compare': return tripState?.to ? buildPlanDeepLink(tripState, 'compare') : '/plan?tab=compare';
    case 'plan_itinerary': return tripState?.to ? buildPlanDeepLink(tripState, 'itinerary') : '/plan?tab=itinerary';
    case 'plan_budget': return tripState?.to ? buildPlanDeepLink(tripState, 'budget') : '/plan?tab=budget';
    case 'decide': return '/decide';
    case 'suggestions': return '/personal-suggestions';
    case 'saved_plans': return '/me/trips?tab=planned';
    case 'my_trips': return '/me/trips';
    case 'settings': return '/me/trips?tab=settings';
    default: return '/';
  }
}

async function processAssistantMessage({
  text = '',
  sessionId,
  lang = 'en',
  user = null,
  confirmedAction = null,
  currentRoute = null,
}) {
  const code = normalizeLanguage(lang);
  const t = getCopy(code);
  const toSpokenText = (txt, l = code) => baseToSpokenText(txt, l);
  const session = getSession(sessionId, user?._id || null);
  const st = session.tripState;
  const cleanText = String(text || '').trim();

  if (cleanText) {
    appendTurn(session, 'user', cleanText);
  }

  // Handle explicit confirmed itinerary save click/confirmation
  if (confirmedAction === 'save_itinerary') {
    if (!user?._id) {
      const msgText = t.savedLoginNeeded;
      appendTurn(session, 'assistant', msgText, { intent: 'save_itinerary' });
      return {
        sessionId: session.id,
        replyText: msgText,
        spokenText: toSpokenText(msgText),
        speechLang: getBcp47(code),
        intent: 'save_itinerary',
        clientAction: { type: 'navigate', to: '/login?next=/plan', label: t.navLabels.my_trips },
      };
    }
    if (!st.lastItineraryDays?.length || !st.to) {
      const msgText = t.nothingToSave;
      appendTurn(session, 'assistant', msgText, { intent: 'save_itinerary' });
      return { sessionId: session.id, replyText: msgText, spokenText: toSpokenText(msgText), speechLang: getBcp47(code), intent: 'save_itinerary' };
    }
    const fromLoc = st.from && typeof st.from === 'object' ? st.from : { name: st.from || 'Delhi', lat: null, lng: null };
    const toLoc = st.to && typeof st.to === 'object' ? st.to : { name: st.to, lat: null, lng: null };
    const doc = await SavedItinerary.create({
      user: user._id,
      title: `${fromLoc.name} → ${toLoc.name} (${st.days || st.lastItineraryDays.length}D)`,
      origin: fromLoc,
      destination: toLoc,
      days: st.days || st.lastItineraryDays.length,
      travellers: st.travellers || 2,
      ...(Array.isArray(st.travellerAges) && st.travellerAges.length ? { travellerAges: st.travellerAges } : {}),
      totalBudgetInr: st.budget || null,
      travelStyle: ['budget', 'balanced', 'comfort', 'luxury'].includes(st.style) ? st.style : 'balanced',
      preferredTransport: st.lastComparison?.recommendations?.bestBalanced?.mode || 'balanced',
      interests: st.interests || [],
      routeSummary: st.lastRoute ? { distanceKm: st.lastRoute.distanceKm || 0, roadDurationText: st.lastRoute.durationText || '', source: st.lastRoute.source || '' } : {},
      itineraryDays: st.lastItineraryDays,
      budgetSummary: st.lastBudgetSummary || null,
    });
    st.pendingAction = null;
    st.lastPlanSavedId = String(doc._id);
    const replyText = interpolate(t.savedConfirmedDone, { title: doc.title });
    appendTurn(session, 'assistant', replyText, { intent: 'save_itinerary' });
    return {
      sessionId: session.id,
      replyText,
      spokenText: toSpokenText(replyText),
      speechLang: getBcp47(code),
      intent: 'save_itinerary',
      savedItineraryId: String(doc._id),
      links: [{ label: t.navLabels.saved_plans, to: `/plan?shared=${doc.shareToken || ''}&tab=itinerary`, navTo: '/me/trips?tab=planned' }],
    };
  }

  const knownPlaces = await Place.find({ contentStatus: 'published' }, 'slug name kind aliases').lean();
  const ruleParsed = parseRuleNlu(cleanText, session, knownPlaces);
  // Skip slow external LLM roundtrip when deterministic rules already understand intent & core slots
  const needsAiNlu = Boolean(getConfig()) && (
    ruleParsed.intent === 'general_help'
    || (['plan_trip', 'itinerary', 'compare_modes', 'budget_calculate', 'explore_places', 'accommodation_addons'].includes(ruleParsed.intent)
      && !ruleParsed.slots.to
      && !st.to
      && !st.awaitingSlot
      && cleanText.split(/\s+/).length >= 4)
  );
  const aiParsed = needsAiNlu
    ? await enhanceNluWithAi(cleanText, session, code, knownPlaces)
    : null;

  // Merge AI extraction with deterministic grounding rules
  const intent = ruleParsed.intent !== 'general_help'
    ? ruleParsed.intent
    : (aiParsed?.intent || ruleParsed.intent);

  const slots = {
    from: ruleParsed.slots.from || aiParsed?.from || null,
    to: ruleParsed.slots.to || aiParsed?.to || null,
    days: ruleParsed.slots.days || aiParsed?.days || null,
    daysDelta: ruleParsed.slots.daysDelta || aiParsed?.daysDelta || null,
    travellers: ruleParsed.slots.travellers || aiParsed?.travellers || null,
    budget: ruleParsed.slots.budget || aiParsed?.budget || null,
    style: ruleParsed.slots.style || aiParsed?.style || null,
    makeMoreAffordable: Boolean(ruleParsed.slots.makeMoreAffordable || aiParsed?.makeMoreAffordable),
    changeDestination: Boolean(ruleParsed.slots.changeDestination || aiParsed?.changeDestination),
    interests: [...new Set([...(ruleParsed.slots.interests || []), ...(aiParsed?.interests || [])])],
  };

  if (intent === 'payment_blocked') {
    appendTurn(session, 'assistant', t.paymentRefused, { intent });
    return {
      sessionId: session.id,
      replyText: t.paymentRefused,
      spokenText: toSpokenText(t.paymentRefused),
      speechLang: getBcp47(code),
      intent,
    };
  }

  const navTarget = ruleParsed.navigationTarget || (intent === 'navigate' ? aiParsed?.navigationTarget : null);
  if (intent === 'navigate' && navTarget) {
    const destUrl = buildNavRoute(navTarget, st);
    const label = t.navLabels[navTarget] || navTarget;
    const replyText = interpolate(t.navConfirm, { label });
    appendTurn(session, 'assistant', replyText, { intent: 'navigate' });
    return {
      sessionId: session.id,
      replyText,
      spokenText: toSpokenText(replyText),
      speechLang: getBcp47(code),
      intent: 'navigate',
      clientAction: { type: 'navigate', to: destUrl, label },
    };
  }

  // Merge progressive session state cleanly without forgetting previous details
  if (slots.changeDestination && slots.to) {
    st.to = slots.to;
    st.lastExplore = null;
    st.lastItineraryDays = null;
  } else if (slots.to) {
    st.to = slots.to;
  }
  if (slots.from) st.from = slots.from;
  if (slots.daysDelta) st.days = Math.max(1, Math.min(30, (Number(st.days) || 3) + slots.daysDelta));
  else if (slots.days) st.days = slots.days;
  if (slots.travellers) st.travellers = slots.travellers;
  if (Array.isArray(slots.travellerAges) && slots.travellerAges.length) st.travellerAges = slots.travellerAges;
  else if (slots.travellers && Array.isArray(st.travellerAges) && st.travellerAges.length !== slots.travellers) {
    st.travellerAges = undefined;
  }
  if (slots.budget) st.budget = slots.budget;
  if (slots.makeMoreAffordable) {
    st.style = 'budget';
    if (st.budget && st.budget > 4000) st.budget = Math.round(st.budget * 0.75);
  } else if (slots.style) {
    st.style = slots.style;
  }
  if (slots.interests.length) {
    st.interests = [...new Set([...(st.interests || []), ...slots.interests])].slice(0, 6);
  }
  st.lastIntent = intent;

  // 0. Conversational greeting / identity / help
  if (intent === 'greeting') {
    const replyText = t.greeting || t.clarifyFallback;
    appendTurn(session, 'assistant', replyText, { intent });
    return {
      sessionId: session.id,
      replyText,
      spokenText: toSpokenText(replyText),
      speechLang: getBcp47(code),
      intent,
      links: [
        { label: t.navLabels.trips, to: '/trips' },
        { label: t.navLabels.plan_compare, to: '/plan' },
        { label: t.navLabels.explore, to: '/india' },
      ],
    };
  }

  // 1. Follow-up: Second option
  if (intent === 'follow_up_second_option') {
    const modes = st.lastComparison?.modes?.filter((m) => m.available) || [];
    if (modes.length >= 2) {
      const m = modes[1];
      const replyText = interpolate(t.secondOptionMode, {
        mode: m.label,
        sublabel: m.sublabel || '',
        min: formatInr(m.minCostPerPerson, code),
        max: formatInr(m.maxCostPerPerson, code),
        duration: m.duration || '',
        tradeOff: m.tradeOff || '',
      });
      appendTurn(session, 'assistant', replyText, { intent });
      return { sessionId: session.id, replyText, spokenText: toSpokenText(replyText), speechLang: getBcp47(code), intent, cards: { comparisonMode: m } };
    }
    if (st.lastTrips?.length >= 2) {
      const tr = st.lastTrips[1].trip || st.lastTrips[1];
      const replyText = interpolate(t.secondOptionTrip, {
        title: tr.title,
        dest: tr.destination,
        days: tr.durationDays,
        price: formatInr(tr.priceFrom, code),
      });
      appendTurn(session, 'assistant', replyText, { intent });
      return { sessionId: session.id, replyText, spokenText: toSpokenText(replyText), speechLang: getBcp47(code), intent, links: [{ label: tr.title, to: `/trips/${tr.slug}` }] };
    }
    appendTurn(session, 'assistant', t.secondOptionMissing, { intent });
    return { sessionId: session.id, replyText: t.secondOptionMissing, spokenText: toSpokenText(t.secondOptionMissing), speechLang: getBcp47(code), intent };
  }

  // 2. Follow-up: Explain hotel again / accommodation lookup
  if (intent === 'follow_up_hotel' || intent === 'accommodation_addons') {
    if (!st.to && !st.lastAddOns?.items?.length) {
      st.awaitingSlot = 'to';
      appendTurn(session, 'assistant', t.hotelNone, { intent });
      return { sessionId: session.id, replyText: t.hotelNone, spokenText: toSpokenText(t.hotelNone), speechLang: getBcp47(code), intent, followUpQuestion: true };
    }
    let addOnsData = st.lastAddOns;
    if (!addOnsData || (slots.to && (!st.lastAddOns || st.lastAddOns.destination?.toLowerCase() !== String(st.to?.name || st.to).toLowerCase()))) {
      const destObj = await resolveLocation(st.to?.name || st.to, { lang: code });
      if (destObj) {
        st.to = destObj;
        const exploreData = await exploreDestination({ query: destObj.name, lat: destObj.lat, lng: destObj.lng, lang: code });
        st.lastExplore = exploreData;
        addOnsData = await getDynamicAddOns({
          location: destObj,
          exploreData,
          days: st.days || 3,
          travellers: st.travellers || 2,
          style: st.style || 'balanced',
          interests: st.interests,
          lang: code,
        });
        st.lastAddOns = addOnsData;
      }
    }
    const items = addOnsData?.items || [];
    const hotelItem = items.find((i) => i.category === 'accommodation') || items[0];
    if (intent === 'follow_up_hotel' && hotelItem) {
      const replyText = interpolate(t.hotelDetailIntro, {
        to: addOnsData.destination,
        name: hotelItem.name,
        desc: hotelItem.description || '',
        price: formatInr(hotelItem.estimatedTotalInr, code),
        status: hotelItem.availabilityStatus || '',
      });
      appendTurn(session, 'assistant', replyText, { intent });
      return {
        sessionId: session.id,
        replyText,
        spokenText: toSpokenText(replyText),
        speechLang: getBcp47(code),
        intent,
        cards: { addOns: items.slice(0, 4) },
        links: [{ label: t.navLabels.plan_budget, to: buildPlanDeepLink(st, 'budget') }],
      };
    }
    const replyText = interpolate(t.addonsIntro, {
      to: addOnsData?.destination || String(st.to?.name || st.to),
      count: items.length,
      names: items.slice(0, 4).map((i) => `${i.name} (${formatInr(i.estimatedTotalInr, code)})`).join(', '),
    });
    appendTurn(session, 'assistant', replyText, { intent });
    return {
      sessionId: session.id,
      replyText,
      spokenText: toSpokenText(replyText),
      speechLang: getBcp47(code),
      intent,
      cards: { addOns: items.slice(0, 4) },
      links: [{ label: t.navLabels.plan_budget, to: buildPlanDeepLink(st, 'budget') }],
    };
  }

  // 3. Saved trips / Save confirmation / Compare saved
  if (intent === 'saved_trips' || intent === 'save_itinerary' || intent === 'compare_saved') {
    if (!user?._id) {
      appendTurn(session, 'assistant', t.savedLoginNeeded, { intent });
      return {
        sessionId: session.id,
        replyText: t.savedLoginNeeded,
        spokenText: toSpokenText(t.savedLoginNeeded),
        speechLang: getBcp47(code),
        intent,
        clientAction: { type: 'navigate', to: `/login?next=${encodeURIComponent(currentRoute || '/me/trips')}`, label: t.navLabels.my_trips },
      };
    }

    if (intent === 'save_itinerary') {
      if (!st.lastItineraryDays?.length || !st.to) {
        appendTurn(session, 'assistant', t.nothingToSave, { intent });
        return { sessionId: session.id, replyText: t.nothingToSave, spokenText: toSpokenText(t.nothingToSave), speechLang: getBcp47(code), intent };
      }
      st.pendingAction = 'save_itinerary';
      const prompt = interpolate(t.savedConfirmPrompt, {
        days: st.days || st.lastItineraryDays.length,
        from: st.from?.name || st.from || 'Delhi',
        to: st.to?.name || st.to,
      });
      appendTurn(session, 'assistant', prompt, { intent });
      return {
        sessionId: session.id,
        replyText: prompt,
        spokenText: toSpokenText(prompt),
        speechLang: getBcp47(code),
        intent,
        requiresConfirmation: { action: 'save_itinerary', label: `${st.from?.name || st.from || 'Delhi'} → ${st.to?.name || st.to} (${st.days || st.lastItineraryDays.length}D)` },
      };
    }

    const [uDoc, itineraries] = await Promise.all([
      User.findById(user._id).select('+savedTrips').lean(),
      SavedItinerary.find({ user: user._id }).sort({ updatedAt: -1 }).limit(10).lean(),
    ]);
    const savedIds = (uDoc?.savedTrips || []).map(String);
    const savedCards = savedIds.length ? (await listCards({ _id: { $in: savedIds } })).map((r) => r.card) : [];

    if (intent === 'compare_saved') {
      if (savedCards.length < 2) {
        appendTurn(session, 'assistant', t.compareSavedNeedTwo, { intent });
        return { sessionId: session.id, replyText: t.compareSavedNeedTwo, spokenText: toSpokenText(t.compareSavedNeedTwo), speechLang: getBcp47(code), intent };
      }
      const picked = savedCards.slice(0, 3);
      const url = `/compare?trips=${picked.map((c) => encodeURIComponent(c.slug)).join(',')}`;
      const replyText = interpolate(t.compareSavedReady, { titles: picked.map((c) => c.title).join(', ') });
      appendTurn(session, 'assistant', replyText, { intent });
      return {
        sessionId: session.id,
        replyText,
        spokenText: toSpokenText(replyText),
        speechLang: getBcp47(code),
        intent,
        clientAction: { type: 'navigate', to: url, label: t.navLabels.compare },
      };
    }

    const latestNames = itineraries.slice(0, 3).map((it) => it.title).join(', ');
    const details = latestNames ? interpolate(t.savedDetailsPrefix, { names: latestNames }) : '';
    const replyText = interpolate(t.savedSummary, {
      savedCount: savedCards.length,
      itineraryCount: itineraries.length,
      details,
    });
    appendTurn(session, 'assistant', replyText, { intent });
    return {
      sessionId: session.id,
      replyText,
      spokenText: toSpokenText(replyText),
      speechLang: getBcp47(code),
      intent,
      cards: {
        savedItineraries: itineraries.slice(0, 4).map((it) => ({
          id: String(it._id),
          title: it.title,
          days: it.days,
          to: it.shareToken ? `/plan?shared=${it.shareToken}&tab=itinerary` : `/plan?from=${encodeURIComponent(it.origin?.name || 'Delhi')}&to=${encodeURIComponent(it.destination?.name || '')}&days=${it.days}`,
        })),
      },
      links: [{ label: t.navLabels.my_trips, to: '/me/trips' }],
    };
  }

  // 4. Explore Destination (works with just `to`, no `from` needed)
  if (intent === 'explore_places') {
    if (!st.to) {
      st.awaitingSlot = 'to';
      appendTurn(session, 'assistant', t.askDestination, { intent });
      return { sessionId: session.id, replyText: t.askDestination, spokenText: toSpokenText(t.askDestination), speechLang: getBcp47(code), intent, followUpQuestion: true };
    }
    const exploreData = await exploreDestination({ query: st.to?.name || st.to, lang: code });
    if (!exploreData.found) {
      const sug = await suggestPlaces({ likes: st.interests, notes: cleanText, lang: code });
      const replyText = sug.summary;
      appendTurn(session, 'assistant', replyText, { intent });
      return {
        sessionId: session.id,
        replyText,
        spokenText: toSpokenText(replyText),
        speechLang: getBcp47(code),
        intent,
        cards: {
          suggestions: sug.suggestions?.slice(0, 3),
          recommendations: sug.datasetRecommendations?.slice(0, 4),
        },
      };
    }
    st.to = exploreData.location;
    st.lastExplore = exploreData;
    st.awaitingSlot = null;

    const topAttractions = (exploreData.attractions || []).slice(0, 4).map((a) => a.name).join(', ');
    const weatherText = exploreData.weather?.available && exploreData.weather.current
      ? `${exploreData.weather.current.tempC}°C (${exploreData.weather.current.condition})`
      : '—';
    const replyText = interpolate(t.exploreIntro, {
      place: exploreData.location.name,
      region: exploreData.location.state ? ` (${exploreData.location.state})` : '',
      overview: (exploreData.overview || exploreData.profile?.bestSeason || '').slice(0, 220),
      weather: weatherText,
      attractions: topAttractions ? interpolate(t.attractionsList, { names: topAttractions }) : '',
    });
    appendTurn(session, 'assistant', replyText, { intent });
    return {
      sessionId: session.id,
      replyText,
      spokenText: toSpokenText(replyText),
      speechLang: getBcp47(code),
      intent,
      cards: {
        attractions: (exploreData.attractions || []).slice(0, 5),
        weather: exploreData.weather?.current || null,
      },
      links: [{ label: exploreData.location.name, to: buildPlanDeepLink(st, 'explore') }],
    };
  }

  // 5. Group trip discovery
  if (intent === 'discover_group_trips') {
    const places = await Place.find({ contentStatus: 'published' }, 'slug name kind aliases').lean();
    const interp = await interpret(cleanText, { places, lang: code });
    const mergedPrefs = normalisePrefs({
      ...interp.prefs,
      ...(st.to ? { destination: { name: st.to?.name || st.to, text: st.to?.name || st.to } } : {}),
      ...(st.from ? { departureCity: { name: st.from?.name || st.from, text: st.from?.name || st.from } } : {}),
      ...(st.days ? { days: st.days } : {}),
      ...(st.budget ? { maxPrice: st.budget } : {}),
    });
    const out = await searchTrips(mergedPrefs, { lang: code });
    st.lastTrips = out.results || [];
    const topResults = out.results.slice(0, 3);
    const replyText = out.results.length
      ? interpolate(t.groupTripsFound, {
        count: out.results.length,
        names: topResults.map((r) => `${r.trip.title} (${formatInr(r.trip.priceFrom, code)})`).join(', '),
      })
      : t.groupTripsNone;
    appendTurn(session, 'assistant', replyText, { intent });
    return {
      sessionId: session.id,
      replyText,
      spokenText: toSpokenText(replyText),
      speechLang: getBcp47(code),
      intent,
      cards: { groupTrips: topResults.map((r) => r.trip) },
      links: [
        ...topResults.map((r) => ({ label: r.trip.title, to: `/trips/${r.trip.slug}` })),
        { label: t.navLabels.trips, to: '/trips' },
      ],
    };
  }

  // 6. Planning / Mode Comparison / Itinerary / Budget Calculation (multi-turn slot completion!)
  if (['plan_trip', 'itinerary', 'compare_modes', 'budget_calculate'].includes(intent)) {
    if (!st.to) {
      st.awaitingSlot = 'to';
      appendTurn(session, 'assistant', t.askDestination, { intent });
      return { sessionId: session.id, replyText: t.askDestination, spokenText: toSpokenText(t.askDestination), speechLang: getBcp47(code), intent, followUpQuestion: true };
    }

    // If user gave a destination like "I want to plan a trip to Goa" without days AND didn't say itinerary defaults yet, ask missing days once!
    if (intent === 'plan_trip' && !st.days && !slots.from && st.awaitingSlot !== 'days') {
      st.awaitingSlot = 'days';
      const prompt = interpolate(t.askDaysForDest, { to: st.to?.name || st.to });
      appendTurn(session, 'assistant', prompt, { intent });
      return { sessionId: session.id, replyText: prompt, spokenText: toSpokenText(prompt), speechLang: getBcp47(code), intent, followUpQuestion: true };
    }

    st.awaitingSlot = null;
    const fromName = st.from?.name || st.from || 'Delhi';
    const toName = st.to?.name || st.to;
    const nDays = Math.max(1, Math.min(30, Number(st.days) || 4));
    const nTrav = Math.max(1, Math.min(20, Number(st.travellers) || 2));
    const travelStyle = st.style || 'balanced';

    const [originLoc, destLoc] = await Promise.all([
      typeof st.from === 'object' && st.from?.lat != null ? st.from : resolveLocation(fromName, { lang: code }),
      typeof st.to === 'object' && st.to?.lat != null ? st.to : resolveLocation(toName, { lang: code }),
    ]);

    if (!originLoc || !destLoc) {
      st.awaitingSlot = 'to';
      appendTurn(session, 'assistant', t.askOriginAndDetails.replace('{{to}}', toName), { intent });
      return { sessionId: session.id, replyText: interpolate(t.askOriginAndDetails, { to: toName }), spokenText: toSpokenText(interpolate(t.askOriginAndDetails, { to: toName })), speechLang: getBcp47(code), intent, followUpQuestion: true };
    }

    st.from = originLoc;
    st.to = destLoc;
    st.days = nDays;
    st.travellers = nTrav;
    st.style = travelStyle;

    const { buildTravellerProfile } = require('../planner/travellerProfile');
    const travellerAgesOpt = Array.isArray(st.travellerAges) && st.travellerAges.length === nTrav ? st.travellerAges : undefined;
    const travellerProfile = buildTravellerProfile({ travellers: nTrav, travellerAges: travellerAgesOpt, lang: code });

    const route = await computeRoute([originLoc, destLoc], { lang: code });
    st.lastRoute = route;

    const [exploreData, comparison] = await Promise.all([
      exploreDestination({ query: destLoc.name, lat: destLoc.lat, lng: destLoc.lng, travellerProfile, lang: code }),
      compareRouteModes({ origin: originLoc, destination: destLoc, route, travellers: nTrav, travellerProfile, preference: travelStyle, lang: code }),
    ]);
    st.lastExplore = exploreData;
    st.lastComparison = comparison;

    if (intent === 'compare_modes') {
      const recs = comparison.recommendations || {};
      const cheapest = recs.cheapest ? interpolate(t.cheapestPart, { mode: recs.cheapest.label, cost: formatInr(recs.cheapest.cost, code), duration: recs.cheapest.duration || '' }) : '';
      const fastest = recs.fastest ? interpolate(t.fastestPart, { mode: recs.fastest.label, duration: recs.fastest.duration || '', cost: formatInr(recs.fastest.cost, code) }) : '';
      const balanced = recs.bestBalanced ? interpolate(t.balancedPart, { mode: recs.bestBalanced.label }) : '';
      const replyText = interpolate(t.routeCompareIntro, {
        from: originLoc.name,
        to: destLoc.name,
        km: comparison.distanceKm,
        cheapest,
        fastest,
        balanced,
      });
      appendTurn(session, 'assistant', replyText, { intent });
      return {
        sessionId: session.id,
        replyText,
        spokenText: toSpokenText(replyText),
        speechLang: getBcp47(code),
        intent,
        cards: { modes: comparison.modes.filter((m) => m.available).slice(0, 4) },
        links: [{ label: t.navLabels.plan_compare, to: buildPlanDeepLink(st, 'compare') }],
      };
    }

    const chosenMode = comparison.modes.find((m) => m.mode === comparison.recommendations?.bestBalanced?.mode && m.available)
      || comparison.modes.find((m) => m.available)
      || null;
    const addOns = await getDynamicAddOns({ location: destLoc, exploreData, days: nDays, travellers: nTrav, travellerProfile, style: travelStyle, interests: st.interests, lang: code });
    st.lastAddOns = addOns;

    const [itineraryTemplate, activities] = await Promise.all([
      ItineraryTemplate.findOne({
        normalizedCity: { $in: [destLoc.name.toLowerCase(), String(destLoc.state || '').toLowerCase()].filter(Boolean) },
      }).lean().catch(() => null),
      TravelActivity.find({}).lean().catch(() => []),
    ]);

    const itineraryDays = buildDayList({
      origin: originLoc,
      destination: destLoc,
      route,
      exploreData,
      days: nDays,
      travellers: nTrav,
      travellerProfile,
      style: travelStyle,
      interests: st.interests,
      itineraryTemplate,
      activities,
      lang: code,
    });
    st.lastItineraryDays = itineraryDays;

    const budgetSummary = calculateTripBudget({
      routeDistanceKm: route.distanceKm,
      days: nDays,
      travellers: nTrav,
      travellerProfile,
      style: travelStyle,
      transportModeData: chosenMode,
      selectedAddOns: [],
      totalBudgetLimitInr: st.budget || null,
      dailyRates: exploreData.profile?.estimatedDailyBudgetInr,
      lang: code,
    });
    st.lastBudgetSummary = budgetSummary;

    if (intent === 'budget_calculate') {
      const breakdownStr = (budgetSummary.breakdown || []).slice(0, 4).map((b) => `${b.label} ${formatInr(b.amountInr, code)}`).join(', ');
      const replyText = interpolate(t.budgetIntro, {
        from: originLoc.name,
        to: destLoc.name,
        days: nDays,
        travellers: nTrav,
        style: travelStyle,
        total: formatInr(budgetSummary.totalGroupCostInr, code),
        perPerson: formatInr(budgetSummary.perPersonCostInr, code),
        daily: formatInr(budgetSummary.dailyAveragePerPersonInr, code),
        breakdown: breakdownStr,
      });
      appendTurn(session, 'assistant', replyText, { intent });
      return {
        sessionId: session.id,
        replyText,
        spokenText: toSpokenText(replyText),
        speechLang: getBcp47(code),
        intent,
        cards: { budget: budgetSummary },
        links: [{ label: t.navLabels.plan_budget, to: buildPlanDeepLink(st, 'budget') }],
      };
    }

    const day1Stops = (itineraryDays[0]?.stops || []).slice(0, 3).map((s) => s.name).join(', ');
    const replyText = interpolate(t.itineraryIntro, {
      days: nDays,
      style: travelStyle,
      from: originLoc.name,
      to: destLoc.name,
      travellers: nTrav,
      total: formatInr(budgetSummary.totalGroupCostInr, code),
      perPerson: formatInr(budgetSummary.perPersonCostInr, code),
      day1: day1Stops ? interpolate(t.day1Highlight, { stops: day1Stops }) : '',
    });
    appendTurn(session, 'assistant', replyText, { intent });
    return {
      sessionId: session.id,
      replyText,
      spokenText: toSpokenText(replyText),
      speechLang: getBcp47(code),
      intent,
      cards: {
        itineraryDays: itineraryDays.slice(0, 4),
        budget: budgetSummary,
      },
      links: [
        { label: t.navLabels.plan_itinerary, to: buildPlanDeepLink(st, 'itinerary') },
        { label: t.navLabels.plan_compare, to: buildPlanDeepLink(st, 'compare') },
      ],
    };
  }

  // Dataset recommendation fallback when traveller asks preference/season/budget discovery queries without specifying a city
  if (/(recommend|suggest|where\s+should\s+i\s+go|best\s+places|hill\s+station|beach|offbeat|heritage|wildlife|सुझाव|कहाँ\s*जा|बताओ|सुचवा|సూచించు|നിർദ്ദേശിക്കൂ|સૂચવો)/i.test(cleanText)) {
    const seasonHit = (cleanText.match(/\b(winter|summer|monsoon|spring|autumn)\b/i) || [])[1] || '';
    const rec = await recommendDestinations({
      interests: st.interests,
      budget: st.style || '',
      season: seasonHit,
      popularity: /\boffbeat\b/i.test(cleanText) ? 'offbeat' : '',
      notes: cleanText,
      lang: code,
      limit: 4,
    }).catch(() => null);
    if (rec?.recommendations?.length) {
      const matchWord = { en: 'match', hi: 'मेल', mr: 'जुळणारे', te: 'సరిపోలిక', ml: 'പൊരുത്തം', gu: 'મેળ' }[code] || 'match';
      const topNames = rec.recommendations.map((r) => `${r.name} (${r.state}, ${r.matchScore}% ${matchWord})`).join(', ');
      const replyText = `${rec.calibratedBy}: ${topNames}.`;
      appendTurn(session, 'assistant', replyText, { intent: 'explore_places' });
      return {
        sessionId: session.id,
        replyText,
        spokenText: toSpokenText(replyText, code),
        speechLang: getBcp47(code),
        intent: 'explore_places',
        cards: { recommendations: rec.recommendations },
        links: [{ label: rec.recommendations[0].name, to: `/plan?to=${encodeURIComponent(rec.recommendations[0].name)}&tab=explore` }],
      };
    }
  }

  // Fallback clarification with context preservation
  appendTurn(session, 'assistant', t.clarifyFallback, { intent: 'general_help' });
  return {
    sessionId: session.id,
    replyText: t.clarifyFallback,
    spokenText: toSpokenText(t.clarifyFallback, code),
    speechLang: getBcp47(code),
    intent: 'general_help',
  };
}

module.exports = {
  processAssistantMessage,
  parseRuleNlu,
  normalizeDigits,
  extractDays,
  extractTravellers,
  extractBudget,
  extractRouteNames,
};
