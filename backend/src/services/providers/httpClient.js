/* Shared resilient HTTP client for external travel data providers.
   Enforces request timeouts, polite User-Agent attribution, bounded retries on transient
   network / 429 / 5xx errors, and never throws raw provider stack traces to callers. */

const { withExternalSpan } = require('../observability');

const DEFAULT_USER_AGENT = `TraveX-TravelPlanner/1.0 (${process.env.BREVO_SENDER_EMAIL || 'support@travex.app'})`;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return 0;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(2000, Math.round(secs * 1000));
  const at = Date.parse(headerVal);
  if (Number.isFinite(at)) return Math.min(2000, Math.max(0, at - Date.now()));
  return 0;
}

async function fetchJson(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 6000,
    retries = 1,
  } = options;

  async function attemptFetch(attempt) {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          'user-agent': DEFAULT_USER_AGENT,
          accept: 'application/json',
          ...headers,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'));
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await delay(retryAfterMs || 300 * (attempt + 1));
        return attemptFetch(attempt + 1);
      }

      if (res.status === 204) {
        return { ok: false, status: 204, data: null, retryAfterMs: 0, error: 'HTTP 204 (no content)' };
      }

      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }

      if (!res.ok) {
        return { ok: false, status: res.status, data, retryAfterMs, error: `HTTP ${res.status}` };
      }
      if (data === null) {
        return { ok: false, status: res.status, data: null, retryAfterMs: 0, error: 'Invalid JSON response' };
      }
      return { ok: true, status: res.status, data };
    } catch (err) {
      if (attempt < retries) {
        await delay(250 * (attempt + 1));
        return attemptFetch(attempt + 1);
      }
      return {
        ok: false,
        status: 0,
        data: null,
        retryAfterMs: 0,
        error: err?.name === 'TimeoutError' ? 'Provider request timed out' : (err?.message || 'Upstream request failed'),
      };
    }
  }

  return withExternalSpan(url, method, () => attemptFetch(0));
}

module.exports = { fetchJson, DEFAULT_USER_AGENT };
