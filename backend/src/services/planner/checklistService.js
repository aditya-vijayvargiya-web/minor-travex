/* Dynamic Pre-Departure Checklist Generator for TraveX Trip Planner.
   Produces practical, India-aware checklist items across 7 essential categories:
   documents, bookings, packing, permits, safety, offlineMaps, connectivity. */

const { buildTravellerProfile } = require('./travellerProfile');
const { getChecklistStrings } = require('./extraI18n');
const { getChecklistLocale } = require('./checklistI18n');

const CATEGORY_ORDER = [
  { key: 'documents', label: 'Documents & ID' },
  { key: 'bookings', label: 'Bookings & Confirmations' },
  { key: 'packing', label: 'Packing & Gear' },
  { key: 'permits', label: 'Permits & Entry Passes' },
  { key: 'safety', label: 'Safety & Health' },
  { key: 'offlineMaps', label: 'Offline Maps & Route' },
  { key: 'connectivity', label: 'Connectivity & Payments' },
];

function buildPreDepartureChecklist({
  origin = null,
  destination = null,
  days = 4,
  travellers = 2,
  travellerAges = undefined,
  travellerProfile = null,
  startDate = '',
  selectedTransportMode = '',
  accommodationType = 'hotel',
  terrainTags = [],
  route = null,
  weather = null,
  savedState = {},
  lang = 'en',
} = {}) {
  const { categories: catMap, code } = getChecklistStrings(lang);
  const { accomm: accommLabels, text: t } = getChecklistLocale(code);
  const destName = destination?.name || '—';
  const originName = origin?.name || '—';
  const stateName = destination?.state || '';
  const hay = `${destName} ${stateName} ${(terrainTags || []).join(' ')}`.toLowerCase();
  const nDays = Math.max(1, Number(days) || 4);
  const profile = travellerProfile || buildTravellerProfile({ travellers, travellerAges, lang: code });
  const nTrav = profile.total;
  const checkedMap = savedState && typeof savedState === 'object' ? savedState : {};

  const isMountain = /(mountain|manali|shimla|spiti|leh|ladakh|darjeeling|munnar|ooty|nainital|mussoorie|rishikesh|srinagar|gulmarg|gangtok|shillong)/.test(hay);
  const isHighAltitude = /(leh|ladakh|spiti|nubra|pangong|sikkim|nathula|tawang|kaza|rohtang|keylong)/.test(hay);
  const isPostpaidOnlyZone = /(leh|ladakh|jammu|kashmir|srinagar|gulmarg|pahalgam|sonamarg)/.test(hay);
  const needsIlpOrPermit = /(leh|ladakh|spiti|kinnaur|arunachal|tawang|sikkim|nathula|zuluk|nagaland|mizoram|manali|rohtang|andaman|havelock|neil)/.test(hay);
  const isCoastal = /(coastal|goa|beach|kovalam|varkala|gokarna|andaman|port blair|pondicherry|puducherry|alleppey|kochi)/.test(hay);
  const isWildlife = /(wildlife|national park|safari|tiger|ranthambore|corbett|kaziranga|kanha|bandhavgarh|pench)/.test(hay);
  const isSpiritual = /(spiritual|temple|varanasi|rishikesh|haridwar|tirupati|puri|ajmer|pushkar|amritsar)/.test(hay);
  const maxRain = Math.max(0, ...((weather?.forecast || []).map((f) => Number(f.rainChancePct) || 0)));

  const items = [
    // 1. Documents
    {
      id: 'doc-gov-id',
      category: 'documents',
      priority: 'essential',
      title: t.govIdTitle(nTrav),
      detail: t.govIdDetail,
    },
    {
      id: 'doc-digilocker',
      category: 'documents',
      priority: 'recommended',
      title: t.digilockerTitle,
      detail: t.digilockerDetail(originName),
    },
    ...(selectedTransportMode === 'self_drive' ? [{
      id: 'doc-vehicle-papers',
      category: 'documents',
      priority: 'essential',
      title: t.vehicleTitle,
      detail: t.vehicleDetail,
    }] : []),
    ...(profile.counts.hasChildren ? [{
      id: 'doc-child-id',
      category: 'documents',
      priority: 'essential',
      title: t.childIdTitle(profile.counts.children),
      detail: t.childIdDetail,
    }] : []),
    ...(profile.counts.hasSeniors ? [{
      id: 'doc-senior-id',
      category: 'documents',
      priority: 'recommended',
      title: t.seniorIdTitle(profile.counts.seniors),
      detail: t.seniorIdDetail,
    }] : []),

    // 2. Bookings
    {
      id: 'book-intercity',
      category: 'bookings',
      priority: 'essential',
      title: t.intercityTitle(selectedTransportMode ? selectedTransportMode.replace('_', ' ').toUpperCase() : ''),
      detail: startDate
        ? t.intercityDated(originName, destName, startDate)
        : t.intercityUndated(originName, destName),
    },
    {
      id: 'book-stay',
      category: 'bookings',
      priority: 'essential',
      title: t.stayTitle(accommLabels[accommodationType] || accommLabels.hotel, profile.accommodation.roomsNeeded, profile.accommodation.childExtraBeds),
      detail: profile.counts.hasSeniors
        ? t.staySeniorDetail(destName)
        : t.stayDefaultDetail(destName),
    },
    ...(profile.counts.hasSeniors ? [{
      id: 'book-senior-assist',
      category: 'bookings',
      priority: 'recommended',
      title: t.seniorAssistTitle,
      detail: t.seniorAssistDetail,
    }] : []),
    {
      id: 'book-local-transfer',
      category: 'bookings',
      priority: 'recommended',
      title: t.localTransferTitle,
      detail: t.localTransferDetail(destName),
    },

    // 3. Packing
    {
      id: 'pack-wardrobe',
      category: 'packing',
      priority: 'essential',
      title: t.wardrobeTitle(nDays),
      detail: isMountain
        ? t.wardrobeMountain
        : isCoastal
          ? t.wardrobeCoastal
          : isSpiritual
            ? t.wardrobeSpiritual
            : t.wardrobeDefault,
    },
    ...(maxRain >= 40 || isMountain || isCoastal ? [{
      id: 'pack-rain-gear',
      category: 'packing',
      priority: 'recommended',
      title: t.rainTitle,
      detail: maxRain >= 40
        ? t.rainForecast(maxRain)
        : t.rainGeneric,
    }] : []),
    {
      id: 'pack-electronics',
      category: 'packing',
      priority: 'essential',
      title: t.elecTitle,
      detail: t.elecDetail,
    },

    // 4. Permits
    ...(needsIlpOrPermit ? [{
      id: 'permit-ilp',
      category: 'permits',
      priority: 'essential',
      title: t.ilpTitle(destName),
      detail: /(leh|ladakh|spiti)/.test(hay) ? t.ilpLadakh : t.ilpOther,
    }] : isWildlife ? [{
      id: 'permit-safari',
      category: 'permits',
      priority: 'essential',
      title: t.safariTitle(destName),
      detail: t.safariDetail,
    }] : [{
      id: 'permit-monument',
      category: 'permits',
      priority: 'recommended',
      title: t.monumentTitle(destName),
      detail: t.monumentDetail,
    }]),

    // 5. Safety
    {
      id: 'safety-trusted-share',
      category: 'safety',
      priority: 'essential',
      title: t.safetyShareTitle,
      detail: t.safetyShareDetail,
    },
    {
      id: 'safety-medkit',
      category: 'safety',
      priority: isHighAltitude ? 'essential' : 'recommended',
      title: isHighAltitude ? t.altitudeMedTitle : t.basicMedTitle,
      detail: isHighAltitude ? t.altitudeMedDetail : t.basicMedDetail,
    },
    ...(profile.counts.hasChildren ? [{
      id: 'safety-kids-pack',
      category: 'safety',
      priority: 'essential',
      title: t.kidsPackTitle(profile.counts.children),
      detail: profile.counts.hasInfants ? t.kidsInfantDetail : t.kidsChildDetail,
    }] : []),
    ...(profile.counts.hasSeniors ? [{
      id: 'safety-senior-meds',
      category: 'safety',
      priority: 'essential',
      title: t.seniorMedTitle,
      detail: isMountain ? t.seniorMedMountain : t.seniorMedDefault,
    }] : []),

    // 6. Offline Maps
    {
      id: 'map-offline-download',
      category: 'offlineMaps',
      priority: 'essential',
      title: t.offlineMapTitle(originName, destName),
      detail: route?.distanceKm ? t.offlineMapRoute(route.distanceKm) : t.offlineMapDefault,
    },
    {
      id: 'map-export-pins',
      category: 'offlineMaps',
      priority: 'recommended',
      title: t.pinsTitle,
      detail: destination?.lat != null && destination?.lng != null
        ? t.pinsCoords(Number(destination.lat).toFixed(4), Number(destination.lng).toFixed(4))
        : t.pinsDefault,
    },

    // 7. Connectivity
    {
      id: 'conn-sim-network',
      category: 'connectivity',
      priority: isPostpaidOnlyZone ? 'essential' : 'recommended',
      title: isPostpaidOnlyZone ? t.simPostpaidTitle : t.simDefaultTitle,
      detail: isPostpaidOnlyZone
        ? t.simPostpaidDetail
        : isMountain
          ? t.simMountainDetail
          : t.simDefaultDetail,
    },
    {
      id: 'conn-upi-cash',
      category: 'connectivity',
      priority: 'essential',
      title: t.upiTitle,
      detail: t.upiDetail,
    },
  ];

  const hydrated = items.map((item) => ({
    ...item,
    checked: Boolean(checkedMap[item.id]),
  }));
  const completedCount = hydrated.filter((i) => i.checked).length;

  return {
    categories: CATEGORY_ORDER.map((c) => ({ key: c.key, label: catMap[c.key] || c.label })),
    items: hydrated,
    totalCount: hydrated.length,
    completedCount,
    completionPct: hydrated.length ? Math.round((completedCount / hydrated.length) * 100) : 0,
  };
}

module.exports = { buildPreDepartureChecklist, CATEGORY_ORDER };
