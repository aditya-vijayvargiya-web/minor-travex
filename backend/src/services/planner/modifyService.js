/* Conversational AI Roadmap Modifier for TraveX Trip Planner.
   Supports both text and voice commands to reduce costs, change hotel tier,
   add/remove days, add attractions/local food to specific days, or compare alternative routes.
   Combines deterministic command parsing with optional structured LLM assistance. */

const { callStructured, status: aiStatus } = require('../ai/provider');
const { resolveLocation } = require('../providers/geocoding');
const { cleanEnv } = require('../../config/sentinel');
const { buildTravellerProfile, evaluateActivityEligibility } = require('./travellerProfile');
const { computeDynamicBudgetBounds } = require('./budgetBounds');

const STYLES_DESC = ['budget', 'balanced', 'comfort', 'luxury'];

const ACCOMMODATION_KEYWORDS = [
  { key: 'hostel', rx: /\b(hostel|dorm|backpacker|zostel)\b/i, suggestedStyle: 'budget', label: 'Hostel / Backpacker' },
  { key: 'homestay', rx: /\b(homestay|home stay|heritage stay|boutique|bnb|villa)\b/i, suggestedStyle: 'balanced', label: 'Homestay / Heritage' },
  { key: 'resort', rx: /\b(resort|5\s*star|five\s*star|luxury|suite|villa|spa)\b/i, suggestedStyle: 'luxury', label: 'Luxury Resort' },
  { key: 'hotel', rx: /\b(hotel|3\s*star|4\s*star|standard room|switch hotel|change hotel)\b/i, suggestedStyle: 'comfort', label: 'Hotel / Boutique' },
];

const AI_INTENT_SCHEMA = {
  type: 'object',
  properties: {
    reduceCost: { type: 'boolean' },
    budgetTargetInr: { type: ['number', 'null'] },
    daysDelta: { type: ['integer', 'null'] },
    exactDays: { type: ['integer', 'null'] },
    preferredTransport: { type: ['string', 'null'] },
    accommodationType: { type: ['string', 'null'] },
    style: { type: ['string', 'null'] },
    addAttractionName: { type: ['string', 'null'] },
    targetDay: { type: ['integer', 'null'] },
    compareAlternativeRoutes: { type: 'boolean' },
    replySummary: { type: 'string' },
  },
  required: ['reduceCost', 'compareAlternativeRoutes', 'replySummary'],
};

function parseDeterministicInstruction(text, state = {}) {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();
  const ops = [];
  const nextParams = {
    days: Math.max(1, Math.min(30, Number(state.days) || 4)),
    travellers: Math.max(1, Math.min(20, Number(state.travellers) || 2)),
    budget: state.budget != null && state.budget !== '' ? Number(state.budget) : null,
    style: STYLES_DESC.includes(state.style) ? state.style : 'balanced',
    accommodationType: state.accommodationType || 'hotel',
    preferredTransport: state.preferredTransport || 'balanced',
    focusTab: '',
    selectAltRouteIdx: null,
    selectedAddOnPatch: null,
    addStopRequest: null,
    removeStopDay: null,
  };

  let regenerateNeeded = false;

  // 1. Compare alternative routes / focus map comparison
  if (/(alternative|alternate|compare).*(route|corridor|way)|other route|faster route|scenic route/i.test(lower)) {
    ops.push('compare_alternative_routes');
    nextParams.focusTab = 'compare';
    const altCount = Array.isArray(state.route?.alternatives) ? state.route.alternatives.length : 0;
    if (altCount > 0) {
      nextParams.selectAltRouteIdx = 1;
    }
  }

  // 2. Reduce costs / cheaper / tighten budget
  const budgetAmtMatch = lower.match(/(?:under|below|max|budget(?:\s+of|\s+to)?|cap(?:\s+at)?)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*)/i);
  if (budgetAmtMatch) {
    const num = Number(budgetAmtMatch[1].replace(/,/g, ''));
    if (Number.isFinite(num) && num >= 500) {
      nextParams.budget = num;
      ops.push('set_budget');
      regenerateNeeded = true;
    }
  }
  if (/(reduce|lower|cut|save|cheap|cheaper|budget|econom|less\s+cost|affordable|tight)/i.test(lower)) {
    const idx = STYLES_DESC.indexOf(nextParams.style);
    if (idx > 0) nextParams.style = STYLES_DESC[idx - 1];
    else nextParams.style = 'budget';
    if (nextParams.accommodationType === 'resort') nextParams.accommodationType = 'hotel';
    else if (nextParams.accommodationType === 'hotel' && /hostel|cheapest/i.test(lower)) nextParams.accommodationType = 'hostel';
    if (!nextParams.preferredTransport || nextParams.preferredTransport === 'flight' || nextParams.preferredTransport === 'cab' || nextParams.preferredTransport === 'balanced') {
      nextParams.preferredTransport = state.cheapestMode || 'train';
    }
    if (nextParams.budget && /reduce|cut|lower/i.test(lower) && !budgetAmtMatch) {
      nextParams.budget = Math.max(2000, Math.round((nextParams.budget * 0.85) / 500) * 500);
    }
    ops.push('reduce_cost');
    regenerateNeeded = true;
  }

  // 3. Upgrade / change hotel / accommodation preference
  const matchedAccomm = ACCOMMODATION_KEYWORDS.find((a) => a.rx.test(lower));
  if (matchedAccomm || /(upgrade|better|change|switch).*(hotel|stay|room|accommodation)/i.test(lower)) {
    if (matchedAccomm) {
      nextParams.accommodationType = matchedAccomm.key;
      if (!ops.includes('reduce_cost')) {
        nextParams.style = matchedAccomm.suggestedStyle;
      }
    } else if (/upgrade|better|comfort|luxury/i.test(lower)) {
      const idx = STYLES_DESC.indexOf(nextParams.style);
      nextParams.style = STYLES_DESC[Math.min(STYLES_DESC.length - 1, idx + 1)];
    } else {
      nextParams.accommodationType = nextParams.accommodationType === 'hotel' ? 'homestay' : 'hotel';
    }
    ops.push('change_accommodation');
    regenerateNeeded = true;
  }

  // 4. Switch transport mode (train / bus / flight / cab / self drive)
  if (/\b(train|rail)\b/i.test(lower)) {
    nextParams.preferredTransport = 'train';
    ops.push('switch_transport');
  } else if (/\b(bus|volvo|sleeper)\b/i.test(lower)) {
    nextParams.preferredTransport = 'bus';
    ops.push('switch_transport');
  } else if (/\b(flight|fly|air|plane)\b/i.test(lower)) {
    nextParams.preferredTransport = 'flight';
    ops.push('switch_transport');
  } else if (/\b(cab|taxi)\b/i.test(lower)) {
    nextParams.preferredTransport = 'cab';
    ops.push('switch_transport');
  } else if (/\b(self[- ]?drive|drive\s+myself|own\s+car)\b/i.test(lower)) {
    nextParams.preferredTransport = 'self_drive';
    ops.push('switch_transport');
  }

  // 5. Add / extend / shorten days
  const addDaysMatch = lower.match(/\b(?:add|extend(?:\s+by)?|plus|\+)\s*(\d+|one|two|three)\s*days?\b/i);
  const subDaysMatch = lower.match(/\b(?:remove|reduce|cut|minus|shorten(?:\s+by)?)\s*(\d+|one|two)\s*days?\b/i);
  const exactDaysMatch = lower.match(/\b(\d+)\s*days?\s*(?:trip|plan|itinerary|instead|only)\b/i);
  const wordNum = (tok) => ({ one: 1, two: 2, three: 3 }[String(tok).toLowerCase()] || Number(tok) || 1);

  if (addDaysMatch) {
    const delta = wordNum(addDaysMatch[1]);
    nextParams.days = Math.min(30, nextParams.days + delta);
    ops.push('add_days');
    regenerateNeeded = true;
  } else if (subDaysMatch) {
    const delta = wordNum(subDaysMatch[1]);
    nextParams.days = Math.max(1, nextParams.days - delta);
    ops.push('reduce_days');
    regenerateNeeded = true;
  } else if (exactDaysMatch) {
    const exact = Math.max(1, Math.min(30, Number(exactDaysMatch[1])));
    if (exact !== nextParams.days) {
      nextParams.days = exact;
      ops.push('set_days');
      regenerateNeeded = true;
    }
  }

  // 6. Add attraction / local food stop to itinerary
  const dayMatch = lower.match(/\bday\s*(\d+)\b/i);
  const targetDay = dayMatch ? Math.max(1, Math.min(nextParams.days, Number(dayMatch[1]))) : 1;
  const addStopMatch = raw.match(/(?:add|include|visit|append)\s+(?:an?\s+|the\s+)?([^,.!?]+?)(?:\s+(?:to|on|in)\s+day\s*\d+|$)/i);
  if (addStopMatch && !/\b\d+\s*days?\b|\bone\s+day\b|\btwo\s+days?\b/i.test(addStopMatch[1])) {
    const candidate = addStopMatch[1].replace(/\b(attraction|place|stop|hotel|activity)\b/gi, '').trim();
    if (candidate.length >= 2) {
      nextParams.addStopRequest = { query: candidate, targetDay };
      ops.push('add_attraction');
      nextParams.focusTab = nextParams.focusTab || 'itinerary';
    }
  } else if (/\badd\s+(an?\s+)?(attraction|stop|place|sightseeing|local food|food)\b/i.test(lower)) {
    nextParams.addStopRequest = {
      query: /food/i.test(lower) ? 'local_food' : 'top_attraction',
      targetDay,
    };
    ops.push('add_attraction');
    nextParams.focusTab = nextParams.focusTab || 'itinerary';
  }

  // 7. Checklist navigation
  if (/\b(checklist|packing|permit|document|documents|sim|offline map)\b/i.test(lower)) {
    ops.push('open_checklist');
    nextParams.focusTab = 'checklist';
  }

  return { ops, nextParams, regenerateNeeded };
}

async function applyRoadmapModification({ instruction, state = {}, lang = 'en' }) {
  const cleanText = String(instruction || '').trim();
  if (cleanText.length < 2) {
    return {
      ok: false,
      reply: 'Tell me what to change—for example "reduce costs", "change hotel to homestay", "add 1 day", or "compare alternative routes".',
      operations: [],
      nextParams: {},
      regenerateNeeded: false,
    };
  }

  const parsed = parseDeterministicInstruction(cleanText, state);

  // If deterministic rules matched zero explicit operations and an external AI key is configured, query AI intent parser safely
  if (parsed.ops.length === 0 && aiStatus().configured) {
    const aiOut = await callStructured({
      system: 'Extract allowed roadmap modifications from the user request. Only set fields explicitly requested. Never invent place names.',
      prompt: `Current plan: ${state.days || 4} days, style=${state.style || 'balanced'}, accommodation=${state.accommodationType || 'hotel'}, transport=${state.preferredTransport || 'balanced'}, destination=${state.to || 'India'}.\nUser request: "${cleanText}"`,
      schema: AI_INTENT_SCHEMA,
      maxTokens: 250,
    }).catch(() => null);

    if (aiOut?.parsed) {
      const p = aiOut.parsed;
      if (p.reduceCost) {
        parsed.nextParams.style = 'budget';
        parsed.ops.push('reduce_cost');
        parsed.regenerateNeeded = true;
      }
      if (p.budgetTargetInr && Number(p.budgetTargetInr) >= 500) {
        parsed.nextParams.budget = Math.round(Number(p.budgetTargetInr));
        parsed.ops.push('set_budget');
        parsed.regenerateNeeded = true;
      }
      if (p.daysDelta) {
        parsed.nextParams.days = Math.max(1, Math.min(30, parsed.nextParams.days + Number(p.daysDelta)));
        parsed.ops.push('add_days');
        parsed.regenerateNeeded = true;
      } else if (p.exactDays) {
        parsed.nextParams.days = Math.max(1, Math.min(30, Number(p.exactDays)));
        parsed.ops.push('set_days');
        parsed.regenerateNeeded = true;
      }
      if (p.accommodationType && ['hostel', 'hotel', 'homestay', 'resort'].includes(p.accommodationType.toLowerCase())) {
        parsed.nextParams.accommodationType = p.accommodationType.toLowerCase();
        parsed.ops.push('change_accommodation');
        parsed.regenerateNeeded = true;
      }
      if (p.style && STYLES_DESC.includes(p.style.toLowerCase())) {
        parsed.nextParams.style = p.style.toLowerCase();
        parsed.regenerateNeeded = true;
      }
      if (p.preferredTransport && ['flight', 'train', 'bus', 'cab', 'self_drive'].includes(p.preferredTransport.toLowerCase())) {
        parsed.nextParams.preferredTransport = p.preferredTransport.toLowerCase();
        parsed.ops.push('switch_transport');
      }
      if (p.addAttractionName) {
        parsed.nextParams.addStopRequest = {
          query: cleanEnv(p.addAttractionName),
          targetDay: Number(p.targetDay) || 1,
        };
        parsed.ops.push('add_attraction');
      }
      if (p.compareAlternativeRoutes) {
        parsed.nextParams.compareAlternativeRoutes = true;
        parsed.nextParams.focusTab = 'compare';
        parsed.nextParams.selectAltRouteIdx = (state.route?.alternatives?.length || 0) > 0 ? 1 : null;
        parsed.ops.push('compare_alternative_routes');
      }
    }
    if (addedStop?.stop && travellerProfile) {
      addedStop.stop.eligibility = evaluateActivityEligibility(addedStop.stop, travellerProfile);
    }
  }

  // Resolve requested new attraction/local food stop against real discovered attractions/restaurants or geocoder
  const travellerProfile = state.travellerProfile
    || (Array.isArray(state.travellerAges) && state.travellerAges.length
      ? buildTravellerProfile({ travellers: state.travellers || state.travellerAges.length, travellerAges: state.travellerAges })
      : null);
  let addedStop = null;
  if (parsed.nextParams.addStopRequest) {
    const reqStop = parsed.nextParams.addStopRequest;
    const existingNames = new Set(
      (state.itineraryDays || []).flatMap((d) => (d.stops || []).map((s) => String(s.name || '').toLowerCase())),
    );
    const attractions = Array.isArray(state.exploreAttractions) ? state.exploreAttractions : [];
    const restaurants = Array.isArray(state.exploreRestaurants) ? state.exploreRestaurants : [];

    if (reqStop.query === 'local_food') {
      const foodPick = restaurants.find((r) => !existingNames.has(String(r.name || '').toLowerCase())) || restaurants[0];
      if (foodPick) {
        addedStop = {
          day: reqStop.targetDay,
          stop: {
            id: foodPick.id || `ai-food-${Date.now()}`,
            name: foodPick.name,
            category: 'food',
            lat: foodPick.lat ?? null,
            lng: foodPick.lng ?? null,
            durationMins: 75,
            travelMinutesFromPrev: 15,
            distanceKmFromPrev: foodPick.distanceKm || 2,
            estimatedCostInr: 450,
            notes: foodPick.subtype || 'Recommended local dining',
            source: foodPick.source || 'openstreetmap',
          },
        };
      }
    } else if (reqStop.query === 'top_attraction') {
      const poiPick = attractions.find((a) => !existingNames.has(String(a.name || '').toLowerCase())) || attractions[0];
      if (poiPick) {
        addedStop = {
          day: reqStop.targetDay,
          stop: {
            id: poiPick.id || `ai-poi-${Date.now()}`,
            name: poiPick.name,
            category: poiPick.bucket || 'attraction',
            lat: poiPick.lat ?? null,
            lng: poiPick.lng ?? null,
            durationMins: 90,
            travelMinutesFromPrev: 15,
            distanceKmFromPrev: poiPick.distanceKm || 3,
            estimatedCostInr: 200,
            notes: poiPick.subtype || 'Recommended attraction',
            source: poiPick.source || 'openstreetmap',
          },
        };
      }
    } else {
      const qLower = reqStop.query.toLowerCase();
      const matchedPoi = [...attractions, ...restaurants].find((p) => String(p.name || '').toLowerCase().includes(qLower));
      if (matchedPoi) {
        addedStop = {
          day: reqStop.targetDay,
          stop: {
            id: matchedPoi.id || `ai-poi-${Date.now()}`,
            name: matchedPoi.name,
            category: matchedPoi.bucket || 'attraction',
            lat: matchedPoi.lat ?? null,
            lng: matchedPoi.lng ?? null,
            durationMins: 90,
            travelMinutesFromPrev: 15,
            distanceKmFromPrev: matchedPoi.distanceKm || 3,
            estimatedCostInr: 200,
            notes: matchedPoi.subtype || 'Added via AI copilot',
            source: matchedPoi.source || 'openstreetmap',
          },
        };
      } else {
        const resolved = await resolveLocation(`${reqStop.query}${state.to ? `, ${state.to}` : ''}`, { lang }).catch(() => null);
        addedStop = {
          day: reqStop.targetDay,
          stop: {
            id: `ai-custom-${Date.now()}`,
            name: resolved?.name || reqStop.query,
            category: 'attraction',
            lat: resolved?.lat ?? null,
            lng: resolved?.lng ?? null,
            durationMins: 90,
            travelMinutesFromPrev: 15,
            distanceKmFromPrev: 3,
            estimatedCostInr: 200,
            notes: resolved?.state ? `${resolved.state} · Added via AI` : 'Added via AI roadmap assistant',
            source: resolved?.source || 'ai_assistant',
          },
        };
      }
    }
    if (addedStop?.stop && travellerProfile) {
      addedStop.stop.eligibility = evaluateActivityEligibility(addedStop.stop, travellerProfile);
    }
  }

  if (parsed.nextParams.budget != null && parsed.ops.includes('reduce_cost') && !parsed.ops.includes('set_budget')) {
    const bounds = computeDynamicBudgetBounds({
      origin: state.from || state.origin || '',
      destination: state.to || state.destination || '',
      routeDistanceKm: Number(state.route?.distanceKm || state.routeDistanceKm || 0),
      days: parsed.nextParams.days,
      travellers: parsed.nextParams.travellers,
      travellerAges: Array.isArray(state.travellerAges) ? state.travellerAges : [],
      transportMode: parsed.nextParams.preferredTransport === 'balanced' ? 'auto' : parsed.nextParams.preferredTransport,
      accommodationType: parsed.nextParams.accommodationType,
      style: parsed.nextParams.style,
      interests: Array.isArray(state.interests) ? state.interests : [],
    });
    if (bounds?.minInr && parsed.nextParams.budget < bounds.minInr) {
      parsed.nextParams.budget = bounds.minInr;
    }
  }

  const summaries = [];
  if (parsed.ops.includes('reduce_cost')) summaries.push(`switched to ${parsed.nextParams.style} pricing (${parsed.nextParams.preferredTransport} transport)`);
  if (parsed.ops.includes('set_budget')) summaries.push(`set budget cap to ₹${Number(parsed.nextParams.budget).toLocaleString('en-IN')}`);
  if (parsed.ops.includes('change_accommodation')) summaries.push(`updated stay preference to ${parsed.nextParams.accommodationType} (${parsed.nextParams.style})`);
  if (parsed.ops.includes('switch_transport')) summaries.push(`selected ${parsed.nextParams.preferredTransport.replace('_', ' ')} for intercity transit`);
  if (parsed.ops.includes('add_days') || parsed.ops.includes('reduce_days') || parsed.ops.includes('set_days')) summaries.push(`adjusted trip duration to ${parsed.nextParams.days} days`);
  if (addedStop) summaries.push(`added ${addedStop.stop.name} to Day ${addedStop.day}`);
  if (parsed.ops.includes('compare_alternative_routes')) summaries.push('opened alternative road corridors for comparison');
  if (parsed.ops.includes('open_checklist')) summaries.push('opened the pre-departure checklist');

  const reply = summaries.length
    ? `Updated roadmap: ${summaries.join(', ')}.`
    : 'I could not match a specific roadmap edit. Try "reduce costs", "change hotel to homestay", "add 1 day", "add local food on Day 2", or "compare alternative routes".';

  return {
    ok: summaries.length > 0,
    reply,
    operations: [...new Set(parsed.ops)],
    nextParams: {
      days: parsed.nextParams.days,
      travellers: parsed.nextParams.travellers,
      budget: parsed.nextParams.budget,
      style: parsed.nextParams.style,
      accommodationType: parsed.nextParams.accommodationType,
      preferredTransport: parsed.nextParams.preferredTransport,
      focusTab: parsed.nextParams.focusTab,
      selectAltRouteIdx: parsed.nextParams.selectAltRouteIdx,
    },
    addedStop,
    regenerateNeeded: parsed.regenerateNeeded,
  };
}

module.exports = { applyRoadmapModification, parseDeterministicInstruction };
