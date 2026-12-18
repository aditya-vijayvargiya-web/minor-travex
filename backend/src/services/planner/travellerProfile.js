/* Traveller Age Classification & Group Intelligence Helper.
   Derives individual traveller categories (Child 0–17, Adult 18–59, Senior Citizen 60+),
   transport concession weights, room/bedding guidance, and activity eligibility checks. */
const { badRequest } = require('../../utils/http');
const { normalizeLanguage } = require('../../utils/locale');
const { PROFILE_TEXT } = require('./extraI18n');

const AGE_MIN = 0;
const AGE_MAX = 110;
const DEFAULT_ADULT_AGE = 30;

/**
 * Classifies an integer age into traveller category and fare/care sub-band.
 * @param {number} age
 * @param {string} [lang='en']
 */
function classifyAge(age, lang = 'en') {
  const code = normalizeLanguage(lang);
  const t = PROFILE_TEXT[code] || PROFILE_TEXT.en;
  const n = Math.floor(Number(age));
  if (n <= 4) return { category: 'child', band: 'infant', label: t.childLabel, shortLabel: t.infantShort };
  if (n <= 11) return { category: 'child', band: 'young_child', label: t.childLabel, shortLabel: t.youngShort };
  if (n <= 17) return { category: 'child', band: 'teen', label: t.childLabel, shortLabel: t.teenShort };
  if (n >= 60) return { category: 'senior', band: 'senior', label: t.seniorLabel, shortLabel: t.seniorShort };
  return { category: 'adult', band: 'adult', label: t.adultLabel, shortLabel: t.adultShort };
}

/**
 * Parses `travellerAges` from array or comma-separated string, validating completeness
 * whenever explicitly supplied, or falls back to default adult ages when omitted.
 * @param {object} opts
 */
function buildTravellerProfile({ travellers = 2, travellerAges = undefined, lang = 'en' } = {}) {
  const code = normalizeLanguage(lang);
  const t = PROFILE_TEXT[code] || PROFILE_TEXT.en;
  const nTrav = Number.isInteger(Number(travellers)) && Number(travellers) >= 1 && Number(travellers) <= 20
    ? Number(travellers)
    : 2;

  let ages = [];
  let agesProvided = false;

  let rawList = travellerAges;
  if (typeof rawList === 'string' && rawList.trim()) {
    rawList = rawList.split(',').map((s) => s.trim()).filter((s) => s !== '');
  }

  if (rawList !== undefined && rawList !== null) {
    if (!Array.isArray(rawList) || rawList.length !== nTrav) {
      throw badRequest(t.ageInvalidCount(nTrav));
    }
    agesProvided = true;
    ages = rawList.map((raw, idx) => {
      const clean = typeof raw === 'string' ? raw.trim() : raw;
      if (clean === '' || clean === null || clean === undefined) {
        throw badRequest(t.ageRequired(idx + 1));
      }
      const num = Number(clean);
      if (!Number.isInteger(num) || num < AGE_MIN || num > AGE_MAX) {
        throw badRequest(t.ageRange(idx + 1, AGE_MIN, AGE_MAX));
      }
      return num;
    });
  } else {
    ages = Array.from({ length: nTrav }, () => DEFAULT_ADULT_AGE);
  }

  const members = ages.map((age, idx) => ({
    index: idx + 1,
    age,
    ...classifyAge(age, code),
  }));

  const infants = members.filter((m) => m.band === 'infant').length;
  const youngChildren = members.filter((m) => m.band === 'young_child').length;
  const teens = members.filter((m) => m.band === 'teen').length;
  const children = infants + youngChildren + teens;
  const adults = members.filter((m) => m.category === 'adult').length;
  const seniors = members.filter((m) => m.category === 'senior').length;

  // Multi-modal Indian transit & daily-spend concession weights across all members
  const sum = (fn) => members.reduce((acc, m) => acc + fn(m.age), 0);
  const flightWeightSum = sum((a) => (a < 2 ? 0.15 : a < 12 ? 0.85 : 1));
  const trainWeightSum = sum((a) => (a < 5 ? 0 : a <= 11 ? 0.5 : a >= 60 ? 0.8 : 1));
  const busWeightSum = sum((a) => (a < 5 ? 0 : a <= 11 ? 0.6 : a >= 60 ? 0.85 : 1));
  const foodWeightSum = sum((a) => (a <= 4 ? 0.35 : a <= 11 ? 0.65 : a <= 17 ? 0.9 : a >= 60 ? 0.9 : 1));
  const activityWeightSum = sum((a) => (a <= 4 ? 0.15 : a <= 11 ? 0.5 : a <= 17 ? 0.85 : a >= 60 ? 0.8 : 1));

  // Room & extra-bed allocation: kids < 12 can share parent room with an extra bed when at least 1 adult/senior travels
  const adultOrSeniorOrTeen = adults + seniors + teens;
  const billableGuestsForRooms = adultOrSeniorOrTeen > 0 ? adultOrSeniorOrTeen : children;
  const roomsNeeded = Math.max(1, Math.ceil(billableGuestsForRooms / 2));
  const childExtraBeds = adultOrSeniorOrTeen > 0 ? youngChildren : 0;
  const infantCribs = adultOrSeniorOrTeen > 0 ? infants : 0;
  const roomEquivalentUnits = Number((roomsNeeded + childExtraBeds * 0.25).toFixed(2));
  const hasMinorWithoutAdult = children > 0 && adults === 0 && seniors === 0;

  const stayUnitWeight = (age) => {
    if (adultOrSeniorOrTeen > 0) {
      if (age <= 4) return 0;
      if (age <= 11) return 0.25;
      return roomsNeeded / adultOrSeniorOrTeen;
    }
    return roomEquivalentUnits / nTrav;
  };

  const enrichedMembers = members.map((m) => ({
    ...m,
    beddingType: m.age <= 4 ? 'infant_crib' : m.age <= 11 ? 'child_extra_bed' : 'regular_bed',
    weights: {
      flight: m.age < 2 ? 0.15 : m.age < 12 ? 0.85 : 1,
      train: m.age < 5 ? 0 : m.age <= 11 ? 0.5 : m.age >= 60 ? 0.8 : 1,
      bus: m.age < 5 ? 0 : m.age <= 11 ? 0.6 : m.age >= 60 ? 0.85 : 1,
      food: m.age <= 4 ? 0.35 : m.age <= 11 ? 0.65 : m.age <= 17 ? 0.9 : m.age >= 60 ? 0.9 : 1,
      activity: m.age <= 4 ? 0.15 : m.age <= 11 ? 0.5 : m.age <= 17 ? 0.85 : m.age >= 60 ? 0.8 : 1,
      local: m.age <= 4 ? 0.35 : 1,
      stay: Number(stayUnitWeight(m.age).toFixed(4)),
    },
  }));

  const parts = [];
  if (adults) parts.push(t.adultCount(adults));
  if (children) parts.push(t.childCount(children));
  if (seniors) parts.push(t.seniorCount(seniors));
  const summaryLabel = parts.join(' · ');

  let hotelGuidance = t.guidanceDefault;
  if (seniors > 0 && children > 0) {
    hotelGuidance = t.guidanceMulti;
  } else if (seniors > 0) {
    hotelGuidance = t.guidanceSenior;
  } else if (children > 0) {
    hotelGuidance = t.guidanceChild;
  }

  const advisories = [];
  if (hasMinorWithoutAdult) {
    advisories.push(t.advMinor);
  }
  if (infantCribs > 0) {
    advisories.push(t.advCrib(infantCribs));
  }
  if (seniors > 0) {
    advisories.push(t.advSenior);
  }

  return {
    lang: code,
    total: nTrav,
    ages,
    agesProvided,
    members: enrichedMembers,
    counts: {
      children,
      infants,
      youngChildren,
      teens,
      adults,
      seniors,
      hasChildren: children > 0,
      hasYoungChildren: infants + youngChildren > 0,
      hasInfants: infants > 0,
      hasSeniors: seniors > 0,
      isMultiGen: children > 0 && seniors > 0,
      hasMinorWithoutAdult,
    },
    weights: {
      flightFactorSum: Number(flightWeightSum.toFixed(2)),
      trainFactorSum: Number(trainWeightSum.toFixed(2)),
      busFactorSum: Number(busWeightSum.toFixed(2)),
      foodFactorSum: Number(foodWeightSum.toFixed(2)),
      activityFactorSum: Number(activityWeightSum.toFixed(2)),
    },
    accommodation: {
      roomsNeeded,
      childExtraBeds,
      infantCribs,
      roomEquivalentUnits,
      recommendedType: seniors > 0 ? 'hotel' : children > 0 ? 'resort' : 'hotel',
      suitableTypes: (children > 0 || seniors > 0) ? ['hotel', 'homestay', 'resort'] : ['hostel', 'hotel', 'homestay', 'resort'],
      guidance: hotelGuidance,
      advisories,
    },
    summaryLabel,
  };
}

const NIGHTLIFE_18_PLUS_RX = /\b(nightlife|pub|bar|club|casino|brewery|wine.?tast|bungee)\b/i;
const EXTREME_RX = /\b(paragliding|bungee|zip.?line|skydiving|scuba|rafting|kayak|rock.?climb|rapelling|jet.?ski|atv|dune.?bash|high.?altitude|khardung|rohtang)\b/i;
const WATER_BOAT_RX = /\b(boat|boating|ferry|cruise|shikara|snork|water.?sport|kayak)\b/i;
const STRENUOUS_RX = /\b(trek|hike|peak|camp|overnight camp|glacier|valley.?walk|waterfall|fort.?climb|cliff)\b/i;
const FAMILY_FRIENDLY_RX = /\b(park|garden|botanical|zoo|lake|beach|museum|palace|aquarium|safari|temple|ghat|heritage|monument|bazaar|market|food)\b/i;
const HOSTEL_RX = /\b(hostel|dorm|backpacker|zostel)\b/i;

/**
 * Evaluates activity/attraction eligibility & safety advisories against group member ages.
 * @param {object} item
 * @param {object} profile
 */
function evaluateActivityEligibility(item, profile, lang) {
  const code = normalizeLanguage(lang || profile?.lang);
  const t = PROFILE_TEXT[code] || PROFILE_TEXT.en;
  if (!profile) {
    return { status: 'suitable', suitableForGroup: true, badge: t.eligAll, warning: '' };
  }
  const text = `${item?.name || ''} ${item?.category || ''} ${item?.bucket || ''} ${item?.subtype || ''} ${item?.activityType || ''} ${item?.activityName || ''} ${item?.notes || ''}`;
  const { hasYoungChildren, hasInfants, hasSeniors, hasChildren } = profile.counts;

  if (hasChildren && NIGHTLIFE_18_PLUS_RX.test(text)) {
    return {
      status: 'restricted',
      suitableForGroup: false,
      badge: t.eligAdultsOnlyBadge,
      warning: t.eligAdultsOnlyWarn,
    };
  }

  if (EXTREME_RX.test(text)) {
    if (hasInfants || hasYoungChildren) {
      return {
        status: 'restricted',
        suitableForGroup: false,
        badge: t.eligAge12Badge,
        warning: hasSeniors ? t.eligAge12WarnSenior : t.eligAge12WarnChild,
      };
    }
    if (hasSeniors) {
      return {
        status: 'caution',
        suitableForGroup: false,
        badge: t.eligHighExertionBadge,
        warning: t.eligHighExertionWarn,
      };
    }
  }

  if (hasInfants && WATER_BOAT_RX.test(text)) {
    return {
      status: 'caution',
      suitableForGroup: true,
      badge: t.eligInfantBoatBadge,
      warning: t.eligInfantBoatWarn,
    };
  }

  if (STRENUOUS_RX.test(text)) {
    if (hasSeniors && hasYoungChildren) {
      return {
        status: 'caution',
        suitableForGroup: true,
        badge: t.eligModeratePaceBadge,
        warning: t.eligModeratePaceWarn,
      };
    }
    if (hasSeniors) {
      return {
        status: 'caution',
        suitableForGroup: true,
        badge: t.eligStairsBadge,
        warning: t.eligStairsWarn,
      };
    }
    if (hasInfants) {
      return {
        status: 'caution',
        suitableForGroup: true,
        badge: t.eligStrollerBadge,
        warning: t.eligStrollerWarn,
      };
    }
  }

  if (hasSeniors && FAMILY_FRIENDLY_RX.test(text)) {
    return {
      status: 'suitable',
      suitableForGroup: true,
      badge: hasChildren ? t.eligFamilySenior : t.eligSeniorPick,
      warning: '',
    };
  }
  if (hasChildren && FAMILY_FRIENDLY_RX.test(text)) {
    return { status: 'suitable', suitableForGroup: true, badge: t.eligKidPick, warning: '' };
  }
  return { status: 'suitable', suitableForGroup: true, badge: t.eligAll, warning: '' };
}

/**
 * Scores & annotates stay suitability based on child bedding and senior accessibility.
 * @param {object} stay
 * @param {object} profile
 */
function evaluateStaySuitability(stay, profile, lang) {
  const code = normalizeLanguage(lang || profile?.lang);
  const t = PROFILE_TEXT[code] || PROFILE_TEXT.en;
  if (!profile) return { scoreBoost: 0, suitable: true, badge: '', note: '' };
  const hay = `${stay?.name || ''} ${stay?.subtype || ''} ${stay?.roomCategory || ''}`;
  const dist = Number(stay?.distanceKm);
  const isClose = Number.isFinite(dist) ? dist <= 3 : true;
  const { hasSeniors, hasChildren, hasInfants } = profile.counts;

  if ((hasSeniors || hasChildren) && HOSTEL_RX.test(hay)) {
    return {
      scoreBoost: -6,
      suitable: false,
      badge: t.stayHostelBadge,
      note: t.stayHostelNote,
    };
  }
  if (hasSeniors && isClose) {
    return {
      scoreBoost: 4,
      suitable: true,
      badge: hasChildren ? t.stayFamilySeniorBadge : t.staySeniorCentralBadge,
      note: t.stayCloseNote(hasInfants),
    };
  }
  if (hasChildren) {
    return {
      scoreBoost: 3,
      suitable: true,
      badge: t.stayFamilyBadge,
      note: profile.accommodation.childExtraBeds > 0
        ? t.stayFamilyRoomsNote(profile.accommodation.roomsNeeded, profile.accommodation.childExtraBeds, hasInfants ? profile.accommodation.infantCribs : 0)
        : (hasInfants ? t.stayInfantNote : t.stayFamilyDefaultNote),
    };
  }
  if (hasSeniors) {
    return {
      scoreBoost: 2,
      suitable: true,
      badge: t.staySeniorBadge,
      note: t.staySeniorNote,
    };
  }
  return { scoreBoost: 0, suitable: true, badge: '', note: '' };
}

module.exports = {
  AGE_MIN,
  AGE_MAX,
  DEFAULT_ADULT_AGE,
  classifyAge,
  buildTravellerProfile,
  evaluateActivityEligibility,
  evaluateStaySuitability,
};
