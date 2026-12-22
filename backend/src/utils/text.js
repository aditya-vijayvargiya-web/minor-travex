const crypto = require('crypto');

const slugify = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .slice(0, 70) || 'item';

async function uniqueSlug(Model, base, excludeId) {
  const root = slugify(base);
  let candidate = root;
  for (let i = 0; i < 20; i += 1) {
    const q = { slug: candidate };
    if (excludeId) q._id = { $ne: excludeId };
    // eslint-disable-next-line no-await-in-loop -- sequential uniqueness check with early return on first available slug
    if (!(await Model.exists(q))) return candidate;
    candidate = `${root}-${crypto.randomBytes(2).toString('hex')}`;
  }
  return `${root}-${Date.now().toString(36)}`;
}

// Human-friendly booking reference, e.g. TVX-7K3P9Q (no ambiguous chars).
function bookingReference() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const limit = 256 - (256 % alphabet.length); // reject the top bytes so every symbol is equally likely
  let out = '';
  while (out.length < 6) {
    for (const b of crypto.randomBytes(8)) {
      if (b < limit && out.length < 6) out += alphabet[b % alphabet.length];
    }
  }
  return `TVX-${out}`;
}

// Email shape check. The length cap (RFC 5321 allows 254) runs before the regex, so a crafted
// multi-kilobyte string can never reach it. /^\S+@\S+\.\S+$/ alone is polynomial on input like
// "!@!@!@…": 64,000 characters blocked the event loop for about 2 seconds.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isEmail = (v) => typeof v === 'string' && v.length <= 254 && EMAIL_RE.test(v);

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toList = (v) => {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split('\n').map((x) => x.trim()).filter(Boolean);
  return [];
};

// One CSV cell. Values starting with a character a spreadsheet treats as a formula (=, +, -, @,
// tab or carriage return) are prefixed with ' so an exported manifest can't run formulas.
const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

// Phone numbers: optional leading +, 8-15 actual digits, total trimmed length 8-17 with spaces or hyphens.
// Rejects punctuation-only or repeated-symbol strings like "1-------" or "++123456".
const PHONE_PATTERN = /^\+?\d[\d\s-]{6,15}\d$/;
const PHONE_MAX_LENGTH = 17;
const EMERGENCY_CONTACT_MAX_LENGTH = 120;
const isPhone = (v) => {
  const s = String(v ?? '').trim();
  if (!PHONE_PATTERN.test(s)) return false;
  const digits = s.replace(/\D/g, '').length;
  return digits >= 8 && digits <= 15;
};

module.exports = {
  slugify, uniqueSlug, bookingReference, escapeRegex, toList, csvCell, isEmail, EMAIL_RE,
  PHONE_PATTERN, PHONE_MAX_LENGTH, EMERGENCY_CONTACT_MAX_LENGTH, isPhone,
};
