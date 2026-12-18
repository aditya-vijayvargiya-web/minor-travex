const crypto = require('crypto');

const TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 400;
const store = new Map();

function createEmptySession(sessionId, ownerId = null) {
  return {
    id: sessionId,
    ownerId: ownerId ? String(ownerId) : null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
    tripState: {
      from: null,
      to: null,
      days: null,
      travellers: null,
      budget: null,
      style: null,
      interests: [],
      lastIntent: null,
      lastRoute: null,
      lastComparison: null,
      lastExplore: null,
      lastItineraryDays: null,
      lastAddOns: null,
      lastBudgetSummary: null,
      lastTrips: null,
      pendingAction: null,
      lastPlanSavedId: null,
    },
  };
}

function pruneExpired() {
  const now = Date.now();
  for (const [key, sess] of store.entries()) {
    if (now - sess.updatedAt > TTL_MS) store.delete(key);
  }
  while (store.size > MAX_SESSIONS) {
    const oldestKey = store.keys().next().value;
    if (!oldestKey) break;
    store.delete(oldestKey);
  }
}

function normalizeSessionId(raw) {
  const s = String(raw || '').trim();
  if (/^[a-zA-Z0-9_-]{8,80}$/.test(s)) return s;
  return `v_${crypto.randomBytes(12).toString('hex')}`;
}

function getSession(rawSessionId, userId = null) {
  pruneExpired();
  const id = normalizeSessionId(rawSessionId);
  const existing = store.get(id);
  const uid = userId ? String(userId) : null;

  if (!existing) {
    const fresh = createEmptySession(id, uid);
    store.set(id, fresh);
    return fresh;
  }

  // Never allow one logged-in user to read or mutate another user's private session context.
  if (existing.ownerId && uid && existing.ownerId !== uid) {
    const isolatedId = `v_${crypto.randomBytes(12).toString('hex')}`;
    const fresh = createEmptySession(isolatedId, uid);
    store.set(isolatedId, fresh);
    return fresh;
  }

  // Bind anonymous session once the user logs in during the same flow.
  if (!existing.ownerId && uid) existing.ownerId = uid;

  existing.updatedAt = Date.now();
  return existing;
}

function appendTurn(session, role, text, meta = {}) {
  session.messages.push({
    role,
    text: String(text || '').slice(0, 1800),
    intent: meta.intent || null,
    at: new Date().toISOString(),
  });
  if (session.messages.length > 16) {
    session.messages = session.messages.slice(-16);
  }
  session.updatedAt = Date.now();
}

function clearSession(rawSessionId, userId = null) {
  const id = normalizeSessionId(rawSessionId);
  const existing = store.get(id);
  if (existing && existing.ownerId && userId && existing.ownerId !== String(userId)) {
    return false;
  }
  store.delete(id);
  return true;
}

module.exports = {
  getSession,
  appendTurn,
  clearSession,
  normalizeSessionId,
};
