const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { errorHandler, notFound } = require('./middleware/errorHandler');
const { requestLog } = require('./middleware/requestLog');
const { attachLocale } = require('./middleware/locale');
const { msg } = require('./locales/messages');
const { resolveAllowedOrigins, isOriginAllowed } = require('./config/origins');
const { csrfProtection } = require('./middleware/csrf');
const { getCacheStats } = require('./services/cache');
const { getDbTopology } = require('./config/db');
const { getObservabilityMetrics } = require('./services/observability');
const { getRealtimeInfo } = require('./realtime');
const { getVersionInfo } = require('./config/version');

const app = express();
app.set('trust proxy', 1);

// First middleware in: every response gets an X-Request-Id and one JSON log line records
// the request (requestLog runs before the database 503 gate, so that path gets an id too).
app.use(requestLog());

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'img-src': ["'self'", 'data:', 'blob:', 'https:'],
      'script-src': ["'self'", 'https://accounts.google.com/gsi/client', 'https://checkout.razorpay.com'],
      'frame-src': ["'self'", 'https://accounts.google.com', 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
      'connect-src': ["'self'", 'ws:', 'wss:', 'https://accounts.google.com', 'https://oauth2.googleapis.com', 'https://api.razorpay.com', 'https://lumberjack.razorpay.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com'],
      'media-src': ["'self'", 'blob:', 'data:'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://accounts.google.com'],
    },
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginEmbedderPolicy: false,
}));

app.use(cors((req, cb) => {
  const origin = req.headers.origin;
  cb(null, {
    origin: isOriginAllowed(req, origin, process.env),
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'X-Request-Id',
      'X-TraveX-Lang',
      'Accept-Language',
      'X-Deployment-Id',
      'X-Client-Version',
      'X-Api-Version',
    ],
    exposedHeaders: [
      'X-Request-Id',
      'X-CSRF-Token',
      'Content-Language',
      'X-Api-Version',
      'X-App-Version',
      'X-Deployment-Id',
      'X-Realtime-Ws',
    ],
  });
}));

// Expose build/API version & realtime capabilities on every API response for client-server sync.
app.use('/api', (req, res, next) => {
  const ver = getVersionInfo();
  const wsEnabled = !process.env.VERCEL && process.env.DISABLE_SOCKET_IO !== 'true';
  res.setHeader('X-Api-Version', ver.apiVersion);
  res.setHeader('X-App-Version', ver.version);
  if (ver.deploymentId) res.setHeader('X-Deployment-Id', ver.deploymentId);
  res.setHeader('X-Realtime-Ws', wsEnabled ? '1' : '0');
  next();
});
// Razorpay webhook signature verification requires exact raw JSON bytes; keep strict JSON parsing elsewhere.
app.use((req, res, next) => {
  if (req.path === '/api/webhooks/razorpay') return next();
  return express.json({ limit: '5mb' })(req, res, next);
});
app.use(cookieParser());
app.use(require('./middleware/compression').compression());
app.use(attachLocale());

// Uploaded photos come from the active storage adapter (UPLOAD_STORAGE=disk|gridfs).
app.use('/uploads', require('./routes/files'));

// Health reports database readiness so hosts and humans can see why the API isn't serving.
// In production the reason (host names, raw driver errors) stays in the server logs, not in public responses.
const hideDbError = () => process.env.NODE_ENV === 'production';
const HEALTH_WARN_THROTTLE_MS = 30_000;
const STARTUP_HEALTH_WARN_GRACE_MS = 30_000;
let lastHealthWarnAt = 0;

function shouldEmitDegradedHealthWarn(
  state,
  uptimeMs = process.uptime() * 1000,
  graceMs = STARTUP_HEALTH_WARN_GRACE_MS,
) {
  if ((state === 'starting' || state === 'seeding') && uptimeMs < graceMs) return false;
  return true;
}

function logDegradedHealth(req, state) {
  if (process.env.NODE_ENV === 'test') return;
  const customGrace = Number(req?.app?.locals?.healthWarnGraceMs);
  const graceMs = Number.isFinite(customGrace) ? customGrace : STARTUP_HEALTH_WARN_GRACE_MS;
  if (!shouldEmitDegradedHealthWarn(state, process.uptime() * 1000, graceMs)) return;
  const now = Date.now();
  if (now - lastHealthWarnAt < HEALTH_WARN_THROTTLE_MS) return;
  lastHealthWarnAt = now;
  console.warn(JSON.stringify({
    time: new Date(now).toISOString(),
    level: 'warn',
    event: 'health_check_degraded',
    requestId: req.id || null,
    path: req.path,
    state,
  }));
}

// Lightweight liveness endpoint for keep-alive schedulers and uptime monitors.
// Always returns HTTP 200 when Express can serve requests without running database queries.
app.get('/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    status: 'ok',
    service: 'travex-backend',
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/version', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.json({ success: true, data: getVersionInfo() });
});

app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const db = req.app.locals.db;
  const ok = !db || db.ready;
  const state = db ? db.state : 'ready';
  if (!ok) logDegradedHealth(req, state);
  const reason = db?.error && hideDbError() ? 'unavailable' : db?.error;
  const c = getCacheStats();
  const dbTopology = getDbTopology();
  const observability = getObservabilityMetrics();
  const ver = getVersionInfo();
  res.status(ok ? 200 : 503).json({
    success: ok,
    data: {
      status: ok ? 'ok' : state,
      ready: ok,
      state,
      uptimeSec: Math.round(process.uptime()),
      version: ver.version,
      apiVersion: ver.apiVersion,
      deploymentId: ver.deploymentId,
      commitSha: ver.commitSha,
      environment: ver.environment,
      database: db ? (db.ready ? 'ready' : reason || 'connecting') : 'ready',
      dbTopology,
      cache: {
        backend: c.backend,
        redisConnected: c.redisConnected,
        hits: c.hits,
        misses: c.misses,
        errors: c.errors,
      },
      observability,
      realtime: getRealtimeInfo(),
    },
  });
});

app.get('/api/health/ready', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const db = req.app.locals.db;
  const ready = !db || db.ready;
  const state = db ? db.state : 'ready';
  if (!ready) logDegradedHealth(req, state);
  const ver = getVersionInfo();
  res.status(ready ? 200 : 503).json({
    success: ready,
    data: {
      ready,
      state,
      uptimeSec: Math.round(process.uptime()),
      version: ver.version,
      apiVersion: ver.apiVersion,
      deploymentId: ver.deploymentId,
    },
  });
});

// Endpoints that do not depend on MongoDB remain fast and reachable even while DB connects.
const DB_OPTIONAL_API_PATHS = new Set([
  '/auth/csrf',
  '/auth/capabilities',
  '/locations/config',
  '/discover/status',
  '/discover/assistant/status',
  '/planner/providers',
]);

// Until the database is connected, wait briefly during initial boot if a cold-start connection
// is actively completing; otherwise answer immediately with a readable 503.
app.use('/api', async (req, res, next) => {
  if (DB_OPTIONAL_API_PATHS.has(req.path)) return next();
  let db = req.app.locals.db;
  if (!db || db.ready) return next();
  if (db.state === 'starting' && typeof req.app.locals.waitForDbReady === 'function') {
    await req.app.locals.waitForDbReady(15000).catch(() => {});
    db = req.app.locals.db;
    if (!db || db.ready) return next();
  }
  let message = msg(req.lang, 'http.dbStarting');
  if (db.error) message = hideDbError() ? msg(req.lang, 'http.dbUnavailable') : `${msg(req.lang, 'http.dbUnavailable')} ${db.error}`;
  return res.status(503).json({ success: false, code: 'DB_UNAVAILABLE', message });
});
app.use('/api', csrfProtection);
app.use('/api/auth', require('./routes/auth'));
app.use('/api/trips', require('./routes/trips'));
app.use('/api/india', require('./routes/india'));
app.use('/api/saved', require('./routes/saved'));
app.use('/api/discover', require('./routes/discover'));
app.use('/api/groups', require('./routes/groups'));
app.use('/api/organisers', require('./routes/organisers'));
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/operator', require('./routes/operator'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/uploads', require('./routes/uploads'));
app.use('/api/trusted-contacts', require('./routes/trustedContacts'));
app.use('/api/shares', require('./routes/shares'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/webhooks', require('./routes/webhooks'));
app.use('/api/locations', require('./routes/locations'));
app.use('/api/planner', require('./routes/planner'));
app.use('/api', notFound);

// In production the built SPA is served from the same origin.
const clientDist = path.join(__dirname, '..', '..', 'frontend', 'dist');
if (fs.existsSync(clientDist)) {
  const assetsDir = path.join(clientDist, 'assets');
  if (fs.existsSync(assetsDir)) {
    app.use('/assets', express.static(assetsDir, { maxAge: '365d', immutable: true, index: false }));
  }
  app.use(express.static(clientDist, { maxAge: '1h', index: false }));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/assets/')) return notFound(req, res);
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use(notFound);
app.use(errorHandler);

app.resolveAllowedOrigins = resolveAllowedOrigins;
app.shouldEmitDegradedHealthWarn = shouldEmitDegradedHealthWarn;
module.exports = app;
