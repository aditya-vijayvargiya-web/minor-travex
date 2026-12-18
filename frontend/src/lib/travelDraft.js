/* Shared session draft preserving user trip criteria when switching between
   Explore Group Trips (/trips) and Plan My Own Trip (/plan). */

const STORAGE_KEY = 'travex_travel_draft_v1';

const EMPTY_DRAFT = {
  from: '',
  to: '',
  startDate: '',
  days: '4',
  travellers: '2',
  travellerAges: ['30', '30'],
  budget: '',
  style: 'balanced',
  accommodationType: 'hotel',
  interests: [],
  selectedMode: '',
  checklistState: {},
};

export function readTravelDraft() {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return { ...EMPTY_DRAFT };
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY_DRAFT };
    const parsed = JSON.parse(raw);
    return {
      ...EMPTY_DRAFT,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
      interests: Array.isArray(parsed?.interests) ? parsed.interests : [],
      travellerAges: Array.isArray(parsed?.travellerAges) ? parsed.travellerAges.map((a) => String(a ?? '')) : EMPTY_DRAFT.travellerAges,
      checklistState: parsed?.checklistState && typeof parsed.checklistState === 'object' ? parsed.checklistState : {},
    };
  } catch {
    return { ...EMPTY_DRAFT };
  }
}

export function writeTravelDraft(patch = {}) {
  const prev = readTravelDraft();
  const safePatch = patch && typeof patch === 'object' ? { ...patch } : {};
  if (safePatch.travellers !== undefined && safePatch.travellerAges === undefined) {
    const count = Math.max(1, Math.min(20, Number(safePatch.travellers) || 1));
    const resized = (Array.isArray(prev.travellerAges) ? prev.travellerAges : []).slice(0, count).map((a) => String(a ?? ''));
    while (resized.length < count) resized.push('');
    safePatch.travellerAges = resized;
  }
  const next = {
    ...prev,
    ...safePatch,
  };
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    /* ignore storage quota failures */
  }
  return next;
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
