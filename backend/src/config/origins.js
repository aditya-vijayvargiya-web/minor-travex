/* Allowed browser origins resolver shared by CORS and CSRF origin/referer validation. */

function firstHeaderValue(req, name) {
  return String(req?.get?.(name) || req?.headers?.[name] || '').split(',')[0].trim();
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

function resolveAllowedOrigins(env = process.env) {
  const out = new Set();
  const addOrigin = (raw) => {
    const val = String(raw || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    if (!val || val === '*') return;
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        out.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin strings
    }
  };

  for (const field of [env.FRONTEND_URL, env.BACKEND_URL, env.RENDER_EXTERNAL_URL, env.CORS_ORIGINS]) {
    if (!field) continue;
    for (const part of String(field).split(',')) addOrigin(part);
  }

  if (env.NODE_ENV !== 'production') {
    addOrigin('http://localhost:5173');
    addOrigin('http://localhost:5050');
  }
  return Array.from(out);
}

module.exports = { firstHeaderValue, requestSelfOrigin, resolveAllowedOrigins };
