require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const { initObservability, recordDbError, captureException } = require('./services/observability');
initObservability();

const http = require('http');
const mongoose = require('mongoose');
const { validateEnv } = require('./config/env');
const { watchDevEnvFile } = require('./utils/envFile');
const { verifyMailTransport, flushPendingEmails, resetCachedTransport } = require('./services/email.service');
const { smsStatus } = require('./services/notifications/sms');
const { connectDB, disconnectDB } = require('./config/db');
const { resolveJwtSecret } = require('./config/secrets');
const { seedIfEmpty, rotatePublicDemoPasswords } = require('./seedData');
const { bootstrapAdminFromEnv } = require('./bootstrapAdmin');
const { runFoundation } = require('./migrations/v0_1');
const { expireStaleBookings } = require('./services/bookings');
const { completeFinishedTrips } = require('./services/notifications/dispatcher');
const { initRedis, closeRedis } = require('./services/cache');
const { attachRealtime, closeRealtime } = require('./realtime');

validateEnv();

// Never crash-loop on a bad secret: hosts like Render keep restarting a crashed app and every
// request just hangs. A missing, example or (in production) short secret is replaced by a random
// per-process one, with a loud warning.
{
  const { secret, warning } = resolveJwtSecret();
  process.env.JWT_SECRET = secret;
  if (warning) console.warn(warning);
}

const app = require('./app');

const PORT = process.env.PORT || 5050;
const RETRY_MS = 15000;

// Mask credentials before logging a connection string.
const safeUri = (uri) => String(uri || '').replace(/\/\/[^@/]+@/, '//***@');

function explain(err) {
  const msg = String(err && err.message);
  if (/ENOTFOUND|querySrv|EAI_AGAIN/i.test(msg)) {
    return `Could not find the MongoDB host (${safeUri(process.env.MONGODB_URI)}). Check that MONGODB_URI is correct and the cluster still exists.`;
  }
  if (/auth|Authentication failed/i.test(msg)) return 'MongoDB rejected the username or password in MONGODB_URI.';
  if (/timed out|Server selection|ECONNREFUSED/i.test(msg)) {
    return 'Could not connect to MongoDB. Check MONGODB_URI and that the cluster allows connections from this server (Atlas Network Access).';
  }
  return msg;
}

// Connect in the background and keep retrying, so the API answers with a clear 503
// instead of the process exiting and the host restarting it in a loop.
async function connectWithRetry() {
  for (;;) {
    try {
      // eslint-disable-next-line no-await-in-loop -- sequential database connection in retry loop
      const { mode } = await connectDB();
      app.locals.db = { ready: false, mode, error: null, state: 'seeding' };
      if (process.env.SEED_ON_EMPTY !== 'false' && (mode === 'embedded' || process.env.SEED_ON_EMPTY === 'true')) {
        // eslint-disable-next-line no-await-in-loop -- sequential seed check after connection
        await seedIfEmpty();
      }
      // Deployments seeded before v0.3.0 gave demo accounts the README password; enforce rotation flag.
      // eslint-disable-next-line no-await-in-loop -- sequential step after database connection
      await rotatePublicDemoPasswords();
      // Optional env-driven admin bootstrap (never a public demo account).
      // eslint-disable-next-line no-await-in-loop -- sequential step after database connection
      await bootstrapAdminFromEnv();
      // Content directory + package links + confirmed-seat counters (idempotent, non-destructive).
      if (process.env.AUTO_MIGRATE !== 'false') {
        // eslint-disable-next-line no-await-in-loop -- sequential migration after database connection
        await runFoundation({ log: console.log });
      }
      // eslint-disable-next-line no-await-in-loop -- release expired holds & complete finished trips on startup
      await Promise.all([expireStaleBookings().catch(() => {}), completeFinishedTrips().catch(() => {})]);
      app.locals.db = { ready: true, mode, error: null, state: 'ready' };
      mongoose.connection.on('disconnected', () => {
        if (app.locals.db?.ready) {
          app.locals.db = {
            ready: false,
            mode,
            error: 'Temporarily disconnected from the database; reconnecting automatically.',
            state: 'reconnecting',
          };
          console.warn('[db] connection lost; waiting for MongoDB driver reconnect');
        }
      });
      mongoose.connection.on('reconnected', () => {
        app.locals.db = { ready: true, mode, error: null, state: 'ready' };
        console.log('[db] reconnected cleanly');
      });
      mongoose.connection.on('error', (connErr) => {
        recordDbError(connErr, { subsystem: 'mongoose_runtime' });
        console.warn('[db] runtime connection warning:', explain(connErr));
      });
      console.log('[travex] database ready');
      return;
    } catch (err) {
      recordDbError(err, { subsystem: 'startup_connect' });
      const reason = explain(err);
      app.locals.db = { ready: false, error: reason, state: 'error' };
      console.error(`[db] ${reason} Retrying in ${RETRY_MS / 1000}s.`);
      // eslint-disable-next-line no-await-in-loop -- backoff delay before reconnect attempt
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }
}

function start() {
  app.locals.db = { ready: false, error: null, state: 'starting' };
  const server = http.createServer(app);
  server.listen(PORT, '0.0.0.0', () => {
    const publicBase = process.env.RENDER_EXTERNAL_URL || process.env.BACKEND_URL;
    if (process.env.NODE_ENV === 'production') {
      console.log(`[travex] listening on port ${PORT}${publicBase ? ` (${publicBase})` : ''}`);
    } else {
      console.log(`[travex] listening on http://localhost:${PORT}`);
    }
  });
  Promise.resolve()
    .then(() => initRedis())
    .catch(() => {})
    .finally(() => {
      attachRealtime(server)
        .then(() => console.log('[realtime] Socket.IO gateway ready'))
        .catch((err) => console.warn('[realtime] setup warning:', err?.message || err));
    });
  if (process.env.NODE_ENV !== 'test') {
    verifyMailTransport().then((r) => {
      if (r.ok) {
        console.log(`[mail] SMTP transport verified (${r.host || r.provider}${r.simulated ? ', dev-fallback' : ''})`);
      } else {
        console.warn(`[mail] SMTP not ready (${r.provider}): ${r.error}`);
      }
    }).catch(() => {});
    const initialSms = smsStatus();
    if (initialSms.configured) {
      console.log(`[sms] Twilio Live SMS ready (${initialSms.provider})`);
    } else if (initialSms.provider === 'twilio' && initialSms.reason) {
      console.warn(`[sms] Twilio Live SMS unavailable: ${initialSms.reason}`);
    }
  }
  connectWithRetry();
  const stopWatchingEnv = watchDevEnvFile({
    onChange: (changed) => {
      if (changed.some((k) => /^MAIL_/i.test(k))) {
        resetCachedTransport();
        verifyMailTransport().then((r) => {
          if (r.ok) {
            console.log(`[mail] reloaded backend/.env -> SMTP verified (${r.host || r.provider})`);
          }
        }).catch(() => {});
      }
      if (changed.some((k) => /^(SMS_PROVIDER|TWILIO_)/i.test(k))) {
        const nextSms = smsStatus();
        if (nextSms.configured) {
          console.log(`[sms] reloaded backend/.env -> SMS gateway active (${nextSms.provider})`);
        } else {
          console.warn(`[sms] reloaded backend/.env -> SMS unavailable: ${nextSms.reason || nextSms.provider}`);
        }
      }
    },
  });

  const expiryIntervalMs = Math.max(60000, Number(process.env.BOOKING_EXPIRY_SWEEP_MS) || 5 * 60 * 1000);
  const expiryTimer = setInterval(() => {
    if (app.locals.db?.ready) {
      expireStaleBookings().catch(() => {});
      completeFinishedTrips().catch(() => {});
    }
  }, expiryIntervalMs);
  expiryTimer.unref?.();

  let closing = false;
  const shutdown = (signal) => async () => {
    if (closing) return;
    closing = true;
    stopWatchingEnv();
    clearInterval(expiryTimer);
    await flushPendingEmails().catch(() => {});
    resetCachedTransport();
    await closeRealtime().catch(() => {});
    server.close();
    await closeRedis().catch(() => {});
    await disconnectDB().catch(() => {});
    // nodemon's default restart signal: re-raise it so nodemon knows we're done.
    if (signal === 'SIGUSR2') process.kill(process.pid, 'SIGUSR2');
    else process.exit(0);
  };
  process.on('unhandledRejection', (reason) => {
    captureException(reason instanceof Error ? reason : new Error(String(reason)), { subsystem: 'process_unhandled_rejection' });
  });
  process.on('SIGINT', shutdown('SIGINT'));
  process.on('SIGTERM', shutdown('SIGTERM'));
  process.once('SIGUSR2', shutdown('SIGUSR2'));
}

start();
