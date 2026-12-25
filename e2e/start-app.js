// Starts the production build of TraveX for end-to-end tests: an isolated temporary mongod
// instance in a temp folder (connected via MONGODB_URI with ALLOW_EMBEDDED_DB disabled in production),
// the built client served by Express, and the AI provider pointed at the local stub (e2e/ai-stub.js).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const backendDir = path.join(__dirname, '..', 'backend');
const { MongoMemoryServer } = require(require.resolve('mongodb-memory-server', { paths: [backendDir] }));

async function start() {
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-e2e-db-'));
  process.env.MONGOMS_DOWNLOAD_DIR = process.env.MONGOMS_DOWNLOAD_DIR
    || path.join(backendDir, '.cache', 'mongodb-binaries');
  const dbPort = Number(process.env.E2E_DB_PORT || '5197');
  const mongod = await MongoMemoryServer.create({
    instance: { dbPath, storageEngine: 'wiredTiger', port: dbPort },
  });
  const mongoUri = mongod.getUri('travex');

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: process.env.E2E_APP_PORT || '5198',
    MONGODB_URI: mongoUri,
    DB_NAME: 'travex',
    ALLOW_EMBEDDED_DB: '',
    SEED_ON_EMPTY: 'true',
    AUTO_MIGRATE: 'true',
    JWT_SECRET: 'e2e-only-secret-long-enough-for-production-mode',
    OTP_REQUESTS_PER_15_MIN: process.env.OTP_REQUESTS_PER_15_MIN || '100',
    LOGIN_FAILURES_PER_15_MIN: process.env.LOGIN_FAILURES_PER_15_MIN || '100',
    // Production disables demo accounts unless explicitly enabled via env.
    DEMO_ACCOUNTS_ENABLED: 'true',
    DEMO_ORGANIZER_EMAIL: 'organizer@travex.demo',
    DEMO_ORGANIZER_PASSWORD: process.env.DEMO_ORGANIZER_PASSWORD || 'Organizer@TraveX',
    DEMO_USER_EMAIL: 'user@travex.demo',
    DEMO_USER_PASSWORD: process.env.DEMO_USER_PASSWORD || 'User@Demo',
    ADMIN_BOOTSTRAP_EMAIL: 'admin@travex.test',
    ADMIN_BOOTSTRAP_PASSWORD: process.env.ADMIN_BOOTSTRAP_PASSWORD || 'TraveXAdmin#E2E2026!',
    FRONTEND_URL: `http://127.0.0.1:${process.env.E2E_APP_PORT || '5198'}`,
    AI_PROVIDER: 'openai',
    AI_API_KEY: 'e2e-stub-key',
    AI_BASE_URL: `http://127.0.0.1:${process.env.E2E_AI_PORT || '5199'}/v1`,
    AI_API_VERSION: '',
    AI_MODEL: 'stub-model',
    GOOGLE_CLIENT_ID: 'NOT_REQUIRED',
    GOOGLE_CLIENT_SECRET: 'NOT_REQUIRED',
    GOOGLE_CLOUD_SPEECH_API_KEY: 'NOT_REQUIRED',
    GOOGLE_CLOUD_TTS_API_KEY: 'NOT_REQUIRED',
    OPEN_METEO_API_KEY: 'NOT_REQUIRED',
    BREVO_SMS_ENABLED: 'false',
    BREVO_SMS_SENDER: 'TraveX',
    BREVO_API_KEY: 'xkeysib-e2e-stub-key',
    BREVO_SENDER_NAME: 'TraveX',
    BREVO_SENDER_EMAIL: 'noreply@travex.app',
    BREVO_API_BASE_URL: `http://127.0.0.1:${process.env.E2E_AI_PORT || '5199'}/brevo/v3`,
  };

  const child = spawn(process.execPath, [path.join(backendDir, 'src', 'server.js')], { env, stdio: 'inherit' });
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    try { await mongod.stop({ doCleanup: true }); } catch { /* ignore */ }
    try { fs.rmSync(dbPath, { recursive: true, force: true }); } catch { /* ignore */ }
  };
  process.on('SIGTERM', () => { stop().finally(() => process.exit(0)); });
  process.on('SIGINT', () => { stop().finally(() => process.exit(0)); });
  child.on('exit', (code) => {
    stop().finally(() => process.exit(code ?? 0));
  });
}

start().catch((err) => {
  console.error('[e2e/start-app] failed:', err);
  process.exit(1);
});
