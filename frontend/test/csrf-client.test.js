import { test } from 'node:test';
import assert from 'node:assert/strict';
import api, { clearCsrfToken, resolveApiBase, resolveAssetUrl } from '../src/lib/api.js';

test('Axios api client fetches /auth/csrf for mutations, sends X-CSRF-Token, and retries once on CSRF error', async () => {
  const originalAdapter = api.defaults.adapter;
  const calls = [];
  let csrfIssueCount = 0;
  let forceStaleOnce = true;

  clearCsrfToken();

  api.defaults.adapter = async (config) => {
    calls.push({ method: config.method, url: config.url, header: config.headers?.get?.('X-CSRF-Token') || config.headers?.['X-CSRF-Token'] || '' });

    if (config.url === '/auth/csrf' && config.method === 'get') {
      csrfIssueCount += 1;
      const token = `token-${csrfIssueCount}`;
      return {
        status: 200,
        statusText: 'OK',
        headers: { 'x-csrf-token': token },
        config,
        data: { success: true, data: { csrfToken: token } },
      };
    }

    if (config.url === '/bookings' && config.method === 'post') {
      const sent = config.headers?.get?.('X-CSRF-Token') || config.headers?.['X-CSRF-Token'];
      if (forceStaleOnce && sent === 'token-1') {
        forceStaleOnce = false;
        const err = new Error('CSRF mismatch');
        err.response = { status: 403, data: { success: false, code: 'CSRF_TOKEN_INVALID', message: 'Invalid CSRF token' } };
        err.config = config;
        throw err;
      }
      return {
        status: 201,
        statusText: 'Created',
        headers: { 'x-csrf-token': sent },
        config,
        data: { success: true, data: { id: 'booking-1' } },
      };
    }

    return {
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: { success: true, data: { ok: true } },
    };
  };

  try {
    // GET does not eagerly trigger /auth/csrf
    await api.get('/trips');
    assert.equal(csrfIssueCount, 0);

    // First POST fetches /auth/csrf -> receives token-1 -> gets 403 CSRF_TOKEN_INVALID -> retries with token-2
    const res = await api.post('/bookings', { departureId: 'd1', seats: 1 });
    assert.deepEqual(res, { id: 'booking-1' });
    assert.equal(csrfIssueCount, 2);

    // Subsequent PUT reuses token-2 without extra /auth/csrf call
    await api.put('/auth/me', { name: 'Asha' });
    assert.equal(csrfIssueCount, 2);
    const putCall = calls.find((c) => c.method === 'put' && c.url === '/auth/me');
    assert.equal(putCall.header, 'token-2');
  } finally {
    api.defaults.adapter = originalAdapter;
    clearCsrfToken();
  }
});

test('resolveApiBase and resolveAssetUrl normalize same-origin and split-origin URLs safely', () => {
  assert.equal(resolveApiBase(), '/api');
  assert.equal(resolveAssetUrl('/uploads/photo.webp'), '/uploads/photo.webp');
  assert.equal(resolveAssetUrl('https://cdn.example.com/img.jpg'), 'https://cdn.example.com/img.jpg');
});

test('Axios api client retries idempotent GET once on 503 DB_UNAVAILABLE and does not retry POST', async () => {
  const { __resetServerWakeStateForTests } = await import('../src/lib/api.js');
  __resetServerWakeStateForTests();
  const originalAdapter = api.defaults.adapter;
  let getAttempts = 0;
  let postAttempts = 0;
  clearCsrfToken();

  api.defaults.adapter = async (config) => {
    if (config.url === '/auth/csrf') {
      return { status: 200, statusText: 'OK', headers: { 'x-csrf-token': 't1' }, config, data: { success: true, data: { csrfToken: 't1' } } };
    }
    if (config.method === 'get' && config.url === '/trips') {
      getAttempts += 1;
      if (getAttempts === 1) {
        const err = new Error('DB unavailable');
        err.response = { status: 503, data: { success: false, code: 'DB_UNAVAILABLE', message: 'Temporarily unable to reach the database.' } };
        err.config = config;
        throw err;
      }
      return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { items: [1] } } };
    }
    if (config.method === 'post' && config.url === '/bookings') {
      postAttempts += 1;
      const err = new Error('DB unavailable');
      err.response = { status: 503, data: { success: false, code: 'DB_UNAVAILABLE', message: 'Temporarily unable to reach the database.' } };
      err.config = config;
      throw err;
    }
    return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: {} } };
  };

  try {
    const res = await api.get('/trips');
    assert.deepEqual(res, { items: [1] });
    assert.equal(getAttempts, 2);

    await assert.rejects(() => api.post('/bookings', { seats: 1 }), (err) => err.code === 'DB_UNAVAILABLE' && err.status === 503);
    assert.equal(postAttempts, 1);
  } finally {
    api.defaults.adapter = originalAdapter;
    __resetServerWakeStateForTests();
    clearCsrfToken();
  }
});

test('Axios api client attaches version sync headers, tracks realtime WS capability, retries 502 GET once, and flags API mismatch', async () => {
  const { CLIENT_VERSION_META, isRealtimeWsEnabled, getVersionSyncState, __resetServerWakeStateForTests } = await import('../src/lib/api.js');
  __resetServerWakeStateForTests();
  assert.ok(CLIENT_VERSION_META.apiVersion);
  assert.ok(CLIENT_VERSION_META.appVersion);

  const originalAdapter = api.defaults.adapter;
  let capturedHeaders = null;
  let flappyAttempts = 0;

  api.defaults.adapter = async (config) => {
    capturedHeaders = config.headers;
    if (config.url === '/sync-disabled') {
      return {
        status: 200,
        statusText: 'OK',
        headers: {
          'x-realtime-ws': '0',
          'x-api-version': CLIENT_VERSION_META.apiVersion,
          'x-deployment-id': 'dpl_server_1',
        },
        config,
        data: { success: true, data: { ok: true } },
      };
    }
    if (config.url === '/gateway-blip') {
      flappyAttempts += 1;
      if (flappyAttempts === 1) {
        const err = new Error('Bad Gateway');
        err.response = { status: 502, data: 'Bad Gateway' };
        err.config = config;
        throw err;
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {
          'x-realtime-ws': '1',
          'x-api-version': 'v999-mismatch',
          'x-deployment-id': 'dpl_server_2',
        },
        config,
        data: { success: true, data: { recovered: true } },
      };
    }
    return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: {} } };
  };

  try {
    const syncRes = await api.get('/sync-disabled');
    assert.deepEqual(syncRes, { ok: true });
    const headerApiVer = capturedHeaders?.['X-Api-Version'] || capturedHeaders?.get?.('X-Api-Version');
    const headerClientVer = capturedHeaders?.['X-Client-Version'] || capturedHeaders?.get?.('X-Client-Version');
    assert.equal(headerApiVer, CLIENT_VERSION_META.apiVersion);
    assert.equal(headerClientVer, CLIENT_VERSION_META.appVersion);
    assert.equal(isRealtimeWsEnabled(), false);

    const recovered = await api.get('/gateway-blip');
    assert.deepEqual(recovered, { recovered: true });
    assert.equal(flappyAttempts, 2);
    assert.equal(isRealtimeWsEnabled(), true);
    assert.equal(getVersionSyncState().mismatch, true);
    assert.equal(getVersionSyncState().serverApiVersion, 'v999-mismatch');
  } finally {
    api.defaults.adapter = originalAdapter;
    __resetServerWakeStateForTests();
    clearCsrfToken();
  }
});

test('Server wakeup banner state clears on abort/cancel, ignores structured 503 config errors, and stays accurate across concurrent calls', async () => {
  const { isServerWaking, __resetServerWakeStateForTests } = await import('../src/lib/api.js');
  const originalAdapter = api.defaults.adapter;
  const originalWindow = globalThis.window;
  const events = [];

  class FakeCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  const prevCustomEvent = globalThis.CustomEvent;
  globalThis.CustomEvent = FakeCustomEvent;
  globalThis.window = {
    location: { hostname: 'localhost', port: '5173' },
    dispatchEvent(evt) {
      if (evt.type === 'travex:server-status') events.push(evt.detail?.state);
    },
  };

  __resetServerWakeStateForTests();
  events.length = 0;
  let tripsAttempts = 0;
  let aiStatusAttempts = 0;
  let proxyAttempts = 0;

  api.defaults.adapter = async (config) => {
    if (config.url === '/trips/home') {
      tripsAttempts += 1;
      if (tripsAttempts === 1) {
        const err = new Error('DB starting');
        err.response = { status: 503, data: { success: false, code: 'DB_UNAVAILABLE', message: 'Starting' } };
        err.config = config;
        throw err;
      }
      // Fast DB-optional request should not flicker waking state off if still retrying; cancel on retry if aborted
      if (config.signal?.aborted) {
        const cErr = new Error('canceled');
        cErr.name = 'CanceledError';
        cErr.code = 'ERR_CANCELED';
        cErr.config = config;
        throw cErr;
      }
      return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { ok: true } } };
    }
    if (config.url === '/discover/assistant/status') {
      return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { ai: false } } };
    }
    if (config.url === '/ai/status') {
      aiStatusAttempts += 1;
      const err = new Error('AI not configured');
      err.response = { status: 503, data: { success: false, code: 'AI_NOT_CONFIGURED', message: 'Missing key' } };
      err.config = config;
      throw err;
    }
    if (config.url === '/local-proxy-boot') {
      proxyAttempts += 1;
      if (proxyAttempts === 1) {
        const err = new Error('Internal Server Error');
        err.response = { status: 500, data: '' };
        err.config = config;
        throw err;
      }
      return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { up: true } } };
    }
    return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: {} } };
  };

  try {
    // 1. Structured 503 AI_NOT_CONFIGURED fails immediately without retrying or showing wakeup banner
    await assert.rejects(() => api.get('/ai/status'), (err) => err.code === 'AI_NOT_CONFIGURED' && err.status === 503);
    assert.equal(aiStatusAttempts, 1);
    assert.equal(isServerWaking(), false);
    assert.deepEqual(events, []);

    // 2. Canceling a retrying GET request clears waking state immediately (never gets stuck)
    const ctrl = new AbortController();
    const pendingHome = api.get('/trips/home', { signal: ctrl.signal });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(isServerWaking(), true);
    // Completing a DB-optional endpoint while DB-backed GET is waking must not prematurely clear banner
    await api.get('/discover/assistant/status');
    assert.equal(isServerWaking(), true);

    ctrl.abort();
    await assert.rejects(() => pendingHome, (err) => err.code === 'ERR_CANCELED');
    assert.equal(isServerWaking(), false);
    assert.deepEqual(events, ['waking', 'idle']);

    // 3. Empty-body 500 from local Vite proxy recovers and clears waking state
    events.length = 0;
    const proxyRes = await api.get('/local-proxy-boot');
    assert.deepEqual(proxyRes, { up: true });
    assert.equal(proxyAttempts, 2);
    assert.equal(isServerWaking(), false);
    assert.deepEqual(events, ['waking', 'ready']);
  } finally {
    api.defaults.adapter = originalAdapter;
    __resetServerWakeStateForTests();
  events.length = 0;
    globalThis.window = originalWindow;
    globalThis.CustomEvent = prevCustomEvent;
    clearCsrfToken();
  }
});

test('Wakeup controller deduplicates /health polls across concurrent failures, hits error state on timeout, and recovers on manual retry', async () => {
  const {
    checkInitialBackendHealth,
    getServerWakeState,
    retryBackendConnection,
    __resetServerWakeStateForTests,
  } = await import('../src/lib/api.js');
  const { __setWakeRetryScheduleForTests } = await import('../src/lib/serverWakeup.js');

  const originalAdapter = api.defaults.adapter;
  const originalWindow = globalThis.window;
  const events = [];
  let recoveredCount = 0;

  class FakeCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  const prevCustomEvent = globalThis.CustomEvent;
  globalThis.CustomEvent = FakeCustomEvent;
  globalThis.window = {
    location: { hostname: 'localhost', port: '5173' },
    dispatchEvent(evt) {
      if (evt.type === 'travex:server-status') events.push(evt.detail?.state);
      if (evt.type === 'travex:server-recovered') recoveredCount += 1;
    },
  };

  __resetServerWakeStateForTests();
  events.length = 0;
  __setWakeRetryScheduleForTests([25, 40]);

  let healthCalls = 0;
  let serverAwake = false;
  let homeCalls = 0;
  let placesCalls = 0;
  let meCalls = 0;

  api.defaults.adapter = async (config) => {
    if (config.url === '/health') {
      healthCalls += 1;
      if (!serverAwake) {
        const err = new Error('Waking');
        err.response = { status: 503, data: { success: false, data: { status: 'starting', ready: false } } };
        err.config = config;
        throw err;
      }
      return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { status: 'ok', ready: true } } };
    }
    if (!serverAwake) {
      const err = new Error('Gateway down');
      err.response = { status: 502, data: 'Bad Gateway' };
      err.config = config;
      throw err;
    }
    if (config.url === '/trips/home') { homeCalls += 1; return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { trips: [] } } }; }
    if (config.url === '/india/places') { placesCalls += 1; return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: [] } }; }
    if (config.url === '/auth/me') { meCalls += 1; return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: null } }; }
    return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: {} } };
  };

  try {
    // 1. Concurrent GETs failing while sleeping coalesce onto a single /health loop until timeout -> error state
    await Promise.all([
      assert.rejects(() => api.get('/trips/home')),
      assert.rejects(() => api.get('/india/places')),
      assert.rejects(() => api.get('/auth/me')),
    ]);
    assert.equal(healthCalls, 2);
    assert.equal(getServerWakeState().phase, 'error');
    assert.equal(getServerWakeState().visible, true);

    // 2. Manual retry once server recovers succeeds and triggers travex:server-recovered
    serverAwake = true;
    const recovered = await retryBackendConnection();
    assert.equal(recovered, true);
    assert.equal(getServerWakeState().phase, 'ready');
    assert.equal(recoveredCount, 1);

    // 3. Duplicate checkInitialBackendHealth() calls inside fresh health window do not fire extra /health polls
    const beforeCount = healthCalls;
    await Promise.all([checkInitialBackendHealth(), checkInitialBackendHealth()]);
    assert.equal(healthCalls, beforeCount);
    assert.equal(homeCalls + placesCalls + meCalls, 0);
  } finally {
    api.defaults.adapter = originalAdapter;
    __resetServerWakeStateForTests();
  events.length = 0;
    globalThis.window = originalWindow;
    globalThis.CustomEvent = prevCustomEvent;
    clearCsrfToken();
  }
});

test('Initial health gate holds concurrent page/mutation requests until wake completes and avoids duplicate calls on failure', async () => {
  const {
    checkInitialBackendHealth,
    getServerWakeState,
    __resetServerWakeStateForTests,
  } = await import('../src/lib/api.js');
  const { __setWakeRetryScheduleForTests } = await import('../src/lib/serverWakeup.js');

  const originalAdapter = api.defaults.adapter;
  const originalWindow = globalThis.window;
  const originalWarn = console.warn;
  const loggedWarnings = [];
  console.warn = (...args) => loggedWarnings.push(args);

  class FakeCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  const prevCustomEvent = globalThis.CustomEvent;
  globalThis.CustomEvent = FakeCustomEvent;
  globalThis.window = {
    location: { hostname: 'localhost', port: '5173' },
    dispatchEvent() {},
  };

  __resetServerWakeStateForTests();
  clearCsrfToken();
  __setWakeRetryScheduleForTests([20, 20]);

  let healthCalls = 0;
  let tripsCalls = 0;
  let bookingCalls = 0;
  let serverAwake = false;

  api.defaults.adapter = async (config) => {
    if (config.url === '/health') {
      healthCalls += 1;
      // Attempt 1 returns misrouted HTML 200 (must not count as healthy); attempt 2 succeeds once awake
      if (!serverAwake) {
        if (healthCalls === 1) {
          return { status: 200, statusText: 'OK', headers: { 'content-type': 'text/html' }, config, data: '<!doctype html>' };
        }
        const err = new Error('Waking');
        err.response = { status: 503, data: { success: false, data: { status: 'starting', ready: false } } };
        err.config = config;
        throw err;
      }
      await new Promise((r) => setTimeout(r, 25));
      return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { status: 'ok', ready: true } } };
    }
    if (config.url === '/auth/csrf') {
      return { status: 200, statusText: 'OK', headers: { 'x-csrf-token': 'tok-1' }, config, data: { success: true, data: { csrfToken: 'tok-1' } } };
    }
    if (config.url === '/trips/home') {
      tripsCalls += 1;
      return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { trips: [1] } } };
    }
    if (config.url === '/bookings') {
      bookingCalls += 1;
      return { status: 201, statusText: 'Created', headers: {}, config, data: { success: true, data: { id: 'b1' } } };
    }
    return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: {} } };
  };

  try {
    // 1. Start initial boot health check while backend is waking; queued GET + POST wait for single wake loop
    const bootPromise = checkInitialBackendHealth();
    setTimeout(() => { serverAwake = true; }, 15);
    const [bootOk, homeRes, bookingRes] = await Promise.all([
      bootPromise,
      api.get('/trips/home'),
      api.post('/bookings', { seats: 1 }),
    ]);
    assert.equal(bootOk, true);
    assert.deepEqual(homeRes, { trips: [1] });
    assert.deepEqual(bookingRes, { id: 'b1' });
    assert.equal(tripsCalls, 1);
    assert.equal(bookingCalls, 1);
    assert.equal(healthCalls, 2);
    assert.ok(loggedWarnings.length >= 1, 'logs sanitized health probe warning on initial failure');

    // 2. When boot health check fails completely, waiting requests fail cleanly without sending extra backend calls
    __resetServerWakeStateForTests();
    __setWakeRetryScheduleForTests([15, 15]);
    serverAwake = false;
    tripsCalls = 0;
    bookingCalls = 0;
    healthCalls = 0;

    const failBoot = checkInitialBackendHealth();
    await Promise.all([
      failBoot.then((ok) => assert.equal(ok, false)),
      assert.rejects(() => api.get('/trips/home'), (err) => err.code === 'SERVER_UNAVAILABLE' && err.status === 503),
      assert.rejects(() => api.post('/bookings', { seats: 1 }), (err) => err.code === 'SERVER_UNAVAILABLE' && err.status === 503),
    ]);
    assert.equal(getServerWakeState().phase, 'error');
    assert.equal(healthCalls, 3);
    assert.equal(tripsCalls, 0);
    assert.equal(bookingCalls, 0);
  } finally {
    console.warn = originalWarn;
    api.defaults.adapter = originalAdapter;
    __resetServerWakeStateForTests();
    globalThis.window = originalWindow;
    globalThis.CustomEvent = prevCustomEvent;
    clearCsrfToken();
  }
});
