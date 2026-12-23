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
    clearCsrfToken();
  }
});

test('Axios api client attaches version sync headers, tracks realtime WS capability, retries 502 GET once, and flags API mismatch', async () => {
  const { CLIENT_VERSION_META, isRealtimeWsEnabled, getVersionSyncState } = await import('../src/lib/api.js');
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
    clearCsrfToken();
  }
});
