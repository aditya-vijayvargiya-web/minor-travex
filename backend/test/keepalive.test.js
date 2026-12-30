const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'keepalive-test-secret-0123456789abcd';
process.env.LOG_REQUESTS = 'false';

const app = require('../src/app');
const serverlessHandler = require('../src/serverless');

test('GET /health returns lightweight 200 JSON without DB queries or sensitive data', async () => {
  const savedDb = app.locals.db;
  const savedSecret = process.env.MONGODB_URI;
  process.env.MONGODB_URI = 'mongodb+srv://secretuser:secretpass@cluster.example.net/travex';
  app.locals.db = { ready: false, state: 'starting', error: 'mongodb+srv://secretuser:secretpass@cluster.example.net/travex' };

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-type') || '', /application\/json/);

    const raw = await res.text();
    const json = JSON.parse(raw);
    assert.equal(json.status, 'ok');
    assert.equal(json.service, 'travex-backend');
    assert.equal(typeof json.uptimeSec, 'number');
    assert.ok(Date.parse(json.timestamp) > 0);
    assert.equal(json.database, undefined);
    for (const forbidden of ['secretuser', 'secretpass', 'cluster.example.net', 'JWT_SECRET', 'MONGODB_URI']) {
      assert.ok(!raw.includes(forbidden), `Health payload must not leak: ${forbidden}`);
    }
  } finally {
    if (savedDb === undefined) delete app.locals.db; else app.locals.db = savedDb;
    if (savedSecret === undefined) delete process.env.MONGODB_URI; else process.env.MONGODB_URI = savedSecret;
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Serverless adapter skips DB bootstrap for GET /health', async () => {
  const req = { method: 'GET', url: '/health', headers: { host: '127.0.0.1' } };
  let statusCode = 0;
  let body = '';
  const headers = {};
  const res = {
    statusCode: 200,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    removeHeader(k) { delete headers[k.toLowerCase()]; },
    status(code) { statusCode = code; return this; },
    json(payload) { body = JSON.stringify(payload); return this; },
    send(payload) { body = String(payload); return this; },
    end(chunk) { if (chunk) body += String(chunk); },
    once() {},
    on() {},
    emit() {},
    writeHead(code) { statusCode = code; return this; },
  };
  await serverlessHandler(req, res);
  assert.equal(statusCode || res.statusCode, 200);
  const parsed = JSON.parse(body);
  assert.equal(parsed.status, 'ok');
});

test('scripts/keepalive.mjs resolves URLs safely, retries cold starts, rejects HTML, and watches cleanly', async () => {
  const keepalive = await import('../../scripts/keepalive.mjs');
  const {
    DEFAULT_RENDER_HEALTH_URL,
    resolveKeepAliveUrl,
    sanitizeUrlForLog,
    runKeepAliveOnce,
    runKeepAliveWatch,
  } = keepalive;

  assert.equal(resolveKeepAliveUrl({ env: {} }), DEFAULT_RENDER_HEALTH_URL);
  assert.equal(resolveKeepAliveUrl({ env: { BACKEND_URL: 'https://minor-travex.onrender.com' } }), 'https://minor-travex.onrender.com/health');
  assert.equal(resolveKeepAliveUrl({ env: { RENDER_HEALTH_URL: 'https://custom.onrender.com/api/health' } }), 'https://custom.onrender.com/api/health');
  assert.throws(() => resolveKeepAliveUrl({ url: 'ftp://invalid.example.com/health' }), /Unsupported keep-alive protocol/);
  assert.equal(sanitizeUrlForLog('https://user:pass@minor-travex.onrender.com/health?token=abc'), 'https://minor-travex.onrender.com/health');

  // 1. Retries transient 503 cold-start responses and succeeds on attempt 3
  let hits = 0;
  let mode = 'cold';
  const srv = http.createServer((req, res) => {
    hits += 1;
    if (mode === 'cold') {
      if (hits < 3) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'starting' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    if (mode === 'html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><body>Fallback</body></html>');
      return;
    }
    if (mode === 'slow') {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        }
      }, 1500);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const target = `http://127.0.0.1:${srv.address().port}/health`;

  try {
    const logs = [];
    const warns = [];
    const errors = [];
    const coldRes = await runKeepAliveOnce({
      url: `${target}?secret=should-not-log`,
      maxAttempts: 3,
      retryDelaysMs: [10, 10],
      timeoutMs: 2000,
      log: (m) => logs.push(m),
      warn: (m) => warns.push(m),
      error: (m) => errors.push(m),
    });
    assert.equal(coldRes.ok, true);
    assert.equal(coldRes.status, 200);
    assert.equal(coldRes.attempts, 3);
    assert.equal(warns.length, 2);
    assert.equal(logs.length, 1);
    assert.equal(errors.length, 0);
    assert.ok(logs[0].endsWith(target), 'query parameter stripped from log output');
    assert.ok(!logs.join('').includes('should-not-log'));

    // 2. HTML fallback page with 200 status fails validation without endless retries
    mode = 'html';
    const htmlRes = await runKeepAliveOnce({
      url: target,
      maxAttempts: 3,
      retryDelaysMs: [5, 5],
      log: () => {},
      warn: () => {},
      error: () => {},
    });
    assert.equal(htmlRes.ok, false);
    assert.equal(htmlRes.reason, 'unexpected_html_response');

    // 3. Timeout triggers bounded retries and fails cleanly when server stays unresponsive
    mode = 'slow';
    const timeoutRes = await runKeepAliveOnce({
      url: target,
      maxAttempts: 2,
      retryDelaysMs: [5],
      timeoutMs: 500,
      log: () => {},
      warn: () => {},
      error: () => {},
    });
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.reason, 'timeout');
    assert.equal(timeoutRes.attempts, 2);

    // 4. Watch mode executes periodic probes and stops cleanly
    mode = 'ok';
    let watchSuccesses = 0;
    const watcher = runKeepAliveWatch({
      url: target,
      intervalMs: 30,
      allowFastIntervalForTests: true,
      maxAttempts: 1,
      log: () => { watchSuccesses += 1; },
      warn: () => {},
      error: () => {},
    });
    await new Promise((resolve) => setTimeout(resolve, 110));
    watcher.stop();
    assert.ok(watchSuccesses >= 2);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('GitHub Actions keep-alive workflow schedules 10-minute external probes to Render /health', () => {
  const wfPath = path.join(__dirname, '..', '..', '.github', 'workflows', 'backend-keepalive.yml');
  assert.equal(fs.existsSync(wfPath), true);
  const content = fs.readFileSync(wfPath, 'utf8');
  assert.match(content, /cron:\s*'4,14,24,34,44,54 \* \* \* \*'/);
  assert.match(content, /workflow_dispatch:/);
  assert.match(content, /https:\/\/minor-travex\.onrender\.com\/health/);
  assert.match(content, /scripts\/keepalive\.mjs --once/);
});

test('keepalive CLI subprocess stays alive across retry sleep and exits 0 after recovery or 1 on failure', async () => {
  const { spawn } = require('node:child_process');
  const scriptPath = path.join(__dirname, '..', '..', 'scripts', 'keepalive.mjs');

  let calls = 0;
  let alwaysFail = false;
  const srv = http.createServer((req, res) => {
    calls += 1;
    if (alwaysFail || calls === 1) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'starting' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${srv.address().port}/health`;

  const runCli = (extraArgs = [], env = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, '--once', '--url', url, ...extraArgs], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });

  try {
    // Attempt 1 -> 503, sleeps 5s, Attempt 2 -> 200 OK (must NOT exit 0 early during sleep)
    const recovered = await runCli([], { KEEPALIVE_MAX_ATTEMPTS: '2' });
    assert.equal(recovered.code, 0);
    assert.equal(calls, 2);
    assert.match(recovered.stderr, /attempt=1\/2 failed reason=http_503/);
    assert.match(recovered.stdout, /OK status=200 .* attempt=2/);

    // Persistent 503 must exit 1 after exhausting retries
    alwaysFail = true;
    const failed = await runCli(['--timeout-ms', '1000'], { KEEPALIVE_MAX_ATTEMPTS: '1' });
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /ERROR unreachable/);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((resolve) => srv.close(resolve));
  }
});
