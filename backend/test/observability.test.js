const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const express = require('express');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-obs-test-'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'obs-test-secret-0123456789abcdef';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.LOG_REQUESTS = 'false';

const app = require('../src/app');
const { errorHandler } = require('../src/middleware/errorHandler');
const { requestLog } = require('../src/middleware/requestLog');
const { fetchJson } = require('../src/services/providers/httpClient');
const { sendEmail, sendSms } = require('../src/services/brevo');
const {
  initObservability,
  getObservabilityStatus,
  getObservabilityMetrics,
  setTelemetrySink,
  resetObservabilityState,
  scrubUrl,
  scrubEvent,
  captureException,
} = require('../src/services/observability');

beforeEach(() => {
  resetObservabilityState();
});

test('Environment flags toggle Sentry/OTel cleanly and treat sentinel NOT_REQUIRED as disabled', () => {
  const s1 = initObservability({ env: { OBSERVABILITY_ENABLED: 'false', SENTRY_DSN: 'https://abc@sentry.io/1' }, force: true });
  assert.equal(s1.sentryEnabled, false);
  assert.equal(s1.otelEnabled, false);

  const s2 = initObservability({ env: { OBSERVABILITY_ENABLED: 'true', SENTRY_DSN: 'NOT_REQUIRED', OTEL_ENABLED: 'true', NODE_ENV: 'production' }, force: true });
  assert.equal(s2.sentryEnabled, false);
  assert.equal(s2.otelEnabled, true);
  assert.equal(s2.tracesSampleRate, 0.1);

  initObservability({ env: { OBSERVABILITY_ENABLED: 'true', SENTRY_DSN: 'NOT_REQUIRED', OTEL_ENABLED: 'true', NODE_ENV: 'test' }, force: true });
  assert.equal(getObservabilityStatus().initialized, true);
});

test('Telemetry scrubbing redacts secrets, PII, request bodies, and travel coordinates', () => {
  assert.equal(scrubUrl('https://api.example.com/search?lat=32.2&lon=77.1&apiKey=secret'), 'https://api.example.com/search?[REDACTED]');

  const dirty = {
    user: { id: 'u1', email: 'alice@example.com', phone: '+919999999999', ip_address: '10.0.0.1', role: 'traveler' },
    request: {
      method: 'POST',
      url: 'https://travex.app/api/bookings?origin=Delhi&destination=Manali&token=abc',
      headers: {
        authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
        cookie: 'travex_token=secretcookie',
        'x-csrf-token': 'csrf123',
        'x-request-id': 'req-42',
      },
      data: '{"password":"SuperSecret!123","travelers":[{"fullName":"Alice"}]}',
      query_string: 'destination=Manali',
    },
    extra: {
      mongodb_uri: 'mongodb+srv://user:pass@cluster0.mongodb.net/travex',
      passwordHash: '$2b$10$hash',
      lat: 28.61,
      destination: 'Jaipur',
      safeFlag: true,
    },
  };

  const clean = scrubEvent(dirty);
  const serialized = JSON.stringify(clean);

  assert.equal(clean.user.role, 'traveler');
  assert.equal(clean.user.email, undefined);
  assert.equal(clean.user.ip_address, undefined);
  assert.equal(clean.request.data, '[REDACTED]');
  assert.equal(clean.request.cookies, undefined);
  assert.equal(clean.request.headers.authorization, '[REDACTED]');
  assert.equal(clean.request.headers.cookie, '[REDACTED]');
  assert.equal(clean.request.headers['x-csrf-token'], '[REDACTED]');
  assert.equal(clean.request.headers['x-request-id'], 'req-42');
  assert.equal(clean.request.url, 'https://travex.app/api/bookings?[REDACTED]');
  assert.equal(clean.extra.lat, '[REDACTED]');
  assert.equal(clean.extra.destination, '[REDACTED]');
  assert.equal(clean.extra.safeFlag, true);

  for (const leak of ['SuperSecret!123', 'alice@example.com', 'secretcookie', 'eyJhbGciOi', 'user:pass@', 'Jaipur', '28.61']) {
    assert.ok(!serialized.includes(leak), `Scrubbed event must never leak: ${leak}`);
  }
});

test('Duplicate error capture is suppressed, DB/http errors capture once, and health/readiness probes respond safely', async () => {
  const captured = [];
  setTelemetrySink((ev) => captured.push(ev));

  const sharedErr = new Error('Unexpected database timeout');
  assert.equal(captureException(sharedErr, { subsystem: 'http', requestId: 'req-1' }), true);
  assert.equal(captureException(sharedErr, { subsystem: 'http', requestId: 'req-1' }), false);

  // Express error route triggers errorHandler capture with scrubbed tags and X-Request-Id
  const mini = express();
  mini.use(requestLog());
  mini.use(express.json());
  mini.post('/boom', () => {
    const err = new Error('Boom with Bearer secret.jwt.token');
    err.statusCode = 500;
    throw err;
  });
  mini.use(errorHandler);

  const miniSrv = await new Promise((resolve) => { const s = mini.listen(0, '127.0.0.1', () => resolve(s)); });
  const miniUrl = `http://127.0.0.1:${miniSrv.address().port}`;
  try {
    const res = await fetch(`${miniUrl}/boom`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'req-obs-500' },
      body: JSON.stringify({ password: 'do-not-capture-body' }),
    });
    assert.equal(res.status, 500);
    assert.equal(res.headers.get('x-request-id'), 'req-obs-500');
  } finally {
    miniSrv.closeAllConnections?.();
    await new Promise((r) => miniSrv.close(r));
  }

  // External HTTP span instrumentation against a local mock upstream
  const extSrv = await new Promise((resolve) => {
    const e = express();
    e.get('/fail', (req, res) => res.status(502).json({ error: 'bad gateway' }));
    const s = e.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const extRes = await fetchJson(`http://127.0.0.1:${extSrv.address().port}/fail`, { retries: 0, timeoutMs: 2000 });
    assert.equal(extRes.ok, false);
  } finally {
    extSrv.closeAllConnections?.();
    await new Promise((r) => extSrv.close(r));
  }

  // Notification delivery failure tracking (disabled SMS / unconfigured Brevo email)
  const prevBrevo = {
    key: process.env.BREVO_API_KEY,
    senderEmail: process.env.BREVO_SENDER_EMAIL,
    smsEnabled: process.env.BREVO_SMS_ENABLED,
    smsSender: process.env.BREVO_SMS_SENDER,
    baseUrl: process.env.BREVO_API_BASE_URL,
  };
  delete process.env.BREVO_API_KEY;
  delete process.env.BREVO_SENDER_EMAIL;
  const emailFail = await sendEmail({ to: 'user@example.com', subject: 'Test', text: 'Hi' });
  assert.equal(emailFail.status, 'FAILED');

  process.env.BREVO_API_KEY = 'xkeysib-obs-test-key';
  process.env.BREVO_SMS_ENABLED = 'true';
  process.env.BREVO_SMS_SENDER = 'TraveX';
  const origFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ message: 'api key is not authorized', code: 'permission_denied' }), {
    status: 403,
    headers: { 'content-type': 'application/json' },
  });
  try {
    const smsRes = await sendSms({ to: '+919876543210', body: 'Hello' });
    assert.equal(smsRes.status, 'FAILED');
  } finally {
    global.fetch = origFetch;
    for (const [k, v] of [
      ['BREVO_API_KEY', prevBrevo.key],
      ['BREVO_SENDER_EMAIL', prevBrevo.senderEmail],
      ['BREVO_SMS_ENABLED', prevBrevo.smsEnabled],
      ['BREVO_SMS_SENDER', prevBrevo.smsSender],
      ['BREVO_API_BASE_URL', prevBrevo.baseUrl],
    ]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // Check health & readiness endpoint
  const appSrv = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const appUrl = `http://127.0.0.1:${appSrv.address().port}`;
  const prevDb = app.locals.db;
  try {
    const h = await fetch(`${appUrl}/api/health`).then((r) => r.json());
    assert.ok(h.data.observability.requests.total >= 1);
    assert.equal(h.data.observability.externalApi.errors, 1);
    assert.equal(h.data.observability.notificationFailures.sms, 1);

    const ready = await fetch(`${appUrl}/api/health/ready`);
    assert.equal(ready.status, 200);

    app.locals.db = { ready: false, state: 'reconnecting', error: null };
    const notReady = await fetch(`${appUrl}/api/health/ready`);
    assert.equal(notReady.status, 503);

    assert.equal(app.shouldEmitDegradedHealthWarn('starting', 4500), false);
    assert.equal(app.shouldEmitDegradedHealthWarn('seeding', 10000), false);
    assert.equal(app.shouldEmitDegradedHealthWarn('starting', 35000), true);
    assert.equal(app.shouldEmitDegradedHealthWarn('reconnecting', 200), true);
    assert.equal(app.shouldEmitDegradedHealthWarn('error', 200), true);
  } finally {
    if (prevDb === undefined) delete app.locals.db;
    else app.locals.db = prevDb;
    appSrv.closeAllConnections?.();
    await new Promise((r) => appSrv.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const snap = getObservabilityMetrics();
  assert.equal(snap.dedupedExceptions, 1);
  assert.ok(captured.some((e) => e.type === 'exception' && e.event.message.includes('Bearer [REDACTED]')));
  assert.ok(captured.some((e) => e.type === 'external_http' && e.status === 502));
});
