const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

function formatEnvLineValue(val) {
  const s = val == null ? '' : String(val);
  if (/[\s#"'`]/.test(s) && !s.startsWith('"')) {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return s;
}

/**
 * Reloads keys from backend/.env into process.env when updated on disk in development.
 */
function reloadEnvFromFile(envPath = path.join(__dirname, '..', '..', '.env')) {
  if (!fs.existsSync(envPath)) return [];
  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const changed = [];
  for (const [k, v] of Object.entries(parsed)) {
    if (k === 'NODE_ENV') continue;
    if (process.env[k] !== v) {
      process.env[k] = v;
      changed.push(k);
    }
  }
  return changed;
}

/**
 * Watches backend/.env in local development so manual credential edits take effect immediately.
 */
function watchDevEnvFile({ envPath = path.join(__dirname, '..', '..', '.env'), onChange } = {}) {
  if (process.env.NODE_ENV !== 'development' || !fs.existsSync(envPath)) return () => {};
  const listener = () => {
    try {
      const changed = reloadEnvFromFile(envPath);
      if (changed.length && typeof onChange === 'function') onChange(changed);
    } catch {
      // Ignore transient partial file writes while editor is saving
    }
  };
  fs.watchFile(envPath, { persistent: false, interval: 1500 }, listener);
  return () => fs.unwatchFile(envPath, listener);
}

/**
 * Persists a key/value patch into backend/.env outside automated test runs.
 */
function persistEnvPatch(patch, envPath = path.join(__dirname, '..', '..', '.env')) {
  const inNodeTest = Boolean(process.env.NODE_TEST_CONTEXT) || process.execArgv.some((a) => a === '--test' || a.startsWith('--test-'));
  if (process.env.NODE_ENV === 'test' || inNodeTest) return;
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(patch));
  const nextLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eq = trimmed.indexOf('=');
    if (eq < 1) return line;
    const key = trimmed.slice(0, eq).trim();
    if (!remaining.has(key)) return line;
    const val = remaining.get(key);
    remaining.delete(key);
    return `${key}=${formatEnvLineValue(val)}`;
  });
  for (const [k, v] of remaining.entries()) {
    nextLines.push(`${k}=${formatEnvLineValue(v)}`);
  }
  fs.writeFileSync(envPath, `${nextLines.join('\n').replace(/\n*$/, '\n')}`, 'utf8');
}

module.exports = { formatEnvLineValue, persistEnvPatch, reloadEnvFromFile, watchDevEnvFile };
