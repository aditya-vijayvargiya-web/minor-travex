/* Allowed browser origins resolver shared by Express CORS, Socket.IO, and CSRF validation. */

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
    const withProto = /^https?:\/\//i.test(val) ? val : `https://${val}`;
    try {
      const parsed = new URL(withProto);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        out.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin strings
    }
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
  return Array.from(out);
}

function isOriginAllowed(req, origin, env = process.env) {
  if (!origin) return true;
  const selfOrigin = requestSelfOrigin(req);
  if (selfOrigin && origin === selfOrigin) return true;
  return resolveAllowedOrigins(env).includes(origin);
}

module.exports = { firstHeaderValue, requestSelfOrigin, resolveAllowedOrigins, isOriginAllowed };
