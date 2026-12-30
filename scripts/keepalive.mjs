#!/usr/bin/env node
/* External Keep-Alive Probe for TraveX Render Backend.
   - Sends lightweight HTTP GET probes to /health (or configured KEEPALIVE_URL / RENDER_HEALTH_URL).
   - Handles cold-start timeouts and transient 502/503/504 responses with bounded exponential retries.
   - Never logs query strings, credentials, headers, cookies, or raw error bodies.
   - Supports single-shot execution (--once, default for cron/CI) and continuous watch mode (--watch). */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_RENDER_HEALTH_URL = 'https://minor-travex.onrender.com/health';
export const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;
export const MIN_PRODUCTION_INTERVAL_MS = 60 * 1000;
export const DEFAULT_TIMEOUT_MS = 20 * 1000;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_RETRY_DELAYS_MS = Object.freeze([5000, 10000]);

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);

export function sanitizeUrlForLog(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    const cleanPath = parsed.pathname || '/';
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return '[invalid-url]';
  }
}

export function resolveKeepAliveUrl({ url, env = process.env } = {}) {
  const candidates = [
    url,
    env.KEEPALIVE_URL,
    env.RENDER_HEALTH_URL,
    env.BACKEND_URL,
    DEFAULT_RENDER_HEALTH_URL,
  ];
  const raw = candidates.find((c) => typeof c === 'string' && c.trim().length > 0)?.trim() || DEFAULT_RENDER_HEALTH_URL;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid keep-alive URL: ${sanitizeUrlForLog(raw)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported keep-alive protocol: ${parsed.protocol}`);
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    parsed.pathname = '/health';
  }
  return parsed.toString();
}

export function isRetryableFailure(result) {
  if (!result || result.ok) return false;
  if (result.reason === 'timeout' || result.reason === 'network_error') return true;
  return Number.isInteger(result.status) && RETRYABLE_HTTP_STATUSES.has(result.status);
}

function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Keep-alive sleep aborted'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Keep-alive sleep aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

export async function pingHealthEndpoint(targetUrl, {
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  signal,
  userAgent = 'TraveX-KeepAlive/1.0',
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch API is unavailable in this Node runtime');
  }

  const boundedTimeoutMs = Math.max(500, Math.min(60_000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  const ctrl = new AbortController();
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener?.('abort', onOuterAbort, { once: true });
  const timeoutTimer = setTimeout(() => ctrl.abort(), boundedTimeoutMs);
  timeoutTimer.unref?.();

  const startedAt = Date.now();
  try {
    const res = await fetchImpl(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        'User-Agent': userAgent,
      },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    const durationMs = Date.now() - startedAt;
    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();

    if (res.status !== 200) {
      // Drain body quietly without logging raw upstream payloads.
      await res.arrayBuffer().catch(() => {});
      return {
        ok: false,
        status: res.status,
        durationMs,
        reason: `http_${res.status}`,
      };
    }

    if (contentType.includes('text/html')) {
      await res.arrayBuffer().catch(() => {});
      return {
        ok: false,
        status: res.status,
        durationMs,
        reason: 'unexpected_html_response',
      };
    }

    let bodyStatus = null;
    if (contentType.includes('application/json') || contentType === '') {
      const rawText = await res.text().catch(() => '');
      if (rawText.trim()) {
        try {
          const json = JSON.parse(rawText);
          const data = json && typeof json === 'object' && 'data' in json ? json.data : json;
          bodyStatus = data?.status || (data?.ready === true ? 'ready' : null);
          const healthy = Boolean(
            json?.status === 'ok'
            || json?.success === true
            || data?.status === 'ok'
            || data?.ready === true,
          );
          if (!healthy) {
            return {
              ok: false,
              status: res.status,
              durationMs,
              reason: 'unhealthy_payload',
              bodyStatus,
            };
          }
        } catch {
          if (contentType.includes('application/json')) {
            return {
              ok: false,
              status: res.status,
              durationMs,
              reason: 'invalid_json_response',
            };
          }
        }
      }
    } else {
      await res.arrayBuffer().catch(() => {});
    }

    return {
      ok: true,
      status: res.status,
      durationMs,
      reason: 'ok',
      bodyStatus: bodyStatus || 'ok',
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const isTimeout = err?.name === 'AbortError' || ctrl.signal.aborted;
    return {
      ok: false,
      status: null,
      durationMs,
      reason: signal?.aborted ? 'aborted' : (isTimeout ? 'timeout' : 'network_error'),
    };
  } finally {
    clearTimeout(timeoutTimer);
    signal?.removeEventListener?.('abort', onOuterAbort);
  }
}

export async function runKeepAliveOnce({
  url,
  env = process.env,
  timeoutMs = Number(env.KEEPALIVE_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  maxAttempts = Number(env.KEEPALIVE_MAX_ATTEMPTS) || DEFAULT_MAX_ATTEMPTS,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  fetchImpl = globalThis.fetch,
  signal,
  log = console.log,
  warn = console.warn,
  error = console.error,
} = {}) {
  const targetUrl = resolveKeepAliveUrl({ url, env });
  const safeTarget = sanitizeUrlForLog(targetUrl);
  const attemptsLimit = Math.max(1, Math.min(6, Math.round(Number(maxAttempts) || DEFAULT_MAX_ATTEMPTS)));
  const delays = Array.isArray(retryDelaysMs) && retryDelaysMs.length ? retryDelaysMs : DEFAULT_RETRY_DELAYS_MS;

  let lastResult = null;
  for (let attempt = 1; attempt <= attemptsLimit; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- sequential keep-alive probe with controlled retry backoff
    const res = await pingHealthEndpoint(targetUrl, { timeoutMs, fetchImpl, signal });
    lastResult = res;

    if (res.ok) {
      log(`[keepalive] OK status=${res.status} durationMs=${res.durationMs} attempt=${attempt} target=${safeTarget}`);
      return { ...res, attempts: attempt, target: safeTarget };
    }

    const canRetry = attempt < attemptsLimit && !signal?.aborted && isRetryableFailure(res);
    if (!canRetry) break;

    const delayMs = Math.max(0, Number(delays[Math.min(attempt - 1, delays.length - 1)]) || 0);
    warn(`[keepalive] WARN attempt=${attempt}/${attemptsLimit} failed reason=${res.reason} durationMs=${res.durationMs} target=${safeTarget}; retrying in ${delayMs}ms`);
    // eslint-disable-next-line no-await-in-loop -- controlled delay before retry
    await sleep(delayMs, signal);
  }

  error(`[keepalive] ERROR unreachable after ${attemptsLimit} attempts reason=${lastResult?.reason || 'unknown'} status=${lastResult?.status ?? 'none'} target=${safeTarget}`);
  return {
    ...(lastResult || { ok: false, status: null, durationMs: 0, reason: 'unknown' }),
    attempts: attemptsLimit,
    target: safeTarget,
  };
}

export function runKeepAliveWatch({
  url,
  env = process.env,
  intervalMs = Number(env.KEEPALIVE_INTERVAL_MS) || DEFAULT_INTERVAL_MS,
  allowFastIntervalForTests = false,
  ...rest
} = {}) {
  const minInterval = allowFastIntervalForTests ? 10 : MIN_PRODUCTION_INTERVAL_MS;
  const effectiveIntervalMs = Math.max(minInterval, Math.round(Number(intervalMs) || DEFAULT_INTERVAL_MS));
  const ctrl = new AbortController();
  let timer = null;
  let stopped = false;

  const scheduleNext = () => {
    if (stopped || ctrl.signal.aborted) return;
    timer = setTimeout(tick, effectiveIntervalMs);
  };

  const tick = async () => {
    if (stopped || ctrl.signal.aborted) return;
    try {
      await runKeepAliveOnce({ url, env, signal: ctrl.signal, ...rest });
    } catch {
      // Errors are logged inside runKeepAliveOnce; keep scheduler loop resilient.
    } finally {
      scheduleNext();
    }
  };

  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    ctrl.abort();
  };

  const initialRun = tick();
  return { stop, initialRun, intervalMs: effectiveIntervalMs };
}

function parseCliArgs(argv) {
  const opts = { watch: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--watch') opts.watch = true;
    else if (arg === '--once') opts.watch = false;
    else if (arg.startsWith('--url=')) opts.url = arg.slice(6);
    else if (arg === '--url' && argv[i + 1]) { opts.url = argv[i + 1]; i += 1; }
    else if (arg.startsWith('--interval-ms=')) opts.intervalMs = Number(arg.slice(14));
    else if (arg === '--interval-ms' && argv[i + 1]) { opts.intervalMs = Number(argv[i + 1]); i += 1; }
    else if (arg.startsWith('--timeout-ms=')) opts.timeoutMs = Number(arg.slice(13));
    else if (arg === '--timeout-ms' && argv[i + 1]) { opts.timeoutMs = Number(argv[i + 1]); i += 1; }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.watch) {
    const watcher = runKeepAliveWatch(opts);
    const shutdown = () => {
      watcher.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } else {
    runKeepAliveOnce(opts)
      .then((res) => {
        process.exit(res.ok ? 0 : 1);
      })
      .catch((err) => {
        console.error(`[keepalive] FATAL ${err?.message || 'Unexpected error'}`);
        process.exit(1);
      });
  }
}
