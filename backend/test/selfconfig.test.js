const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { validateEnv } = require('../src/config/env');
const {
  emailStatus,
  sendEmail,
  setEmailSender,
  getBrevoEmailConfig,
  inspectBrevoEmailConfig,
  smsStatus,
  getBrevoSmsConfig,
  inspectBrevoSmsConfig,
} = require('../src/services/brevo');
const { getConfig: getAiConfig, status: aiStatus } = require('../src/services/ai/provider');
const { interpret } = require('../src/services/discovery/interpret');
const { connectDB, ensureDbConnected, disconnectDB, embeddedAllowed } = require('../src/config/db');

test('bootstrap-env: idempotently creates secrets, local defaults, clean Brevo config (no Nodemailer/Twilio), demo creds, and public-only frontend/.env', async () => {
  const { bootstrapEnvironment, parseEnvText } = await import('../../scripts/bootstrap-env.mjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-bootstrap-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'backend'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'frontend'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'backend', 'package.json'), '{"name":"travex-backend"}');
    fs.writeFileSync(path.join(tmpRoot, 'frontend', 'package.json'), '{"name":"travex-frontend"}');

    const first = await bootstrapEnvironment({ rootDir: tmpRoot, quiet: true });

    const be1 = parseEnvText(fs.readFileSync(first.backendEnvPath, 'utf8'));
    const fe1 = parseEnvText(fs.readFileSync(first.frontendEnvPath, 'utf8'));

    assert.ok(be1.JWT_SECRET.length >= 64);
    assert.ok(be1.EMAIL_WEBHOOK_SECRET.length >= 64);
    assert.ok(be1.APP_ENCRYPTION_KEY.length >= 64);
    assert.equal(be1.AI_PROVIDER, 'local');
    assert.equal(be1.AI_API_KEY, 'NOT_REQUIRED');
    assert.equal(be1.AI_MODEL, 'travex-local-nlp');
    assert.equal(be1.MAP_PROVIDER, 'leaflet');
    assert.equal(be1.GOOGLE_MAPS_API_KEY, 'NOT_REQUIRED');
    assert.equal(be1.BREVO_API_KEY, '');
    assert.equal(be1.BREVO_SENDER_NAME, 'TraveX');
    assert.equal(be1.BREVO_SENDER_EMAIL, '');
    assert.equal(be1.BREVO_SMS_ENABLED, 'false');
    assert.equal(be1.BREVO_SMS_SENDER, 'TraveX');
    assert.equal(be1.MAIL_HOST, undefined);
    assert.equal(be1.TWILIO_ACCOUNT_SID, undefined);
    assert.equal(be1.SMS_PROVIDER, undefined);
    assert.equal(be1.OTP_TTL_MINUTES, '3');
    assert.equal(be1.DEMO_ORGANIZER_EMAIL, 'organizer@travex.demo');
    assert.equal(be1.DEMO_USER_EMAIL, 'user@travex.demo');
    assert.ok(be1.DEMO_ORGANIZER_PASSWORD.length >= 16);
    assert.ok(be1.DEMO_USER_PASSWORD.length >= 16);

    assert.equal(fe1.VITE_API_BASE_URL, '/api');
    assert.equal(fe1.VITE_MAP_PROVIDER, 'leaflet');
    assert.equal(fe1.JWT_SECRET, undefined);
    assert.equal(fe1.BREVO_API_KEY, undefined);
    assert.equal(fe1.MONGODB_URI, undefined);

    const credsFile = fs.readFileSync(first.demoCredsPath, 'utf8');
    assert.ok(credsFile.includes(be1.DEMO_ORGANIZER_EMAIL));
    assert.ok(credsFile.includes(be1.DEMO_ORGANIZER_PASSWORD));
    assert.ok(credsFile.includes(be1.DEMO_USER_EMAIL));
    assert.ok(credsFile.includes(be1.DEMO_USER_PASSWORD));

    const second = await bootstrapEnvironment({ rootDir: tmpRoot, quiet: true });
    const be2 = parseEnvText(fs.readFileSync(second.backendEnvPath, 'utf8'));
    assert.equal(be2.JWT_SECRET, be1.JWT_SECRET);
    assert.equal(be2.EMAIL_WEBHOOK_SECRET, be1.EMAIL_WEBHOOK_SECRET);
    assert.equal(be2.APP_ENCRYPTION_KEY, be1.APP_ENCRYPTION_KEY);
    assert.equal(be2.DEMO_ORGANIZER_PASSWORD, be1.DEMO_ORGANIZER_PASSWORD);
    assert.equal(be2.DEMO_USER_PASSWORD, be1.DEMO_USER_PASSWORD);
    assert.equal(second.changes.length, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('bootstrap-env: strips legacy Nodemailer and Twilio variables and migrates sender email to Brevo', async () => {
  const { bootstrapEnvironment, parseEnvText } = await import('../../scripts/bootstrap-env.mjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-legacy-strip-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'backend'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'frontend'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'backend', 'package.json'), '{"name":"travex-backend"}');
    fs.writeFileSync(path.join(tmpRoot, 'frontend', 'package.json'), '{"name":"travex-frontend"}');
    fs.writeFileSync(
      path.join(tmpRoot, 'backend', '.env'),
      [
        'MAIL_PROVIDER=smtp',
        'MAIL_HOST=smtp.gmail.com',
        'MAIL_USER=old@gmail.com',
        'MAIL_PASS=oldpass',
        'MAIL_FROM_ADDRESS=sender@realmail.org',
        'SMS_PROVIDER=twilio',
        'TWILIO_ACCOUNT_SID=AC00000000000000000000000000000000',
        'TWILIO_AUTH_TOKEN=tok',
        'TWILIO_PHONE_NUMBER=+15550001111',
        'BREVO_API_KEY=xkeysib-existing-key',
      ].join('\n'),
    );

    const res = await bootstrapEnvironment({ rootDir: tmpRoot, quiet: true });
    const be = parseEnvText(fs.readFileSync(res.backendEnvPath, 'utf8'));
    assert.equal(be.BREVO_API_KEY, 'xkeysib-existing-key');
    assert.equal(be.BREVO_SENDER_EMAIL, 'sender@realmail.org');
    assert.equal(be.MAIL_HOST, undefined);
    assert.equal(be.MAIL_USER, undefined);
    assert.equal(be.MAIL_PASS, undefined);
    assert.equal(be.TWILIO_ACCOUNT_SID, undefined);
    assert.equal(be.SMS_PROVIDER, undefined);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Sentinel NOT_REQUIRED and local NLP AI search work without external API keys', async () => {
  const saved = {
    AI_PROVIDER: process.env.AI_PROVIDER,
    AI_API_KEY: process.env.AI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    AI_MODEL: process.env.AI_MODEL,
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    BREVO_SENDER_EMAIL: process.env.BREVO_SENDER_EMAIL,
    BREVO_SMS_ENABLED: process.env.BREVO_SMS_ENABLED,
    BREVO_SMS_SENDER: process.env.BREVO_SMS_SENDER,
  };
  try {
    process.env.AI_PROVIDER = 'local';
    process.env.AI_API_KEY = 'NOT_REQUIRED';
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.AI_MODEL = 'travex-local-nlp';
    process.env.BREVO_API_KEY = 'NOT_REQUIRED';
    process.env.BREVO_SENDER_EMAIL = '';
    process.env.BREVO_SMS_ENABLED = 'false';

    assert.equal(getAiConfig(), null);
    assert.deepEqual(aiStatus(), { configured: false, provider: 'local', model: 'travex-local-nlp', localFallback: true });
    assert.equal(getBrevoSmsConfig(), null);
    assert.equal(smsStatus().configured, false);

    const envReport = validateEnv({
      NODE_ENV: 'development',
      AI_PROVIDER: 'local',
      AI_API_KEY: 'NOT_REQUIRED',
      BREVO_SMS_ENABLED: 'false',
      MAP_PROVIDER: 'leaflet',
      GOOGLE_MAPS_API_KEY: 'NOT_REQUIRED',
    });
    assert.equal(envReport.capabilities.ai, false);
    assert.equal(envReport.capabilities.aiMode, 'local');
    assert.equal(envReport.capabilities.sms, false);

    const parsed = await interpret('Find an adventure trip to Manali from Indore under 15000 rupees for two people.', {
      places: [
        { slug: 'manali', name: 'Manali', kind: 'destination', aliases: [] },
        { slug: 'indore', name: 'Indore', kind: 'city', aliases: [] },
      ],
    });
    assert.equal(parsed.mode, 'basic');
    assert.equal(parsed.prefs.destination.slug, 'manali');
    assert.equal(parsed.prefs.departureCity.slug, 'indore');
    assert.equal(parsed.prefs.maxPrice, 15000);
    assert.equal(parsed.prefs.travellers, 2);
    assert.ok(parsed.prefs.moods.includes('adventure'));
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Brevo configuration strictly requires REST v3 API key and verified sender metadata without dev fallbacks', async () => {
  const saved = {
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    BREVO_SENDER_EMAIL: process.env.BREVO_SENDER_EMAIL,
    BREVO_SENDER_NAME: process.env.BREVO_SENDER_NAME,
    BREVO_SMS_ENABLED: process.env.BREVO_SMS_ENABLED,
    BREVO_SMS_SENDER: process.env.BREVO_SMS_SENDER,
  };
  setEmailSender(null);
  try {
    delete process.env.BREVO_API_KEY;
    delete process.env.BREVO_SENDER_EMAIL;
    assert.equal(getBrevoEmailConfig(), null);
    assert.equal(emailStatus().configured, false);

    const failRes = await sendEmail({ to: 'test@example.com', subject: 'OTP', text: 'Code' });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.status, 'FAILED');

    const smtpKeyCheck = inspectBrevoEmailConfig({
      BREVO_API_KEY: 'xsmtpsib-relay-only-not-rest',
      BREVO_SENDER_EMAIL: 'noreply@realmail.org',
    });
    assert.equal(smtpKeyCheck.configured, false);
    assert.deepEqual(smtpKeyCheck.invalidKeys, ['BREVO_API_KEY']);

    const validEmail = inspectBrevoEmailConfig({
      BREVO_API_KEY: 'xkeysib-valid-key',
      BREVO_SENDER_NAME: 'TraveX',
      BREVO_SENDER_EMAIL: 'noreply@realmail.org',
    });
    assert.equal(validEmail.configured, true);
    assert.equal(validEmail.config.provider, 'brevo');
    assert.equal(validEmail.config.from, 'TraveX <noreply@realmail.org>');

    const badSmsSender = inspectBrevoSmsConfig({
      BREVO_API_KEY: 'xkeysib-valid-key',
      BREVO_SMS_ENABLED: 'true',
      BREVO_SMS_SENDER: 'Invalid Sender Name With Spaces',
    });
    assert.equal(badSmsSender.configured, false);
    assert.deepEqual(badSmsSender.invalidKeys, ['BREVO_SMS_SENDER']);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('connectDB falls back to embedded DB in development when external MongoDB host is unreachable', async () => {
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-dbfallback-'));
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    MONGODB_URI: process.env.MONGODB_URI,
    ALLOW_EMBEDDED_DB: process.env.ALLOW_EMBEDDED_DB,
    EMBEDDED_DB_PATH: process.env.EMBEDDED_DB_PATH,
  };
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.ALLOW_EMBEDDED_DB;
    assert.equal(embeddedAllowed(), false);

    process.env.NODE_ENV = 'development';
    assert.equal(embeddedAllowed(), true);
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/travex-unreachable';
    process.env.EMBEDDED_DB_PATH = tmpDb;
    const conn = await connectDB();
    assert.equal(conn.mode, 'embedded');
  } finally {
    await disconnectDB().catch(() => {});
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDb, { recursive: true, force: true });
  }
});

test('Vercel root/frontend configs and ensureDbConnected serverless adapter load cleanly', async () => {
  const rootDir = path.join(__dirname, '..', '..');
  const rootVercel = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
  const frontVercel = JSON.parse(fs.readFileSync(path.join(rootDir, 'frontend', 'vercel.json'), 'utf8'));
  assert.equal(rootVercel.outputDirectory, 'frontend/dist');
  assert.ok(rootVercel.rewrites.some((r) => r.source === '/api/(.*)' && r.destination === '/api/index'));
  assert.ok(rootVercel.rewrites.some((r) => r.source === '/uploads/(.*)' && r.destination === '/api/index'));
  assert.ok(rootVercel.headers.some((h) => h.source === '/assets/(.*)'));
  assert.equal(frontVercel.outputDirectory, 'dist');
  assert.ok(frontVercel.headers.some((h) => h.source === '/assets/(.*)'));

  const vercelHandler = require('../../api/index.js');
  assert.equal(typeof vercelHandler, 'function');
  assert.equal(typeof ensureDbConnected, 'function');
  assert.equal(rootVercel.fluid, true);
  assert.equal(rootVercel.functions?.['api/index.js']?.maxDuration, 60);
  assert.ok(String(rootVercel.installCommand || '').includes('npm ci --prefix backend'));
  assert.ok(String(rootVercel.installCommand || '').includes('--prefix frontend'));
  assert.ok(rootVercel.headers.some((h) => h.source === '/'));
});

test('Version metadata, preview-safe public URL resolution, and sync headers work consistently', async () => {
  const http = require('http');
  const { API_VERSION, getVersionInfo } = require('../src/config/version');
  const { resolvePublicBaseUrl } = require('../src/config/origins');
  const app = require('../src/app');

  const meta = getVersionInfo({
    VERCEL_DEPLOYMENT_ID: 'dpl_test123',
    VERCEL_GIT_COMMIT_SHA: 'abcdef1234567890',
    VERCEL_ENV: 'preview',
    VERCEL_SKEW_PROTECTION_ENABLED: '1',
  });
  assert.equal(meta.apiVersion, API_VERSION);
  assert.equal(meta.deploymentId, 'dpl_test123');
  assert.equal(meta.commitSha, 'abcdef1234567890');
  assert.equal(meta.environment, 'preview');
  assert.equal(meta.skewProtectionEnabled, true);

  assert.equal(
    resolvePublicBaseUrl(
      { headers: { host: 'trave-x-git-feat.vercel.app', 'x-forwarded-proto': 'https' } },
      { VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'trave-x-git-feat.vercel.app', FRONTEND_URL: 'https://trave-x.vercel.app' },
    ),
    'https://trave-x-git-feat.vercel.app',
  );
  assert.equal(
    resolvePublicBaseUrl(
      { headers: { host: 'trave-x.vercel.app', 'x-forwarded-proto': 'https' } },
      { VERCEL_ENV: 'production', FRONTEND_URL: 'https://trave-x.vercel.app' },
    ),
    'https://trave-x.vercel.app',
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const verRes = await fetch(`${base}/api/version`);
    assert.equal(verRes.status, 200);
    assert.equal(verRes.headers.get('x-api-version'), API_VERSION);
    assert.ok(verRes.headers.get('x-app-version'));
    assert.ok(verRes.headers.get('x-deployment-id'));
    assert.ok(['0', '1'].includes(verRes.headers.get('x-realtime-ws')));
    const verJson = await verRes.json();
    assert.equal(verJson.success, true);
    assert.equal(verJson.data.apiVersion, API_VERSION);

    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');
    assert.equal(healthRes.headers.get('x-api-version'), API_VERSION);
    assert.ok(healthRes.headers.get('x-deployment-id'));
    const healthJson = await healthRes.json();
    assert.equal(healthJson.data?.apiVersion, API_VERSION);
    assert.equal(healthJson.data?.ready, true);
    assert.equal(healthJson.data?.state, 'ready');
    assert.equal(typeof healthJson.data?.uptimeSec, 'number');

    const readyRes = await fetch(`${base}/api/health/ready`);
    assert.equal(readyRes.headers.get('cache-control'), 'no-store');
    assert.equal(readyRes.status, 200);

    const capRes = await fetch(`${base}/api/auth/capabilities`);
    assert.equal(capRes.status, 200);
    const capJson = await capRes.json();
    assert.equal(capJson.data?.google?.flow, 'gis_id_token');
    assert.equal(capJson.data?.google?.authorizedOriginRequired, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('build.mjs detects missing backend/frontend dependencies and skips postinstall outside Render', async () => {
  const {
    hasPackageInstalled,
    needsBackendInstall,
    needsFrontendInstall,
    buildProject,
  } = await import('../../scripts/build.mjs');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-build-check-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'backend'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'frontend'), { recursive: true });
    assert.equal(needsBackendInstall(tmpRoot), true);
    assert.equal(needsFrontendInstall(tmpRoot), true);

    const skipped = buildProject({ rootDir: tmpRoot, postinstall: true, env: {} });
    assert.equal(skipped.skipped, true);

    const realRoot = path.join(__dirname, '..', '..');
    assert.equal(hasPackageInstalled(path.join(realRoot, 'frontend'), 'vite'), true);
    assert.equal(needsBackendInstall(realRoot), false);
    assert.equal(needsFrontendInstall(realRoot), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('run-all.mjs parses flags and executes verification steps in order', async () => {
  const { parseRunAllArgs, runAll } = await import('../../scripts/run-all.mjs');
  const parsed = parseRunAllArgs(['--skip-e2e', '--quiet']);
  assert.equal(parsed.skipE2e, true);
  assert.equal(parsed.skipLint, false);
  assert.equal(parsed.quiet, true);

  const executed = [];
  const results = await runAll({
    ...parsed,
    runBootstrap: async () => { executed.push('bootstrap'); },
    runScript: async (name) => { executed.push(name); },
  });
  assert.deepEqual(executed, ['bootstrap', 'lint', 'test', 'build']);
  assert.equal(results.find((r) => r.name === 'test:e2e')?.status, 'skipped');
});
