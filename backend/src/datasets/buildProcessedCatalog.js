/* One-time / on-demand offline builder that cleans, validates, deduplicates,
   distills, and exports compact structured snapshots from raw external datasets
   stored in backend/.local/datasets/ into backend/src/datasets/processed/.
   NEVER bundles raw synthetic/giant files into git or frontend. */
const fs = require('fs');
const path = require('path');

const RAW_DIR = path.resolve(__dirname, '../../.local/datasets');
const OUT_DIR = path.resolve(__dirname, 'processed');

function ensureOutDir() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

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

function parsePyList(raw) {
  if (!raw || raw === '-1' || raw === '[]') return [];
  try {
    return JSON.parse(String(raw).replace(/'/g, '"')).map(String);
  } catch {
    return [];
  }
}

function parseIntList(raw) {
  if (!raw || raw === '[]') return [];
  try {
    return JSON.parse(raw).map(Number).filter(Number.isFinite);
  } catch {
    return [];
  }
}

function cleanStateName(raw) {
  const s = String(raw || '')
    .replace(/[®*#†]/g, '')
    .replace(/\d+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^telengana$/i.test(s)) return 'Telangana';
  return s;
}

const STRAVL_LABELS = {
  age: { 0: '0-19', 1: '20-39', 2: '40-59', 3: '60+' },
  budget: { 0: '$0-$49/night (Budget)', 1: '$50-$99/night (Mid-range)', 2: '$100-$249/night (Comfort)', 3: '$300+/night (Luxury)' },
  season: { 0: 'winter', 1: 'spring', 2: 'summer', 3: 'autumn' },
  experience: {
    0: 'beach', 1: 'adventure', 2: 'nature', 3: 'culture',
    4: 'nightlife', 5: 'heritage', 6: 'shopping', 7: 'food',
  },
  scenery: {
    0: 'urban', 1: 'rural', 2: 'coastal', 3: 'mountain',
    4: 'lakes', 5: 'desert', 6: 'plains', 7: 'jungle',
  },
  activity: { 0: 'relaxed', 1: 'balanced', 2: 'active' },
  safety: { 0: 'very_safe', 1: 'balanced', 2: 'adventurous' },
  popularity: { 0: 'offbeat', 1: 'classic', 2: 'mainstream' },
};

const INDIA_STRAVL_MAP = {
  'Agra, India': { types: ['heritage', 'culture'], seasons: ['winter', 'autumn', 'spring'], budget: 'budget' },
  'Ajanta, India': { types: ['heritage', 'culture', 'rural'], seasons: ['winter', 'autumn'], budget: 'budget' },
  'Amritsar, India': { types: ['spiritual', 'heritage', 'culture', 'food'], seasons: ['winter', 'spring', 'autumn'], budget: 'budget' },
  'Bengaluru, India': { types: ['urban', 'food', 'nature', 'nightlife'], seasons: ['winter', 'spring', 'summer', 'autumn'], budget: 'mid-range' },
  'Chennai, India': { types: ['coastal', 'heritage', 'culture', 'spiritual'], seasons: ['winter'], budget: 'mid-range' },
  'Hyderabad, India': { types: ['heritage', 'urban', 'food', 'lakes'], seasons: ['winter', 'autumn'], budget: 'mid-range' },
  'Jaipur, India': { types: ['heritage', 'culture', 'desert', 'shopping'], seasons: ['winter', 'autumn'], budget: 'mid-range' },
  'Kolkata, India': { types: ['heritage', 'culture', 'food', 'urban'], seasons: ['winter', 'autumn'], budget: 'budget' },
  'Mumbai, India': { types: ['urban', 'coastal', 'food', 'nightlife'], seasons: ['winter', 'autumn'], budget: 'luxury' },
  'Mysore, India': { types: ['heritage', 'culture', 'nature'], seasons: ['winter', 'autumn', 'monsoon'], budget: 'budget' },
  'New Delhi, India': { types: ['heritage', 'urban', 'culture', 'food', 'shopping'], seasons: ['winter', 'spring', 'autumn'], budget: 'mid-range' },
  'Panaji, India': { types: ['coastal', 'beach', 'nightlife', 'relaxed', 'adventure'], seasons: ['winter', 'autumn'], budget: 'mid-range' },
  'Varanasi, India': { types: ['spiritual', 'heritage', 'culture'], seasons: ['winter', 'autumn'], budget: 'budget' },
};

function buildStravlDistillation() {
  const csvPath = path.join(RAW_DIR, 'stravl', 'Stravl_Travel_Preference_Data.csv');
  const idsPath = path.join(RAW_DIR, 'stravl', 'destination_ids.txt');
  if (!fs.existsSync(csvPath) || !fs.existsSync(idsPath)) {
    return null;
  }

  const destNames = fs.readFileSync(idsPath, 'utf8').trim().split('\n').map((s) => s.trim());
  const indiaIds = new Map();
  destNames.forEach((name, idx) => {
    if (name.endsWith(', India')) indiaIds.set(idx, name);
  });

  const splitLine = (line) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') inQ = !inQ;
      else if (ch === ',' && !inQ) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  };

  const lines = fs.readFileSync(csvPath, 'utf8').split(/\r?\n/);
  const headers = splitLine(lines[0]);
  const idxMap = Object.fromEntries(headers.map((h, i) => [h, i]));

  const indiaAgg = {};
  for (const [, name] of indiaIds) {
    indiaAgg[name] = { yes: 0, no: 0, maybe: 0, typeTotals: {} };
  }

  // Track co-occurrence of user preference choice -> liked destination types
  const dimStats = {};
  const recordSignal = (dimension, code, optLabel, likedTypes, indiaMatches) => {
    const key = `${dimension}:${code}`;
    if (!dimStats[key]) {
      dimStats[key] = {
        signalKey: key,
        dimension,
        optionCode: String(code),
        optionLabel: optLabel,
        sampleCount: 0,
        categoryCounts: {},
        indiaHits: {},
      };
    }
    const st = dimStats[key];
    st.sampleCount += 1;
    for (const t of likedTypes) {
      st.categoryCounts[t] = (st.categoryCounts[t] || 0) + 1;
    }
    for (const nm of indiaMatches) {
      st.indiaHits[nm] = (st.indiaHits[nm] || 0) + 1;
    }
  };

  let rowsAnalyzed = 0;
  let totalYesSwipes = 0;
  let totalNoSwipes = 0;
  let totalMaybeSwipes = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const cols = splitLine(line);
    if (cols.length < 15) continue;
    rowsAnalyzed += 1;

    const yes = parseIntList(cols[idxMap.yes_swipes]);
    const no = parseIntList(cols[idxMap.no_swipes]);
    const maybe = parseIntList(cols[idxMap.maybe_swipes]);
    totalYesSwipes += yes.length;
    totalNoSwipes += no.length;
    totalMaybeSwipes += maybe.length;

    const likedIndia = [];
    const likedTypesSet = new Set();
    for (const id of yes) {
      const dName = indiaIds.get(id);
      if (dName && indiaAgg[dName]) {
        indiaAgg[dName].yes += 1;
        likedIndia.push(dName);
        for (const tp of (INDIA_STRAVL_MAP[dName]?.types || [])) likedTypesSet.add(tp);
      }
    }
    for (const id of no) {
      const dName = indiaIds.get(id);
      if (dName && indiaAgg[dName]) indiaAgg[dName].no += 1;
    }
    for (const id of maybe) {
      const dName = indiaIds.get(id);
      if (dName && indiaAgg[dName]) indiaAgg[dName].maybe += 1;
    }

    // Use selected experiences & scenery + liked India destinations to empirically calibrate affinity
    const fa = parsePyList(cols[idxMap.form_a]);
    const fb = parsePyList(cols[idxMap.form_b]);
    const fc = parsePyList(cols[idxMap.form_c]);
    const ff = parsePyList(cols[idxMap.form_f]);
    const fg = parsePyList(cols[idxMap.form_g]);
    const fh = parsePyList(cols[idxMap.form_h]);
    const fi = parsePyList(cols[idxMap.form_i]);
    const fj = parsePyList(cols[idxMap.form_j]);

    for (const code of ff) {
      const lbl = STRAVL_LABELS.experience[code];
      if (lbl) likedTypesSet.add(lbl);
    }
    for (const code of fg) {
      const lbl = STRAVL_LABELS.scenery[code];
      if (lbl) likedTypesSet.add(lbl);
    }
    const types = [...likedTypesSet];

    for (const c of fa) if (STRAVL_LABELS.age[c]) recordSignal('age', c, STRAVL_LABELS.age[c], types, likedIndia);
    for (const c of fb) if (STRAVL_LABELS.budget[c]) recordSignal('budget', c, STRAVL_LABELS.budget[c], types, likedIndia);
    for (const c of fc) if (STRAVL_LABELS.season[c]) recordSignal('season', c, STRAVL_LABELS.season[c], types, likedIndia);
    for (const c of ff) if (STRAVL_LABELS.experience[c]) recordSignal('experience', c, STRAVL_LABELS.experience[c], types, likedIndia);
    for (const c of fg) if (STRAVL_LABELS.scenery[c]) recordSignal('scenery', c, STRAVL_LABELS.scenery[c], types, likedIndia);
    for (const c of fh) if (STRAVL_LABELS.activity[c]) recordSignal('activity', c, STRAVL_LABELS.activity[c], types, likedIndia);
    for (const c of fi) if (STRAVL_LABELS.safety[c]) recordSignal('safety', c, STRAVL_LABELS.safety[c], types, likedIndia);
    for (const c of fj) if (STRAVL_LABELS.popularity[c]) recordSignal('popularity', c, STRAVL_LABELS.popularity[c], types, likedIndia);
  }

  const indianDestinations = Object.entries(indiaAgg).map(([name, s]) => {
    const tot = s.yes + s.no + s.maybe;
    return {
      name,
      cityName: name.replace(/, India$/i, ''),
      yesSwipes: s.yes,
      noSwipes: s.no,
      maybeSwipes: s.maybe,
      likeRatePct: tot ? Number(((s.yes / tot) * 100).toFixed(1)) : 0,
      meta: INDIA_STRAVL_MAP[name] || {},
    };
  });

  const signals = Object.values(dimStats).map((s) => {
    const total = Math.max(1, s.sampleCount);
    const categoryWeights = {};
    for (const [k, v] of Object.entries(s.categoryCounts)) {
      categoryWeights[k] = Number((v / total).toFixed(3));
    }
    const topMatchedIndiaDestinations = Object.entries(s.indiaHits)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([nm, hits]) => {
        const dStat = indianDestinations.find((x) => x.name === nm);
        return {
          name: nm.replace(/, India$/i, ''),
          yesSwipes: hits,
          likeRatePct: dStat?.likeRatePct ?? 0,
        };
      });
    return {
      signalKey: s.signalKey,
      sourceId: 'stravl',
      dimension: s.dimension,
      optionCode: s.optionCode,
      optionLabel: s.optionLabel,
      sampleCount: s.sampleCount,
      categoryWeights,
      topMatchedIndiaDestinations,
    };
  });

  return {
    summary: {
      rowsAnalyzed,
      totalYesSwipes,
      totalNoSwipes,
      totalMaybeSwipes,
      totalSwipes: totalYesSwipes + totalNoSwipes + totalMaybeSwipes,
      indianDestinationsCount: indianDestinations.length,
    },
    indianDestinations,
    signals,
  };
}

function buildWanderlustCleaned() {
  const destPath = path.join(RAW_DIR, 'destinations_final.csv');
  const poiPath = path.join(RAW_DIR, 'pois_final.csv');
  if (!fs.existsSync(destPath) || !fs.existsSync(poiPath)) return null;

  const dRows = splitCsvRecords(fs.readFileSync(destPath, 'utf8')).slice(1);
  const byCity = new Map();
  let totalDestRows = 0;
  let indiaDestRows = 0;

  for (const r of dRows) {
    totalDestRows += 1;
    const country = String(r[6] || '').trim();
    if (!country.toLowerCase().includes('india')) continue;
    indiaDestRows += 1;
    const rawCity = String(r[5] || '').trim();
    const normCity = rawCity.replace(/\s*\(.*?\)\s*/g, '').trim() || rawCity;
    if (!byCity.has(normCity)) {
      byCity.set(normCity, {
        city: normCity,
        rawCity,
        personas: new Set(),
        vibeTags: new Set(),
        budgetLevels: new Set(),
        bestSeasons: new Set(),
        sampleDescriptions: [],
      });
    }
    const entry = byCity.get(normCity);
    if (r[0]?.trim()) entry.personas.add(r[0].trim().toLowerCase());
    for (const v of parsePyList(r[1])) {
      if (v) entry.vibeTags.add(v.trim().toLowerCase());
    }
    if (r[2]?.trim()) entry.budgetLevels.add(r[2].trim().toLowerCase());
    if (r[3]?.trim()) entry.bestSeasons.add(r[3].trim().toLowerCase());
    if (r[4]?.trim() && entry.sampleDescriptions.length < 2) {
      entry.sampleDescriptions.push(r[4].trim().slice(0, 280));
    }
  }

  const destinations = [...byCity.values()].map((e) => ({
    city: e.city,
    personas: [...e.personas],
    vibeTags: [...e.vibeTags],
    budgetLevels: [...e.budgetLevels],
    bestSeasons: [...e.bestSeasons],
    sampleDescription: e.sampleDescriptions[0] || '',
    verificationStatus: 'unverified_synthetic',
    source: 'wanderlust',
    license: 'MIT',
  }));

  const pRows = splitCsvRecords(fs.readFileSync(poiPath, 'utf8')).slice(1);
  const seenPoi = new Set();
  const pois = [];
  let totalPoiRows = 0;
  let duplicatesSkipped = 0;

  for (const r of pRows) {
    totalPoiRows += 1;
    const country = String(r[4] || '').trim();
    if (!country.toLowerCase().includes('india')) continue;
    const name = String(r[0] || '').trim();
    const rawCat = String(r[1] || '').trim().toLowerCase();
    const desc = String(r[2] || '').trim();
    const city = String(r[3] || '').replace(/\s*\(.*?\)\s*/g, '').trim();
    if (!name || !city) continue;
    const dk = `${name.toLowerCase()}::${city.toLowerCase()}`;
    if (seenPoi.has(dk)) {
      duplicatesSkipped += 1;
      continue;
    }
    seenPoi.add(dk);
    const category = /museum|historic|monument|fort|palace/.test(rawCat)
      ? 'heritage'
      : /temple|religious|shrine|mosque|church/.test(rawCat)
        ? 'spiritual'
        : /park|nature|garden|beach|lake|hill/.test(rawCat)
          ? 'nature'
          : /cafe|restaurant|food|market/.test(rawCat)
            ? 'food'
            : /shopping|bazaar|mall/.test(rawCat)
              ? 'shopping'
              : 'attraction';
    pois.push({
      poiKey: `wanderlust:${city.toLowerCase()}:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`,
      externalId: dk,
      source: 'wanderlust',
      license: 'MIT',
      attribution: 'Wanderlust AI Dataset (MIT) — AI-generated synthetic sample (unverified)',
      name,
      normalizedName: name.toLowerCase(),
      destinationName: city,
      normalizedDestination: city.toLowerCase(),
      country: 'India',
      category,
      subtype: rawCat || 'poi',
      description: desc.slice(0, 400),
      lat: null,
      lng: null,
      coordsVerified: false,
      verificationStatus: 'unverified_synthetic',
    });
  }

  return {
    audit: {
      totalGlobalDestinations: totalDestRows,
      indiaDestinationsRows: indiaDestRows,
      uniqueIndiaCities: destinations.length,
      totalGlobalPois: totalPoiRows,
      indiaPoisUnique: pois.length,
      indiaPoiDuplicatesSkipped: duplicatesSkipped,
      syntheticWarning: 'Contains AI-generated text with no verified coordinates; strictly quarantined as unverified_synthetic.',
    },
    destinations,
    pois,
  };
}

function parseAdmin1Map() {
  const p = path.join(RAW_DIR, 'admin1CodesASCII.txt');
  const map = new Map();
  if (!fs.existsSync(p)) return map;
  for (const l of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    if (!l.startsWith('IN.')) continue;
    const c = l.split('\t');
    map.set(c[0].slice(3), cleanStateName(c[1] || c[2] || ''));
  }
  return map;
}

const TOURIST_FCODES = new Set(['HSTS', 'MNMT', 'CSTL', 'PAL', 'TMPL', 'SHRN', 'MUS', 'ZOO', 'PRK', 'RES', 'FLLS', 'LK', 'BCH', 'MT', 'PK', 'PASS', 'VAL', 'GLCR', 'ISLS', 'ISL', 'CAVE', 'SPNG', 'BTG', 'RLG', 'MKT']);
const PRIORITY_TOURIST_NAMES = new Set([
  'manali', 'shimla', 'spiti', 'kaza', 'dharamshala', 'mcleod ganj', 'kasol', 'dalhousie', 'kullu',
  'leh', 'kargil', 'srinagar', 'gulmarg', 'pahalgam', 'sonamarg',
  'rishikesh', 'haridwar', 'nainital', 'mussoorie', 'dehradun', 'auli', 'chopta', 'almora', 'joshimath',
  'jaipur', 'udaipur', 'jodhpur', 'jaisalmer', 'pushkar', 'mount abu', 'bikaner', 'ajmer', 'chittaurgarh',
  'indore', 'bhopal', 'jabalpur', 'ujjain', 'pachmarhi', 'khajuraho', 'orchha', 'mandu', 'gwalior', 'sanchi', 'omkareshwar', 'maheshwar',
  'goa', 'panaji', 'margao', 'vasco da gama', 'mapusa', 'palolem', 'calangute',
  'mumbai', 'pune', 'lonavala', 'mahabaleshwar', 'aurangabad', 'nashik', 'kolhapur', 'alibag', 'nagpur',
  'kochi', 'munnar', 'alleppey', 'alappuzha', 'varkala', 'thiruvananthapuram', 'kozhikode', 'wayanad', 'thekkady', 'kovalam',
  'bengaluru', 'mysore', 'mysuru', 'hampi', 'coorg', 'madikeri', 'gokarna', 'mangaluru', 'badami', 'udupi', 'chikmagalur',
  'chennai', 'ooty', 'udhagamandalam', 'kodaikanal', 'madurai', 'rameswaram', 'mahabalipuram', 'mamallapuram', 'kanniyakumari', 'pondicherry', 'puducherry', 'thanjavur',
  'hyderabad', 'tirupati', 'visakhapatnam', 'vijayawada', 'araku valley', 'srisailam', 'warangal',
  'varanasi', 'agra', 'lucknow', 'ayodhya', 'prayagraj', 'mathura', 'vrindavan', 'bodh gaya', 'gaya', 'patna', 'nalanda', 'rajgir',
  'kolkata', 'darjeeling', 'kalimpong', 'digha', 'siliguri', 'sundarbans', 'gangtok', 'pelling', 'lachung', 'shillong', 'cherrapunji', 'sohra', 'guwahati', 'kaziranga', 'tawang', 'kohima', 'imphal', 'aizawl', 'agartala',
  'puri', 'konark', 'bhubaneswar', 'chilika', 'port blair', 'sri vijaya puram', 'ahmedabad', 'dwarka', 'somnath', 'bhuj', 'vadodara', 'surat', 'statue of unity', 'kevadia', 'gir', 'diu', 'daman',
  'amritsar', 'chandigarh',
]);

function mapGeoCategory(fclass, fcode) {
  if (fclass === 'P') {
    if (['PPLC', 'PPLA', 'PPLA2', 'PPLA3'].includes(fcode)) return 'city';
    return 'town';
  }
  if (['TMPL', 'SHRN', 'RLG', 'MSSN'].includes(fcode)) return 'spiritual';
  if (['HSTS', 'MNMT', 'CSTL', 'PAL', 'MUS'].includes(fcode)) return 'heritage';
  if (['FLLS', 'LK', 'BCH', 'MT', 'PK', 'PASS', 'VAL', 'GLCR', 'PRK', 'RES', 'CAVE', 'ISLS', 'ISL', 'SPNG', 'BTG'].includes(fcode)) return 'nature';
  return 'landmark';
}

function buildGeoNamesTopIndia() {
  const inTxt = path.join(RAW_DIR, 'geonames_in', 'IN.txt');
  if (!fs.existsSync(inTxt)) return null;
  const adminMap = parseAdmin1Map();
  const dedup = new Map();
  let totalRead = 0;
  let invalidCoords = 0;

  for (const line of fs.readFileSync(inTxt, 'utf8').split('\n')) {
    if (!line) continue;
    totalRead += 1;
    const c = line.split('\t');
    if (c.length < 15) continue;
    const geonameId = Number(c[0]);
    const name = String(c[1] || '').trim();
    const asciiName = String(c[2] || name).trim();
    const lat = Number(c[4]);
    const lng = Number(c[5]);
    const fclass = c[6];
    const fcode = c[7];
    const admin1 = c[10];
    const population = Number(c[14]) || 0;
    const elevation = c[15] ? Number(c[15]) : (c[16] ? Number(c[16]) : null);

    if (!Number.isFinite(geonameId) || !name || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < 6 || lat > 38 || lng < 67 || lng > 98) {
      invalidCoords += 1;
      continue;
    }

    const state = adminMap.get(admin1) || '';
    const normName = asciiName.toLowerCase();
    const isPriority = PRIORITY_TOURIST_NAMES.has(normName) || PRIORITY_TOURIST_NAMES.has(name.toLowerCase());
    const isSeat = fclass === 'P' && ['PPLC', 'PPLA', 'PPLA2'].includes(fcode);
    const isPopCity = fclass === 'P' && population >= 25000;
    const isNamedLandmark = TOURIST_FCODES.has(fcode) && (isPriority || /fort|temple|lake|falls|beach|palace|park|national|peak|cave|museum|monument/i.test(asciiName));

    if (!isPriority && !isSeat && !isPopCity && !isNamedLandmark) continue;

    const aliases = [...new Set(String(c[3] || '').split(',').map((a) => a.trim().toLowerCase()).filter((a) => a && a.length >= 2 && a !== normName && /^[a-z0-9\s.'-]+$/i.test(a)))].slice(0, 8);
    const dk = `${normName}::${state.toLowerCase()}::${fclass}`;
    const existing = dedup.get(dk);
    if (!existing || population > existing.population || (isPriority && !existing.isTouristHub)) {
      dedup.set(dk, {
        geonameId,
        name: asciiName || name,
        asciiName,
        normalizedName: normName,
        aliases,
        state,
        stateCode: admin1,
        country: 'India',
        countryCode: 'IN',
        featureClass: fclass,
        featureCode: fcode,
        category: mapGeoCategory(fclass, fcode),
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        population,
        elevation: Number.isFinite(elevation) ? elevation : null,
        timezone: c[17] || 'Asia/Kolkata',
        isTouristHub: isPriority || isNamedLandmark,
        sourceId: 'geonames_india',
        verificationStatus: 'verified_geonames',
      });
    }
  }

  // Keep all seats, priority tourist hubs, and top populated towns capped compactly (~1500 records for fast built-in seeding)
  const sorted = [...dedup.values()].sort((a, b) => {
    const scoreA = (a.isTouristHub ? 10000000 : 0) + (['PPLC', 'PPLA', 'PPLA2'].includes(a.featureCode) ? 500000 : 0) + a.population;
    const scoreB = (b.isTouristHub ? 10000000 : 0) + (['PPLC', 'PPLA', 'PPLA2'].includes(b.featureCode) ? 500000 : 0) + b.population;
    return scoreB - scoreA;
  });

  const compact = sorted.slice(0, 1500);
  return {
    audit: {
      totalRawFeatures: totalRead,
      invalidOrOutOfIndiaBounds: invalidCoords,
      filteredUniqueIndiaCandidates: dedup.size,
      exportedCompactTopRecords: compact.length,
    },
    locations: compact,
  };
}

function buildIndiaTourismStats2026() {
  const dir = path.join(RAW_DIR, 'india_tourism_stats');
  if (!fs.existsSync(dir)) return null;

  const stats = [];
  // Table 4.1.2: State/UT DTV & FTV 2024 & 2025
  const t412 = path.join(dir, '41_T4.1.2.csv');
  if (fs.existsSync(t412)) {
    const rows = splitCsvRecords(fs.readFileSync(t412, 'utf8'));
    const byStateYear = new Map();
    for (const r of rows) {
      if (r.length < 3 || r[0] === 'States/UTs' || !r[1] || !r[1].includes('-')) continue;
      const state = cleanStateName(r[0]);
      if (!state || /^total$/i.test(state) || /^all india$/i.test(state)) continue;
      const m = r[1].match(/(20\d{2})\s*-\s*(DTV|FTV)/i);
      const val = Number(String(r[2] || '').replace(/,/g, '').trim());
      if (!m || !Number.isFinite(val)) continue;
      const year = m[1];
      const metric = m[2].toUpperCase();
      const key = `${state.toLowerCase()}::${year}`;
      if (!byStateYear.has(key)) {
        byStateYear.set(key, { state, normalizedState: state.toLowerCase(), year, domesticVisits: 0, foreignVisits: 0 });
      }
      const item = byStateYear.get(key);
      if (metric === 'DTV') item.domesticVisits = val;
      else item.foreignVisits = val;
    }
    for (const [, v] of byStateYear) {
      stats.push({
        statKey: `state_ut:${v.year}:${v.normalizedState.replace(/[^a-z0-9]+/g, '-')}`,
        scope: 'state_ut',
        year: v.year,
        state: v.state,
        normalizedState: v.normalizedState,
        domesticVisits: v.domesticVisits,
        foreignVisits: v.foreignVisits,
        totalVisits: v.domesticVisits + v.foreignVisits,
        sourceTable: '4.1.2',
        sourceTitle: 'State/UT-wise Domestic and Foreign Tourist Visits, 2024-2025',
      });
    }
  }

  // Table 4.2.2: Top 10 Domestic & Foreign Protected Monuments
  const t422 = path.join(dir, '43_T4.2.2.csv');
  if (fs.existsSync(t422)) {
    const rows = splitCsvRecords(fs.readFileSync(t422, 'utf8'));
    const monMap = new Map();
    for (const r of rows) {
      if (r.length < 5 || !['Domestic', 'Foreign'].includes(r[0])) continue;
      const vType = r[0];
      const rank = Number(r[1]) || null;
      const name = cleanStateName(r[2]);
      const val = Number(String(r[4] || '').replace(/,/g, '').trim());
      if (!name || /^(total|others)$/i.test(name) || !Number.isFinite(val)) continue;
      const key = name.toLowerCase();
      if (!monMap.has(key)) {
        monMap.set(key, { name, domesticVisits: 0, foreignVisits: 0, rankDomestic: null, rankForeign: null });
      }
      const entry = monMap.get(key);
      if (vType === 'Domestic') { entry.domesticVisits = val; entry.rankDomestic = rank; }
      else { entry.foreignVisits = val; entry.rankForeign = rank; }
    }
    for (const [k, m] of monMap) {
      stats.push({
        statKey: `monument:top10:${k.replace(/[^a-z0-9]+/g, '-')}`,
        scope: 'asi_monument',
        year: '2025-26',
        monumentName: m.name,
        normalizedState: '',
        domesticVisits: m.domesticVisits,
        foreignVisits: m.foreignVisits,
        totalVisits: m.domesticVisits + m.foreignVisits,
        rankDomestic: m.rankDomestic,
        rankForeign: m.rankForeign,
        sourceTable: '4.2.2',
        sourceTitle: 'Domestic and Foreign Visitors at 10 Most Popular Centrally Protected Monuments',
      });
    }
  }

  // Table 4.2.3: Circle-wise Monument Visitors Detail
  const t423 = path.join(dir, '44_T4.2.3.csv');
  if (fs.existsSync(t423)) {
    const rows = splitCsvRecords(fs.readFileSync(t423, 'utf8'));
    const detMap = new Map();
    for (const r of rows) {
      if (r.length < 5 || r[1] === 'Circle' || /^total$/i.test(r[1])) continue;
      const circle = cleanStateName(r[1]);
      const monument = cleanStateName(r[2]);
      const metric = String(r[3] || '');
      const val = Number(String(r[4] || '').replace(/,/g, '').trim());
      if (!monument || /^total$/i.test(monument) || !Number.isFinite(val)) continue;
      const m = metric.match(/(20\d{2}-\d{2})\s*-\s*(Domestic|Foreign)/i);
      if (!m) continue;
      const year = m[1];
      const kind = m[2].toLowerCase();
      const key = `${year}::${circle.toLowerCase()}::${monument.toLowerCase()}`;
      if (!detMap.has(key)) {
        detMap.set(key, { circle, monument, year, domesticVisits: 0, foreignVisits: 0 });
      }
      const entry = detMap.get(key);
      if (kind === 'domestic') entry.domesticVisits = val;
      else entry.foreignVisits = val;
    }
    for (const [, d] of detMap) {
      if (d.year !== '2025-26') continue; // Store latest full detail year cleanly
      stats.push({
        statKey: `asi_detail:${d.year}:${d.circle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${d.monument.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        scope: 'asi_monument',
        year: d.year,
        circle: d.circle,
        monumentName: d.monument,
        normalizedState: '',
        domesticVisits: d.domesticVisits,
        foreignVisits: d.foreignVisits,
        totalVisits: d.domesticVisits + d.foreignVisits,
        sourceTable: '4.2.3',
        sourceTitle: 'Number of Visitors to Centrally Protected Ticketed Monuments (Detail)',
      });
    }
  }

  return {
    audit: {
      totalRecords: stats.length,
      stateUtRecords: stats.filter((s) => s.scope === 'state_ut').length,
      monumentRecords: stats.filter((s) => s.scope === 'asi_monument').length,
    },
    stats,
  };
}

function parsePipeTags(raw) {
  return [...new Set(
    String(raw || '')
      .split(/[|,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )];
}

function mapSeasonRangeToTokens(rawSeason) {
  const s = String(rawSeason || '').trim().toLowerCase();
  if (!s || /all|year[- ]?round|throughout/.test(s)) {
    return ['winter', 'spring', 'summer', 'monsoon', 'autumn'];
  }
  const tokens = new Set();
  if (/oct|nov|dec|jan|feb|winter/.test(s)) tokens.add('winter');
  if (/feb|mar|apr|spring/.test(s)) tokens.add('spring');
  if (/apr|may|jun|summer/.test(s)) tokens.add('summer');
  if (/jul|aug|sep|monsoon/.test(s)) tokens.add('monsoon');
  if (/sep|oct|nov|autumn/.test(s)) tokens.add('autumn');
  // Continuous winter-to-spring ranges like Oct-Mar or Nov-Feb
  if (/oct-mar|nov-mar|oct-feb|sep-mar/.test(s)) {
    tokens.add('autumn');
    tokens.add('winter');
    tokens.add('spring');
  }
  if (/mar-jun|apr-jun/.test(s)) {
    tokens.add('spring');
    tokens.add('summer');
  }
  if (/mar-oct|apr-oct|may-oct/.test(s)) {
    tokens.add('spring');
    tokens.add('summer');
    tokens.add('monsoon');
    tokens.add('autumn');
  }
  return tokens.size ? [...tokens] : ['winter', 'spring', 'autumn'];
}

function mapStarterBudgetTier(rawBudget) {
  const b = String(rawBudget || '').trim().toLowerCase();
  if (b === 'low' || b === 'budget') return 'budget';
  if (b === 'high' || b === 'luxury' || b === 'premium') return 'luxury';
  return 'mid-range';
}

function mapStarterDestTypesAndScenery(destType, tags) {
  const dt = String(destType || '').trim().toLowerCase();
  const typeSet = new Set();
  const scenerySet = new Set();
  const expSet = new Set(tags);

  if (/hill|mountain/.test(dt) || tags.includes('mountains') || tags.includes('trekking')) {
    typeSet.add('mountains');
    scenerySet.add('mountains');
  }
  if (/beach|island|coast|backwater/.test(dt) || tags.includes('beaches') || tags.includes('coast') || tags.includes('backwaters')) {
    typeSet.add('beach');
    scenerySet.add('coast');
  }
  if (/heritage|fort|history|city|metro|urban/.test(dt) || tags.includes('heritage') || tags.includes('history') || tags.includes('culture')) {
    typeSet.add('heritage');
    typeSet.add('cultural');
    scenerySet.add('cities');
    expSet.add('culture');
    expSet.add('history');
  }
  if (/spiritual|temple|pilgrimage|wellness/.test(dt) || tags.includes('spiritual') || tags.includes('wellness') || tags.includes('yoga')) {
    typeSet.add('spiritual');
    typeSet.add('cultural');
  }
  if (/wildlife|safari|nature|forest|valley/.test(dt) || tags.includes('wildlife') || tags.includes('nature') || tags.includes('forest')) {
    typeSet.add('nature');
    scenerySet.add('forests');
  }
  if (/adventure|trek/.test(dt) || tags.includes('adventure') || tags.includes('trekking')) {
    typeSet.add('adventure');
    expSet.add('adventure');
  }
  if (!typeSet.size) typeSet.add('cultural');
  if (!scenerySet.size) scenerySet.add('cities');
  if (!expSet.size) expSet.add('relaxation');

  return {
    destinationTypes: [...typeSet],
    sceneries: [...scenerySet],
    experiences: [...expSet],
  };
}

function mapStarterPoiCategory(rawCat) {
  const c = String(rawCat || '').trim().toLowerCase();
  const valid = new Set(['heritage', 'nature', 'spiritual', 'religious', 'wildlife', 'viewpoint', 'garden', 'adventure', 'food', 'stay', 'culture', 'shopping', 'park', 'museum', 'beach', 'attraction']);
  if (valid.has(c)) return c;
  if (c === 'temple' || c === 'monastery' || c === 'ghat') return 'spiritual';
  if (c === 'fort' || c === 'palace' || c === 'monument') return 'heritage';
  if (c === 'lake' || c === 'waterfall' || c === 'hill') return 'nature';
  return 'attraction';
}

function rowsToObjects(csvPath) {
  if (!fs.existsSync(csvPath)) return [];
  const rows = splitCsvRecords(fs.readFileSync(csvPath, 'utf8'));
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = String(r[i] ?? '').trim();
    });
    return obj;
  });
}

function buildStarterPackCleaned() {
  const dir = path.join(RAW_DIR, 'starter_pack');
  if (!fs.existsSync(dir)) return null;

  const destDedup = new Map();
  let invalidDest = 0;
  for (const r of rowsToObjects(path.join(dir, 'destinations.csv'))) {
    const externalId = r.destination_id;
    const city = r.city;
    const lat = Number(r.latitude);
    const lng = Number(r.longitude);
    if (!externalId || !city || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < 6 || lat > 38 || lng < 67 || lng > 98) {
      invalidDest += 1;
      continue;
    }
    const slug = city.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const tags = parsePipeTags(r.interest_tags);
    const mapped = mapStarterDestTypesAndScenery(r.destination_type, tags);
    const budgetTier = mapStarterBudgetTier(r.indicative_budget_band);
    const key = externalId;
    if (!destDedup.has(key)) {
      destDedup.set(key, {
        externalDestinationId: externalId,
        slug,
        name: city,
        normalizedName: city.toLowerCase(),
        state: r.state_or_region || 'India',
        country: r.country || 'India',
        destinationType: r.destination_type || 'city',
        destinationTypes: mapped.destinationTypes,
        experiences: mapped.experiences,
        sceneries: mapped.sceneries,
        bestSeasons: mapSeasonRangeToTokens(r.recommended_season),
        recommendedSeasonText: r.recommended_season || 'All year',
        budgetTier,
        lat: Number(lat.toFixed(4)),
        lng: Number(lng.toFixed(4)),
        description: r.description || '',
        dataSource: r.data_source || 'starter_curated',
        verificationStatus: 'starter_approximate',
      });
    }
  }

  const poiDedup = new Map();
  let invalidPoi = 0;
  let dupPoi = 0;
  for (const r of rowsToObjects(path.join(dir, 'attractions.csv'))) {
    const poiId = r.poi_id;
    const name = r.attraction_name;
    const city = r.city;
    const lat = Number(r.latitude);
    const lng = Number(r.longitude);
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && lat >= 6 && lat <= 38 && lng >= 67 && lng <= 98;
    if (!poiId || !name || !city || !hasCoords) {
      invalidPoi += 1;
      continue;
    }
    const nameCityKey = `${city.toLowerCase()}::${name.toLowerCase()}`;
    if (poiDedup.has(nameCityKey)) {
      dupPoi += 1;
      continue;
    }
    poiDedup.set(nameCityKey, {
      poiKey: `starter:${poiId}`,
      externalId: poiId,
      source: 'starter_curated',
      license: 'Starter Curated Travel Pack (Indicative)',
      attribution: `Starter pack entry (${r.poi_id}) — approximate coordinates; verify before display`,
      name,
      normalizedName: name.toLowerCase(),
      destinationName: city,
      normalizedDestination: city.toLowerCase(),
      country: r.country || 'India',
      category: mapStarterPoiCategory(r.category),
      subtype: String(r.category || '').toLowerCase(),
      vibeTags: [mapStarterPoiCategory(r.category)],
      lat: Number(lat.toFixed(4)),
      lng: Number(lng.toFixed(4)),
      coordsVerified: false,
      description: r.description || '',
      verificationStatus: r.verification_status === 'verify_before_display' ? 'verify_before_display' : 'verify_before_display',
    });
  }

  const activityDedup = new Map();
  for (const r of rowsToObjects(path.join(dir, 'activities.csv'))) {
    if (!r.activity_id || !r.activity_name) continue;
    const rawBand = String(r.indicative_cost_band || 'low').trim().toLowerCase();
    const costBand = ['low', 'medium', 'high'].includes(rawBand)
      ? rawBand
      : (rawBand.includes('high') ? 'high' : (rawBand.includes('medium') ? 'medium' : 'low'));
    activityDedup.set(r.activity_id, {
      activityId: r.activity_id,
      activityType: String(r.activity_type || 'general').toLowerCase(),
      activityName: r.activity_name,
      interestTags: parsePipeTags(r.interest_tags),
      indicativeCostBand: costBand,
      typicalDuration: r.typical_duration || '',
      seasonality: r.seasonality || 'All year',
      safetyNote: r.safety_note || '',
      dataSource: 'starter_curated',
      verificationStatus: 'indicative_category',
    });
  }

  const templateDedup = new Map();
  for (const r of rowsToObjects(path.join(dir, 'itinerary_templates.csv'))) {
    if (!r.template_id || !r.destination_city || !r.day_plan_template) continue;
    const daysNum = Number(r.suggested_days);
    templateDedup.set(r.template_id, {
      templateId: r.template_id,
      destinationCity: r.destination_city,
      normalizedCity: r.destination_city.toLowerCase(),
      suggestedDays: Number.isFinite(daysNum) && daysNum >= 1 ? Math.min(30, daysNum) : 3,
      interestTags: parsePipeTags(r.interest_tags),
      dayPlanTemplate: r.day_plan_template,
      validationNote: r.validation_note || 'Sample template only; verify local timings, weather, and openings dynamically.',
      isConfirmedSchedule: false,
      dataSource: 'starter_curated',
      verificationStatus: 'illustrative_template',
    });
  }

  const prefDedup = new Map();
  for (const r of rowsToObjects(path.join(dir, 'travel_preferences.csv'))) {
    if (!r.preference_id || !r.preference_value || !r.preference_group) continue;
    const weightNum = Number(r.recommendation_weight);
    prefDedup.set(r.preference_id, {
      signalKey: `starter:${r.preference_id}`,
      sourceId: 'starter_preferences',
      dimension: `starter_${String(r.preference_group).toLowerCase()}`,
      optionCode: r.preference_id,
      optionLabel: String(r.preference_value).toLowerCase(),
      sampleCount: 1,
      categoryWeights: { weight: Number.isFinite(weightNum) ? weightNum : 1.0 },
      topMatchedIndiaDestinations: [],
      metadata: {
        preferenceGroup: String(r.preference_group).toLowerCase(),
        recommendationWeight: Number.isFinite(weightNum) ? weightNum : 1.0,
        recommendationHint: r.recommendation_hint || '',
        syntheticTaxonomy: true,
      },
    });
  }

  return {
    audit: {
      destinations: destDedup.size,
      invalidDestinationsSkipped: invalidDest,
      attractions: poiDedup.size,
      invalidAttractionsSkipped: invalidPoi,
      duplicateAttractionsSkipped: dupPoi,
      activities: activityDedup.size,
      itineraryTemplates: templateDedup.size,
      preferenceRules: prefDedup.size,
    },
    destinations: [...destDedup.values()],
    attractions: [...poiDedup.values()],
    activities: [...activityDedup.values()],
    itineraryTemplates: [...templateDedup.values()],
    preferences: [...prefDedup.values()],
  };
}

function buildAllProcessed() {
  ensureOutDir();
  const stravl = buildStravlDistillation();
  if (stravl) fs.writeFileSync(path.join(OUT_DIR, 'stravl_model.json'), JSON.stringify(stravl, null, 2));

  const wanderlust = buildWanderlustCleaned();
  if (wanderlust) fs.writeFileSync(path.join(OUT_DIR, 'wanderlust_india_cleaned.json'), JSON.stringify(wanderlust, null, 2));

  const geonames = buildGeoNamesTopIndia();
  if (geonames) fs.writeFileSync(path.join(OUT_DIR, 'geonames_top_india.json'), JSON.stringify(geonames, null, 2));

  const tourismStats = buildIndiaTourismStats2026();
  if (tourismStats) fs.writeFileSync(path.join(OUT_DIR, 'india_tourism_stats_2026.json'), JSON.stringify(tourismStats, null, 2));

  const starterPack = buildStarterPackCleaned();
  if (starterPack) fs.writeFileSync(path.join(OUT_DIR, 'starter_pack_cleaned.json'), JSON.stringify(starterPack, null, 2));

  const sourcesMeta = [
    {
      sourceId: 'stravl',
      name: 'Stravl Travel Preference Dataset',
      url: 'https://github.com/Stravl/Stravl-Data',
      license: 'Permissive Academic & Commercial Open Data (Stravl-Data README)',
      licenseUrl: 'https://github.com/Stravl/Stravl-Data/blob/main/README.md',
      attributionText: 'Traveler preference affinity derived from Stravl-Data (80,301 travelers)',
      verificationPolicy: 'empirical_preference',
      usageNotes: 'Used empirically to calibrate budget, season, scenery, activity, safety, and experience matching weights.',
      recordCount: stravl?.summary?.rowsAnalyzed || 0,
    },
    {
      sourceId: 'wanderlust',
      name: 'Wanderlust AI Travel Dataset (India subset quarantined)',
      url: 'https://huggingface.co/datasets/Omerinbar/wanderlust-ai-dataset',
      license: 'MIT License',
      licenseUrl: 'https://huggingface.co/datasets/Omerinbar/wanderlust-ai-dataset',
      attributionText: 'Wanderlust AI Dataset (MIT) — synthetic experimental data (requires verification)',
      verificationPolicy: 'unverified_synthetic',
      usageNotes: 'Strictly separated from factual ground truth; POIs have no coordinates in source CSV and are quarantined as unverified_synthetic.',
      recordCount: (wanderlust?.audit?.uniqueIndiaCities || 0) + (wanderlust?.audit?.indiaPoisUnique || 0),
      rejectedCount: wanderlust?.audit?.indiaPoiDuplicatesSkipped || 0,
    },
    {
      sourceId: 'geonames_india',
      name: 'GeoNames India Geographical Database (IN.zip)',
      url: 'https://download.geonames.org/export/dump/IN.zip',
      license: 'Creative Commons Attribution 4.0 (CC BY 4.0)',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      attributionText: 'Geographical names & coordinates © GeoNames (CC BY 4.0)',
      verificationPolicy: 'verified_factual',
      usageNotes: 'Validated Indian cities, towns, states, alternate names, and natural/heritage coordinates for location autocomplete and routing.',
      recordCount: geonames?.locations?.length || 0,
      rejectedCount: geonames?.audit?.invalidOrOutOfIndiaBounds || 0,
    },
    {
      sourceId: 'india_tourism_stats',
      name: 'Ministry of Tourism, Government of India — India Tourism Statistics 2026',
      url: 'https://data.tourism.gov.in/tourismdata',
      license: 'Government Open Data License - India (NDSAP)',
      licenseUrl: 'https://data.gov.in/sites/default/files/Gazette_Notification_OGDL.pdf',
      attributionText: 'Statistics © Ministry of Tourism, Government of India (India Tourism Statistics 2026)',
      verificationPolicy: 'statistical_aggregate',
      usageNotes: 'Official annual state/UT DTV & FTV figures (2024–2025) and ASI monument visitor figures (2025–2026); never represented as live counts or ratings.',
      recordCount: tourismStats?.stats?.length || 0,
    },
    {
      sourceId: 'osm_overpass',
      name: 'OpenStreetMap India / Overpass API (ODbL)',
      url: 'https://download.geofabrik.de/asia/india/index.html',
      license: 'Open Database License (ODbL 1.0)',
      licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
      attributionText: 'Map & POI data © OpenStreetMap contributors (ODbL)',
      verificationPolicy: 'verified_factual',
      usageNotes: 'Live regional Overpass queries cached with TTL instead of bundling 1.6 GB Geofabrik india-latest.osm.pbf in repo.',
    },
    {
      sourceId: 'wikidata',
      name: 'Wikidata SPARQL Endpoint',
      url: 'https://query.wikidata.org/',
      license: 'Creative Commons CC0 1.0 Public Domain',
      licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      attributionText: 'Attraction structured facts © Wikidata contributors (CC0)',
      verificationPolicy: 'verified_factual',
      usageNotes: 'Geo-bounded SPARQL attraction enrichment with QID, image, coordinates, and Wikipedia URL.',
    },
    {
      sourceId: 'opentripmap',
      name: 'OpenTripMap Places API',
      url: 'https://dev.opentripmap.org/product',
      license: 'Open Database License (ODbL 1.0)',
      licenseUrl: 'https://dev.opentripmap.org/product',
      attributionText: 'POI details © OpenTripMap (ODbL) when API key configured',
      verificationPolicy: 'verified_factual',
      usageNotes: 'Optional API requiring OPENTRIPMAP_API_KEY (free tier up to 5,000 req/day); activates XID attraction details & photos.',
    },
    {
      sourceId: 'open_meteo',
      name: 'Open-Meteo Weather Forecast API',
      url: 'https://open-meteo.com/en/terms',
      license: 'CC BY 4.0 Non-Commercial (Free Tier) / Commercial API License',
      licenseUrl: 'https://open-meteo.com/en/terms',
      attributionText: 'Weather forecast by Open-Meteo (CC BY 4.0 — non-commercial free tier)',
      verificationPolicy: 'verified_factual',
      usageNotes: 'Free tier restricted to non-commercial deployments; set OPEN_METEO_API_KEY / commercial endpoint for commercial production.',
    },
    {
      sourceId: 'starter_curated',
      name: 'Travel App Starter Datasets (Destinations, Attractions, Activities & Templates)',
      url: 'local://travel_app_starter_datasets.zip',
      license: 'Starter Curated Travel Pack (Indicative — verify before display)',
      licenseUrl: '',
      attributionText: 'Starter Curated Dataset — indicative destinations, verify-before-display POIs, activity categories & illustrative itinerary templates',
      verificationPolicy: 'curated_starter',
      usageNotes: 'Coordinates are approximate (~3-4 decimals). POIs carry verify_before_display until live OpenStreetMap/Wikidata enrichment; itinerary templates are structural examples only (isConfirmedSchedule=false).',
      recordCount: (starterPack?.audit?.destinations || 0) + (starterPack?.audit?.attractions || 0) + (starterPack?.audit?.activities || 0) + (starterPack?.audit?.itineraryTemplates || 0),
      rejectedCount: (starterPack?.audit?.invalidDestinationsSkipped || 0) + (starterPack?.audit?.invalidAttractionsSkipped || 0) + (starterPack?.audit?.duplicateAttractionsSkipped || 0),
    },
    {
      sourceId: 'starter_preferences',
      name: 'Starter Travel Preference Taxonomy & Weights',
      url: 'local://travel_app_starter_datasets.zip/travel_preferences.csv',
      license: 'Starter Synthetic Taxonomy',
      licenseUrl: '',
      attributionText: 'Starter synthetic traveller-type & seasonal weighting rules (supplementary to Stravl empirical data)',
      verificationPolicy: 'synthetic_taxonomy',
      usageNotes: 'Synthetic starter preference weight table used for travellerType (family/solo/couple/friends) and seasonal scoring alongside empirical Stravl weights.',
      recordCount: starterPack?.audit?.preferenceRules || 0,
    },
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'sources_meta.json'), JSON.stringify(sourcesMeta, null, 2));

  return {
    stravl: stravl?.summary,
    wanderlust: wanderlust?.audit,
    geonames: geonames?.audit,
    tourismStats: tourismStats?.audit,
    starterPack: starterPack?.audit,
    sourcesCount: sourcesMeta.length,
  };
}

if (require.main === module) {
  const res = buildAllProcessed();
  console.log('Processed datasets successfully built:', JSON.stringify(res, null, 2));
}

module.exports = { buildAllProcessed };
