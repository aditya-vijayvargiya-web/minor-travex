const SUPPORTED_LANGS = Object.freeze(['en', 'hi', 'mr', 'te', 'ml', 'gu']);

const BCP47_MAP = Object.freeze({
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
  te: 'te-IN',
  ml: 'ml-IN',
  gu: 'gu-IN',
});

const SUPPORTED_SET = new Set(SUPPORTED_LANGS);

function parseShortLang(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.split(/[-_;,\s]/)[0];
}

function isSupportedLanguage(value) {
  return SUPPORTED_SET.has(parseShortLang(value));
}

function getDefaultConfiguredLanguage() {
  const envVal = process.env.DEFAULT_LOCALE || process.env.DEFAULT_LANGUAGE || '';
  const short = parseShortLang(envVal);
  return SUPPORTED_SET.has(short) ? short : 'en';
}

function normalizeLanguage(value, fallback = 'en') {
  const short = parseShortLang(value);
  if (SUPPORTED_SET.has(short)) return short;
  const safeFallback = parseShortLang(fallback);
  return SUPPORTED_SET.has(safeFallback) ? safeFallback : 'en';
}

function getBcp47(lang) {
  return BCP47_MAP[normalizeLanguage(lang)] || 'en-IN';
}

function parseAcceptLanguageHeader(header) {
  if (typeof header !== 'string' || !header.trim()) return '';
  const parts = header.split(',').map((item) => {
    const [tagPart, ...rest] = item.trim().split(';');
    const qPart = rest.find((p) => p.trim().startsWith('q='));
    const q = qPart ? Number.parseFloat(qPart.trim().slice(2)) : 1;
    return {
      lang: parseShortLang(tagPart),
      q: Number.isFinite(q) ? q : 1,
    };
  });
  parts.sort((a, b) => b.q - a.q);
  for (const item of parts) {
    if (SUPPORTED_SET.has(item.lang)) return item.lang;
  }
  return '';
}

function extractExplicitRequestLang(req) {
  if (!req) return '';
  const queryLang = req.query?.lang || req.query?.locale;
  if (isSupportedLanguage(queryLang)) return parseShortLang(queryLang);

  const bodyLang = req.body?.preferredLanguage || req.body?.preferences?.preferredLanguage || req.body?.lang;
  if (isSupportedLanguage(bodyLang)) return parseShortLang(bodyLang);

  const customHeader = typeof req.get === 'function' ? req.get('X-TraveX-Lang') : req.headers?.['x-travex-lang'];
  if (isSupportedLanguage(customHeader)) return parseShortLang(customHeader);

  const acceptHeader = typeof req.get === 'function' ? req.get('Accept-Language') : req.headers?.['accept-language'];
  const accepted = parseAcceptLanguageHeader(acceptHeader);
  if (accepted && accepted !== 'en') return accepted;

  return '';
}

function resolveRequestLang(req) {
  const explicit = extractExplicitRequestLang(req);
  if (explicit) return explicit;
  const userLang = req?.user?.preferences?.preferredLanguage;
  if (isSupportedLanguage(userLang)) return parseShortLang(userLang);
  return getDefaultConfiguredLanguage();
}

function effectiveLang(req) {
  return resolveRequestLang(req);
}

module.exports = {
  SUPPORTED_LANGS,
  BCP47_MAP,
  isSupportedLanguage,
  getDefaultConfiguredLanguage,
  normalizeLanguage,
  getBcp47,
  extractExplicitRequestLang,
  resolveRequestLang,
  effectiveLang,
};
