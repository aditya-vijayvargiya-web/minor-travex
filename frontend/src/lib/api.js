import axios from 'axios';
import i18n from '../i18n/index.js';

function isLocalHostname(hostname = '') {
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1)$/i.test(String(hostname || '').trim());
}

const buildEnv = (typeof import.meta !== 'undefined' && import.meta.env) || {};

export const CLIENT_VERSION_META = Object.freeze({
  appVersion: String(buildEnv.VITE_APP_VERSION || '1.0.0').trim(),
  apiVersion: String(buildEnv.VITE_API_VERSION || 'v1').trim(),
  deploymentId: String(buildEnv.VITE_DEPLOYMENT_ID || 'local').trim(),
  commitSha: String(buildEnv.VITE_COMMIT_SHA || '').trim(),
});

let realtimeWsEnabled = true;
let versionSyncState = {
  mismatch: false,
  serverApiVersion: CLIENT_VERSION_META.apiVersion,
  serverDeploymentId: CLIENT_VERSION_META.deploymentId,
};
let lastMismatchReportedId = '';

export function isRealtimeWsEnabled() {
  return realtimeWsEnabled;
}

export function getVersionSyncState() {
  return { ...versionSyncState };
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
const RETRYABLE_GATEWAY_STATUSES = new Set([502, 503, 504]);
const COLD_START_RETRY_DELAYS_MS = [600, 1200, 2200, 3500];
const api = axios.create({ baseURL: resolveApiBase(), withCredentials: true, timeout: 90000 });

let csrfToken = '';
let csrfPending = null;
const mutationHooks = new Set();
let pendingSlowCount = 0;
let serverWakingVisible = false;

export function registerMutationHook(fn) {
  if (typeof fn !== 'function') return () => {};
  mutationHooks.add(fn);
  return () => mutationHooks.delete(fn);
}

function emitServerStatus(state) {
  if (typeof window === 'undefined') return;
  if (state === 'waking') {
    if (serverWakingVisible) return;
    serverWakingVisible = true;
    window.dispatchEvent(new CustomEvent('travex:server-status', { detail: { state: 'waking' } }));
  } else if (serverWakingVisible) {
    serverWakingVisible = false;
    window.dispatchEvent(new CustomEvent('travex:server-status', { detail: { state: 'ready' } }));
  }
}

function isCatalogInvalidatingMutation(method, url = '') {
  if (!MUTATING_METHODS.has(method)) return false;
  const clean = String(url || '');
  return /^\/?(?:bookings|operator|admin|saved|auth\/(?:login|register|logout|google))/.test(clean);
}

function clearSlowTimer(config) {
  if (config?._slowWakeTimer) {
    clearTimeout(config._slowWakeTimer);
    config._slowWakeTimer = null;
  }
  if (config?._countedSlow) {
    config._countedSlow = false;
    pendingSlowCount = Math.max(0, pendingSlowCount - 1);
  }
}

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

function inspectServerSyncHeaders(headers) {
  if (!headers) return;
  const wsFlag = readHeader(headers, 'x-realtime-ws').trim();
  if (wsFlag === '0') realtimeWsEnabled = false;
  else if (wsFlag === '1') realtimeWsEnabled = true;

  const serverDeploymentId = readHeader(headers, 'x-deployment-id').trim();
  const serverApiVersion = readHeader(headers, 'x-api-version').trim();
  if (serverApiVersion) versionSyncState.serverApiVersion = serverApiVersion;
  if (serverDeploymentId) versionSyncState.serverDeploymentId = serverDeploymentId;

  const apiMismatch = Boolean(serverApiVersion && serverApiVersion !== CLIENT_VERSION_META.apiVersion);
  const deployMismatch = Boolean(
    serverDeploymentId
    && serverDeploymentId !== 'local'
    && CLIENT_VERSION_META.deploymentId !== 'local'
    && serverDeploymentId !== CLIENT_VERSION_META.deploymentId
  );
  versionSyncState.mismatch = apiMismatch || deployMismatch;

  if (versionSyncState.mismatch && typeof window !== 'undefined' && serverDeploymentId !== lastMismatchReportedId) {
    lastMismatchReportedId = serverDeploymentId || 'mismatch';
    window.dispatchEvent(new CustomEvent('travex:version-mismatch', { detail: { ...versionSyncState } }));
  }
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
  config.headers = setHeader(config.headers, 'X-Api-Version', CLIENT_VERSION_META.apiVersion);
  config.headers = setHeader(config.headers, 'X-Client-Version', CLIENT_VERSION_META.appVersion);
  if (CLIENT_VERSION_META.deploymentId.startsWith('dpl_')) {
    config.headers = setHeader(config.headers, 'x-deployment-id', CLIENT_VERSION_META.deploymentId);
  }
  const method = String(config.method || 'get').toLowerCase();
  if (method === 'get' && typeof window !== 'undefined' && !config._slowWakeTimer && !String(config.url || '').includes('/health')) {
    config._countedSlow = true;
    pendingSlowCount += 1;
    config._slowWakeTimer = setTimeout(() => {
      if (pendingSlowCount > 0) emitServerStatus('waking');
    }, 2200);
  }
  if (!MUTATING_METHODS.has(method)) return config;
  const token = await ensureCsrfToken();
  if (token) {
    config.headers = setHeader(config.headers, 'X-CSRF-Token', token);
  }
  return config;
});

api.interceptors.response.use(
  (res) => {
    clearSlowTimer(res.config);
    emitServerStatus('ready');
    inspectServerSyncHeaders(res.headers);
    const fresh = readHeader(res.headers, 'x-csrf-token');
    if (fresh) csrfToken = fresh;
    const method = String(res.config?.method || 'get').toLowerCase();
    if (isCatalogInvalidatingMutation(method, res.config?.url)) {
      for (const fn of mutationHooks) {
        try { fn(); } catch { /* ignore */ }
      }
    }
    return (res.data && typeof res.data === 'object' && 'data' in res.data ? res.data.data : res.data);
  },
  async (err) => {
    clearSlowTimer(err.config);
    if (axios.isCancel(err) || err.code === 'ERR_CANCELED') {
      return Promise.reject(err);
    }
    if (err.response?.headers) {
      inspectServerSyncHeaders(err.response.headers);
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
    const status = err.response?.status;
    const isDbStarting = status === 503 && code === 'DB_UNAVAILABLE';
    const isTransientGateway = RETRYABLE_GATEWAY_STATUSES.has(status);
    const isTransientNetwork = !err.response && err.code !== 'ECONNABORTED';
    if (method === 'get' && cfg && !cfg.signal?.aborted) {
      const retryCount = Number(cfg._getRetryCount || 0);
      const maxRetries = (isDbStarting || isTransientGateway || isTransientNetwork)
        ? COLD_START_RETRY_DELAYS_MS.length
        : 0;
      if (retryCount < maxRetries) {
        cfg._getRetryCount = retryCount + 1;
        emitServerStatus('waking');
        const delayMs = COLD_START_RETRY_DELAYS_MS[retryCount] || 3000;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (!cfg.signal?.aborted) {
          return api.request(cfg);
        }
      }
    }
    emitServerStatus('ready');
    const fallbackMsg = err.code === 'ECONNABORTED'
      ? i18n.t('common:states.requestTimeout', { defaultValue: 'The request timed out' })
      : i18n.t('common:states.serverUnreachable', { defaultValue: 'Could not reach the server' });
    const e = new Error(err.response?.data?.message || fallbackMsg);
    e.status = status;
    e.code = code || err.response?.data?.details?.code;
    e.details = err.response?.data?.details;
    return Promise.reject(e);
  }
);

export default api;
