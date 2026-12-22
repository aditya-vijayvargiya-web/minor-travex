import axios from 'axios';
import i18n from '../i18n/index.js';

function isLocalHostname(hostname = '') {
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1)$/i.test(String(hostname || '').trim());
}

export function resolveApiBase() {
  const env = (typeof import.meta !== 'undefined' && import.meta.env) || {};
  const raw = (env.VITE_API_BASE_URL || env.VITE_API_URL || '').trim().replace(/\/+$/, '');
  if (!raw || raw === '/api') return '/api';
  try {
    const parsed = new URL(raw);
    if (typeof window !== 'undefined') {
      const targetIsLocal = isLocalHostname(parsed.hostname);
      const browserIsLocal = isLocalHostname(window.location.hostname);
      // Ignore baked-in localhost API URLs in production builds or when served via Vite dev proxy.
      if (targetIsLocal && (!browserIsLocal || window.location.port === '5173')) {
        return '/api';
      }
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return cleanPath.endsWith('/api') ? `${parsed.origin}${cleanPath}` : `${parsed.origin}${cleanPath}/api`;
  } catch {
    return raw.endsWith('/api') ? raw : `${raw}/api`;
  }
}

export function resolveApiOrigin() {
  const base = resolveApiBase();
  if (base.startsWith('/')) return '';
  try {
    return new URL(base).origin;
  } catch {
    return '';
  }
}

export function resolveAssetUrl(src) {
  if (!src || typeof src !== 'string') return src;
  if (!src.startsWith('/uploads/') && !src.startsWith('/api/')) return src;
  const origin = resolveApiOrigin();
  return origin ? `${origin}${src}` : src;
}

const MUTATING_METHODS = new Set(['post', 'put', 'patch', 'delete']);
const api = axios.create({ baseURL: resolveApiBase(), withCredentials: true, timeout: 90000 });

let csrfToken = '';
let csrfPending = null;

function readHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return String(headers.get(name) || '');
  return String(headers[name] || headers[name.toLowerCase()] || '');
}

function setHeader(headers, name, value) {
  const h = headers || {};
  if (typeof h.set === 'function') {
    h.set(name, value);
    return h;
  }
  h[name] = value;
  return h;
}

export async function ensureCsrfToken(force = false) {
  if (!force && csrfToken) return csrfToken;
  if (!force && csrfPending) return csrfPending;
  csrfPending = (async () => {
    try {
      const data = await api.get('/auth/csrf');
      if (data?.csrfToken) csrfToken = data.csrfToken;
      return csrfToken;
    } finally {
      csrfPending = null;
    }
  })();
  return csrfPending;
}

export function clearCsrfToken() {
  csrfToken = '';
}

api.interceptors.request.use(async (config) => {
  try {
    const stored = typeof window !== 'undefined' ? window.localStorage?.getItem('travex_lang') : '';
    const htmlLang = typeof document !== 'undefined' ? document.documentElement?.lang : '';
    const lang = (stored || htmlLang || 'en').split(/[-_]/)[0].toLowerCase();
    if (['en', 'hi', 'mr', 'te', 'ml', 'gu'].includes(lang)) {
      config.headers = setHeader(config.headers, 'X-TraveX-Lang', lang);
    }
  } catch { /* ignore */ }
  const method = String(config.method || 'get').toLowerCase();
  if (!MUTATING_METHODS.has(method)) return config;
  const token = await ensureCsrfToken();
  if (token) {
    config.headers = setHeader(config.headers, 'X-CSRF-Token', token);
  }
  return config;
});

api.interceptors.response.use(
  (res) => {
    const fresh = readHeader(res.headers, 'x-csrf-token');
    if (fresh) csrfToken = fresh;
    return (res.data && typeof res.data === 'object' && 'data' in res.data ? res.data.data : res.data);
  },
  async (err) => {
    if (axios.isCancel(err) || err.code === 'ERR_CANCELED') {
      return Promise.reject(err);
    }
    const code = err.response?.data?.code;
    const cfg = err.config;
    if (err.response?.status === 403 && typeof code === 'string' && code.startsWith('CSRF_') && cfg && !cfg._csrfRetried) {
      cfg._csrfRetried = true;
      clearCsrfToken();
      const fresh = await ensureCsrfToken(true);
      if (fresh) {
        cfg.headers = setHeader(cfg.headers, 'X-CSRF-Token', fresh);
        return api.request(cfg);
      }
    }
    const method = String(cfg?.method || 'get').toLowerCase();
    if (method === 'get' && err.response?.status === 503 && code === 'DB_UNAVAILABLE' && cfg && !cfg._dbRetried && !cfg.signal?.aborted) {
      cfg._dbRetried = true;
      await new Promise((resolve) => setTimeout(resolve, 750));
      if (!cfg.signal?.aborted) {
        return api.request(cfg);
      }
    }
    const fallbackMsg = err.code === 'ECONNABORTED'
      ? i18n.t('common:states.requestTimeout', { defaultValue: 'The request timed out' })
      : i18n.t('common:states.serverUnreachable', { defaultValue: 'Could not reach the server' });
    const e = new Error(err.response?.data?.message || fallbackMsg);
    e.status = err.response?.status;
    e.code = code || err.response?.data?.details?.code;
    e.details = err.response?.data?.details;
    return Promise.reject(e);
  }
);

export default api;
