/* Centralized backend availability, Render cold-start wake-up, and health-check backoff controller.
   - Deduplicates concurrent /api/health checks across mounted components and failing requests.
   - Uses exponential backoff and per-probe timeouts so cold Render containers wake cleanly.
   - Tracks clear UI lifecycle states: 'idle' | 'connecting' | 'waking' | 'ready' | 'error'. */

export const HEALTH_PROBE_TIMEOUT_MS = 8000;
export const CONNECTING_REVEAL_DELAY_MS = 1200;
export const READY_BANNER_LINGER_MS = 1400;
export const FRESH_HEALTH_WINDOW_MS = 15_000;
export const STALE_HEALTH_RECHECK_MS = 10 * 60 * 1000;
export const HEALTH_RETRY_DELAYS_MS = [600, 1200, 2000, 3500, 5500, 8000, 10000, 10000, 10000];

const IDLE_STATE = Object.freeze({
  phase: 'idle',
  visible: false,
  attempt: 0,
  maxAttempts: HEALTH_RETRY_DELAYS_MS.length + 1,
  reason: '',
  errorMessage: '',
});

let state = IDLE_STATE;
const listeners = new Set();
const activeWaiters = new Set();

let healthProbeFn = null;
let retrySchedule = HEALTH_RETRY_DELAYS_MS;
let activeWakePromise = null;
let activeWakeAbortCtrl = null;
let persistentWake = false;
let bootProbeStarted = false;
let lastHealthOkAt = 0;
let connectingRevealTimer = null;
let readyLingerTimer = null;

function makeCanceledError() {
  const err = new Error('canceled');
  err.name = 'CanceledError';
  err.code = 'ERR_CANCELED';
  return err;
}

function clearTimers() {
  if (connectingRevealTimer) {
    clearTimeout(connectingRevealTimer);
    connectingRevealTimer = null;
  }
  if (readyLingerTimer) {
    clearTimeout(readyLingerTimer);
    readyLingerTimer = null;
  }
}

function emitWindowEvent(name, detail) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    // Ignore restricted environments without CustomEvent
  }
}

function setState(next) {
  const resolved = Object.freeze({ ...IDLE_STATE, ...next });
  if (
    resolved.phase === state.phase
    && resolved.visible === state.visible
    && resolved.attempt === state.attempt
    && resolved.maxAttempts === state.maxAttempts
    && resolved.reason === state.reason
    && resolved.errorMessage === state.errorMessage
  ) {
    return;
  }
  const statusChanged = resolved.phase !== state.phase || resolved.visible !== state.visible;
  state = resolved;
  for (const fn of listeners) {
    try { fn(state); } catch { /* ignore listener errors */ }
  }
  if (statusChanged) {
    emitWindowEvent('travex:server-status', {
      state: state.phase,
      visible: state.visible,
      attempt: state.attempt,
      maxAttempts: state.maxAttempts,
      reason: state.reason,
    });
  }
}

function sleepAbortable(ms, signal) {
  if (signal?.aborted) return Promise.reject(makeCanceledError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeCanceledError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

function logHealthProbeFailure({ attempt, reason, status } = {}) {
  if (typeof console === 'undefined' || typeof console.warn !== 'function') return;
  console.warn('[travex:health] Health check failed', {
    attempt,
    reason,
    ...(Number.isFinite(status) ? { status } : {}),
  });
}

function isHealthPayloadReady(payload) {
  if (!payload || typeof payload !== 'object') return true;
  if (payload.ready === false) return false;
  if (['starting', 'connecting', 'reconnecting', 'error'].includes(payload.status)) return false;
  if (['starting', 'connecting', 'reconnecting', 'error'].includes(payload.state)) return false;
  return true;
}

async function runHealthProbe(outerSignal, attempt = 1) {
  if (!healthProbeFn) return { ok: true };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    logHealthProbeFailure({ attempt, reason: 'offline' });
    return { ok: false, reason: 'offline' };
  }
  const probeCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timeoutId = null;
  const onOuterAbort = () => probeCtrl?.abort();
  outerSignal?.addEventListener?.('abort', onOuterAbort, { once: true });
  if (probeCtrl) {
    timeoutId = setTimeout(() => probeCtrl.abort(), HEALTH_PROBE_TIMEOUT_MS);
  }
  try {
    const data = await healthProbeFn({
      signal: probeCtrl?.signal,
      timeout: HEALTH_PROBE_TIMEOUT_MS,
    });
    if (typeof data === 'string') {
      logHealthProbeFailure({ attempt, reason: 'unexpected_response' });
      return { ok: false, reason: 'sleeping' };
    }
    if (isHealthPayloadReady(data)) {
      return { ok: true };
    }
    logHealthProbeFailure({ attempt, reason: 'db_starting', status: 503 });
    return { ok: false, reason: 'db_starting' };
  } catch (err) {
    if (outerSignal?.aborted) throw makeCanceledError();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      logHealthProbeFailure({ attempt, reason: 'offline' });
      return { ok: false, reason: 'offline' };
    }
    if (err?.status === 503 || err?.code === 'DB_UNAVAILABLE') {
      logHealthProbeFailure({ attempt, reason: 'db_starting', status: 503 });
      return { ok: false, reason: 'db_starting' };
    }
    logHealthProbeFailure({ attempt, reason: 'sleeping', status: err?.status });
    return { ok: false, reason: 'sleeping' };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    outerSignal?.removeEventListener?.('abort', onOuterAbort);
  }
}

function finishHealthy({ showReadyBrief = false, emitRecovered = false } = {}) {
  clearTimers();
  lastHealthOkAt = Date.now();
  if (showReadyBrief && state.visible) {
    setState({
      phase: 'ready',
      visible: true,
      attempt: 0,
      reason: '',
      errorMessage: '',
    });
    readyLingerTimer = setTimeout(() => {
      readyLingerTimer = null;
      if (state.phase === 'ready') setState(IDLE_STATE);
    }, READY_BANNER_LINGER_MS);
    readyLingerTimer?.unref?.();
  } else {
    setState(IDLE_STATE);
  }
  if (emitRecovered) {
    emitWindowEvent('travex:server-recovered', { at: lastHealthOkAt });
  }
}

async function executeWakeLoop({ immediateProbe, initialReason, revealImmediately }) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  activeWakeAbortCtrl = ctrl;
  const signal = ctrl?.signal;
  const schedule = retrySchedule;
  const maxAttempts = schedule.length + 1;
  let lastReason = initialReason || 'sleeping';
  let sawWakeFailure = !immediateProbe;

  clearTimers();

  try {
    if (immediateProbe) {
      setState({
        phase: 'connecting',
        visible: Boolean(revealImmediately),
        attempt: 1,
        maxAttempts,
        reason: 'connecting',
        errorMessage: '',
      });
      if (!revealImmediately) {
        connectingRevealTimer = setTimeout(() => {
          connectingRevealTimer = null;
          if (state.phase === 'connecting' && !signal?.aborted) {
            setState({ ...state, visible: true });
          }
        }, CONNECTING_REVEAL_DELAY_MS);
      }

      const first = await runHealthProbe(signal, 1);
      if (connectingRevealTimer) {
        clearTimeout(connectingRevealTimer);
        connectingRevealTimer = null;
      }
      if (first.ok) {
        const wasVisible = state.visible;
        finishHealthy({ showReadyBrief: wasVisible, emitRecovered: state.phase === 'error' || initialReason === 'retry' });
        return true;
      }
      sawWakeFailure = true;
      lastReason = first.reason;
      setState({
        phase: 'waking',
        visible: true,
        attempt: 1,
        maxAttempts,
        reason: lastReason,
        errorMessage: '',
      });
    } else {
      setState({
        phase: 'waking',
        visible: true,
        attempt: 1,
        maxAttempts,
        reason: lastReason,
        errorMessage: '',
      });
    }

    for (let i = 0; i < schedule.length; i += 1) {
      await sleepAbortable(schedule[i], signal);
      if (!persistentWake && activeWaiters.size === 0) {
        setState(IDLE_STATE);
        return false;
      }
      const attempt = i + 2;
      setState({
        phase: 'waking',
        visible: true,
        attempt,
        maxAttempts,
        reason: lastReason,
        errorMessage: '',
      });
      const res = await runHealthProbe(signal, attempt);
      if (res.ok) {
        finishHealthy({ showReadyBrief: true, emitRecovered: sawWakeFailure });
        return true;
      }
      sawWakeFailure = true;
      lastReason = res.reason;
    }

    if (!persistentWake && activeWaiters.size === 0) {
      setState(IDLE_STATE);
      return false;
    }

    setState({
      phase: 'error',
      visible: true,
      attempt: maxAttempts,
      maxAttempts,
      reason: lastReason === 'offline' ? 'offline' : 'timeout',
      errorMessage: '',
    });
    return false;
  } catch (err) {
    if (err?.code === 'ERR_CANCELED' || signal?.aborted) {
      setState(IDLE_STATE);
      return false;
    }
    setState({
      phase: 'error',
      visible: true,
      attempt: state.attempt || 1,
      maxAttempts,
      reason: 'timeout',
      errorMessage: '',
    });
    return false;
  } finally {
    if (connectingRevealTimer) {
      clearTimeout(connectingRevealTimer);
      connectingRevealTimer = null;
    }
    if (activeWakeAbortCtrl === ctrl) {
      activeWakeAbortCtrl = null;
    }
    activeWakePromise = null;
    persistentWake = false;
  }
}

export function setHealthProbe(fn) {
  healthProbeFn = typeof fn === 'function' ? fn : null;
}

export function getServerWakeState() {
  return state;
}

export function subscribeServerWake(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isServerWaking() {
  return state.visible && (state.phase === 'connecting' || state.phase === 'waking');
}

export function isActivelyWaking() {
  return Boolean(activeWakePromise && state.phase === 'waking');
}

export function isWakeInProgress() {
  return Boolean(activeWakePromise);
}

export function isHealthCheckStarted() {
  return bootProbeStarted;
}

export function isHealthStale(now = Date.now()) {
  return lastHealthOkAt === 0 || (now - lastHealthOkAt) > STALE_HEALTH_RECHECK_MS;
}

export function notifyBackendHealthy() {
  lastHealthOkAt = Date.now();
  if (state.phase === 'error') {
    finishHealthy({ showReadyBrief: false, emitRecovered: true });
    return;
  }
  if (state.phase === 'connecting' && activeWaiters.size === 0) {
    persistentWake = false;
    activeWakeAbortCtrl?.abort();
    finishHealthy({ showReadyBrief: false, emitRecovered: false });
  }
}

export function checkInitialBackendHealth() {
  if (activeWakePromise) {
    return activeWakePromise;
  }
  if (lastHealthOkAt > 0 && (Date.now() - lastHealthOkAt) < FRESH_HEALTH_WINDOW_MS) {
    bootProbeStarted = true;
    return Promise.resolve(true);
  }
  if (bootProbeStarted && lastHealthOkAt === 0) {
    return Promise.resolve(false);
  }
  bootProbeStarted = true;
  return ensureBackendReady({
    immediateProbe: true,
    reason: 'connecting',
    persistent: true,
    revealImmediately: false,
  });
}

export function attachBrowserLifecycleListeners() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onOnline = () => {
    if (state.phase === 'error' && state.reason === 'offline') {
      retryBackendConnection();
    }
  };
  const onVisibilityChange = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    if (!bootProbeStarted || activeWakePromise || state.phase === 'error') return;
    if (lastHealthOkAt > 0 && (Date.now() - lastHealthOkAt) > STALE_HEALTH_RECHECK_MS) {
      ensureBackendReady({
        immediateProbe: true,
        reason: 'connecting',
        persistent: true,
        revealImmediately: false,
      });
    }
  };
  window.addEventListener('online', onOnline);
  document?.addEventListener?.('visibilitychange', onVisibilityChange);
  return () => {
    window.removeEventListener('online', onOnline);
    document?.removeEventListener?.('visibilitychange', onVisibilityChange);
  };
}

export async function ensureBackendReady({
  reason = 'sleeping',
  signal,
  immediateProbe = false,
  persistent = false,
  forceProbe = false,
  revealImmediately = false,
} = {}) {
  if (signal?.aborted) throw makeCanceledError();
  if (!forceProbe && !persistent && !activeWakePromise && lastHealthOkAt > 0 && (Date.now() - lastHealthOkAt) < FRESH_HEALTH_WINDOW_MS) {
    return true;
  }

  const waiter = Symbol('wake-waiter');
  activeWaiters.add(waiter);
  if (persistent) persistentWake = true;

  if (!activeWakePromise) {
    activeWakePromise = executeWakeLoop({
      immediateProbe,
      initialReason: reason,
      revealImmediately,
    });
  }

  let onAbort;
  try {
    if (!signal) {
      return await activeWakePromise;
    }
    return await new Promise((resolve, reject) => {
      onAbort = () => reject(makeCanceledError());
      signal.addEventListener('abort', onAbort, { once: true });
      activeWakePromise.then(resolve, reject);
    });
  } finally {
    if (onAbort && signal) {
      signal.removeEventListener?.('abort', onAbort);
    }
    activeWaiters.delete(waiter);
    if (!persistentWake && activeWaiters.size === 0 && activeWakeAbortCtrl) {
      activeWakeAbortCtrl.abort();
      setState(IDLE_STATE);
    }
  }
}

export async function waitForActiveWake(signal) {
  if (!activeWakePromise) return true;
  return ensureBackendReady({ signal, reason: state.reason || 'waking' });
}

export function retryBackendConnection() {
  if (activeWakePromise) return activeWakePromise;
  lastHealthOkAt = 0;
  return ensureBackendReady({
    immediateProbe: true,
    reason: 'retry',
    persistent: true,
    forceProbe: true,
    revealImmediately: true,
  });
}

export function dismissServerWakeError() {
  if (state.phase === 'error') {
    setState(IDLE_STATE);
  }
}

export function __setWakeRetryScheduleForTests(delaysMs) {
  retrySchedule = Array.isArray(delaysMs) && delaysMs.length ? delaysMs : HEALTH_RETRY_DELAYS_MS;
}

export function __resetServerWakeForTests() {
  clearTimers();
  activeWaiters.clear();
  persistentWake = false;
  bootProbeStarted = false;
  lastHealthOkAt = 0;
  retrySchedule = HEALTH_RETRY_DELAYS_MS;
  activeWakeAbortCtrl?.abort();
  activeWakeAbortCtrl = null;
  activeWakePromise = null;
  setState(IDLE_STATE);
}
