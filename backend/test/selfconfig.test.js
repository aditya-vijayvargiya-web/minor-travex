const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { validateEnv } = require('../src/config/env');
const { getMailConfig, isDevMailFallbackActive, isEtherealConfig, normalizeSmtpHost, normalizeSmtpPass } = require('../src/config/email.config');
const { sendEmail, mailStatus, setEmailSender } = require('../src/services/email.service');
const { smsStatus, getSmsConfig } = require('../src/services/notifications/sms');
const { getConfig: getAiConfig, status: aiStatus } = require('../src/services/ai/provider');
const { interpret } = require('../src/services/discovery/interpret');
const { connectDB, ensureDbConnected, disconnectDB, embeddedAllowed } = require('../src/config/db');

test('bootstrap-env: idempotently creates secrets, local defaults, clean SMTP config (no Ethereal), demo creds, and public-only frontend/.env', async () => {
  const { bootstrapEnvironment, parseEnvText } = await import('../../scripts/bootstrap-env.mjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-bootstrap-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'backend'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'frontend'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'backend', 'package.json'), '{"name":"travex-backend"}');
    fs.writeFileSync(path.join(tmpRoot, 'frontend', 'package.json'), '{"name":"travex-frontend"}');

    let ethCalls = 0;
    const first = await bootstrapEnvironment({
      rootDir: tmpRoot,
      quiet: true,
      createTestAccountFn: async () => {
        ethCalls += 1;
        return { user: 'eth-user-1@ethereal.email', pass: 'eth-pass-1', smtp: { host: 'smtp.ethereal.email', port: 587, secure: false } };
      },
      verifyMailFn: async () => true,
    });

    assert.equal(ethCalls, 0);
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
    assert.equal(be1.SMS_PROVIDER, 'disabled');
    assert.equal(be1.MAIL_PROVIDER, 'smtp');
    assert.equal(be1.MAIL_HOST, '');
    assert.equal(be1.MAIL_USER, '');
    assert.equal(be1.OTP_TTL_MINUTES, '3');
    assert.equal(be1.DEMO_ORGANIZER_EMAIL, 'organizer@travex.demo');
    assert.equal(be1.DEMO_USER_EMAIL, 'user@travex.demo');
    assert.ok(be1.DEMO_ORGANIZER_PASSWORD.length >= 16);
    assert.ok(be1.DEMO_USER_PASSWORD.length >= 16);

    assert.equal(fe1.VITE_API_BASE_URL, '/api');
    assert.equal(fe1.VITE_MAP_PROVIDER, 'leaflet');
    assert.equal(fe1.JWT_SECRET, undefined);
    assert.equal(fe1.MAIL_PASS, undefined);
    assert.equal(fe1.MONGODB_URI, undefined);

    const credsFile = fs.readFileSync(first.demoCredsPath, 'utf8');
    assert.ok(credsFile.includes(be1.DEMO_ORGANIZER_EMAIL));
    assert.ok(credsFile.includes(be1.DEMO_ORGANIZER_PASSWORD));
    assert.ok(credsFile.includes(be1.DEMO_USER_EMAIL));
    assert.ok(credsFile.includes(be1.DEMO_USER_PASSWORD));

    // Repeat execution is strictly idempotent and preserves existing values without calling Ethereal
    const second = await bootstrapEnvironment({
      rootDir: tmpRoot,
      quiet: true,
      createTestAccountFn: async () => {
        ethCalls += 1;
        return { user: 'should-not-happen', pass: 'nope' };
      },
    });
    const be2 = parseEnvText(fs.readFileSync(second.backendEnvPath, 'utf8'));
    assert.equal(ethCalls, 0);
    assert.equal(be2.JWT_SECRET, be1.JWT_SECRET);
    assert.equal(be2.EMAIL_WEBHOOK_SECRET, be1.EMAIL_WEBHOOK_SECRET);
    assert.equal(be2.APP_ENCRYPTION_KEY, be1.APP_ENCRYPTION_KEY);
    assert.equal(be2.MAIL_PROVIDER, 'smtp');
    assert.equal(be2.DEMO_ORGANIZER_PASSWORD, be1.DEMO_ORGANIZER_PASSWORD);
    assert.equal(be2.DEMO_USER_PASSWORD, be1.DEMO_USER_PASSWORD);
    assert.equal(second.changes.length, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('bootstrap-env: strips legacy Ethereal test accounts and preserves real SMTP credentials', async () => {
  const { bootstrapEnvironment, parseEnvText } = await import('../../scripts/bootstrap-env.mjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-real-smtp-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'backend'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'frontend'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'backend', 'package.json'), '{"name":"travex-backend"}');
    fs.writeFileSync(path.join(tmpRoot, 'frontend', 'package.json'), '{"name":"travex-frontend"}');
    fs.writeFileSync(path.join(tmpRoot, 'backend', '.env'), 'MAIL_PROVIDER=ethereal\nMAIL_HOST=smtp.ethereal.email\nMAIL_USER=old@ethereal.email\nMAIL_PASS=oldpass\n');

    const res = await bootstrapEnvironment({ rootDir: tmpRoot, quiet: true });
    const be = parseEnvText(fs.readFileSync(res.backendEnvPath, 'utf8'));
    assert.equal(be.MAIL_PROVIDER, 'smtp');
    assert.equal(be.MAIL_HOST, '');
    assert.equal(be.MAIL_USER, '');
    assert.equal(be.MAIL_PASS, '');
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
    SMS_PROVIDER: process.env.SMS_PROVIDER,
    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
    TWILIO_PHONE_NUMBER: process.env.TWILIO_PHONE_NUMBER,
  };
  try {
    process.env.AI_PROVIDER = 'local';
    process.env.AI_API_KEY = 'NOT_REQUIRED';
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.AI_MODEL = 'travex-local-nlp';
    process.env.SMS_PROVIDER = 'twilio';
    process.env.TWILIO_ACCOUNT_SID = 'NOT_REQUIRED';
    process.env.TWILIO_AUTH_TOKEN = 'NOT_REQUIRED';
    process.env.TWILIO_PHONE_NUMBER = 'NOT_REQUIRED';

    assert.equal(getAiConfig(), null);
    assert.deepEqual(aiStatus(), { configured: false, provider: 'local', model: 'travex-local-nlp', localFallback: true });
    assert.equal(getSmsConfig(), null);
    assert.equal(smsStatus().configured, false);

    const envReport = validateEnv({
      NODE_ENV: 'development',
      AI_PROVIDER: 'local',
      AI_API_KEY: 'NOT_REQUIRED',
      SMS_PROVIDER: 'disabled',
      TWILIO_ACCOUNT_SID: 'NOT_REQUIRED',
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

test('Mail dev-fallback works in development only and is strictly blocked in production', async () => {
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    MAIL_PROVIDER: process.env.MAIL_PROVIDER,
    MAIL_HOST: process.env.MAIL_HOST,
    MAIL_USER: process.env.MAIL_USER,
    MAIL_PASS: process.env.MAIL_PASS,
  };
  setEmailSender(null);
  try {
    process.env.NODE_ENV = 'development';
    process.env.MAIL_PROVIDER = 'dev-fallback';
    delete process.env.MAIL_HOST;
    delete process.env.MAIL_USER;
    delete process.env.MAIL_PASS;

    assert.equal(isDevMailFallbackActive(), true);
    assert.equal(getMailConfig(), null);
    assert.deepEqual(mailStatus(), { configured: true, provider: 'dev-fallback', simulated: true });
    const devRes = await sendEmail({ to: 'test@example.com', subject: 'OTP', text: 'Code' });
    assert.equal(devRes.ok, true);
    assert.equal(devRes.status, 'DEV_FALLBACK');
    assert.equal(devRes.simulated, true);

    // Production refuses dev-fallback strictly
    process.env.NODE_ENV = 'production';
    assert.equal(isDevMailFallbackActive(), false);
    assert.equal(mailStatus().configured, false);
    const prodRes = await sendEmail({ to: 'test@example.com', subject: 'OTP', text: 'Code' });
    assert.equal(prodRes.ok, false);
    assert.equal(prodRes.status, 'FAILED');

    // Remote SMTP config overrides .local placeholder from address with authenticated user address
    const gmailCfg = getMailConfig({
      MAIL_PROVIDER: 'ethereal',
      MAIL_HOST: 'smtp.gmail.com',
      MAIL_PORT: '587',
      MAIL_USER: 'sender@gmail.com',
      MAIL_PASS: 'app-password',
      MAIL_FROM_NAME: 'TraveX',
      MAIL_FROM_ADDRESS: 'noreply@travex.local',
    });
    assert.equal(gmailCfg.provider, 'smtp');
    assert.equal(gmailCfg.fromAddress, 'sender@gmail.com');
    assert.equal(gmailCfg.from, 'TraveX <sender@gmail.com>');

    const ethCfg = getMailConfig({
      MAIL_PROVIDER: 'ethereal',
      MAIL_HOST: 'smtp.ethereal.email',
      MAIL_PORT: '587',
      MAIL_USER: 'sandbox@ethereal.email',
      MAIL_PASS: 'pass',
    });
    assert.equal(ethCfg, null, 'Ethereal test transport is disabled');

    // Production validateEnv rejects Ethereal & dev-fallback explicitly
    const ethProdReport = validateEnv({
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.mongodb.net/travex',
      JWT_SECRET: 'x'.repeat(40),
      MAIL_PROVIDER: 'ethereal',
      MAIL_HOST: 'smtp.ethereal.email',
    });
    assert.equal(isEtherealConfig({ MAIL_PROVIDER: 'ethereal' }), true);
    assert.ok(ethProdReport.missingRequired.some((m) => /ethereal/i.test(m)));

    // Gmail App Password normalization strips spaces and host sanitizer handles scheme/port
    assert.equal(normalizeSmtpPass('smtp.gmail.com', 'abcd efgh ijkl mnop'), 'abcdefghijklmnop');
    assert.equal(normalizeSmtpPass('smtp.custom.org', 'my secret pass'), 'my secret pass');
    assert.deepEqual(normalizeSmtpHost('smtps://smtp.gmail.com:465/'), { host: 'smtp.gmail.com', embeddedPort: 465 });

    const spacedGmail = getMailConfig({
      NODE_ENV: 'production',
      MAIL_PROVIDER: 'smtp',
      MAIL_HOST: 'smtp.gmail.com:587',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@gmail.com',
      MAIL_PASS: 'abcd efgh ijkl mnop',
    });
    assert.equal(spacedGmail.host, 'smtp.gmail.com');
    assert.equal(spacedGmail.port, 587);
    assert.equal(spacedGmail.secure, false);
    assert.equal(spacedGmail.requireTLS, true);
    assert.equal(spacedGmail.pass, 'abcdefghijklmnop');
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
});
