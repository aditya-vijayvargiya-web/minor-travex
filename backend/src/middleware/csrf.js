/* Production-grade CSRF protection combining strict Origin/Referer validation
   with HMAC-signed double-submit cookies + custom request header verification.
   Supports both same-origin and cross-origin (Vercel + Render SameSite=None) deployments. */
const crypto = require('crypto');
const { cleanEnv } = require('../config/sentinel');
const { firstHeaderValue, requestSelfOrigin, resolveAllowedOrigins } = require('../config/origins');
const { msg } = require('../locales/messages');
const { resolveRequestLang } = require('../utils/locale');

const CSRF_COOKIE_NAME = 'travex_csrf';
const CSRF_HEADER_NAME = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const TOKEN_PATTERN = /^([a-f0-9]{64})\.([a-f0-9]{64})$/;
const EPHEMERAL_FALLBACK = crypto.randomBytes(32).toString('hex');

function getSigningKey() {
  const secret = cleanEnv(process.env.CSRF_SECRET) || cleanEnv(process.env.JWT_SECRET) || EPHEMERAL_FALLBACK;
  return crypto.createHmac('sha256', secret).update('travex:csrf:v1').digest();
}

function signNonce(nonce) {
  return crypto.createHmac('sha256', getSigningKey()).update(nonce).digest('hex');
}

function createCsrfToken() {
  const nonce = crypto.randomBytes(32).toString('hex');
  return `${nonce}.${signNonce(nonce)}`;
}

function verifyCsrfToken(token) {
  if (typeof token !== 'string') return false;
  const match = TOKEN_PATTERN.exec(token.trim());
  if (!match) return false;
  const [, nonce, sigHex] = match;
  const expectedHex = signNonce(nonce);
  try {
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function timingSafeTokenMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

function isCrossSite(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  const hostHeader = firstHeaderValue(req, 'x-forwarded-host') || firstHeaderValue(req, 'host');
  if (!hostHeader) return false;
  try {
    return new URL(origin).host !== hostHeader;
  } catch {
    return false;
  }
}

function baseCookieOpts(req, maxAge = 7 * 24 * 60 * 60 * 1000) {
  const secure = Boolean(req.secure || firstHeaderValue(req, 'x-forwarded-proto') === 'https');
  const crossSite = isCrossSite(req);
  return {
    httpOnly: true,
    secure,
    sameSite: crossSite && secure ? 'none' : 'lax',
    path: '/',
    ...(maxAge !== undefined ? { maxAge } : {}),
  };
}

function ensureCsrfToken(req, res, { rotate = false } = {}) {
  const existing = req.cookies?.[CSRF_COOKIE_NAME];
  const token = (!rotate && verifyCsrfToken(existing)) ? existing : createCsrfToken();
  if (res) {
    if (rotate || token !== existing) {
      res.cookie(CSRF_COOKIE_NAME, token, baseCookieOpts(req));
    }
    res.setHeader('X-CSRF-Token', token);
  }
  return token;
}

function buildTrustedOrigins(req) {
  const trusted = new Set(resolveAllowedOrigins(process.env));
  const selfOrigin = requestSelfOrigin(req);
  if (selfOrigin) trusted.add(selfOrigin);
  return trusted;
}

function parseStrictOrigin(raw) {
  const val = String(raw || '').trim();
  if (!val || val === 'null') return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function rejectCsrf(req, res, code, key) {
  const lang = req?.lang || resolveRequestLang(req);
  return res.status(403).json({ success: false, code, message: msg(lang, key) });
}

function isWebhookPath(req) {
  const p = String(req.path || '');
  return p === '/webhooks' || p.startsWith('/webhooks/');
}

function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (isWebhookPath(req)) return next();

  const trustedOrigins = buildTrustedOrigins(req);
  const rawOrigin = req.headers.origin;
  const rawReferer = req.headers.referer;
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();

  let originChecked = false;
  if (rawOrigin !== undefined) {
    const parsedOrigin = parseStrictOrigin(rawOrigin);
    if (!parsedOrigin || !trustedOrigins.has(parsedOrigin)) {
      return rejectCsrf(req, res, 'CSRF_ORIGIN_DENIED', 'http.csrfOriginDenied');
    }
    originChecked = true;
  } else if (rawReferer !== undefined) {
    const parsedReferer = parseStrictOrigin(rawReferer);
    if (!parsedReferer || !trustedOrigins.has(parsedReferer)) {
      return rejectCsrf(req, res, 'CSRF_REFERER_DENIED', 'http.csrfRefererDenied');
    }
    originChecked = true;
  } else if (secFetchSite === 'cross-site') {
    return rejectCsrf(req, res, 'CSRF_ORIGIN_DENIED', 'http.csrfCrossSiteBlocked');
  }

  const hasAuthCookie = Boolean(req.cookies?.token);
  const hasCsrfCookie = Boolean(req.cookies?.[CSRF_COOKIE_NAME]);
  const authHeader = String(req.headers.authorization || '');
  const hasBearerOnly = !hasAuthCookie && authHeader.startsWith('Bearer ');
  const hasBrowserContext = originChecked || Boolean(secFetchSite) || hasCsrfCookie;

  // Non-browser integrations using Authorization: Bearer or unauthenticated stateless JSON calls
  // without cookies or browser headers proceed cleanly; cookie-authenticated and browser mutations
  // must present a valid signed double-submit CSRF cookie + matching X-CSRF-Token header.
  if (hasBearerOnly) return next();
  if (!hasAuthCookie && !hasBrowserContext) return next();

  const headerToken = String(req.headers[CSRF_HEADER_NAME] || '').trim();
  const cookieToken = String(req.cookies?.[CSRF_COOKIE_NAME] || '').trim();

  if (!headerToken || !cookieToken) {
    return rejectCsrf(req, res, 'CSRF_TOKEN_MISSING', 'http.csrfTokenMissing');
  }
  if (!timingSafeTokenMatch(cookieToken, headerToken) || !verifyCsrfToken(cookieToken)) {
    return rejectCsrf(req, res, 'CSRF_TOKEN_INVALID', 'http.csrfTokenInvalid');
  }

  return next();
}

module.exports = {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  csrfProtection,
  ensureCsrfToken,
  verifyCsrfToken,
  isCrossSite,
  baseCookieOpts,
  resolveAllowedOrigins,
};
