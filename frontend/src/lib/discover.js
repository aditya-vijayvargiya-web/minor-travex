/* AI discovery API (see server/src/routes/discover.js) and the preference vocabulary the UI
   offers. Labels must stay in step with server/src/services/discovery/prefs.js. */
import api from './api.js';
import { getFormatLocale, money as formatMoney } from './format.js';
import { summarizeTravellerAges } from './validation.js';

const withSignal = (opts, extra = {}) => ({
  ...extra,
  ...(opts?.signal ? { signal: opts.signal } : {}),
});

export const getDiscoverStatus = (opts) => api.get('/discover/status', withSignal(opts));
export const interpretRequest = (text, opts) => api.post('/discover/interpret', { text }, withSignal(opts));
export const searchDiscovery = (prefs, opts) => api.post('/discover/search', { prefs }, withSignal(opts));
export const askTripQuestion = (slug, question, opts) => api.post(`/discover/trips/${encodeURIComponent(slug)}/ask`, { question }, withSignal(opts));
export const getPersonalSuggestions = (payload, opts) => api.post('/discover/personal-suggestions', payload, withSignal(opts));
export const recommendDestinationsApi = (payload, opts) => api.post('/discover/recommend', payload, withSignal(opts));
export const discoverDestinations = (params, opts) => api.get('/discover/destinations', withSignal(opts, { params }));
export const getTourismStatsDashboard = (opts) => api.get('/discover/tourism-stats', withSignal(opts));
export const saveRecommendation = (payload, opts) => api.post('/discover/recommendations/save', payload, withSignal(opts));
export const getRoutePrices = (from, to, opts) => api.get('/discover/route-prices', withSignal(opts, { params: { from, to } }));
export const getPlaceWeather = (place, opts) => api.get('/discover/weather', withSignal(opts, { params: { place } }));

export const getAssistantStatus = () => api.get('/discover/assistant/status');
export const sendAssistantChat = (payload) => api.post('/discover/assistant/chat', payload);
export const clearAssistantSession = (sessionId) => api.post('/discover/assistant/clear', { sessionId });
export const transcribeVoiceAudio = (payload) => api.post('/discover/assistant/transcribe', payload);

export const MOOD_OPTIONS = [
  ['mountains', 'Mountains'], ['beaches', 'Beaches'], ['adventure', 'Adventure'], ['nature', 'Nature'], ['culture', 'Culture'],
  ['heritage', 'Heritage'], ['family', 'Family'], ['luxury', 'Luxury'], ['peaceful', 'Peaceful'], ['nightlife', 'Nightlife'], ['food', 'Food experiences'],
];
export const BUDGET_OPTIONS = [['under_5k', 'Under ₹5,000'], ['5k_10k', '₹5,000–₹10,000'], ['10k_20k', '₹10,000–₹20,000'], ['20k_plus', '₹20,000+'], ['flexible', 'Flexible']];
export const DURATION_OPTIONS = [['weekend', 'Weekend'], ['3_5', '3–5 days'], ['6_8', '6–8 days'], ['flexible', 'Flexible']];

const label = (opts, v) => opts.find(([k]) => k === v)?.[1] || v;
const fmt = (s, lang) => new Date(`${s}T00:00:00`).toLocaleDateString(getFormatLocale(lang), { day: 'numeric', month: 'short' });

export function getMoodOptions(t) {
  if (!t) return MOOD_OPTIONS;
  return MOOD_OPTIONS.map(([k, fb]) => [k, t(`trips:decideExtra.moods.${k}`, { defaultValue: fb })]);
}

export function getBudgetOptions(t) {
  if (!t) return BUDGET_OPTIONS;
  return BUDGET_OPTIONS.map(([k, fb]) => [k, t(`trips:decideExtra.budgets.${k}`, { defaultValue: fb })]);
}

export function getDurationOptions(t) {
  if (!t) return DURATION_OPTIONS;
  return DURATION_OPTIONS.map(([k, fb]) => [k, t(`trips:decideExtra.durations.${k}`, { defaultValue: fb })]);
}

/* Removable chips describing the current preferences. Each chip knows which keys it clears. */
export function prefChips(p, t, lang) {
  const chips = [];
  const moods = getMoodOptions(t);
  const budgets = getBudgetOptions(t);
  const durations = getDurationOptions(t);
  for (const m of p.moods || []) chips.push({ key: `mood-${m}`, label: label(moods, m), remove: (q) => ({ ...q, moods: q.moods.filter((x) => x !== m) }) });
  for (const i of p.interests || []) chips.push({ key: `int-${i}`, label: t ? t('trips:decideExtra.chipIncludes', { item: i }) : `Includes ${i}`, remove: (q) => ({ ...q, interests: q.interests.filter((x) => x !== i) }) });
  if (p.destination) {
    const place = p.destination.name || p.destination.text;
    chips.push({ key: 'dest', label: t ? t('trips:decideExtra.chipTo', { place }) : `To ${place}`, remove: (q) => ({ ...q, destination: undefined }) });
  }
  if (p.maxPrice) {
    const amt = formatMoney(p.maxPrice, 'INR', lang);
    chips.push({ key: 'max', label: t ? t('trips:decideExtra.chipUnder', { amount: amt }) : `Under ${amt}`, remove: (q) => ({ ...q, maxPrice: undefined }) });
  } else if (p.budget && p.budget !== 'flexible') {
    chips.push({ key: 'budget', label: label(budgets, p.budget), remove: (q) => ({ ...q, budget: undefined }) });
  }
  if (p.affordable && !p.maxPrice) chips.push({ key: 'aff', label: t ? t('trips:decideExtra.chipLowerFirst') : 'Lower price first', remove: (q) => ({ ...q, affordable: undefined }) });
  if (p.days) chips.push({ key: 'days', label: t ? t('trips:decideExtra.chipAboutDays', { days: p.days }) : `About ${p.days} days`, remove: (q) => ({ ...q, days: undefined }) });
  else if (p.duration && p.duration !== 'flexible') chips.push({ key: 'dur', label: label(durations, p.duration), remove: (q) => ({ ...q, duration: undefined }) });
  if (p.departureCity) {
    const place = p.departureCity.name || p.departureCity.text;
    chips.push({ key: 'city', label: t ? t('trips:decideExtra.chipFrom', { place }) : `From ${place}`, remove: (q) => ({ ...q, departureCity: undefined }) });
  }
  if (p.travellers) {
    const sum = Array.isArray(p.travellerAges) && p.travellerAges.length === Number(p.travellers)
      ? summarizeTravellerAges(p.travellerAges, lang)
      : null;
    const base = t ? t('comparison:travellers', { count: p.travellers }) : `${p.travellers} traveller${p.travellers > 1 ? 's' : ''}`;
    chips.push({
      key: 'travellers',
      label: `${base}${sum?.allValid && sum.summaryLabel ? ` (${sum.summaryLabel})` : ''}`,
      remove: (q) => ({ ...q, travellers: undefined, travellerAges: undefined }),
    });
  }
  if (p.dates?.mode === 'weekend') chips.push({ key: 'dates', label: t ? t('trips:decide.weekend') : 'This coming weekend', remove: (q) => ({ ...q, dates: undefined }) });
  else if (p.dates?.mode === 'range') {
    const same = p.dates.from === p.dates.to;
    const d1 = fmt(p.dates.from, lang);
    const d2 = fmt(p.dates.to, lang);
    chips.push({ key: 'dates', label: same ? (t ? t('trips:decideExtra.chipOnDate', { date: d1 }) : `On ${d1}`) : `${d1} – ${d2}`, remove: (q) => ({ ...q, dates: undefined }) });
  }
  return chips;
}
