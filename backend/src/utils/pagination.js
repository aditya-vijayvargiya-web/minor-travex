/* Keyset cursor pagination utilities. Keeps pagination deterministic even under concurrent inserts
   and avoids deep OFFSET skips on large collections. */
const { badRequest } = require('./http');

function encodeCursor(payload) {
  if (!payload || typeof payload !== 'object') return null;
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  try {
    const json = Buffer.from(String(raw).trim(), 'base64url').toString('utf8');
    const obj = JSON.parse(json);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('Malformed cursor payload');
    }
    return obj;
  } catch {
    throw badRequest('Invalid pagination cursor');
  }
}

function normalizeLimit(raw, def = 50, max = 200) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) throw badRequest('limit must be a positive number');
  return Math.min(max, Math.floor(n));
}

/* Builds a $match predicate for descending `{ [field]: -1, _id: -1 }` keyset pagination. */
function buildDescCursorMatch(cursor, field = 'createdAt') {
  if (!cursor) return null;
  const mongoose = require('mongoose');
  if (!cursor.id || !mongoose.isValidObjectId(cursor.id)) {
    throw badRequest('Invalid pagination cursor');
  }
  const oid = new mongoose.Types.ObjectId(cursor.id);
  if (cursor.v === undefined) return { _id: { $lt: oid } };
  const val = field === 'createdAt' ? new Date(cursor.v) : cursor.v;
  if (field === 'createdAt' && Number.isNaN(val.getTime())) {
    throw badRequest('Invalid pagination cursor');
  }
  return {
    $or: [
      { [field]: { $lt: val } },
      { [field]: val, _id: { $lt: oid } },
    ],
  };
}

function sliceWithCursor(rows, limit, cursorBuilder) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.length ? items[items.length - 1] : null;
  const nextCursor = hasMore && last ? encodeCursor(cursorBuilder(last)) : null;
  return { items, hasMore, nextCursor };
}

module.exports = {
  encodeCursor,
  decodeCursor,
  normalizeLimit,
  buildDescCursorMatch,
  sliceWithCursor,
};
