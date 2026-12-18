/* Helpers for checking whether optional environment variables contain real configuration
   rather than template placeholders or explicit opt-out sentinels like NOT_REQUIRED. */

const SENTINELS = new Set([
  '',
  'not_required',
  'disabled',
  'local',
  'none',
  'unset',
  'null',
  'undefined',
  'changeme',
  'placeholder',
  'replace_me',
  'replace-me',
  'todo',
  'change-me-to-a-long-random-string',
  'auto_generated_secure_secret',
  'auto_generated_ethereal_user',
  'auto_generated_ethereal_password',
  'auto_generated_secure_password',
]);

function normalizeEnvText(value) {
  if (value == null) return '';
  let trimmed = String(value).trim();
  const quoteMatch = trimmed.match(/^(['"])(.*)\1$/);
  if (quoteMatch) trimmed = quoteMatch[2].trim();
  return trimmed;
}

function isSet(value) {
  const trimmed = normalizeEnvText(value);
  if (!trimmed) return false;
  if (SENTINELS.has(trimmed.toLowerCase())) return false;
  if (/^(your_|replace_|enter_|paste_|example_|<[^>]+>|x{6,})/i.test(trimmed)) return false;
  return true;
}

function cleanEnv(value, fallback = '') {
  return isSet(value) ? normalizeEnvText(value) : fallback;
}

module.exports = { isSet, cleanEnv, SENTINELS };
