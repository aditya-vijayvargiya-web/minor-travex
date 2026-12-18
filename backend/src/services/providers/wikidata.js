/* Geo-bounded Wikidata SPARQL attraction enricher (CC0 1.0 Public Domain).
   Uses non-recursive VALUES class filters inside wikibase:around so queries resolve quickly,
   cached cleanly in MongoDB + Redis/memory without hitting upstream rate limits. */
const { fetchJson } = require('./httpClient');
const { cachedFetch } = require('./cache');
const { haversineKm } = require('./routing');
const { normalizeLanguage } = require('../../utils/locale');

const WIKIDATA_TTL_MS = 24 * 60 * 60 * 1000;

function parseWktPoint(wkt) {
  const m = String(wkt || '').match(/Point\(\s*([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s*\)/i);
  if (!m) return null;
  const lng = Number(m[1]);
  const lat = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
}

const LANDMARK_SUBTYPE = {
  en: 'wikidata landmark',
  hi: 'विकिडेटा दर्शनीय स्थल',
  mr: 'विकिडेटा ऐतिहासिक स्थळ',
  te: 'వికీడేటా పర్యాటక ప్రదేశం',
  ml: 'വിക്കിഡാറ്റ ലാൻഡ്മാർക്ക്',
  gu: 'વિકિડેટા જોવાલાયક સ્થળ',
};

function classifyWikidataDesc(desc = '', label = '') {
  const txt = `${desc} ${label}`.toLowerCase();
  if (/(temple|shrine|mosque|church|gurudwara|monastery|stupa|ghat|pilgrim)/.test(txt)) return 'spiritual';
  if (/(fort|palace|mahal|museum|castle|tomb|archaeological|monument|unesco|memorial)/.test(txt)) return 'heritage';
  if (/(waterfall|lake|beach|peak|mountain|national park|glacier|valley|pass|garden|forest)/.test(txt)) return 'nature';
  return 'attraction';
}

async function fetchWikidataAttractionsNear(lat, lng, { radiusKm = 18, limit = 16, lang = 'en' } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, data: [] };
  }
  const code = normalizeLanguage(lang);
  const langClause = code === 'en' ? 'en' : `${code},en`;
  const key = `wikidata:poi:${code}:${lat.toFixed(2)},${lng.toFixed(2)}:${radiusKm}`;

  return cachedFetch(key, {
    provider: 'wikidata',
    ttlMs: WIKIDATA_TTL_MS,
    fetcher: async () => {
      const sparql = `SELECT DISTINCT ?item ?itemLabel ?itemDescription ?coord ?image ?article WHERE {
  SERVICE wikibase:around {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:center "Point(${Number(lng.toFixed(4))} ${Number(lat.toFixed(4))})"^^geo:wktLiteral .
    bd:serviceParam wikibase:radius "${Math.min(35, Math.max(5, radiusKm))}" .
  }
  VALUES ?cls { wd:Q570116 wd:Q44539 wd:Q23413 wd:Q16560 wd:Q33506 wd:Q4989906 wd:Q34038 wd:Q23397 wd:Q8502 wd:Q839954 wd:Q22698 }
  ?item wdt:P31 ?cls .
  OPTIONAL { ?item wdt:P18 ?image . }
  ${code !== 'en' ? `OPTIONAL { ?localArticle schema:about ?item ; schema:isPartOf <https://${code}.wikipedia.org/> . }\n  ` : ''}OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "${langClause}". }
} LIMIT ${Math.min(25, Math.max(5, limit))}`;

      const res = await fetchJson(
        `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
        {
          timeoutMs: 6500,
          retries: 0,
          headers: { Accept: 'application/sparql-results+json' },
        },
      );
      if (!res.ok || !Array.isArray(res.data?.results?.bindings)) {
        return { ok: false, error: res.error || 'Wikidata query unavailable' };
      }

      const seen = new Set();
      const items = [];
      for (const b of res.data.results.bindings) {
        const qid = String(b.item?.value || '').split('/').pop();
        const label = String(b.itemLabel?.value || '').trim();
        const coords = parseWktPoint(b.coord?.value);
        if (!qid || !label || /^Q\d+$/i.test(label) || !coords) continue;
        const dk = label.toLowerCase();
        if (seen.has(dk)) continue;
        seen.add(dk);
        const desc = String(b.itemDescription?.value || '').trim();
        items.push({
          id: `wd-${qid}`,
          wikidataQid: qid,
          name: label,
          bucket: classifyWikidataDesc(desc, label),
          subtype: desc || LANDMARK_SUBTYPE[code] || LANDMARK_SUBTYPE.en,
          description: desc,
          lat: coords.lat,
          lng: coords.lng,
          distanceKm: Number(haversineKm([lat, lng], [coords.lat, coords.lng]).toFixed(1)),
          imageUrl: b.image?.value || '',
          wikipediaUrl: b.localArticle?.value || b.article?.value || '',
          openingHours: '',
          source: 'wikidata',
          license: 'CC0 1.0',
          verificationStatus: 'verified_factual',
        });
      }
      items.sort((a, b) => a.distanceKm - b.distanceKm);
      return { ok: true, provider: 'wikidata', data: items };
    },
  });
}

module.exports = { fetchWikidataAttractionsNear, parseWktPoint };
