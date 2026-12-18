const mongoose = require('mongoose');
const { badRequest, notFoundErr } = require('../../utils/http');
const { msg } = require('../../locales/messages');

const pick = (src, fields) => Object.fromEntries(fields.filter((f) => src[f] !== undefined).map((f) => [f, src[f]]));

function isSafeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const s = raw.trim();
  if (!/^https?:\/\//i.test(s)) return false;
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeMediaUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const s = raw.trim();
  if (/^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s)) return true;
  return isSafeHttpUrl(s);
}

function assertValidObjectId(id, label = 'Resource', lang = 'en') {
  if (!mongoose.isValidObjectId(id)) throw notFoundErr(msg(lang, 'operator.resourceNotFound', { label }));
}

function cleanHttpUrl(raw, label, lang = 'en') {
  if (raw === undefined) return undefined;
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!isSafeHttpUrl(s)) throw badRequest(msg(lang, 'operator.urlHttpRequired', { label }));
  return s;
}

function cleanMediaUrl(raw, label, lang = 'en') {
  if (raw === undefined) return undefined;
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!isSafeMediaUrl(s)) throw badRequest(msg(lang, 'operator.mediaUrlInvalid', { label }));
  return s;
}

module.exports = {
  pick,
  isSafeHttpUrl,
  isSafeMediaUrl,
  assertValidObjectId,
  cleanHttpUrl,
  cleanMediaUrl,
};
