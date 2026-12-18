const dns = require('node:dns').promises;
const { isEmail } = require('./text');

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'tempmail.com', 'temp-mail.org', '10minutemail.com', 'guerrillamail.com',
  'yopmail.com', 'trashmail.com', 'fakeinbox.com', 'throwawaymail.com', 'sharklasers.com',
  'getnada.com', 'dispostable.com', 'maildrop.cc', 'mintemail.com', 'mohmal.com',
]);

const TYPO_DOMAINS = {
  'gamil.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
};

const TEST_OR_LOCAL_DOMAINS = new Set(['example.com', 'example.org', 'example.net', 'travex', 'travex.demo', 'travex.local', 'travex.test']);
const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;
const NAME_ALLOWED_RE = /^[\p{L}\p{N}\s.'-]+$/u;
const HAS_TWO_LETTERS_RE = /\p{L}.*\p{L}/u;
const WEAK_PASSWORDS = new Set(['12345678', '123456789', '1234567890', 'qwertyui', 'abcdefgh', 'password']);

function validateName(raw) {
  const name = String(raw || '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) return { ok: false, message: 'Name must be at least 2 characters' };
  if (name.length > 100) return { ok: false, message: 'Name must be 100 characters or fewer' };
  if (!NAME_ALLOWED_RE.test(name) || !HAS_TWO_LETTERS_RE.test(name)) {
    return { ok: false, message: 'Enter a valid name using letters (no special symbols)' };
  }
  return { ok: true, value: name };
}

function validateUsername(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return { ok: true, value: null };
  const clean = String(raw).trim().toLowerCase();
  if (!USERNAME_RE.test(clean)) {
    return { ok: false, message: 'Username must be 3–30 characters using letters, numbers, dots, hyphens, or underscores' };
  }
  if (/^\d+$/.test(clean)) {
    return { ok: false, message: 'Username must contain at least one letter' };
  }
  return { ok: true, value: clean };
}

function validateEmailDomainSyntax(raw) {
  const clean = String(raw || '').toLowerCase().trim();
  if (!isEmail(clean)) return { ok: false, message: 'Please enter a valid email address' };

  const [local, domain] = clean.split('@');
  if (!local || !domain || local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return { ok: false, message: 'Please enter a valid email address' };
  }
  const labels = domain.split('.');
  const tld = labels[labels.length - 1];
  if (labels.some((l) => !l || l.startsWith('-') || l.endsWith('-')) || !/^[a-z]{2,24}$/.test(tld)) {
    return { ok: false, message: 'Email domain looks invalid' };
  }
  if (TYPO_DOMAINS[domain]) {
    return { ok: false, message: `Email domain "${domain}" looks like a typo. Did you mean ${TYPO_DOMAINS[domain]}?` };
  }
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return { ok: false, message: 'Disposable or temporary email domains are not allowed' };
  }
  return { ok: true, value: clean, domain };
}

async function verifyEmailDomainMx(email) {
  const syntax = validateEmailDomainSyntax(email);
  if (!syntax.ok) return syntax;

  const { domain } = syntax;
  if (
    TEST_OR_LOCAL_DOMAINS.has(domain)
    || domain.endsWith('.test')
    || domain.endsWith('.local')
    || domain.endsWith('.demo')
    || domain.endsWith('.example')
  ) {
    return syntax;
  }

  try {
    const mx = await Promise.race([
      dns.resolveMx(domain),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 2500)),
    ]);
    if (!Array.isArray(mx) || mx.length === 0) {
      return { ok: false, message: `Email domain "${domain}" cannot receive emails (no MX record found)` };
    }
    return syntax;
  } catch (err) {
    if (err?.code === 'ENOTFOUND' || err?.code === 'ENODATA' || err?.code === 'NXDOMAIN') {
      return { ok: false, message: `Email domain "${domain}" does not exist or has no mail server` };
    }
    // Fail open on transient network/DNS timeout so real users aren't blocked by offline DNS.
    return syntax;
  }
}

function validatePasswordStrength(raw) {
  const password = String(raw || '');
  if (password.length < 8) return { ok: false, message: 'Password must be at least 8 characters' };
  if (password.length > 128) return { ok: false, message: 'Password must be 128 characters or fewer' };
  if (/^(.)\1+$/.test(password) || WEAK_PASSWORDS.has(password.toLowerCase())) {
    return { ok: false, message: 'Please choose a stronger password (avoid simple sequences like 12345678 or password)' };
  }
  return { ok: true, value: password };
}

const normalizePhoneDigits = (v) => String(v || '').replace(/\D/g, '');

module.exports = {
  DISPOSABLE_DOMAINS,
  TYPO_DOMAINS,
  validateName,
  validateUsername,
  validateEmailDomainSyntax,
  verifyEmailDomainMx,
  validatePasswordStrength,
  normalizePhoneDigits,
};
