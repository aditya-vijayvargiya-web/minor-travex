#!/usr/bin/env node
/* Idempotent zero-manual-credential bootstrapper for TraveX.
   - Detects project root, backend/ and frontend/ directories.
   - Generates missing internal cryptographic secrets (JWT_SECRET, EMAIL_WEBHOOK_SECRET, APP_ENCRYPTION_KEY).
   - Generates strong random passwords for the two demo accounts when missing or legacy static.
   - Preserves user-supplied real SMTP credentials and removes any legacy Ethereal defaults.
   - Configures local-first AI (AI_PROVIDER=local, AI_API_KEY=NOT_REQUIRED), Leaflet maps, and disabled SMS by default
     while preserving existing user-provided external credentials.
   - Writes private backend/.env, public-only frontend/.env, and gitignored backend/.local/demo-credentials.txt. */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const SENTINEL_VALUES = new Set([
  '',
  'not_required',
  'disabled',
  'local',
  'none',
  'unset',
  'null',
  'undefined',
  'change-me-to-a-long-random-string',
  'auto_generated_secure_secret',
  'auto_generated_secure_password',
]);

const LEGACY_STATIC_DEMO_PASSWORDS = new Set(['Org@Demo', 'User@Demo', 'Ghumo@2026!', 'TraveX@Demo2026']);

export function isRealConfigValue(value) {
  if (value == null) return false;
  const trimmed = String(value).trim();
  if (!trimmed) return false;
  if (SENTINEL_VALUES.has(trimmed.toLowerCase())) return false;
  if (/^(your_|<[^>]+>)/i.test(trimmed)) return false;
  return true;
}

export function isStrongSecret(value, minLength = 32) {
  return isRealConfigValue(value) && String(value).trim().length >= minLength;
}

export function generateHexSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generateStrongPassword(length = 18) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#%*-_+';
  const all = upper + lower + digits + symbols;
  const chars = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  while (chars.length < length) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  // Fisher-Yates shuffle using crypto.randomInt
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function parseEnvText(content) {
  const out = {};
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (val.length >= 2 && ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function formatEnvValue(val) {
  const s = val == null ? '' : String(val);
  if (/[\s#"'`]/.test(s) && !s.startsWith('"')) {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return s;
}

function renderBackendEnv(values) {
  const sections = [
    {
      header: '# CORE APPLICATION & SERVER',
      keys: ['DB_NAME', 'PORT', 'NODE_ENV', 'BACKEND_URL', 'FRONTEND_URL'],
    },
    {
      header: '# DATABASE (leave MONGODB_URI empty for persistent local embedded MongoDB in backend/.data)',
      keys: ['MONGODB_URI', 'ALLOW_EMBEDDED_DB', 'UPLOAD_STORAGE'],
    },
    {
      header: '# SECURITY & ENCRYPTION SECRETS (auto-generated once; never commit)',
      keys: ['JWT_SECRET', 'JWT_EXPIRES_IN', 'EMAIL_WEBHOOK_SECRET', 'APP_ENCRYPTION_KEY'],
    },
    {
      header: '# GOOGLE SIGN-IN (optional; set your OAuth Web Client ID from Google Cloud Console)',
      keys: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    },
    {
      header: '# AI CONFIGURATION (local NLP parser enabled by default without external API key)',
      keys: ['AI_PROVIDER', 'AI_API_KEY', 'AI_MODEL', 'AI_BASE_URL', 'AI_API_VERSION', 'AI_REQUEST_TIMEOUT'],
    },
    {
      header: '# MAPS & POIS (Leaflet + OpenStreetMap + OSRM + Overpass default; zero paid keys required)',
      keys: ['MAP_PROVIDER', 'GOOGLE_MAPS_API_KEY', 'MAPBOX_ACCESS_TOKEN', 'GRAPHHOPPER_API_KEY', 'OPENTRIPMAP_API_KEY', 'UNSPLASH_ACCESS_KEY', 'PEXELS_API_KEY'],
    },
    {
      header: '# LIVE FLIGHTS & HOTELS APIS (optional; distance estimates + booking links active when NOT_REQUIRED)',
      keys: ['AMADEUS_API_KEY', 'AMADEUS_API_SECRET', 'AMADEUS_ENV', 'AVIATIONSTACK_API_KEY'],
    },
    {
      header: '# NODEMAILER & OTP (configure real SMTP credentials in backend/.env or UI)',
      keys: [
        'MAIL_PROVIDER', 'MAIL_HOST', 'MAIL_PORT', 'MAIL_SECURE',
        'MAIL_USER', 'MAIL_PASS', 'MAIL_FROM_NAME', 'MAIL_FROM_ADDRESS',
        'OTP_LENGTH', 'OTP_TTL_MINUTES', 'OTP_MAX_ATTEMPTS', 'OTP_RESEND_COOLDOWN_SECONDS',
      ],
    },
    {
      header: '# SMS - Optional (disabled by default)',
      keys: ['SMS_PROVIDER', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER'],
    },
    {
      header: '# DEMO ACCOUNTS (exactly two local demo accounts; passwords auto-generated once)',
      keys: [
        'DEMO_ACCOUNTS_ENABLED',
        'DEMO_ORGANIZER_EMAIL', 'DEMO_ORGANIZER_PASSWORD',
        'DEMO_USER_EMAIL', 'DEMO_USER_PASSWORD',
      ],
    },
    {
      header: '# ADMIN BOOTSTRAP (optional)',
      keys: ['ADMIN_BOOTSTRAP_EMAIL', 'ADMIN_BOOTSTRAP_PASSWORD', 'ADMIN_BOOTSTRAP_NAME'],
    },
  ];

  const known = new Set();
  const lines = [
    '# Auto-managed by scripts/bootstrap-env.mjs (gitignored — do not commit real secrets)',
    '',
  ];

  for (const sec of sections) {
    lines.push(sec.header);
    for (const k of sec.keys) {
      known.add(k);
      lines.push(`${k}=${formatEnvValue(values[k] ?? '')}`);
    }
    lines.push('');
  }

  const extras = Object.keys(values).filter((k) => !known.has(k));
  if (extras.length) {
    lines.push('# ADDITIONAL CUSTOM SETTINGS');
    for (const k of extras) {
      lines.push(`${k}=${formatEnvValue(values[k] ?? '')}`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}`;
}

function renderFrontendEnv(values) {
  return [
    '# Auto-managed public frontend configuration (safe browser variables only; never store secrets here)',
    `VITE_API_BASE_URL=${formatEnvValue(values.VITE_API_BASE_URL)}`,
    `VITE_MAP_PROVIDER=${formatEnvValue(values.VITE_MAP_PROVIDER)}`,
    '',
  ].join('\n');
}

function detectProjectRoot(startDir) {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 6; i += 1) {
    if (fs.existsSync(path.join(dir, 'backend', 'package.json')) && fs.existsSync(path.join(dir, 'frontend', 'package.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir);
}

export async function bootstrapEnvironment({
  rootDir,
  forceLocalAi = false,
  skipMail = false,
  rotateDemo = false,
  rotateIdentities = false,
  ensureAdmin = false,
  quiet = false,
} = {}) {
  const root = detectProjectRoot(rootDir || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const backendDir = path.join(root, 'backend');
  const frontendDir = path.join(root, 'frontend');
  if (!fs.existsSync(backendDir) || !fs.existsSync(frontendDir)) {
    throw new Error(`Expected backend/ and frontend/ directories inside ${root}`);
  }

  const backendEnvPath = path.join(backendDir, '.env');
  const backendExamplePath = path.join(backendDir, '.env.example');
  const frontendEnvPath = path.join(frontendDir, '.env');
  const demoCredsDir = path.join(backendDir, '.local');
  const demoCredsPath = path.join(demoCredsDir, 'demo-credentials.txt');

  const exampleVars = fs.existsSync(backendExamplePath) ? parseEnvText(fs.readFileSync(backendExamplePath, 'utf8')) : {};
  const existingBackend = fs.existsSync(backendEnvPath) ? parseEnvText(fs.readFileSync(backendEnvPath, 'utf8')) : {};
  const existingFrontend = fs.existsSync(frontendEnvPath) ? parseEnvText(fs.readFileSync(frontendEnvPath, 'utf8')) : {};

  const merged = { ...exampleVars, ...existingBackend };
  const changes = [];

  const setIfUnset = (key, value, label = key) => {
    if (!String(merged[key] ?? '').trim()) {
      merged[key] = String(value);
      changes.push(label);
    }
  };

  setIfUnset('DB_NAME', 'travex');
  setIfUnset('PORT', '5050');
  setIfUnset('NODE_ENV', 'development');
  setIfUnset('BACKEND_URL', `http://localhost:${merged.PORT || 5050}`);
  setIfUnset('FRONTEND_URL', 'http://localhost:5173');
  if (merged.MONGODB_URI === undefined) merged.MONGODB_URI = '';
  if (merged.ALLOW_EMBEDDED_DB === undefined) merged.ALLOW_EMBEDDED_DB = '';
  setIfUnset('UPLOAD_STORAGE', 'gridfs');
  setIfUnset('JWT_EXPIRES_IN', '7d');

  // Secrets: generate once using crypto.randomBytes, never replace valid existing secrets
  for (const secretKey of ['JWT_SECRET', 'EMAIL_WEBHOOK_SECRET', 'APP_ENCRYPTION_KEY']) {
    if (!isStrongSecret(merged[secretKey], 32)) {
      merged[secretKey] = generateHexSecret(32);
      changes.push(`generated ${secretKey}`);
    }
  }

  // AI: preserve user-supplied real external provider key unless explicitly forced to local
  const hasRealAiKey = !forceLocalAi && (
    isRealConfigValue(merged.AI_API_KEY)
    || isRealConfigValue(merged.OPENAI_API_KEY)
    || isRealConfigValue(merged.ANTHROPIC_API_KEY)
  );
  if (!hasRealAiKey) {
    if (merged.AI_PROVIDER !== 'local' || merged.AI_API_KEY !== 'NOT_REQUIRED') {
      changes.push('configured local AI parser (no external key required)');
    }
    merged.AI_PROVIDER = 'local';
    merged.AI_API_KEY = 'NOT_REQUIRED';
    merged.AI_MODEL = 'travex-local-nlp';
    merged.AI_BASE_URL = 'local';
    if (merged.AI_API_VERSION === undefined) merged.AI_API_VERSION = '';
  } else {
    setIfUnset('AI_PROVIDER', merged.ANTHROPIC_API_KEY ? 'anthropic' : 'openai');
  }
  setIfUnset('AI_REQUEST_TIMEOUT', '30000');

  // Maps: Leaflet + OpenStreetMap default without paid keys
  setIfUnset('MAP_PROVIDER', 'leaflet');
  if (!isRealConfigValue(merged.GOOGLE_MAPS_API_KEY)) merged.GOOGLE_MAPS_API_KEY = 'NOT_REQUIRED';
  if (!isRealConfigValue(merged.MAPBOX_ACCESS_TOKEN)) merged.MAPBOX_ACCESS_TOKEN = 'NOT_REQUIRED';
  if (!isRealConfigValue(merged.GRAPHHOPPER_API_KEY)) merged.GRAPHHOPPER_API_KEY = 'NOT_REQUIRED';
  if (!isRealConfigValue(merged.OPENTRIPMAP_API_KEY)) merged.OPENTRIPMAP_API_KEY = 'NOT_REQUIRED';
  if (!isRealConfigValue(merged.UNSPLASH_ACCESS_KEY)) merged.UNSPLASH_ACCESS_KEY = 'NOT_REQUIRED';
  if (!isRealConfigValue(merged.PEXELS_API_KEY)) merged.PEXELS_API_KEY = 'NOT_REQUIRED';

  // Optional live carrier/hotel APIs (preserve real credentials if added, otherwise NOT_REQUIRED)
  if (!isRealConfigValue(merged.AMADEUS_API_KEY)) merged.AMADEUS_API_KEY = 'NOT_REQUIRED';
  if (!isRealConfigValue(merged.AMADEUS_API_SECRET)) merged.AMADEUS_API_SECRET = 'NOT_REQUIRED';
  setIfUnset('AMADEUS_ENV', 'test');
  if (!isRealConfigValue(merged.AVIATIONSTACK_API_KEY)) merged.AVIATIONSTACK_API_KEY = 'NOT_REQUIRED';

  // SMS: preserve any user-supplied Twilio credentials or explicit SMS_PROVIDER in backend/.env; initialize defaults only when empty
  const smsProviderRaw = String(merged.SMS_PROVIDER ?? '').trim().toLowerCase();
  const hasAnyTwilioValue = isRealConfigValue(merged.TWILIO_ACCOUNT_SID)
    || isRealConfigValue(merged.TWILIO_AUTH_TOKEN)
    || isRealConfigValue(merged.TWILIO_PHONE_NUMBER);
  if (!hasAnyTwilioValue && (!smsProviderRaw || smsProviderRaw === 'disabled')) {
    if (merged.SMS_PROVIDER === undefined || !smsProviderRaw) merged.SMS_PROVIDER = 'disabled';
    if (!String(merged.TWILIO_ACCOUNT_SID ?? '').trim()) merged.TWILIO_ACCOUNT_SID = 'NOT_REQUIRED';
    if (!String(merged.TWILIO_AUTH_TOKEN ?? '').trim()) merged.TWILIO_AUTH_TOKEN = 'NOT_REQUIRED';
    if (!String(merged.TWILIO_PHONE_NUMBER ?? '').trim()) merged.TWILIO_PHONE_NUMBER = 'NOT_REQUIRED';
  }

  // OTP configuration (strictly 3-minute TTL, 6 digits, 5 attempts, 60s cooldown defaults)
  setIfUnset('OTP_LENGTH', '6');
  setIfUnset('OTP_TTL_MINUTES', '3');
  setIfUnset('OTP_MAX_ATTEMPTS', '5');
  setIfUnset('OTP_RESEND_COOLDOWN_SECONDS', '60');

  // Nodemailer & real SMTP configuration (Ethereal test transport disabled)
  const isProd = merged.NODE_ENV === 'production';
  setIfUnset('MAIL_PORT', '587');
  setIfUnset('MAIL_SECURE', 'false');
  setIfUnset('MAIL_FROM_NAME', 'TraveX');

  const isEtherealConfigured = String(merged.MAIL_PROVIDER || '').toLowerCase() === 'ethereal'
    || /ethereal\.email/i.test(String(merged.MAIL_HOST || ''));
  if (isEtherealConfigured) {
    merged.MAIL_PROVIDER = 'smtp';
    merged.MAIL_HOST = '';
    merged.MAIL_USER = '';
    merged.MAIL_PASS = '';
    merged.MAIL_FROM_ADDRESS = '';
    changes.push('removed legacy Ethereal transport defaults (configure real SMTP in backend/.env or UI)');
  }

  const hasMailCreds = isRealConfigValue(merged.MAIL_HOST)
    && isRealConfigValue(merged.MAIL_USER)
    && isRealConfigValue(merged.MAIL_PASS)
    && !/ethereal\.email/i.test(String(merged.MAIL_HOST || ''));

  let mailMode = hasMailCreds ? 'smtp' : 'unconfigured';
  if (hasMailCreds) {
    merged.MAIL_PROVIDER = 'smtp';
    if (!isRealConfigValue(merged.MAIL_FROM_ADDRESS) || /@[^@]+\.local$/i.test(String(merged.MAIL_FROM_ADDRESS || ''))) {
      merged.MAIL_FROM_ADDRESS = String(merged.MAIL_USER || '').includes('@') ? merged.MAIL_USER : '';
    }
  } else {
    if (!skipMail && merged.MAIL_PROVIDER === 'dev-fallback' && !isProd) {
      mailMode = 'dev-fallback';
    } else {
      merged.MAIL_PROVIDER = 'smtp';
    }
    if (merged.MAIL_HOST === undefined) merged.MAIL_HOST = '';
    if (merged.MAIL_USER === undefined) merged.MAIL_USER = '';
    if (merged.MAIL_PASS === undefined) merged.MAIL_PASS = '';
    if (merged.MAIL_FROM_ADDRESS === undefined || /@[^@]+\.local$/i.test(String(merged.MAIL_FROM_ADDRESS || ''))) {
      merged.MAIL_FROM_ADDRESS = '';
    }
  }

  // Demo accounts: exactly two (@travex.demo), cryptographically generated once & preserved
  if (merged.DEMO_ACCOUNTS_ENABLED === undefined || !String(merged.DEMO_ACCOUNTS_ENABLED).trim()) {
    merged.DEMO_ACCOUNTS_ENABLED = isProd ? 'false' : 'true';
  }
  const orgEmailRaw = String(merged.DEMO_ORGANIZER_EMAIL || '').trim().toLowerCase();
  if (rotateIdentities) {
    merged.DEMO_ORGANIZER_EMAIL = `organizer-${crypto.randomBytes(3).toString('hex')}@travex.demo`;
    changes.push(`rotated DEMO_ORGANIZER_EMAIL=${merged.DEMO_ORGANIZER_EMAIL}`);
  } else if (!orgEmailRaw || orgEmailRaw === 'organizer@travex') {
    merged.DEMO_ORGANIZER_EMAIL = 'organizer@travex.demo';
    changes.push('set DEMO_ORGANIZER_EMAIL=organizer@travex.demo');
  } else {
    merged.DEMO_ORGANIZER_EMAIL = orgEmailRaw;
  }
  const userEmailRaw = String(merged.DEMO_USER_EMAIL || '').trim().toLowerCase();
  if (rotateIdentities) {
    merged.DEMO_USER_EMAIL = `user-${crypto.randomBytes(3).toString('hex')}@travex.demo`;
    changes.push(`rotated DEMO_USER_EMAIL=${merged.DEMO_USER_EMAIL}`);
  } else if (!userEmailRaw || userEmailRaw === 'user@travex') {
    merged.DEMO_USER_EMAIL = 'user@travex.demo';
    changes.push('set DEMO_USER_EMAIL=user@travex.demo');
  } else {
    merged.DEMO_USER_EMAIL = userEmailRaw;
  }

  const needsOrgPass = rotateDemo
    || !isRealConfigValue(merged.DEMO_ORGANIZER_PASSWORD)
    || LEGACY_STATIC_DEMO_PASSWORDS.has(String(merged.DEMO_ORGANIZER_PASSWORD).trim());
  if (needsOrgPass) {
    merged.DEMO_ORGANIZER_PASSWORD = generateStrongPassword(18);
    changes.push(rotateDemo ? 'rotated DEMO_ORGANIZER_PASSWORD' : 'generated DEMO_ORGANIZER_PASSWORD');
  }
  const needsUserPass = rotateDemo
    || !isRealConfigValue(merged.DEMO_USER_PASSWORD)
    || LEGACY_STATIC_DEMO_PASSWORDS.has(String(merged.DEMO_USER_PASSWORD).trim());
  if (needsUserPass) {
    merged.DEMO_USER_PASSWORD = generateStrongPassword(18);
    changes.push(rotateDemo ? 'rotated DEMO_USER_PASSWORD' : 'generated DEMO_USER_PASSWORD');
  }

  if (ensureAdmin) {
    if (rotateIdentities || !isRealConfigValue(merged.ADMIN_BOOTSTRAP_EMAIL)) {
      merged.ADMIN_BOOTSTRAP_EMAIL = rotateIdentities
        ? `admin-${crypto.randomBytes(3).toString('hex')}@travex.local`
        : 'admin@travex.local';
    }
    if (!isRealConfigValue(merged.ADMIN_BOOTSTRAP_NAME)) {
      merged.ADMIN_BOOTSTRAP_NAME = 'TraveX Administrator';
    }
    merged.ADMIN_BOOTSTRAP_PASSWORD = generateStrongPassword(20);
    changes.push(rotateIdentities ? 'rotated ADMIN_BOOTSTRAP credentials' : 'generated ADMIN_BOOTSTRAP credentials');
  }
  if (merged.ADMIN_BOOTSTRAP_EMAIL === undefined) merged.ADMIN_BOOTSTRAP_EMAIL = '';
  if (merged.ADMIN_BOOTSTRAP_PASSWORD === undefined) merged.ADMIN_BOOTSTRAP_PASSWORD = '';
  if (merged.ADMIN_BOOTSTRAP_NAME === undefined) merged.ADMIN_BOOTSTRAP_NAME = '';
  if (merged.GOOGLE_CLIENT_ID === undefined) merged.GOOGLE_CLIENT_ID = '';
  if (merged.GOOGLE_CLIENT_SECRET === undefined) merged.GOOGLE_CLIENT_SECRET = '';

  const nextBackendContent = renderBackendEnv(merged);
  const prevBackendContent = fs.existsSync(backendEnvPath) ? fs.readFileSync(backendEnvPath, 'utf8') : '';
  if (nextBackendContent !== prevBackendContent) {
    fs.writeFileSync(backendEnvPath, nextBackendContent, 'utf8');
  }

  // Frontend public-only environment (strip any private keys strictly; default to /api for same-origin/proxy)
  const existingApiBase = String(existingFrontend.VITE_API_BASE_URL || '').trim();
  const isLocalApiDefault = /^https?:\/\/(localhost|127\.0\.0\.1):(5050|5173)(\/api)?$/i.test(existingApiBase);
  const frontendValues = {
    VITE_API_BASE_URL: (isRealConfigValue(existingApiBase) && !isLocalApiDefault)
      ? existingApiBase
      : '/api',
    VITE_MAP_PROVIDER: isRealConfigValue(existingFrontend.VITE_MAP_PROVIDER)
      ? existingFrontend.VITE_MAP_PROVIDER
      : (merged.MAP_PROVIDER || 'leaflet'),
  };
  const nextFrontendContent = renderFrontendEnv(frontendValues);
  const prevFrontendContent = fs.existsSync(frontendEnvPath) ? fs.readFileSync(frontendEnvPath, 'utf8') : '';
  if (nextFrontendContent !== prevFrontendContent) {
    fs.writeFileSync(frontendEnvPath, nextFrontendContent, 'utf8');
  }

  // Git-ignored private demo credentials summary for developer
  fs.mkdirSync(demoCredsDir, { recursive: true });
  const demoSummaryLines = [
    '# TraveX Local Demo & Dev Credentials (gitignored — do not commit or share publicly)',
    `Generated/verified: ${new Date().toISOString()}`,
    '',
    '1. Organizer (role: operator)',
    `   Email:    ${merged.DEMO_ORGANIZER_EMAIL}`,
    `   Password: ${merged.DEMO_ORGANIZER_PASSWORD}`,
    '',
    '2. Registered User (role: traveler)',
    `   Email:    ${merged.DEMO_USER_EMAIL}`,
    `   Password: ${merged.DEMO_USER_PASSWORD}`,
    '',
  ];
  if (isRealConfigValue(merged.ADMIN_BOOTSTRAP_EMAIL) && isRealConfigValue(merged.ADMIN_BOOTSTRAP_PASSWORD)) {
    demoSummaryLines.push(
      '3. Bootstrap Admin (role: admin)',
      `   Email:    ${merged.ADMIN_BOOTSTRAP_EMAIL}`,
      `   Password: ${merged.ADMIN_BOOTSTRAP_PASSWORD}`,
      '',
    );
  }
  fs.writeFileSync(demoCredsPath, demoSummaryLines.join('\n'), 'utf8');

  const status = {
    root,
    backendEnvPath,
    frontendEnvPath,
    demoCredsPath,
    changes,
    capabilities: {
      dbMode: isRealConfigValue(merged.MONGODB_URI) ? 'external' : 'embedded (backend/.data)',
      aiProvider: hasRealAiKey ? merged.AI_PROVIDER : 'local',
      mapProvider: merged.MAP_PROVIDER,
      mailMode,
      smsMode: merged.SMS_PROVIDER,
      otpTtlMinutes: Number(merged.OTP_TTL_MINUTES) || 3,
      demoAccountsEnabled: merged.DEMO_ACCOUNTS_ENABLED === 'true',
      demoOrganizerEmail: merged.DEMO_ORGANIZER_EMAIL,
      demoUserEmail: merged.DEMO_USER_EMAIL,
    },
  };

  if (!quiet) {
    console.log(`[bootstrap] TraveX environment ready (${root})`);
    console.log(`[bootstrap] DB=${status.capabilities.dbMode} AI=${status.capabilities.aiProvider} Maps=${status.capabilities.mapProvider} Mail=${status.capabilities.mailMode} SMS=${status.capabilities.smsMode} OTP=${status.capabilities.otpTtlMinutes}m`);
    if (changes.length) {
      console.log(`[bootstrap] Applied: ${changes.join(', ')}`);
    } else {
      console.log('[bootstrap] All environment secrets & credentials verified idempotently (no rotation needed).');
    }
    console.log(`[bootstrap] Demo credentials stored privately at: ${path.relative(root, demoCredsPath)}`);
  }

  return status;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = new Set(process.argv.slice(2));
  bootstrapEnvironment({
    forceLocalAi: args.has('--force-local-ai'),
    skipMail: args.has('--skip-mail'),
    rotateDemo: args.has('--rotate-demo'),
    rotateIdentities: args.has('--rotate-identities'),
    ensureAdmin: args.has('--ensure-admin'),
    quiet: args.has('--quiet'),
  }).catch((err) => {
    console.error(`[bootstrap] Failed: ${err.message}`);
    process.exit(1);
  });
}
