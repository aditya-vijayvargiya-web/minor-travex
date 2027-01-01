require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
if (!process.env.NODE_ENV && process.env.RENDER === 'true') {
  process.env.NODE_ENV = 'production';
}
const { initObservability, recordDbError, captureException } = require('./services/observability');
initObservability();

const http = require('http');
const mongoose = require('mongoose');
const { validateEnv } = require('./config/env');
const { watchDevEnvFile } = require('./utils/envFile');
const { verifyEmailTransport, flushPendingEmails, smsStatus, verifySmsTransport } = require('./services/brevo');
const { connectDB, disconnectDB, syncModelIndexes, areIndexesSynced } = require('./config/db');
const { resolveJwtSecret } = require('./config/secrets');
const { seedIfEmpty, rotatePublicDemoPasswords } = require('./seedData');
const { bootstrapAdminFromEnv } = require('./bootstrapAdmin');
const { runFoundation } = require('./migrations/v0_1');
const { expireStaleBookings } = require('./services/bookings');
const { completeFinishedTrips } = require('./services/notifications/dispatcher');
const { initRedis, closeRedis } = require('./services/cache');
const { warmPublicCatalogCache } = require('./services/cache/warmup');
const { attachRealtime, closeRealtime } = require('./realtime');
const { TripPackage } = require('./models');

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
const RETRY_BACKOFF_MS = [2000, 5000, 10000, 15000];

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

// Connect in the background and keep retrying, so the API answers cleanly instead of crash-looping.
// Existing production databases mark ready immediately after connectDB() and run maintenance
// and cache pre-warming in the background so cold Render boots serve traffic right away.
async function connectWithRetry(resolveInitialWait = () => {}) {
  let settledInitialWait = false;
  const finishInitialWait = () => {
    if (!settledInitialWait) {
      settledInitialWait = true;
      app.locals.waitForDbReady = null;
      resolveInitialWait();
    }
  };

  let retryIndex = 0;
  for (;;) {
    try {
      // eslint-disable-next-line no-await-in-loop -- sequential database connection in retry loop
      const { mode } = await connectDB();

      const mayNeedInitialSeed = process.env.SEED_ON_EMPTY !== 'false'
        && (mode === 'embedded' || process.env.SEED_ON_EMPTY === 'true');
      // eslint-disable-next-line no-await-in-loop -- fast existence check before exposing readiness on empty DBs
      const hasTrips = mayNeedInitialSeed ? await TripPackage.exists({}).catch(() => null) : true;
      const mustBlockForSeed = Boolean(mayNeedInitialSeed && !hasTrips);

      if (mustBlockForSeed) {
        app.locals.db = { ready: false, mode, error: null, state: 'seeding' };
        if (!areIndexesSynced() && process.env.SYNC_INDEXES_ON_COLD_START !== 'true') {
          // eslint-disable-next-line no-await-in-loop -- ensure indexes before seeding a brand-new DB
          await syncModelIndexes().catch(() => {});
        }
        // eslint-disable-next-line no-await-in-loop -- sequential seed on empty database
        await seedIfEmpty();
        // eslint-disable-next-line no-await-in-loop -- sequential rotation after seed
        await rotatePublicDemoPasswords();
        // eslint-disable-next-line no-await-in-loop -- sequential admin bootstrap
        await bootstrapAdminFromEnv();
        if (process.env.AUTO_MIGRATE !== 'false') {
          // eslint-disable-next-line no-await-in-loop -- sequential migration after initial seed
          await runFoundation({ log: console.log, fastPath: mode === 'external' });
        }
      }

      app.locals.db = { ready: true, mode, error: null, state: 'ready' };
      finishInitialWait();

      const markReady = () => {
        if (!app.locals.db?.ready) {
          app.locals.db = { ready: true, mode, error: null, state: 'ready' };
          console.log('[db] reconnected cleanly');
        }
      };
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
      mongoose.connection.on('reconnected', markReady);
      mongoose.connection.on('connected', markReady);
      mongoose.connection.on('error', (connErr) => {
        recordDbError(connErr, { subsystem: 'mongoose_runtime' });
        console.warn('[db] runtime connection warning:', explain(connErr));
      });

      const warmupDone = warmPublicCatalogCache({ log: console.log }).catch(() => {});
      const backgroundTasks = [
        expireStaleBookings().catch(() => {}),
        completeFinishedTrips().catch(() => {}),
        warmupDone,
      ];
      if (!mustBlockForSeed) {
        if (!areIndexesSynced() && process.env.SYNC_INDEXES_ON_COLD_START !== 'true') {
          backgroundTasks.push(warmupDone.then(() => syncModelIndexes()).catch(() => {}));
        }
        backgroundTasks.push(
          rotatePublicDemoPasswords().catch(() => {}),
          bootstrapAdminFromEnv().catch(() => {}),
        );
        if (process.env.AUTO_MIGRATE !== 'false') {
          backgroundTasks.push(runFoundation({ log: console.log, fastPath: mode === 'external' }).catch((err) => {
            console.warn('[migrate] background foundation check warning:', err?.message || err);
          }));
        }
      }
      Promise.allSettled(backgroundTasks).catch(() => {});

      console.log('[travex] database ready');
      return;
    } catch (err) {
      recordDbError(err, { subsystem: 'startup_connect' });
      const reason = explain(err);
      app.locals.db = { ready: false, error: reason, state: 'error' };
      finishInitialWait();
      const delayMs = RETRY_BACKOFF_MS[Math.min(retryIndex, RETRY_BACKOFF_MS.length - 1)];
      retryIndex += 1;
      console.error(`[db] ${reason} Retrying in ${delayMs / 1000}s.`);
      // eslint-disable-next-line no-await-in-loop -- backoff delay before reconnect attempt
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

function listenServer(server, port, onListening) {
  const explicitHost = String(process.env.HOST || '').trim();
  if (explicitHost) {
    server.listen(port, explicitHost, onListening);
    return;
  }
  if (process.env.RENDER === 'true') {
    server.listen(port, '0.0.0.0', onListening);
    return;
  }
  const onFallback = (err) => {
    if (err && (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL' || err.code === 'EINVAL')) {
      server.removeListener('listening', onListening);
      server.listen(port, '0.0.0.0', onListening);
      return;
    }
    throw err;
  };
  server.once('error', onFallback);
  server.listen({ port, host: '::', ipv6Only: false }, () => {
    server.removeListener('error', onFallback);
    onListening();
  });
}

function start() {
  let resolveInitialWait;
  const initialDbPromise = new Promise((resolve) => {
    resolveInitialWait = resolve;
  });
  app.locals.db = { ready: false, error: null, state: 'starting' };
  app.locals.waitForDbReady = (timeoutMs = 15000) => Promise.race([
    initialDbPromise,
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
  const server = http.createServer(app);
  // Keep backend keep-alive above typical reverse/Vite proxy pool timeouts (60s) to prevent spurious ECONNRESET.
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  listenServer(server, PORT, () => {
    const publicBase = process.env.RENDER_EXTERNAL_URL || process.env.BACKEND_URL;
    if (process.env.NODE_ENV === 'production') {
      console.log(`[travex] listening on port ${PORT}${publicBase ? ` (${publicBase})` : ''}`);
    } else {
      console.log(`[travex] listening on http://localhost:${PORT}`);
    }
  });
  connectWithRetry(resolveInitialWait);
  Promise.resolve()
    .then(() => initRedis())
    .catch(() => ({ enabled: false, connected: false }))
    .then((redisRes) => {
      const skipRedisIfFailed = Boolean(redisRes?.enabled && !redisRes?.connected);
      return attachRealtime(server, process.env, { skipRedisIfFailed });
    })
    .then(() => console.log('[realtime] Socket.IO gateway ready'))
    .catch((err) => console.warn('[realtime] setup warning:', err?.message || err));
  if (process.env.NODE_ENV !== 'test') {
    verifyEmailTransport().then((r) => {
      if (r.ok) {
        console.log(`[mail] Brevo email API verified (${r.host || r.provider})`);
      } else {
        console.warn(`[mail] Brevo email API not ready (${r.provider}): ${r.error}`);
      }
    }).catch(() => {});
    const initialSms = smsStatus();
    if (initialSms.configured) {
      verifySmsTransport().then((r) => {
        if (r.ok) {
          console.log(`[sms] Brevo Transactional SMS ready (sender: ${r.sender || initialSms.sender})`);
        } else {
          console.warn(`[sms] Brevo Transactional SMS unavailable: ${r.error}`);
        }
      }).catch(() => {});
    } else if (initialSms.enabled && initialSms.reason) {
      console.warn(`[sms] Brevo Transactional SMS unavailable: ${initialSms.reason}`);
    }
  }
  const stopWatchingEnv = watchDevEnvFile({
    onChange: (changed) => {
      if (changed.some((k) => /^BREVO_(API_KEY|SENDER_|API_BASE_URL)/i.test(k))) {
        verifyEmailTransport().then((r) => {
          if (r.ok) {
            console.log(`[mail] reloaded backend/.env -> Brevo email API verified (${r.host || r.provider})`);
          } else {
            console.warn(`[mail] reloaded backend/.env -> Brevo email API not ready: ${r.error}`);
          }
        }).catch(() => {});
      }
      if (changed.some((k) => /^(BREVO_(API_KEY|SMS_)|SMS_MAX_PER_HOUR)/i.test(k))) {
        const nextSms = smsStatus();
        if (nextSms.configured) {
          verifySmsTransport().then((r) => {
            if (r.ok) {
              console.log(`[sms] reloaded backend/.env -> Brevo SMS active (sender: ${r.sender || nextSms.sender})`);
            } else {
              console.warn(`[sms] reloaded backend/.env -> Brevo SMS unavailable: ${r.error}`);
            }
          }).catch(() => {});
        } else {
          console.warn(`[sms] reloaded backend/.env -> Brevo SMS disabled/unconfigured: ${nextSms.reason || nextSms.provider}`);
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
