/* Dynamic minimum and maximum realistic trip budget bounds (INR).
   Synced with backend/src/services/planner/budgetBounds.js. */
import i18n from '../i18n/index.js';
import { duration } from './format.js';

export const BUDGET_ABS_MAX_INR = 5000000;

const roundUp100 = (n) => Math.max(0, Math.ceil(Number(n) / 100) * 100);
const round500 = (n) => Math.max(0, Math.round(Number(n) / 500) * 500);

const STAY_MIN_PER_NIGHT = {
  hostel: 500,
  homestay: 950,
  hotel: 1300,
  resort: 3200,
};

const STAY_MAX_PER_NIGHT = {
  hostel: 3500,
  homestay: 9000,
  hotel: 18000,
  resort: 45000,
};

const STYLE_DAILY_FLOOR = {
  budget: 400,
  balanced: 650,
  comfort: 1150,
  luxury: 2100,
};

const STYLE_DAILY_CEILING = {
  budget: 4500,
  balanced: 9500,
  comfort: 18000,
  luxury: 40000,
};

const DESTINATION_MULTIPLIERS = [
  { rx: /\b(leh|ladakh|spiti|andaman|havelock|port blair|lakshadweep|gulmarg)\b/i, factor: 1.3 },
  { rx: /\b(goa|manali|shimla|mumbai|bengaluru|bangalore|coorg|munnar|ooty|udaipur|darjeeling|gangtok|srinagar|nainital|mussoorie|mahabaleshwar)\b/i, factor: 1.15 },
  { rx: /\b(delhi|jaipur|kochi|varanasi|rishikesh|agra|amritsar|mysuru|mysore|pondicherry|puducherry|jodhpur|khajuraho|hampi)\b/i, factor: 1.05 },
];

const INTEREST_DAILY_FLOOR = {
  adventure: 200,
  food: 150,
  shopping: 150,
  nature: 80,
  heritage: 100,
  spiritual: 60,
  family: 120,
};

function getDestinationCostFactor(destination = '', destDailyRates = null) {
  const rateBudget = Number(destDailyRates?.budgetInr || destDailyRates?.budget || 0);
  if (rateBudget > 0) {
    return Math.min(1.45, Math.max(0.85, rateBudget / 1700));
  }
  const text = String(destination || '').trim();
  if (!text) return 1.0;
  const hit = DESTINATION_MULTIPLIERS.find((entry) => entry.rx.test(text));
  return hit ? hit.factor : 1.0;
}

function summarizeGroupWeights(travellers = 2, travellerAges = []) {
  const n = Math.max(1, Math.min(20, Number(travellers) || 2));
  const validAges = Array.isArray(travellerAges)
    ? travellerAges.slice(0, n).map((a) => Number(a)).filter((a) => Number.isInteger(a) && a >= 0 && a <= 110)
    : [];

  if (!validAges.length) {
    return {
      total: n,
      weightedLiving: n,
      weightedSeat: n,
      roomDivisorTravellers: n,
    };
  }

  let weightedLiving = 0;
  let weightedSeat = 0;
  let roomWeight = 0;
  let hasChildOrInfant = false;
  for (const age of validAges) {
    if (age < 4) {
      hasChildOrInfant = true;
      weightedLiving += 0.2;
      weightedSeat += 0.15;
    } else if (age < 18) {
      hasChildOrInfant = true;
      weightedLiving += 0.65;
      weightedSeat += 0.75;
      roomWeight += 0.5;
    } else if (age >= 60) {
      weightedLiving += 0.95;
      weightedSeat += 0.9;
      roomWeight += 1;
    } else {
      weightedLiving += 1;
      weightedSeat += 1;
      roomWeight += 1;
    }
  }
  const missing = n - validAges.length;
  weightedLiving += missing;
  weightedSeat += missing;
  roomWeight += missing;

  return {
    total: n,
    weightedLiving: Math.max(0.5, weightedLiving),
    weightedSeat: Math.max(0.5, weightedSeat),
    roomDivisorTravellers: Math.max(1, roomWeight),
    hasChildOrInfant,
  };
}

function estimateMinTransportFloor({
  origin = '',
  destination = '',
  routeDistanceKm = 0,
  transportMode = 'auto',
  comparisonModes = null,
  weightedSeat = 2,
  totalTravellers = 2,
}) {
  const modeKey = String(transportMode || 'auto').toLowerCase();
  if (Array.isArray(comparisonModes) && comparisonModes.length) {
    const avail = comparisonModes.filter((m) => m?.available);
    const chosen = modeKey && modeKey !== 'auto'
      ? avail.find((m) => m.mode === modeKey)
      : avail.reduce((best, cur) => (
        !best || (Number(cur.minCostPerPerson ?? cur.typicalCostPerPerson) || Infinity) < (Number(best.minCostPerPerson ?? best.typicalCostPerPerson) || Infinity) ? cur : best
      ), null);
    if (chosen) {
      if (chosen.mode === 'car' || chosen.mode === 'cab' || chosen.mode === 'self_drive') {
        const oneWayGroupCar = Math.max(450, Number(chosen.groupTotalTypical || chosen.typicalCostPerPerson || 600) * 0.65);
        return roundUp100(oneWayGroupCar * 2);
      }
      const oneWayGroupFare = chosen.minCostPerPerson != null
        ? Math.max(250, Number(chosen.minCostPerPerson)) * totalTravellers
        : Math.max(300, Number(chosen.adultTypicalOneWay || chosen.typicalCostPerPerson || 400) * 0.75) * weightedSeat;
      return roundUp100(oneWayGroupFare * 2);
    }
  }

  const dist = Number(routeDistanceKm) > 0
    ? Number(routeDistanceKm)
    : (String(origin || '').trim() && String(destination || '').trim() ? 220 : 120);

  if (modeKey === 'flight') {
    const oneWay = Math.max(2400, 1800 + dist * 1.4);
    return roundUp100(oneWay * 2 * weightedSeat);
  }
  if (modeKey === 'car' || modeKey === 'cab' || modeKey === 'self_drive') {
    const oneWayCar = Math.max(500, dist * 3.5);
    return roundUp100(oneWayCar * 2);
  }
  if (modeKey === 'train' || modeKey === 'bus') {
    const rate = modeKey === 'bus' ? 0.8 : 0.65;
    const oneWay = dist < 40 ? 150 : Math.max(250, dist * rate);
    return roundUp100(oneWay * 2 * weightedSeat);
  }
  const oneWay = dist < 45 ? 150 : Math.max(250, dist * 0.65);
  return roundUp100(oneWay * 2 * weightedSeat);
}

/**
 * Calculates sensible dynamic minimum & maximum total group budget (INR) from live trip inputs.
 */
export function computeDynamicBudgetBounds({
  origin = '',
  destination = '',
  routeDistanceKm = 0,
  days = 4,
  travellers = 2,
  travellerAges = [],
  transportMode = 'auto',
  accommodationType = 'hotel',
  style = 'balanced',
  interests = [],
  destDailyRates = null,
  comparisonModes = null,
} = {}) {
  const nDays = Math.max(1, Math.min(30, Number(days) || 4));
  const weights = summarizeGroupWeights(travellers, travellerAges);
  const styleKey = STYLE_DAILY_FLOOR[style] ? style : 'balanced';
  const accommKey = STAY_MIN_PER_NIGHT[accommodationType] ? accommodationType : 'hotel';
  const destFactor = getDestinationCostFactor(destination, destDailyRates);

  const nightsFactor = nDays === 1 ? 0 : (nDays - 1);
  const roomsNeeded = accommKey === 'hostel'
    ? Math.max(1, Math.ceil(weights.weightedLiving))
    : (weights.roomDivisorTravellers <= 2.6 && weights.hasChildOrInfant && weights.roomDivisorTravellers > 2
      ? 1.35
      : Math.max(1, Math.ceil(weights.roomDivisorTravellers / 2)));

  const stayMin = nightsFactor > 0
    ? roundUp100(STAY_MIN_PER_NIGHT[accommKey] * nightsFactor * roomsNeeded * destFactor)
    : 0;

  const interestExtraPerDay = Array.isArray(interests) && interests.length
    ? Math.min(600, interests.reduce((sum, key) => sum + (INTEREST_DAILY_FLOOR[key] || 100), 0))
    : 0;

  const livingFloorPerDay = STYLE_DAILY_FLOOR[styleKey] * destFactor + interestExtraPerDay;
  const livingMin = roundUp100(livingFloorPerDay * nDays * weights.weightedLiving);

  const transportMin = estimateMinTransportFloor({
    origin,
    destination,
    routeDistanceKm,
    transportMode,
    comparisonModes,
    weightedSeat: weights.weightedSeat,
    totalTravellers: weights.total,
  });

  const minInr = Math.max(1000, round500(stayMin + livingMin + transportMin));

  const maxNights = Math.max(1, nDays - 1);
  const stayMax = STAY_MAX_PER_NIGHT[accommKey] * maxNights * roomsNeeded * Math.max(1, destFactor);
  const livingMax = STYLE_DAILY_CEILING[styleKey] * nDays * weights.total * Math.max(1, destFactor);
  const maxTransport = Math.max(15000, Number(routeDistanceKm || 500) * 14 * 2 * weights.total);
  const rawMax = round500(Math.max(minInr * 4, stayMax + livingMax + maxTransport));
  const maxInr = Math.min(BUDGET_ABS_MAX_INR, Math.max(minInr + 5000, rawMax));

  const parts = [
    i18n.t('common:travelMode.travellerCount', { count: weights.total }),
    duration(nDays),
    i18n.t(`itinerary:form.accommodations.${accommKey}`, { defaultValue: accommKey }),
    i18n.t(`itinerary:form.styles.${styleKey}`, { defaultValue: styleKey }),
  ];
  if (transportMode && transportMode !== 'auto') {
    parts.push(i18n.t(`comparison:modes.${transportMode}`, { defaultValue: transportMode }));
  }

  return {
    minInr,
    maxInr,
    reason: parts.join(' · '),
    breakdown: { stayMin, livingMin, transportMin, destFactor },
  };
}
