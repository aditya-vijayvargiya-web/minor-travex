const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');

const envPath = path.join(__dirname, '..', '.env');
if (process.env.NODE_ENV !== 'test' && fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath, quiet: true });
}
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

const { initObservability, captureException } = require('./services/observability');
if (process.env.NODE_ENV !== 'test') {
  initObservability();
}

const { validateEnv } = require('./config/env');
const { resolveJwtSecret } = require('./config/secrets');
const { ensureDbConnected } = require('./config/db');
const { seedIfEmpty, rotatePublicDemoPasswords } = require('./seedData');
const { bootstrapAdminFromEnv } = require('./bootstrapAdmin');
const { runFoundation } = require('./migrations/v0_1');
const { initRedis } = require('./services/cache');
const app = require('./app');

if (process.env.NODE_ENV !== 'test') {
  validateEnv();
  const { secret, warning } = resolveJwtSecret();
  process.env.JWT_SECRET = secret;
  if (warning) console.warn(warning);
}

let bootPromise = null;
let initializedForConnection = false;

async function ensureServerlessReady() {
  if (mongoose.connection.readyState === 1 && initializedForConnection) {
    return;
  }
  if (!bootPromise) {
    bootPromise = (async () => {
      try {
        app.locals.db = { ready: false, error: null, state: 'connecting' };
        const [{ mode }] = await Promise.all([
          ensureDbConnected(),
          initRedis().catch(() => {}),
        ]);
        if (!initializedForConnection) {
          if (process.env.SEED_ON_EMPTY === 'true') {
            await seedIfEmpty();
          }
          if (process.env.DEMO_ACCOUNTS_ENABLED === 'true') {
            await rotatePublicDemoPasswords().catch(() => {});
          }
          if (process.env.ADMIN_BOOTSTRAP_EMAIL && process.env.ADMIN_BOOTSTRAP_PASSWORD) {
            await bootstrapAdminFromEnv().catch(() => {});
          }
          if (process.env.AUTO_MIGRATE !== 'false') {
            await runFoundation({ log: console.log, fastPath: true });
          }
          initializedForConnection = true;
        }
        app.locals.db = { ready: true, mode, error: null, state: 'ready' };
      } catch (err) {
        captureException(err, { area: 'vercel_bootstrap' });
        app.locals.db = { ready: false, mode: 'external', error: err?.message || 'Database connection failed', state: 'error' };
        throw err;
      } finally {
        bootPromise = null;
      }
    })();
  }
  await bootPromise;
}

function hasAuthCredentials(req) {
  const cookieHeader = String(req?.headers?.cookie || '');
  const authHeader = String(req?.headers?.authorization || '');
  return /(?:^|;\s*)token=/.test(cookieHeader) || /^Bearer\s+/i.test(authHeader);
}

function canSkipDbBoot(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;
  const pathname = String(req?.url || '').split('?')[0].replace(/\/+$/, '');
  if (pathname === '/health' || pathname === '/api/version' || pathname === '/api/auth/csrf' || pathname === '/api/auth/capabilities') {
    return true;
  }
  if (pathname === '/api/auth/me' && !hasAuthCredentials(req)) {
    return true;
  }
  return false;
}

module.exports = async function vercelHandler(req, res) {
  if (!canSkipDbBoot(req)) {
    try {
      await ensureServerlessReady();
    } catch {
      // Allow app.js DB gate / health endpoints to return structured 503 with CORS headers preserved
    }
  }
  return app(req, res);
};
