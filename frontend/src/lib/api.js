import axios from 'axios';
import i18n from '../i18n/index.js';
import {
  attachBrowserLifecycleListeners,
  checkInitialBackendHealth,
  dismissServerWakeError,
  ensureBackendReady,
  getServerWakeState,
  isHealthCheckStarted,
  isHealthStale,
  isServerWaking,
  isWakeInProgress,
  notifyBackendHealthy,
  retryBackendConnection,
  setHealthProbe,
  subscribeServerWake,
  waitForActiveWake,
  __resetServerWakeForTests,
} from './serverWakeup.js';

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
const RETRYABLE_GATEWAY_STATUSES = new Set([502, 504, 520, 521, 522, 523, 524]);
const MAX_GET_WAKE_RETRIES = 2;
const DB_OPTIONAL_API_PATH_RE = /^\/(?:health(?:\/ready)?|version|auth\/(?:csrf|capabilities)|locations\/config|discover\/(?:status|assistant\/status)|planner\/providers)(?:[/?]|$)/i;
const api = axios.create({ baseURL: resolveApiBase(), withCredentials: true, timeout: 90000 });

let csrfToken = '';
let csrfPending = null;
const mutationHooks = new Set();

export {
  attachBrowserLifecycleListeners,
  checkInitialBackendHealth,
  dismissServerWakeError,
  getServerWakeState,
  isServerWaking,
  retryBackendConnection,
  subscribeServerWake,
};

export function registerMutationHook(fn) {
  if (typeof fn !== 'function') return () => {};
  mutationHooks.add(fn);
  return () => mutationHooks.delete(fn);
}

export function __resetServerWakeStateForTests() {
  __resetServerWakeForTests();
}

function normalizeApiPath(rawUrl = '') {
  let s = String(rawUrl || '').trim();
  if (/^https?:\/\//i.test(s)) {
    try { s = new URL(s).pathname; } catch { /* ignore */ }
  }
  s = s.split('?')[0];
  if (!s.startsWith('/')) s = `/${s}`;
  if (s === '/api') return '/';
  if (s.startsWith('/api/')) return s.slice(4);
  return s;
}

function isCatalogInvalidatingMutation(method, url = '') {
  if (!MUTATING_METHODS.has(method)) return false;
  const clean = String(url || '');
  return /^\/?(?:bookings|operator|admin|saved|auth\/(?:login|register|logout|google))/.test(clean);
}

function isLocalProxyGatewayError(err) {
  if (err?.response?.status !== 500) return false;
  if (typeof window === 'undefined' || !isLocalHostname(window.location.hostname)) return false;
  const body = err.response?.data;
  return body == null || typeof body !== 'object';
}

function isWakeRetryableError(err) {
  const status = err?.response?.status;
  const code = err?.response?.data?.code;
  if (status === 503) {
    if (code === 'DB_UNAVAILABLE') return true;
    const body = err?.response?.data;
    return !code && (body == null || typeof body !== 'object');
  }
  if (RETRYABLE_GATEWAY_STATUSES.has(status)) return true;
  if (isLocalProxyGatewayError(err)) return true;
  return !err?.response && err?.code !== 'ECONNABORTED';
}

setHealthProbe(({ signal, timeout }) => api.get('/health', {
  signal,
  timeout,
  _isHealthProbe: true,
}));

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

function makeBackendUnavailableError() {
  const e = new Error(i18n.t('common:states.serverUnreachable', { defaultValue: 'Could not reach the server' }));
  e.status = 503;
  e.code = 'SERVER_UNAVAILABLE';
  e._fromWakeGate = true;
  return e;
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
  if (!config._isHealthProbe && !config._getRetryCount) {
    const reqPath = normalizeApiPath(config.url);
    if (!DB_OPTIONAL_API_PATH_RE.test(reqPath)) {
      if (isWakeInProgress()) {
        const ok = await waitForActiveWake(config.signal);
        if (!ok) {
          config._skipWakeRetry = true;
          throw makeBackendUnavailableError();
        }
      } else if (
        MUTATING_METHODS.has(method)
        && isHealthCheckStarted()
        && isHealthStale()
        && getServerWakeState().phase !== 'error'
      ) {
        const ok = await ensureBackendReady({
          immediateProbe: true,
          reason: 'connecting',
          persistent: true,
          signal: config.signal,
        });
        if (!ok) {
          config._skipWakeRetry = true;
          throw makeBackendUnavailableError();
        }
      }
    }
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
    const payload = res.data && typeof res.data === 'object' && 'data' in res.data ? res.data.data : res.data;
    if (!res.config?._isHealthProbe && !DB_OPTIONAL_API_PATH_RE.test(normalizeApiPath(res.config?.url))) {
      notifyBackendHealthy();
    }
    inspectServerSyncHeaders(res.headers);
    const fresh = readHeader(res.headers, 'x-csrf-token');
    if (fresh) csrfToken = fresh;
    const method = String(res.config?.method || 'get').toLowerCase();
    if (isCatalogInvalidatingMutation(method, res.config?.url)) {
      for (const fn of mutationHooks) {
        try { fn(); } catch { /* ignore */ }
      }
    }
    return payload;
  },
  async (err) => {
    const cfg = err?.config;
    if (axios.isCancel(err) || err?.code === 'ERR_CANCELED') {
      return Promise.reject(err);
    }
    if (err?._fromWakeGate) {
      return Promise.reject(err);
    }
    if (err?.response?.headers) {
      inspectServerSyncHeaders(err.response.headers);
    }
    const code = err?.response?.data?.code;
    const status = err?.response?.status;
    if (cfg?._isHealthProbe) {
      const probeErr = new Error(err?.response?.data?.message || err?.message || 'Health probe failed');
      probeErr.status = status;
      probeErr.code = code || err?.code;
      return Promise.reject(probeErr);
    }
    if (status === 403 && typeof code === 'string' && code.startsWith('CSRF_') && cfg && !cfg._csrfRetried) {
      cfg._csrfRetried = true;
      clearCsrfToken();
      const fresh = await ensureCsrfToken(true);
      if (fresh) {
        cfg.headers = setHeader(cfg.headers, 'X-CSRF-Token', fresh);
        return api.request(cfg);
      }
    }
    const method = String(cfg?.method || 'get').toLowerCase();
    if (method === 'get' && cfg && !cfg.signal?.aborted && !cfg._skipWakeRetry && isWakeRetryableError(err)) {
      const retryCount = Number(cfg._getRetryCount || 0);
      if (retryCount < MAX_GET_WAKE_RETRIES) {
        cfg._getRetryCount = retryCount + 1;
        const ready = await ensureBackendReady({
          reason: status === 503 ? 'db_starting' : 'sleeping',
          signal: cfg.signal,
          forceProbe: true,
        });
        if (ready && !cfg.signal?.aborted) {
          return api.request(cfg);
        }
        cfg._skipWakeRetry = true;
      }
    }
    if (status && status < 500 && !DB_OPTIONAL_API_PATH_RE.test(normalizeApiPath(cfg?.url))) {
      notifyBackendHealthy();
    }
    const fallbackMsg = err?.code === 'ECONNABORTED'
      ? i18n.t('common:states.requestTimeout', { defaultValue: 'The request timed out' })
      : i18n.t('common:states.serverUnreachable', { defaultValue: 'Could not reach the server' });
    const e = new Error(err?.response?.data?.message || fallbackMsg);
    e.status = status;
    e.code = code || err?.response?.data?.details?.code;
    e.details = err?.response?.data?.details;
    return Promise.reject(e);
  }
);

export default api;
