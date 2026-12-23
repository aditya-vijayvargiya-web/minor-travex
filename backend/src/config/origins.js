/* Allowed browser origins and public URL resolver shared by Express CORS, Socket.IO, CSRF, and notifications. */

function firstHeaderValue(req, name) {
  return String(req?.get?.(name) || req?.headers?.[name] || '').split(',')[0].trim();
}

function normalizeOrigin(raw) {
  const val = String(raw || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  if (!val || val === '*') return null;
  const withProto = /^https?:\/\//i.test(val) ? val : `https://${val}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // Ignore malformed origin strings
  }
  return null;
}

function requestSelfOrigin(req) {
  const host = firstHeaderValue(req, 'x-forwarded-host') || firstHeaderValue(req, 'host');
  if (!host) return null;
  const proto = firstHeaderValue(req, 'x-forwarded-proto') || req?.protocol || 'http';
  if (proto !== 'http' && proto !== 'https') return null;
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}

const ORIGIN_CACHE = new Map();

function envSignature(env) {
  return [
    env.NODE_ENV || '',
    env.PORT || '',
    env.FRONTEND_URL || '',
    env.BACKEND_URL || '',
    env.RENDER_EXTERNAL_URL || '',
    env.CORS_ORIGINS || '',
    env.VERCEL_URL || '',
    env.VERCEL_BRANCH_URL || '',
    env.VERCEL_PROJECT_PRODUCTION_URL || '',
  ].join('\0');
}

function resolveAllowedOrigins(env = process.env) {
  const sig = envSignature(env);
  const cached = ORIGIN_CACHE.get(sig);
  if (cached) return cached.list;

  const out = new Set();
  const addOrigin = (raw) => {
    const origin = normalizeOrigin(raw);
    if (origin) out.add(origin);
  };

  for (const field of [env.FRONTEND_URL, env.BACKEND_URL, env.RENDER_EXTERNAL_URL, env.CORS_ORIGINS]) {
    if (!field) continue;
    for (const part of String(field).split(',')) {
      const cleaned = part.trim();
      if (/^https?:\/\//i.test(cleaned)) addOrigin(cleaned);
    }
  }

  for (const hostField of [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (hostField) addOrigin(hostField);
  }

  if (env.NODE_ENV !== 'production') {
    const devPorts = new Set(['5173', '4173', '5050']);
    const apiPort = Number(env.PORT);
    if (Number.isInteger(apiPort) && apiPort >= 1 && apiPort <= 65535) devPorts.add(String(apiPort));
    for (const field of [env.FRONTEND_URL, env.BACKEND_URL]) {
      try {
        const u = new URL(String(field || '').trim());
        if (u.port) devPorts.add(u.port);
      } catch { /* ignore */ }
    }
    for (const p of devPorts) {
      addOrigin(`http://localhost:${p}`);
      addOrigin(`http://127.0.0.1:${p}`);
      addOrigin(`http://[::1]:${p}`);
    }
  }
  const list = Array.from(out);
  if (ORIGIN_CACHE.size > 32) ORIGIN_CACHE.clear();
  ORIGIN_CACHE.set(sig, { list, set: out });
  return list;
}

function resolvePublicBaseUrl(req = null, env = process.env) {
  const firstFromField = (field) => {
    if (!field) return null;
    for (const part of String(field).split(',')) {
      const cleaned = part.trim();
      if (/^https?:\/\//i.test(cleaned)) {
        const origin = normalizeOrigin(cleaned);
        if (origin) return origin;
      }
    }
    return null;
  };

  // On Vercel preview deployments, never leak production FRONTEND_URL into links/callbacks.
  if (env.VERCEL_ENV === 'preview') {
    return requestSelfOrigin(req)
      || normalizeOrigin(env.VERCEL_BRANCH_URL)
      || normalizeOrigin(env.VERCEL_URL)
      || '';
  }

  if (env.NODE_ENV === 'production' || env.VERCEL) {
    return requestSelfOrigin(req)
      || firstFromField(env.FRONTEND_URL)
      || normalizeOrigin(env.VERCEL_PROJECT_PRODUCTION_URL)
      || firstFromField(env.RENDER_EXTERNAL_URL)
      || firstFromField(env.BACKEND_URL)
      || normalizeOrigin(env.VERCEL_URL)
      || '';
  }

  return firstFromField(env.FRONTEND_URL)
    || requestSelfOrigin(req)
    || firstFromField(env.BACKEND_URL)
    || 'http://localhost:5173';
}

function isOriginAllowed(req, origin, env = process.env) {
  if (!origin) return true;
  const selfOrigin = requestSelfOrigin(req);
  if (selfOrigin && origin === selfOrigin) return true;
  return resolveAllowedOrigins(env).includes(origin);
}

module.exports = {
  firstHeaderValue,
  normalizeOrigin,
  requestSelfOrigin,
  resolveAllowedOrigins,
  resolvePublicBaseUrl,
  isOriginAllowed,
};
