/* Ephemeral trip parameter builder (no browser storage persistence — reloads always start fresh). */

const STORAGE_KEY = 'travex_travel_draft_v1';

const EMPTY_DRAFT = {
  from: '',
  to: '',
  startDate: '',
  days: '',
  travellers: '',
  travellerAges: [],
  budget: '',
  style: '',
  accommodationType: '',
  interests: [],
  selectedMode: '',
  checklistState: {},
};

function clearStoredDraft() {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    /* ignore storage restrictions */
  }
}

clearStoredDraft();

export function readTravelDraft() {
  clearStoredDraft();
  return { ...EMPTY_DRAFT, travellerAges: [], interests: [], checklistState: {} };
}

export function writeTravelDraft(patch = {}) {
  clearStoredDraft();
  const safePatch = patch && typeof patch === 'object' ? { ...patch } : {};
  return {
    ...EMPTY_DRAFT,
    ...safePatch,
    interests: Array.isArray(safePatch.interests) ? [...safePatch.interests] : [],
    travellerAges: Array.isArray(safePatch.travellerAges) ? safePatch.travellerAges.map((a) => String(a ?? '')) : [],
    checklistState: safePatch.checklistState && typeof safePatch.checklistState === 'object' ? { ...safePatch.checklistState } : {},
  };
}

const INTEREST_TO_CATEGORY = {
  nature: 'mountains',
  heritage: 'cultural',
  spiritual: 'spiritual',
  adventure: 'adventure',
  food: 'cultural',
  shopping: 'weekend',
  family: 'weekend',
};

const CATEGORY_TO_INTEREST = {
  mountains: 'nature',
  cultural: 'heritage',
  spiritual: 'spiritual',
  adventure: 'adventure',
  beach: 'nature',
  wildlife: 'nature',
  trek: 'adventure',
  weekend: 'family',
};

export function interestFromCategory(cat) {
  return CATEGORY_TO_INTEREST[String(cat || '').toLowerCase()] || '';
}

export function buildPlanUrlFromDraft(override = {}) {
  const d = { ...readTravelDraft(), ...override };
  const p = new URLSearchParams();
  if (d.from) p.set('from', d.from);
  if (d.to) p.set('to', d.to);
  if (d.startDate) p.set('startDate', d.startDate);
  if (d.days) p.set('days', String(d.days));
  if (d.travellers) p.set('travellers', String(d.travellers));
  if (Array.isArray(d.travellerAges) && d.travellerAges.length > 0 && d.travellerAges.every((a) => String(a ?? '').trim() !== '')) {
    p.set('ages', d.travellerAges.map((a) => String(a).trim()).join(','));
  }
  if (d.budget) p.set('budget', String(d.budget));
  if (d.style) p.set('style', d.style);
  if (d.accommodationType) p.set('accommodation', d.accommodationType);
  if (Array.isArray(d.interests) && d.interests.length) p.set('interests', d.interests.join(','));
  if (d.tab) p.set('tab', d.tab);
  const qs = p.toString();
  return `/plan${qs ? `?${qs}` : ''}`;
}

export function buildTripsUrlFromDraft(override = {}) {
  const d = { ...readTravelDraft(), ...override };
  const p = new URLSearchParams();
  if (d.from) p.set('city', d.from);
  if (d.to) p.set('q', d.to);
  if (d.startDate) p.set('startDate', d.startDate);
  if (d.days && Number(d.days) > 0) p.set('maxDays', String(d.days));
  const travNum = Number(d.travellers);
  const hasExplicitValidAges = Number.isInteger(travNum) && travNum >= 1
    && Array.isArray(d.travellerAges) && d.travellerAges.length === travNum
    && d.travellerAges.every((a) => String(a ?? '').trim() !== '');
  if (travNum > 1 || (travNum === 1 && hasExplicitValidAges)) p.set('travellers', String(travNum));
  if (hasExplicitValidAges) {
    p.set('ages', d.travellerAges.map((a) => String(a).trim()).join(','));
  }
  if (d.budget && Number(d.budget) > 0) p.set('maxPrice', String(d.budget));
  const firstInt = Array.isArray(d.interests) ? d.interests[0] : '';
  if (firstInt && INTEREST_TO_CATEGORY[firstInt]) {
    p.set('category', INTEREST_TO_CATEGORY[firstInt]);
  }
  const qs = p.toString();
  return `/trips${qs ? `?${qs}` : ''}`;
}
