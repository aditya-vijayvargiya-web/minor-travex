/* Pure local storage & formatting utilities for the Dynamic Trip Planner (safe in Node tests). */
const RECENT_KEY = 'travex.recentRoutes.v1';

export function readRecentRoutes(storage = globalThis?.localStorage) {
  try {
    if (!storage) return [];
    const raw = storage.getItem(RECENT_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function pushRecentRoute(fromName, toName, storage = globalThis?.localStorage) {
  const from = String(fromName || '').trim();
  const to = String(toName || '').trim();
  if (!from || !to) return [];
  const existing = readRecentRoutes(storage).filter(
    (r) => !(r.from?.toLowerCase() === from.toLowerCase() && r.to?.toLowerCase() === to.toLowerCase()),
  );
  const next = [{ from, to, at: new Date().toISOString() }, ...existing].slice(0, 8);
  try {
    if (storage) storage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function clearRecentRoutes(storage = globalThis?.localStorage) {
  try {
    if (storage) storage.removeItem(RECENT_KEY);
  } catch {
    // Ignore storage quota errors
  }
}
