const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const { cleanEnv } = require('./sentinel');

let memoryServer = null;
let connectInFlight = null;
let indexesSyncedOnce = false;
let dbTopology = {
  mode: null,
  topology: 'unknown',
  supportsTransactions: false,
  memberCount: 0,
  maxWireVersion: null,
};
let warnedStandaloneTx = false;

async function syncModelIndexes({ force = false } = {}) {
  if (indexesSyncedOnce && !force) return;
  const models = require('../models');
  await Promise.all(
    [
      models.Operator,
      models.Place,
      models.Landscape,
      models.User,
      models.UserNotification,
      models.TripPackage,
      models.TripDeparture,
      models.Booking,
      models.PaymentRecord,
      models.PaymentOrder,
      models.RefundRecord,
      models.Review,
      models.RateLimitBucket,
      models.TrustedContact,
      models.SharedTrip,
      models.NotificationLog,
      models.AuditLog,
      models.SearchLog,
      models.ListingView,
      models.TripGroup,
      models.GroupMember,
      models.GroupMessage,
      models.SavedItinerary,
      models.ExternalCache,
      models.GeoLocation,
      models.TravelDestination,
      models.TourismStatistic,
      models.AttractionPoi,
    ]
      .filter(Boolean)
      .map((M) => M.init().catch(async (err) => {
        if (err?.code === 85 || /existing index has the same name/i.test(String(err?.message))) {
          const match = String(err.message).match(/name:\s*"([^"]+)"/);
          if (match?.[1]) {
            try {
              await M.collection.dropIndex(match[1]);
              await M.init();
              return;
            } catch (retryErr) {
              console.warn(`[db] ${M.modelName} indexes not built: ${retryErr.message}`);
              return;
            }
          }
        }
        console.warn(`[db] ${M.modelName} indexes not built: ${err.message}`);
      }))
  );
  indexesSyncedOnce = true;
}

const { execFileSync } = require('child_process');

// True when `pid` is a mongod for this dbPath whose parent server has died (re-parented to init).
function isOrphanedMongod(pid, dbPath) {
  if (process.platform === 'win32') return false;
  try {
    const out = execFileSync('ps', ['-o', 'ppid=,command=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    const [ppid, ...cmd] = out.split(/\s+/);
    return Number(ppid) === 1 && /mongod/.test(cmd.join(' ')) && cmd.join(' ').includes(dbPath);
  } catch { return false; }
}

const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// mongod writes its PID into mongod.lock while running and empties it on clean shutdown.
// When a dev-server restart leaves the previous mongod still shutting down, wait for it
// (up to ~30 s) instead of failing to start.
async function waitForLockRelease(dbPath) {
  const lockFile = path.join(dbPath, 'mongod.lock');
  for (let i = 0; i < 30; i += 1) {
    let pid;
    try { pid = Number(fs.readFileSync(lockFile, 'utf8').trim()) || 0; } catch { return; }
    if (!pid || pid === process.pid || !isAlive(pid)) return;
    if (i === 0) console.log(`[db] waiting for the previous embedded database (pid ${pid}) to shut down…`);
    if (i === 5 && isOrphanedMongod(pid, dbPath)) {
      console.log(`[db] stopping orphaned embedded database (pid ${pid})`);
      try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
    }
    // eslint-disable-next-line no-await-in-loop -- sequential polling retry waiting for lock release
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// Embedded MongoDB fallback is strictly disabled in production.
// In development, external MONGODB_URI is prioritized; embedded fallback runs only if
// MONGODB_URI is unset or unreachable and ALLOW_EMBEDDED_DB is not 'false'.
function embeddedAllowed(env = process.env) {
  if (env.NODE_ENV === 'production') return false;
  return env.ALLOW_EMBEDDED_DB !== 'false';
}

function isReachabilityError(err) {
  const name = String(err?.name || '');
  const msg = String(err && (err.message || err));
  return /Mongo(ServerSelection|Network|NetworkTimeout|PoolCleared)|MongooseServerSelection/i.test(name)
    || /ENOTFOUND|querySrv|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ReplicaSetNoPrimary|timed out|Server selection|PoolCleared/i.test(msg);
}

async function startEmbeddedServer() {
  // Keep the downloaded mongod binary in backend/.cache regardless of the working directory.
  process.env.MONGOMS_DOWNLOAD_DIR = process.env.MONGOMS_DOWNLOAD_DIR || path.join(__dirname, '..', '..', '.cache', 'mongodb-binaries');
  let MongoMemoryServer;
  let MongoMemoryReplSet;
  try {
    ({ MongoMemoryServer, MongoMemoryReplSet } = require('mongodb-memory-server'));
  } catch (err) {
    if (err?.code === 'MODULE_NOT_FOUND') {
      throw new Error('MONGODB_URI is not set and mongodb-memory-server (devDependency) is not installed. Set MONGODB_URI or install devDependencies.');
    }
    throw err;
  }
  const useReplSet = process.env.EMBEDDED_REPLSET === 'true' && typeof MongoMemoryReplSet === 'function';
  const dbPath = process.env.EMBEDDED_DB_PATH || path.join(__dirname, '..', '..', '.data');
  if (!useReplSet) {
    fs.mkdirSync(dbPath, { recursive: true });
    await waitForLockRelease(dbPath);
  }
  try {
    if (useReplSet) {
      memoryServer = await MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: 'wiredTiger' },
      });
    } else {
      memoryServer = await MongoMemoryServer.create({
        instance: { dbPath, storageEngine: 'wiredTiger', port: Number(process.env.EMBEDDED_DB_PORT) || undefined },
      });
    }
  } catch (err) {
    if (/DBPathInUse|lock file/i.test(String(err && err.message))) {
      err.message = `The embedded database at ${dbPath} is in use by another TraveX server. `
        + 'Stop the other server (only one can use the embedded DB at a time), or set MONGODB_URI.';
    }
    throw err;
  }
  return {
    uri: memoryServer.getUri(process.env.DB_NAME || 'travex'),
    mode: useReplSet ? 'embedded-replset' : 'embedded',
  };
}

// Connects to MONGODB_URI when set (with dev embedded fallback if unreachable). Otherwise starts an
// embedded MongoDB (mongodb-memory-server) persisted in backend/.data so local dev works reliably.
async function connectDB() {
  mongoose.set('strictQuery', true);
  let uri = cleanEnv(process.env.MONGODB_URI);
  let mode = 'external';

  if (!uri) {
    if (!embeddedAllowed()) {
      throw new Error(
        process.env.NODE_ENV === 'production'
          ? 'MONGODB_URI is required in production (embedded database fallback is strictly disabled in production).'
          : 'MONGODB_URI is not set and ALLOW_EMBEDDED_DB=false disables local embedded DB fallback.'
      );
    }
    ({ uri, mode } = await startEmbeddedServer());
  }

  const isServerless = Boolean(process.env.VERCEL);
  const baseOpts = {
    serverSelectionTimeoutMS: isServerless ? 8000 : 15000,
    connectTimeoutMS: isServerless ? 10000 : 15000,
    socketTimeoutMS: isServerless ? 45000 : 60000,
    heartbeatFrequencyMS: isServerless ? 10000 : 30000,
    serverMonitoringMode: 'poll',
    maxPoolSize: isServerless ? 5 : 15,
    minPoolSize: isServerless ? 0 : 1,
    maxIdleTimeMS: isServerless ? 30000 : 120000,
    family: 4,
    retryReads: true,
    retryWrites: true,
  };

  try {
    await mongoose.connect(uri, {
      ...baseOpts,
      ...(mode === 'external' && process.env.DB_NAME ? { dbName: process.env.DB_NAME } : {}),
    });
  } catch (err) {
    if (mode === 'external' && isReachabilityError(err) && embeddedAllowed()) {
      console.warn(`[db] External MongoDB unreachable (${err.message}); falling back to persistent embedded DB in backend/.data`);
      await mongoose.disconnect().catch(() => {});
      ({ uri, mode } = await startEmbeddedServer());
      await mongoose.connect(uri, {
        ...baseOpts,
        serverSelectionTimeoutMS: 12000,
        connectTimeoutMS: 15000,
      });
    } else {
      throw err;
    }
  }
  console.log(`[db] connected (${mode}) → ${mongoose.connection.name}`);
  // Build critical indexes synchronously in test/embedded DBs; for external Atlas DBs run in
  // background (unless SYNC_INDEXES_ON_COLD_START=true) so startup and initial requests never stall.
  if (process.env.SYNC_INDEXES_ON_COLD_START === 'true' || process.env.NODE_ENV === 'test' || mode !== 'external') {
    await syncModelIndexes();
  }
  const desc = mongoose.connection.getClient?.()?.topology?.description;
  if (desc && desc.type && desc.type !== 'Unknown') {
    const servers = desc.servers ? [...desc.servers.values()] : [];
    const isReplicaSet = Boolean(desc.setName) || /ReplicaSet/i.test(desc.type);
    const hasWritablePrimary = desc.type === 'ReplicaSetWithPrimary'
      || servers.some((s) => s?.type === 'RSPrimary');
    const wireVersions = servers.map((s) => Number(s?.maxWireVersion)).filter(Number.isFinite);
    dbTopology = {
      mode,
      topology: isReplicaSet ? 'replicaSet' : 'standalone',
      supportsTransactions: Boolean(isReplicaSet && hasWritablePrimary),
      memberCount: servers.length || 1,
      maxWireVersion: wireVersions.length ? Math.max(...wireVersions) : null,
    };
    return { mode, topology: dbTopology };
  }

  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    dbTopology = {
      mode,
      topology: hello?.setName ? 'replicaSet' : 'standalone',
      supportsTransactions: Boolean(hello?.setName && hello?.isWritablePrimary),
      memberCount: Array.isArray(hello?.hosts) ? hello.hosts.length : 1,
      maxWireVersion: hello?.maxWireVersion || null,
    };
  } catch {
    dbTopology = {
      mode,
      topology: 'unknown',
      supportsTransactions: false,
      memberCount: 0,
      maxWireVersion: null,
    };
  }
  return { mode, topology: dbTopology };
}

function getDbTopology() {
  return { ...dbTopology };
}

function supportsTransactions() {
  return Boolean(dbTopology.supportsTransactions && mongoose.connection.readyState === 1);
}

// Executes `fn(session)` inside a MongoDB multi-document ACID transaction when the connected
// topology is a writable replica set / Atlas cluster. Falls back to `fn(null)` on standalone
// local mongod unless `requireTransaction: true` is passed.
async function runInTransaction(fn, { session: outerSession = null, requireTransaction = false } = {}) {
  if (outerSession) return fn(outerSession);
  if (!supportsTransactions()) {
    if (requireTransaction) {
      throw new Error('MongoDB replica set topology required for multi-document ACID transactions');
    }
    if (!warnedStandaloneTx && process.env.NODE_ENV !== 'test') {
      warnedStandaloneTx = true;
      console.warn('[db] Standalone mongod active — multi-document ACID transactions require a replica set (enabled on Atlas)');
    }
    return fn(null);
  }

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      }
    );
    return result;
  } finally {
    await session.endSession();
  }
}

async function disconnectDB() {
  await mongoose.disconnect();
  indexesSyncedOnce = false;
  dbTopology = { mode: null, topology: 'unknown', supportsTransactions: false, memberCount: 0, maxWireVersion: null };
  warnedStandaloneTx = false;
  if (memoryServer) {
    await memoryServer.stop({ doCleanup: false });
    memoryServer = null;
  }
}

async function ensureDbConnected() {
  if (mongoose.connection.readyState === 1) {
    return { mode: dbTopology.mode || 'external', topology: dbTopology };
  }
  if (!connectInFlight) {
    connectInFlight = connectDB().finally(() => {
      connectInFlight = null;
    });
  }
  return connectInFlight;
}

function areIndexesSynced() {
  return indexesSyncedOnce;
}

module.exports = { connectDB, ensureDbConnected, disconnectDB, syncModelIndexes, areIndexesSynced, embeddedAllowed, getDbTopology, supportsTransactions, runInTransaction };
