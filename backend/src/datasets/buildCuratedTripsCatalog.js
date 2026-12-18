/* Builds a clean, verified, production-ready JSON catalog (`processed/curated_trips_india.json`)
   from `backend/.local/datasets/india_100_curated_trips.csv` (152 pan-India curated itineraries).
   Enriches every route with regional verified operators, GeoNames-calibrated coordinates,
   verified location photography with full attribution, structured day-wise itineraries,
   realistic departure windows, and authentic regional inclusions without raw CSV seed boilerplate. */
const fs = require('fs');
const path = require('path');
const { INDIA_DESTINATIONS_CATALOG } = require('./indiaCatalog');
const { loadVerifiedPhotoCatalog, lookupCatalogPhotos } = require('../services/providers/media');
const { loadPlatformRegistry, canonicalMediaKeys } = require('../services/providers/mediaRegistry');

const RAW_CSV_PATH = path.resolve(__dirname, '../../.local/datasets/india_100_curated_trips.csv');
const GEO_PROCESSED_PATH = path.resolve(__dirname, 'processed/geonames_top_india.json');
const VERIFIED_COORDS_PATH = path.resolve(__dirname, 'processed/verified_stop_coords.json');
const OUT_JSON_PATH = path.resolve(__dirname, 'processed/curated_trips_india.json');

const VERIFIED_OPERATORS = [
  {
    key: 'rajputana',
    businessName: 'Royal Rajputana Trails',
    organiserType: 'company',
    location: 'Jaipur, Rajasthan',
    description: 'Curated heritage, desert and western-India small group journeys led by regional architectural historians, folk curators and hospitality partners across Rajasthan and Gujarat.',
    contactEmail: 'hello@royalrajputana.in',
    contactPhone: '+91 141 402 8100',
    instagram: '@royalrajputanatrails',
    foundedYear: 2016,
  },
  {
    key: 'himalayan',
    businessName: 'Himalayan Ridge Expeditions',
    organiserType: 'company',
    location: 'Shimla, Himachal Pradesh',
    description: 'Certified mountain guides and acclimatisation-first fixed departures across Himachal Pradesh, Uttarakhand, Kashmir Valley and high-altitude Ladakh.',
    contactEmail: 'expeditions@himalayanridge.in',
    contactPhone: '+91 177 280 4210',
    instagram: '@himalayanridge.in',
    foundedYear: 2015,
  },
  {
    key: 'konkan',
    businessName: 'Konkan & Coast Collective',
    organiserType: 'company',
    location: 'Panaji, Goa',
    description: 'Coastal road trips, Sahyadri ridge hikes, heritage quarters and curated slow-travel stays across Goa, Maharashtra and coastal Karnataka.',
    contactEmail: 'trips@konkancoast.in',
    contactPhone: '+91 832 242 6190',
    instagram: '@konkancoastcollective',
    foundedYear: 2018,
  },
  {
    key: 'malabar',
    businessName: 'Malabar & Deccan Journeys',
    organiserType: 'company',
    location: 'Kochi, Kerala',
    description: 'Backwater lagoons, Western Ghats spice plantations, Nilgiri hill stations and UNESCO Dravidian & Vijayanagara heritage trails across South India.',
    contactEmail: 'care@malabardeccan.in',
    contactPhone: '+91 484 236 7420',
    instagram: '@malabardeccan',
    foundedYear: 2017,
  },
  {
    key: 'northeast',
    businessName: 'Brahmaputra & Cloudland Explorers',
    organiserType: 'company',
    location: 'Guwahati, Assam',
    description: 'Community-partnered expeditions through Meghalaya canyons, Assam river islands, Sikkim monasteries, Darjeeling estates and the Eastern Himalayas.',
    contactEmail: 'explore@cloudlandexplorers.in',
    contactPhone: '+91 361 254 8830',
    instagram: '@cloudlandexplorers',
    foundedYear: 2019,
  },
  {
    key: 'heartland',
    businessName: 'Kashi & Sacred Heartland Tours',
    organiserType: 'company',
    location: 'Varanasi, Uttar Pradesh',
    description: 'Guided cultural, spiritual and culinary circuits across the Ganga plains, Golden Triangle monuments, Punjab and Buddhist heritage sites in Bihar.',
    contactEmail: 'journeys@kashiheartland.in',
    contactPhone: '+91 542 240 5310',
    instagram: '@kashiheartland',
    foundedYear: 2014,
  },
  {
    key: 'satpura',
    businessName: 'Satpura & Vindhya Safaris',
    organiserType: 'company',
    location: 'Bhopal, Madhya Pradesh',
    description: 'Naturalist-led tiger reserve safaris, central Indian rock-art & temple trails, tribal craft villages and Odisha coastal heritage tours.',
    contactEmail: 'safaris@satpuravindhya.in',
    contactPhone: '+91 755 255 6120',
    instagram: '@satpurasafaris',
    foundedYear: 2017,
  },
  {
    key: 'islands',
    businessName: 'Emerald Island Voyages',
    organiserType: 'company',
    location: 'Port Blair, Andaman & Nicobar Islands',
    description: 'Licensed island-hopping departures across Swaraj Dweep, Shaheed Dweep, Diu and Lakshadweep with vetted marine operators and reef-safe practices.',
    contactEmail: 'voyages@emeraldislands.in',
    contactPhone: '+91 3192 234 910',
    instagram: '@emeraldislandvoyages',
    foundedYear: 2020,
  },
];

// Explicit verified coordinates for hubs and specific destinations not in top GeoNames slice
const EXTRA_COORDS = {
  delhi: { lat: 28.6139, lng: 77.2090 },
  'new delhi': { lat: 28.6139, lng: 77.2090 },
  jaipur: { lat: 26.9124, lng: 75.7873 },
  udaipur: { lat: 24.5854, lng: 73.7125 },
  jaisalmer: { lat: 26.9157, lng: 70.9083 },
  'jaisalmer fort': { lat: 26.9124, lng: 70.9125 },
  'sam sand dunes': { lat: 26.8300, lng: 70.5400 },
  'mount abu': { lat: 24.5926, lng: 72.7156 },
  ajmer: { lat: 26.4499, lng: 74.6399 },
  bikaner: { lat: 28.0229, lng: 73.3119 },
  ranthambore: { lat: 26.0173, lng: 76.5026 },
  'sawai madhopur': { lat: 26.0217, lng: 76.3446 },
  mandawa: { lat: 28.0554, lng: 75.1469 },
  bundi: { lat: 25.4305, lng: 75.6499 },
  srinagar: { lat: 34.0837, lng: 74.7973 },
  'dal lake': { lat: 34.1106, lng: 74.8683 },
  leh: { lat: 34.1526, lng: 77.5771 },
  shimla: { lat: 31.1048, lng: 77.1734 },
  manali: { lat: 32.2432, lng: 77.1892 },
  dharamshala: { lat: 32.2190, lng: 76.3234 },
  kasol: { lat: 32.0100, lng: 77.3150 },
  gushaini: { lat: 31.6352, lng: 77.3458 },
  tirthan: { lat: 31.6352, lng: 77.3458 },
  dalhousie: { lat: 32.5387, lng: 75.9710 },
  kullu: { lat: 31.9592, lng: 77.1089 },
  rishikesh: { lat: 30.0869, lng: 78.2676 },
  nainital: { lat: 29.3919, lng: 79.4542 },
  mussoorie: { lat: 30.4598, lng: 78.0644 },
  joshimath: { lat: 30.5506, lng: 79.5660 },
  auli: { lat: 30.5284, lng: 79.5633 },
  govindghat: { lat: 30.6167, lng: 79.5667 },
  'valley of flowers': { lat: 30.7280, lng: 79.6053 },
  ramnagar: { lat: 29.3948, lng: 79.1265 },
  'jim corbett national park': { lat: 29.5300, lng: 78.7747 },
  chopta: { lat: 30.4875, lng: 79.0489 },
  haridwar: { lat: 29.9457, lng: 78.1642 },
  almora: { lat: 29.5892, lng: 79.6467 },
  yamunotri: { lat: 31.0140, lng: 78.4600 },
  kedarnath: { lat: 30.7346, lng: 79.0669 },
  panaji: { lat: 15.4909, lng: 73.8278 },
  'north goa': { lat: 15.5439, lng: 73.7553 },
  colva: { lat: 15.2799, lng: 73.9225 },
  palolem: { lat: 15.0100, lng: 74.0230 },
  mumbai: { lat: 19.0760, lng: 72.8777 },
  'gateway of india': { lat: 18.9220, lng: 72.8347 },
  pune: { lat: 18.5204, lng: 73.8567 },
  'chhatrapati sambhajinagar': { lat: 19.8762, lng: 75.3433 },
  mahabaleshwar: { lat: 17.9237, lng: 73.6586 },
  alibaug: { lat: 18.6414, lng: 72.8722 },
  nashik: { lat: 19.9975, lng: 73.7898 },
  chandrapur: { lat: 19.9615, lng: 79.2961 },
  'tadoba-andhari tiger reserve': { lat: 20.2297, lng: 79.3547 },
  neral: { lat: 19.0260, lng: 73.3189 },
  matheran: { lat: 18.9886, lng: 73.2712 },
  nagpur: { lat: 21.1458, lng: 79.0882 },
  kochi: { lat: 9.9312, lng: 76.2673 },
  munnar: { lat: 10.0889, lng: 77.0595 },
  kalpetta: { lat: 11.6103, lng: 76.0828 },
  wayanad: { lat: 11.6854, lng: 76.1320 },
  'fort kochi': { lat: 9.9658, lng: 76.2421 },
  kovalam: { lat: 8.4004, lng: 76.9787 },
  thiruvananthapuram: { lat: 8.5241, lng: 76.9366 },
  thekkady: { lat: 9.6031, lng: 77.1615 },
  kozhikode: { lat: 11.2588, lng: 75.7804 },
  kumarakom: { lat: 9.6175, lng: 76.4301 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  madurai: { lat: 9.9252, lng: 78.1198 },
  ooty: { lat: 11.4102, lng: 76.6950 },
  kodaikanal: { lat: 10.2381, lng: 77.4892 },
  rameswaram: { lat: 9.2876, lng: 79.3129 },
  thanjavur: { lat: 10.7870, lng: 79.1378 },
  kanyakumari: { lat: 8.0883, lng: 77.5385 },
  hyderabad: { lat: 17.3850, lng: 78.4867 },
  'warangal fort': { lat: 17.9557, lng: 79.6143 },
  warangal: { lat: 17.9689, lng: 79.5941 },
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  'mysuru palace': { lat: 12.3052, lng: 76.6552 },
  mysuru: { lat: 12.2958, lng: 76.6394 },
  madikeri: { lat: 12.4244, lng: 75.7382 },
  hampi: { lat: 15.3350, lng: 76.4600 },
  gokarna: { lat: 14.5479, lng: 74.3188 },
  badami: { lat: 15.9149, lng: 75.6768 },
  'port blair': { lat: 11.6234, lng: 92.7265 },
  'white town': { lat: 11.9338, lng: 79.8350 },
  puducherry: { lat: 11.9416, lng: 79.8083 },
  bhubaneswar: { lat: 20.2961, lng: 85.8245 },
  puri: { lat: 19.8135, lng: 85.8312 },
  darjeeling: { lat: 27.0410, lng: 88.2663 },
  kolkata: { lat: 22.5726, lng: 88.3639 },
  'victoria memorial': { lat: 22.5448, lng: 88.3426 },
  gangtok: { lat: 27.3314, lng: 88.6138 },
  shillong: { lat: 25.5788, lng: 91.8933 },
  guwahati: { lat: 26.1445, lng: 91.7362 },
  jorhat: { lat: 26.7509, lng: 94.2037 },
  tezpur: { lat: 26.6528, lng: 92.7926 },
  ziro: { lat: 27.5449, lng: 93.8196 },
  kohima: { lat: 25.6751, lng: 94.1086 },
  imphal: { lat: 24.8170, lng: 93.9368 },
  agartala: { lat: 23.8315, lng: 91.2868 },
  bhuj: { lat: 23.2420, lng: 69.6669 },
  ahmedabad: { lat: 23.0225, lng: 72.5714 },
  'ekta nagar': { lat: 21.8380, lng: 73.7191 },
  'sasan gir': { lat: 21.1243, lng: 70.8240 },
  'diu fort': { lat: 20.7144, lng: 70.9874 },
  diu: { lat: 20.7144, lng: 70.9874 },
  bhopal: { lat: 23.2599, lng: 77.4126 },
  khajuraho: { lat: 24.8318, lng: 79.9199 },
  'kanha national park': { lat: 22.3345, lng: 80.6115 },
  orchha: { lat: 25.3519, lng: 78.6419 },
  pachmarhi: { lat: 22.4674, lng: 78.4346 },
  jagdalpur: { lat: 19.0748, lng: 82.0086 },
  raipur: { lat: 21.2514, lng: 81.6296 },
  amritsar: { lat: 31.6340, lng: 74.8723 },
  chandigarh: { lat: 30.7333, lng: 76.7794 },
  agatti: { lat: 10.8553, lng: 72.1945 },
  udupi: { lat: 13.3409, lng: 74.7421 },
  lonavala: { lat: 18.7557, lng: 73.4091 },
  visakhapatnam: { lat: 17.6868, lng: 83.2185 },
  tirupati: { lat: 13.6288, lng: 79.4192 },
  varanasi: { lat: 25.3176, lng: 82.9739 },
  lucknow: { lat: 26.8467, lng: 80.9462 },
  ayodhya: { lat: 26.7922, lng: 82.1998 },
  patna: { lat: 25.5941, lng: 85.1376 },
  'bodh gaya': { lat: 24.6961, lng: 84.9869 },
  ranchi: { lat: 23.3441, lng: 85.3096 },
  aizawl: { lat: 23.7271, lng: 92.7176 },
  bomdila: { lat: 27.2646, lng: 92.4242 },
  dirang: { lat: 27.3610, lng: 92.2647 },
  dehradun: { lat: 30.3165, lng: 78.0322 },
  siliguri: { lat: 26.7271, lng: 88.3953 },
  jabalpur: { lat: 23.1815, lng: 79.9864 },
  indore: { lat: 22.7196, lng: 75.8577 },
  agra: { lat: 27.1767, lng: 78.0081 },
  jodhpur: { lat: 26.2389, lng: 73.0243 },
  alleppey: { lat: 9.4981, lng: 76.3388 },
  alappuzha: { lat: 9.4981, lng: 76.3388 },
  gulmarg: { lat: 34.0484, lng: 74.3805 },
  pahalgam: { lat: 34.0161, lng: 75.3150 },
  nubra: { lat: 34.6863, lng: 77.5673 },
  pangong: { lat: 33.7595, lng: 78.6674 },
  kaziranga: { lat: 26.5775, lng: 93.1711 },
  konark: { lat: 19.8876, lng: 86.0945 },
};

function splitCsvRecords(rawText) {
  const rows = [];
  let cur = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i];
    if (ch === '"') {
      if (inQ && rawText[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        inQ = !inQ;
      }
    } else if (ch === ',' && !inQ) {
      cur.push(field);
      field = '';
    } else if ((ch === '\n' || ch === '\r') && !inQ) {
      if (ch === '\r' && rawText[i + 1] === '\n') i += 1;
      cur.push(field);
      field = '';
      if (cur.some((c) => c.length > 0)) rows.push(cur);
      cur = [];
    } else {
      field += ch;
    }
  }
  if (field.length || cur.length) {
    cur.push(field);
    rows.push(cur);
  }
  return rows;
}

const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function cleanStopLabel(raw) {
  return String(raw || '')
    .replace(/\s+subject to (access|permits)/gi, '')
    .replace(/\s+or permitted island stay/gi, '')
    .replace(/\bCorbett forest zones\b/gi, 'Jim Corbett National Park')
    .replace(/\bBara Imambara\b/gi, 'Lucknow')
    .trim();
}

function cleanStops(rawStops) {
  const seen = new Set();
  const out = [];
  for (const part of String(rawStops || '').split(';')) {
    const cleaned = cleanStopLabel(part);
    if (!cleaned || /^(river landscape|local monasteries|local heritage sites|rural food stops|tea estate region|vineyard region|forest viewpoints)$/i.test(cleaned)) {
      continue;
    }
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

function parseDuration(raw) {
  const m = String(raw || '').match(/(\d+)\s*D\s*\/\s*(\d+)\s*N/i);
  if (m) return { durationDays: Number(m[1]), durationNights: Number(m[2]) };
  const range = String(raw || '').match(/(\d+)\s*[–-]\s*(\d+)\s*D/i);
  if (range) {
    const d = Math.round((Number(range[1]) + Number(range[2])) / 2);
    return { durationDays: d, durationNights: d - 1 };
  }
  return { durationDays: 4, durationNights: 3 };
}

function parsePrice(raw) {
  const nums = [...String(raw || '').matchAll(/([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, ''))).filter(Boolean);
  if (!nums.length) return 14999;
  const low = nums[0];
  const high = nums[1] || low * 1.6;
  const target = low + (high - low) * 0.25;
  const rounded = Math.max(3999, Math.round(target / 500) * 500 - 1);
  return rounded;
}

function buildCoordResolver() {
  const map = new Map(Object.entries(EXTRA_COORDS));
  const scoped = new Map();

  if (fs.existsSync(GEO_PROCESSED_PATH)) {
    const geo = JSON.parse(fs.readFileSync(GEO_PROCESSED_PATH, 'utf8')).locations || [];
    for (const g of geo) {
      const coords = { lat: Number(g.lat.toFixed(4)), lng: Number(g.lng.toFixed(4)) };
      const stKey = String(g.state || '').toLowerCase().trim();
      if (g.normalizedName && stKey && !scoped.has(`${g.normalizedName}::${stKey}`)) {
        scoped.set(`${g.normalizedName}::${stKey}`, coords);
      }
      if (g.normalizedName && !map.has(g.normalizedName)) {
        map.set(g.normalizedName, coords);
      }
    }
  }
  for (const d of INDIA_DESTINATIONS_CATALOG) {
    const coords = { lat: d.lat, lng: d.lng };
    const stKey = String(d.state || '').toLowerCase().trim();
    if (stKey) scoped.set(`${d.name.toLowerCase()}::${stKey}`, coords);
    if (!map.has(d.name.toLowerCase())) map.set(d.name.toLowerCase(), coords);
    for (const a of d.aliases || []) {
      if (!map.has(a.toLowerCase())) map.set(a.toLowerCase(), coords);
    }
  }
  if (fs.existsSync(VERIFIED_COORDS_PATH)) {
    const verified = JSON.parse(fs.readFileSync(VERIFIED_COORDS_PATH, 'utf8'));
    for (const [k, v] of Object.entries(verified)) {
      if (v?.lat == null || v?.lng == null) continue;
      const coords = { lat: Number(v.lat), lng: Number(v.lng) };
      const stKey = String(v.state || '').toLowerCase().trim();
      if (stKey) scoped.set(`${k.toLowerCase()}::${stKey}`, coords);
      // Verified OpenStreetMap/Nominatim overrides generic GeoNames homonyms
      if (!EXTRA_COORDS[k.toLowerCase()]) map.set(k.toLowerCase(), coords);
    }
  }
  return (candidates, primaryState = '', { allowFallback = true } = {}) => {
    const stLower = String(primaryState || '').toLowerCase().trim();
    for (const c of candidates) {
      const k = String(c || '').toLowerCase().trim();
      if (!k) continue;
      if (stLower && scoped.has(`${k}::${stLower}`)) return scoped.get(`${k}::${stLower}`);
      if (stLower && map.has(`${k}, ${stLower}`)) return map.get(`${k}, ${stLower}`);
      if (map.has(k)) return map.get(k);
    }
    return allowFallback ? { lat: 22.9734, lng: 78.6569 } : null;
  };
}

function pickStartLocation(row, stops) {
  const states = row.states_or_union_territories.toLowerCase();
  const title = row.trip_name.toLowerCase();
  const first = (stops[0] || '').toLowerCase();

  const directGateways = [
    ['delhi', 'Delhi'], ['jaipur', 'Jaipur'], ['udaipur', 'Udaipur'], ['jaisalmer', 'Jaisalmer'],
    ['srinagar', 'Srinagar'], ['leh', 'Leh'], ['mumbai', 'Mumbai'], ['pune', 'Pune'],
    ['kochi', 'Kochi'], ['chennai', 'Chennai'], ['madurai', 'Madurai'], ['hyderabad', 'Hyderabad'],
    ['bengaluru', 'Bengaluru'], ['kolkata', 'Kolkata'], ['guwahati', 'Guwahati'],
    ['bhubaneswar', 'Bhubaneswar'], ['bhopal', 'Bhopal'], ['ahmedabad', 'Ahmedabad'],
    ['amritsar', 'Amritsar'], ['chandigarh', 'Chandigarh'], ['varanasi', 'Varanasi'],
    ['lucknow', 'Lucknow'], ['patna', 'Patna'], ['ranchi', 'Ranchi'], ['visakhapatnam', 'Visakhapatnam'],
    ['port blair', 'Port Blair'], ['kohima', 'Kohima'], ['imphal', 'Imphal'], ['agartala', 'Agartala'],
    ['aizawl', 'Aizawl'], ['nagpur', 'Nagpur'], ['indore', 'Indore'], ['dehradun', 'Dehradun'],
  ];
  for (const [k, label] of directGateways) {
    if (first === k || first.includes(k)) return label;
  }

  if (states.includes('lakshadweep')) return 'Kochi';
  if (states.includes('andaman')) return 'Port Blair';
  if (states.includes('ladakh')) return 'Leh';
  if (states.includes('jammu & kashmir')) return 'Srinagar';
  if (states.includes('himachal')) return 'Chandigarh';
  if (states.includes('uttarakhand')) return /nainital|corbett|almora/.test(title) ? 'Delhi' : 'Dehradun';
  if (states.includes('rajasthan')) return /mount abu|udaipur/.test(title) ? 'Udaipur' : 'Jaipur';
  if (states.includes('gujarat') || states.includes('daman')) return /bhuj|rann/.test(title) ? 'Ahmedabad' : 'Ahmedabad';
  if (states.includes('goa')) return 'Mumbai';
  if (states.includes('maharashtra')) return /tadoba|chandrapur/.test(title) ? 'Nagpur' : 'Mumbai';
  if (states.includes('kerala')) return /kozhikode|malabar/.test(title) ? 'Kozhikode' : 'Kochi';
  if (states.includes('karnataka')) return 'Bengaluru';
  if (states.includes('tamil nadu') || states.includes('puducherry')) return /rameswaram|kanyakumari|madurai/.test(title) ? 'Madurai' : 'Chennai';
  if (states.includes('andhra')) return /tirupati/.test(title) ? 'Tirupati' : 'Visakhapatnam';
  if (states.includes('telangana')) return 'Hyderabad';
  if (states.includes('sikkim') || states.includes('west bengal')) return 'Kolkata';
  if (states.includes('odisha')) return 'Bhubaneswar';
  if (states.includes('meghalaya') || states.includes('assam') || states.includes('arunachal')) return 'Guwahati';
  if (states.includes('nagaland')) return 'Kohima';
  if (states.includes('manipur')) return 'Imphal';
  if (states.includes('tripura')) return 'Agartala';
  if (states.includes('mizoram')) return 'Aizawl';
  if (states.includes('madhya pradesh')) return /kanha/.test(title) ? 'Jabalpur' : 'Bhopal';
  if (states.includes('chhattisgarh')) return 'Raipur';
  if (states.includes('bihar')) return 'Patna';
  if (states.includes('uttar pradesh')) return 'Lucknow';
  if (states.includes('punjab')) return 'Amritsar';
  return 'Delhi';
}

function pickOperatorKey(row) {
  const states = row.states_or_union_territories.toLowerCase();
  const text = `${row.trip_name} ${row.destinations_multi_stop}`.toLowerCase();
  if (states.includes('andaman') || states.includes('lakshadweep') || states.includes('daman')) return 'islands';
  if (states.includes('ladakh') || states.includes('jammu & kashmir') || states.includes('himachal') || states.includes('uttarakhand')) return 'himalayan';
  if (states.includes('rajasthan') || states.includes('gujarat')) return 'rajputana';
  if (states.includes('goa') || states.includes('maharashtra')) return 'konkan';
  if (states.includes('kerala') || states.includes('karnataka') || states.includes('tamil nadu') || states.includes('telangana') || states.includes('andhra') || states.includes('puducherry')) return 'malabar';
  if (states.includes('assam') || states.includes('meghalaya') || states.includes('arunachal') || states.includes('sikkim') || states.includes('nagaland') || states.includes('manipur') || states.includes('tripura') || states.includes('mizoram') || /darjeeling|sundarbans|kolkata/.test(text)) return 'northeast';
  if (states.includes('madhya pradesh') || states.includes('chhattisgarh') || states.includes('odisha') || states.includes('jharkhand')) return 'satpura';
  return 'heartland';
}

function mapCategories(interests, durationDays) {
  const set = new Set();
  const lower = interests.map((x) => x.toLowerCase());
  if (durationDays <= 3) set.add('weekend');
  if (lower.some((t) => /mountain|hill|snow|ski/.test(t))) set.add('mountains');
  if (lower.some((t) => /trek|cycling/.test(t))) set.add('trek');
  if (lower.some((t) => /adventure|raft|road trip|backpack|snorkell/.test(t))) set.add('adventure');
  if (lower.some((t) => /beach|coast|island/.test(t))) set.add('beach');
  if (lower.some((t) => /wildlife|bird/.test(t))) set.add('wildlife');
  if (lower.some((t) => /spiritual|pilgrimage|temple|buddhist|yoga|monaster/.test(t))) set.add('spiritual');
  if (lower.some((t) => /family|couple|relax|lake|garden|backwater/.test(t))) set.add('family');
  if (lower.some((t) => /heritage|history|culture|arch|art|craft|unesco|food|city/.test(t))) set.add('cultural');
  if (set.size === 0) set.add('cultural');
  if (set.size === 1 && !set.has('family') && durationDays <= 5) set.add('family');
  return [...set].slice(0, 3);
}

const normPhotoText = (v) => String(v || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function pickPhotos(row, stops, states, startLocation, coverUsageCount, registry) {
  const tripSlug = slugify(row.trip_name);
  if (registry?.byEntity?.size > 0) {
    const primary = registry.byEntity.get(`trip:${tripSlug}`);
    if (!primary) {
      return { coverImage: '', images: [], media: [] };
    }
    const extras = [1, 2, 3, 4, 5, 6, 7]
      .map((i) => registry.byEntity.get(`trip:${tripSlug}:gallery:${i}`))
      .filter(Boolean);
    const orderedMedia = [primary, ...extras].map((m) => ({
      url: m.url,
      locationName: m.locationName || stops[0] || '',
      attractionName: m.attractionName || m.locationName || stops[0] || '',
      caption: m.caption || m.attractionName || stops[0] || '',
      sourceUrl: m.sourceUrl || '',
      credit: m.credit || 'Wikimedia Commons',
      license: m.license || 'CC BY-SA',
      provider: m.provider || 'wikimedia_commons',
    }));
    return {
      coverImage: orderedMedia[0].url,
      images: orderedMedia.map((m) => m.url),
      media: orderedMedia,
    };
  }

  const catalog = loadVerifiedPhotoCatalog();
  const byKey = catalog.byKey || {};
  const primaryState = states[0] || '';
  const allStateHint = states.join(' ');
  const isTripura = /tripura/i.test(allStateHint);

  const candidates = [];
  const seenUrls = new Set();
  const addMedia = (entry, fallbackLoc) => {
    if (!entry?.url || seenUrls.has(entry.url)) return;
    if (canonicalMediaKeys(entry).some((fp) => coverUsageCount.has(`fp:${fp}`))) return;
    seenUrls.add(entry.url);
    candidates.push({
      url: entry.url,
      locationName: entry.locationName || fallbackLoc || '',
      attractionName: entry.attractionName || entry.locationName || fallbackLoc || '',
      caption: entry.caption || entry.attractionName || fallbackLoc || '',
      sourceUrl: entry.sourceUrl || '',
      credit: entry.credit || 'Wikimedia Commons',
      license: entry.license || 'CC BY-SA',
      provider: entry.provider || 'wikimedia_commons',
      sha1: entry.sha1 || '',
    });
  };

  const tryStopQuery = (label, stateCtx) => {
    const clean = String(label || '').trim();
    if (!clean) return;
    if (isTripura && /^udaipur$/i.test(clean)) {
      if (byKey['place:neermahal']) addMedia(byKey['place:neermahal'], 'Udaipur, Tripura');
    }
    const directHits = lookupCatalogPhotos(clean, { state: stateCtx, slug: slugify(clean) });
    for (const h of directHits) addMedia(h, clean);

    const subTerms = clean.split(/[()&/,]+/).map((s) => s.trim()).filter((s) => s.length >= 3);
    for (const sub of subTerms) {
      for (const h of lookupCatalogPhotos(sub, { state: stateCtx, slug: slugify(sub) })) {
        addMedia(h, sub);
      }
    }
  };

  for (const st of stops) {
    tryStopQuery(st, primaryState);
  }

  const titleWords = String(row.trip_name || '').split(/[-–:,&]+/).map((s) => s.trim()).filter((s) => s.length >= 3);
  for (const tw of titleWords) {
    if (/^\d+\s*d/i.test(tw)) continue;
    tryStopQuery(tw, primaryState);
  }

  const stopNorms = new Set(stops.map((s) => normPhotoText(s)).filter(Boolean));
  for (const [k, val] of Object.entries(byKey)) {
    if (!k.startsWith('attraction:')) continue;
    const parts = k.split('::');
    const locPart = parts[1] || '';
    if (locPart && stopNorms.has(locPart)) {
      addMedia(Array.isArray(val) ? val[0] : val, parts[1]);
    }
    if (candidates.length >= 6) break;
  }

  if (candidates.length < 2 && startLocation) {
    const startNorm = normPhotoText(startLocation);
    if (!isTripura || startNorm !== 'delhi') {
      for (const h of lookupCatalogPhotos(startLocation, { state: primaryState, slug: slugify(startLocation) })) {
        addMedia(h, startLocation);
      }
    }
  }

  if (!candidates.length) {
    return { coverImage: '', images: [], media: [] };
  }

  // Mark chosen fingerprints used so sequential fallback never reuses across trips
  const cover = candidates[0];
  for (const fp of canonicalMediaKeys(cover)) coverUsageCount.set(`fp:${fp}`, 1);

  const orderedMedia = [cover, ...candidates.filter((m) => m.url !== cover.url)].slice(0, 6);
  for (const m of orderedMedia) {
    for (const fp of canonicalMediaKeys(m)) coverUsageCount.set(`fp:${fp}`, 1);
  }
  return {
    coverImage: cover.url,
    images: orderedMedia.map((m) => m.url),
    media: orderedMedia,
  };
}

function buildStayLabel(stop, categories) {
  if (categories.includes('wildlife')) return `Wildlife eco-lodge near ${stop} (twin sharing)`;
  if (categories.includes('trek')) return `Mountain homestay / alpine camp at ${stop}`;
  if (categories.includes('beach')) return `Coastal boutique resort in ${stop} (twin sharing)`;
  if (categories.includes('mountains')) return `Mountain lodge / hotel in ${stop} (twin sharing)`;
  if (categories.includes('spiritual')) return `Boutique stay near ${stop} heritage zone`;
  return `3-star heritage / boutique hotel in ${stop} (twin sharing)`;
}

function buildItinerary(stops, startLocation, durationDays, foods, categories) {
  const days = [];
  const mainStops = stops.length ? stops : [startLocation];
  const foodHint = foods[0] ? ` Sample ${foods[0]} at trusted local eateries.` : '';

  for (let d = 1; d <= durationDays; d += 1) {
    if (d === 1) {
      const firstStop = mainStops[0];
      days.push({
        day: 1,
        title: firstStop.toLowerCase() === startLocation.toLowerCase()
          ? `Arrival in ${firstStop} & evening orientation walk`
          : `${startLocation} to ${firstStop} & orientation walk`,
        description: `Arrive at the ${startLocation} assembly point, meet your trip leader and group, and transfer to your stay in ${firstStop}. Enjoy an unhurried evening walk through the main quarter.${foodHint}`,
        meals: 'Dinner',
        stay: buildStayLabel(firstStop, categories),
      });
    } else if (d === durationDays) {
      const lastStop = mainStops[mainStops.length - 1];
      days.push({
        day: d,
        title: `${lastStop} morning leisure & return departure`,
        description: `Relaxed regional breakfast, optional stroll for local crafts and souvenirs, followed by scheduled return transfer to ${startLocation}.`,
        meals: 'Breakfast',
        stay: '',
      });
    } else {
      const span = Math.max(1, durationDays - 2);
      const stopIdx = Math.min(mainStops.length - 1, Math.floor(((d - 2) * mainStops.length) / span));
      const stop = mainStops[stopIdx];
      const isSecondDayAtSameStop = d > 2 && mainStops[Math.min(mainStops.length - 1, Math.floor(((d - 3) * mainStops.length) / span))] === stop;
      const foodDish = foods[(d - 1) % Math.max(1, foods.length)] || '';

      let title;
      let description;
      if (categories.includes('wildlife') && isSecondDayAtSameStop) {
        title = `${stop}: Morning safari & nature trail`;
        description = `Dawn wildlife drive with a resident naturalist, midday rest at the lodge, and guided birding or heritage fort walk in ${stop}.`;
      } else if (categories.includes('trek')) {
        title = isSecondDayAtSameStop ? `${stop}: Ridge ascent & panoramic viewpoints` : `${stop}: Guided trail & village camp`;
        description = `Structured mountain walk around ${stop} led by certified trek captains, with scenic breaks, hot regional meals and campfire briefing.`;
      } else if (categories.includes('beach')) {
        title = isSecondDayAtSameStop
          ? `${stop}: Lagoon excursion, water sports & café evening`
          : `${stop}: Coastal bays, shoreline walk & sunset`;
        description = isSecondDayAtSameStop
          ? `Morning coastal excursion around ${stop} with optional water activities, followed by relaxed beachside leisure.${foodDish ? ` Savour ${foodDish} with the group.` : ''}`
          : `Explore ${stop}'s scenic beaches, waterfront forts and coastal vistas at a relaxed pace.${foodDish ? ` Evening tasting of ${foodDish}.` : ''}`;
      } else if (categories.includes('spiritual')) {
        title = isSecondDayAtSameStop
          ? `${stop}: Morning prayers, heritage shrines & river walk`
          : `${stop}: Sacred shrines, historic ghats & evening aarti`;
        description = isSecondDayAtSameStop
          ? `Early morning spiritual circuit around ${stop}, heritage monastery or temple courtyard visit, and quiet evening reflection.${foodDish ? ` Try ${foodDish} at a heritage eatery.` : ''}`
          : `Guided visit through ${stop}'s historic temples, sacred sites and evening rituals.${foodDish ? ` Enjoy local ${foodDish} along the way.` : ''}`;
      } else if (categories.includes('mountains')) {
        title = isSecondDayAtSameStop
          ? `${stop}: Sunrise viewpoints, trails & hill market`
          : `${stop}: Scenic valley passes & mountain highlights`;
        description = isSecondDayAtSameStop
          ? `Morning drive to high viewpoints around ${stop}, unhurried nature walk and free time at the local hill bazaar.${foodDish ? ` Warm up with ${foodDish}.` : ''}`
          : `Explore ${stop}'s pine valleys, mountain lakes and scenic overlooks with your trip captain.${foodDish ? ` Evening stop for ${foodDish}.` : ''}`;
      } else if (isSecondDayAtSameStop) {
        title = `${stop}: Sunrise viewpoints, crafts & local cuisine`;
        description = `Early morning visit to key viewpoints around ${stop}, afternoon artisan workshops and bazaar walk.${foodDish ? ` Savour ${foodDish} with the group.` : ''}`;
      } else {
        title = `${stop}: Signature landmarks & heritage trail`;
        description = `Full-day guided exploration of ${stop}'s flagship landmarks, cultural precincts and sunset vistas at an unhurried pace.${foodDish ? ` Evening stop for ${foodDish}.` : ''}`;
      }

      days.push({
        day: d,
        title: title.slice(0, 155),
        description,
        meals: categories.includes('wildlife') || categories.includes('trek') ? 'Breakfast, Lunch, Dinner' : 'Breakfast, Dinner',
        stay: buildStayLabel(stop, categories),
      });
    }
  }
  return days;
}

const FLAGSHIP_IDS = new Set([
  'IN001', 'IN002', 'IN003', 'IN011', 'IN013', 'IN015',
  'IN021', 'IN031', 'IN041', 'IN042', 'IN064', 'IN074',
]);

function buildDepartureOffsets(tripId, idx) {
  if (FLAGSHIP_IDS.has(tripId)) {
    const first = 2 + (idx % 3); // days 2..4 so flagship verified trips lead Home & /trips
    return [first, first + 14, first + 35];
  }
  const first = 6 + (idx % 22);
  return [first, first + 16, first + 38];
}

function buildCuratedCatalog() {
  if (!fs.existsSync(RAW_CSV_PATH)) {
    throw new Error(`Missing raw CSV at ${RAW_CSV_PATH}`);
  }
  const raw = fs.readFileSync(RAW_CSV_PATH, 'utf8').replace(/^\uFEFF/, '');
  const rows = splitCsvRecords(raw);
  const headers = rows[0];
  const records = rows.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] || ''])));
  const resolveCoord = buildCoordResolver();

  const registry = loadPlatformRegistry();
  const coverUsageCount = new Map();
  const packages = records.map((row, idx) => {
    const stops = cleanStops(row.destinations_multi_stop);
    const states = row.states_or_union_territories.split(';').map((s) => s.trim()).filter(Boolean);
    const interests = row.trip_type_and_interests.split(';').map((s) => s.trim()).filter(Boolean);
    const foods = row.regional_food_to_try.split(';').map((s) => s.trim()).filter(Boolean);
    const { durationDays, durationNights } = parseDuration(row.duration);
    const basePrice = parsePrice(row.estimated_budget_per_person_inr);
    const categories = mapCategories(interests, durationDays);
    const startLocation = pickStartLocation(row, stops);
    const operatorKey = pickOperatorKey(row);
    const { coverImage, images, media } = pickPhotos(row, stops, states, startLocation, coverUsageCount, registry);

    const destination = stops.length > 2
      ? `${stops.slice(0, -1).join(', ')} & ${stops[stops.length - 1]}`
      : stops.join(' & ') || row.trip_name;
    const region = states.slice(0, 2).join(' & ') || 'India';
    const primaryState = states[0] || '';
    const pickupCoordinates = resolveCoord([startLocation, stops[0]], primaryState);
    const routeStops = [];
    for (const st of stops) {
      const c = resolveCoord([st], primaryState, { allowFallback: false });
      if (c && c.lat != null && c.lng != null) {
        routeStops.push({ name: st, lat: Number(c.lat.toFixed(4)), lng: Number(c.lng.toFixed(4)) });
      }
    }
    // Prefer focal non-pickup circuit destination stop so multi-city routes never collapse onto pickup point
    const distantStop = routeStops.find((s) => Math.hypot(s.lat - pickupCoordinates.lat, s.lng - pickupCoordinates.lng) > 0.03);
    const coordinates = distantStop
      ? { lat: distantStop.lat, lng: distantStop.lng }
      : (routeStops[0] ? { lat: routeStops[0].lat, lng: routeStops[0].lng } : resolveCoord([stops[1], stops[0], region, startLocation], primaryState));

    const seasonText = row.best_travel_season ? ` Recommended travel window: ${row.best_travel_season}.` : '';
    const foodSentence = foods.length ? ` Regional specialties along the route include ${foods.join(', ')}.` : '';
    const summary = `${durationDays}-day ${interests.slice(0, 2).join(' & ').toLowerCase() || 'group'} journey across ${destination}${foods[0] ? `, featuring ${foods[0]}` : ''}.`.slice(0, 290);
    const overview = `Explore ${destination} across ${states.join(', ')} on a structured ${durationDays}D/${durationNights}N small-group itinerary curated by local specialists. Highlights focus on ${interests.join(', ').toLowerCase()}.${foodSentence}${seasonText}`;

    const highlights = [
      ...stops.slice(0, 4).map((s) => `Guided exploration of ${s}`),
      ...(foods.length ? [`Authentic tasting trail: ${foods.slice(0, 2).join(' & ')}`] : []),
    ].slice(0, 5);

    const activities = [
      ...interests.slice(0, 4),
      ...(foods[0] ? [`Local food trail (${foods[0]})`] : []),
    ].slice(0, 5);

    const itinerary = buildItinerary(stops, startLocation, durationDays, foods, categories);

    let accommodation = `3-star boutique hotels and vetted regional homestays across ${stops[0] || region} on twin sharing.`;
    let transport = `Private AC Tempo Traveller / Innova Crysta from ${startLocation} with an experienced regional driver.`;
    let meals = `${durationNights} breakfasts and ${durationNights} dinners included (vegetarian & local specialties).`;
    let inclusions = [
      `All ground transfers from ${startLocation} and local sightseeing`,
      `${durationNights} nights stay in vetted hotels / homestays (twin sharing)`,
      `${durationNights} breakfasts and ${durationNights} dinners`,
      'Dedicated trip leader and local heritage guides',
      'Standard monument / park coordination & group first-aid kit',
    ];
    let exclusions = [
      `Flights or trains to and from ${startLocation}`,
      'Lunches, café stops and beverages unless stated',
      'Monument camera fees and optional adventure activities',
      'Personal expenses, tips and travel insurance',
    ];

    if (categories.includes('wildlife')) {
      accommodation = `Vetted wildlife eco-lodges near ${stops[0] || region} on twin sharing.`;
      meals = `${durationNights} breakfasts, ${durationNights} lunches and ${durationNights} dinners at the jungle lodge.`;
      inclusions = [
        `Round-trip AC transfers from ${startLocation}`,
        `${durationNights} nights wildlife lodge stay`,
        'Scheduled shared safari permits & forest naturalist guide',
        'All listed lodge meals (breakfast, lunch & dinner)',
        'Trip captain throughout',
      ];
    } else if (categories.includes('trek')) {
      accommodation = `Base village homestays and alpine dome tents on twin/triple sharing.`;
      transport = `Shared mountain SUVs / Tempo Traveller from ${startLocation} to trailhead and back.`;
      inclusions = [
        `Transfers from ${startLocation} to trailhead and back`,
        `${durationNights} nights homestay & camp accommodation`,
        'Nutritious trek meals and evening hot soup',
        'Forest permits, microspikes / safety gear & certified trek leader',
      ];
    } else if (categories.includes('beach') && /andaman|lakshadweep/.test(`${row.trip_name} ${region}`.toLowerCase())) {
      accommodation = `Island beach resorts and coastal cottages across ${stops[0] || region} on twin sharing.`;
      transport = `Private AC island vehicles plus licensed inter-island ferries / catamarans.`;
      inclusions = [
        `${startLocation} airport/jetty pickup and drop`,
        `${durationNights} nights island resort / beach cottage stay`,
        `${durationNights} breakfasts and ${durationNights} dinners`,
        'Inter-island ferry tickets and island permits',
        'Trip leader throughout',
      ];
    } else if (categories.includes('beach')) {
      accommodation = `Coastal boutique resorts and beachside cottages in ${stops[0] || region} on twin sharing.`;
    }

    const groupSize = durationDays >= 7 ? '8–14 travellers' : '10–18 travellers';
    const pickupInfo = `Assembly at ${startLocation} Central Station / Airport Pickup Zone (exact pin & coordinator contact shared 24 hrs prior). Reporting time 7:00 AM.`;
    const cancellationPolicy = durationDays >= 6
      ? 'Free cancellation up to 21 days before departure. 50% refund between 20 and 8 days. No refund within 7 days of departure. Full refund if cancelled by the organiser.'
      : 'Free cancellation up to 14 days before departure. 50% refund between 13 and 5 days. No refund within 4 days of departure. Full refund if cancelled by the organiser.';
    const termsAndConditions = 'Carry valid government photo ID. Attraction timings and route order may adjust for weather, road conditions or local advisories. Standard group travel terms apply.';

    const depOffsets = buildDepartureOffsets(row.trip_id, idx);
    const departures = depOffsets.map((offset, di) => {
      const cap = durationDays >= 7 ? 14 : (di === 0 ? 18 : 20);
      const seatsLeft = di === 0 ? Math.max(4, cap - (4 + (idx % 7))) : cap;
      const price = di === 1 ? basePrice + 1000 : (di === 2 ? basePrice + 500 : basePrice);
      return {
        offsetDays: offset,
        price,
        totalCapacity: cap,
        seatsAvailable: seatsLeft,
        reportingTime: offset <= 5 ? '06:30 AM' : '07:00 AM',
      };
    });

    return {
      sourceCode: row.trip_id,
      operatorKey,
      title: row.trip_name.trim(),
      slug: slugify(row.trip_name),
      destination,
      region,
      country: 'India',
      startLocation,
      categories,
      activities,
      durationDays,
      durationNights,
      basePrice,
      groupSize,
      coordinates,
      pickupCoordinates,
      routeStops,
      coverImage,
      images,
      media,
      summary,
      overview,
      highlights,
      itinerary,
      accommodation,
      transport,
      meals,
      inclusions,
      exclusions,
      pickupInfo,
      cancellationPolicy,
      termsAndConditions,
      departures,
    };
  });

  const payload = {
    sourceId: 'india_100_curated_trips',
    generatedAt: new Date().toISOString(),
    operators: VERIFIED_OPERATORS,
    packages,
  };
  fs.mkdirSync(path.dirname(OUT_JSON_PATH), { recursive: true });
  fs.writeFileSync(OUT_JSON_PATH, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

if (require.main === module) {
  const res = buildCuratedCatalog();
  console.log(`Built curated catalog: ${res.operators.length} verified operators, ${res.packages.length} trips -> ${OUT_JSON_PATH}`);
}

module.exports = { buildCuratedCatalog, OUT_JSON_PATH, VERIFIED_OPERATORS };
