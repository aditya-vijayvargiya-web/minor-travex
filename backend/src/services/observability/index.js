const Sentry = require('@sentry/node');
const { trace, SpanStatusCode, context } = require('@opentelemetry/api');
const { cleanEnv } = require('../../config/sentinel');

const SENSITIVE_KEY_RX = /(pass(word|phrase)?|secret|token|cookie|set-cookie|authorization|auth_token|api[-_]?key|signature|dsn|mongodb_uri|connection[-_]?string|cvv|card|pin|otp|x-csrf-token)/i;
const PII_OR_TRAVEL_KEY_RX = /^(email|phone|mobile|contact|travelers|address|ip|ip_address|username|lat|lon|lng|latitude|longitude|coordinates|origin|destination|from|to|pickup|pickupPoint|emergencyContact)$/i;

const MAX_LATENCY_SAMPLES = 500;
const capturedErrors = new WeakSet();

const state = {
  initialized: false,
  sentryEnabled: false,
  otelEnabled: false,
  serviceName: 'travex-backend',
  tracesSampleRate: 0.1,
  environment: 'development',
  customSink: null,
};

const metrics = {
  totalRequests: 0,
  serverErrors: 0,
  slowRequests: 0,
  durationSamplesMs: [],
  routes: new Map(),
  externalRequests: 0,
  externalErrors: 0,
  dbErrors: 0,
  cacheErrors: 0,
  notificationFailures: {
    total: 0,
    email: 0,
    sms: 0,
  },
  capturedExceptions: 0,
  dedupedExceptions: 0,
};

function scrubUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const qIdx = rawUrl.indexOf('?');
  if (qIdx === -1) return rawUrl;
  return `${rawUrl.slice(0, qIdx)}?[REDACTED]`;
}

function scrubValue(val, depth = 0, seen = new WeakSet()) {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') {
    // Strip embedded credentials in URIs or Bearer tokens
    return val
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/(mongodb(\+srv)?:\/\/)[^@\s/]+@/gi, '$1***@')
      .slice(0, 500);
  }
  if (typeof val !== 'object') return val;
  if (depth > 5) return '[Truncated]';
  if (seen.has(val)) return '[Circular]';
  seen.add(val);

  if (Array.isArray(val)) {
    return val.slice(0, 20).map((item) => scrubValue(item, depth + 1, seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (SENSITIVE_KEY_RX.test(k) || PII_OR_TRAVEL_KEY_RX.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = scrubValue(v, depth + 1, seen);
    }
  }
  return out;
}

function scrubEvent(event) {
  if (!event || typeof event !== 'object') return event;
  const copy = { ...event };

  if (typeof copy.message === 'string') {
    copy.message = scrubValue(copy.message);
  }
  if (copy.exception?.values && Array.isArray(copy.exception.values)) {
    copy.exception = {
      ...copy.exception,
      values: copy.exception.values.map((ex) => ({
        ...ex,
        ...(typeof ex?.value === 'string' ? { value: scrubValue(ex.value) } : {}),
      })),
    };
  }

  if (copy.user && typeof copy.user === 'object') {
    copy.user = {
      ...(copy.user.role ? { role: copy.user.role } : {}),
    };
  }

  if (copy.request && typeof copy.request === 'object') {
    const cleanHeaders = {};
    if (copy.request.headers && typeof copy.request.headers === 'object') {
      for (const [k, v] of Object.entries(copy.request.headers)) {
        cleanHeaders[k] = SENSITIVE_KEY_RX.test(k) ? '[REDACTED]' : scrubValue(v);
      }
    }
    copy.request = {
      method: copy.request.method,
      url: scrubUrl(copy.request.url),
      headers: cleanHeaders,
      // Explicitly omit complete request bodies and cookies
      data: copy.request.data ? '[REDACTED]' : undefined,
      query_string: copy.request.query_string ? '[REDACTED]' : undefined,
      cookies: undefined,
    };
  }

  if (Array.isArray(copy.breadcrumbs)) {
    copy.breadcrumbs = copy.breadcrumbs.map((b) => ({
      ...b,
      message: typeof b.message === 'string' ? scrubValue(b.message) : b.message,
      data: b.data ? scrubValue({ ...b.data, ...(b.data.url ? { url: scrubUrl(String(b.data.url)) } : {}) }) : undefined,
    }));
  }

  if (copy.extra) copy.extra = scrubValue(copy.extra);
  if (copy.contexts) copy.contexts = scrubValue(copy.contexts);
  if (copy.tags) copy.tags = scrubValue(copy.tags);
  return copy;
}

function parseSampleRate(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0.1;
  return Math.min(1, Math.max(0, n));
}

function initObservability({ env = process.env, sink = null, force = false } = {}) {
  if (sink) state.customSink = sink;
  if (state.initialized && !force) return getObservabilityStatus();

  const enabled = String(env.OBSERVABILITY_ENABLED || 'true').trim().toLowerCase() !== 'false';
  const dsn = cleanEnv(env.SENTRY_DSN || '');
  const environment = cleanEnv(env.SENTRY_ENVIRONMENT) || env.NODE_ENV || 'development';
  const serviceName = cleanEnv(env.OTEL_SERVICE_NAME) || 'travex-backend';
  const tracesSampleRate = parseSampleRate(env.SENTRY_TRACES_SAMPLE_RATE);
  const otelFlag = String(env.OTEL_ENABLED || '').trim().toLowerCase();
  const otelEnabled = enabled && (otelFlag === 'true' || Boolean(dsn));

  state.serviceName = serviceName;
  state.environment = environment;
  state.tracesSampleRate = tracesSampleRate;
  state.otelEnabled = otelEnabled;
  state.sentryEnabled = enabled && Boolean(dsn) && env.NODE_ENV !== 'test';

  if (state.sentryEnabled) {
    Sentry.init({
      dsn,
      environment,
      release: cleanEnv(env.SENTRY_RELEASE) || undefined,
      sendDefaultPii: false,
      tracesSampleRate,
      maxBreadcrumbs: 30,
      beforeSend: (event) => scrubEvent(event),
      beforeSendTransaction: (event) => scrubEvent(event),
      beforeBreadcrumb: (breadcrumb) => {
        if (!breadcrumb) return null;
        return {
          ...breadcrumb,
          data: breadcrumb.data
            ? scrubValue({ ...breadcrumb.data, ...(breadcrumb.data.url ? { url: scrubUrl(String(breadcrumb.data.url)) } : {}) })
            : undefined,
        };
      },
    });
  }

  state.initialized = true;
  return getObservabilityStatus();
}

function setTelemetrySink(fn) {
  state.customSink = fn || null;
}

function getObservabilityStatus() {
  return {
    initialized: state.initialized,
    sentryEnabled: state.sentryEnabled,
    otelEnabled: state.otelEnabled,
    serviceName: state.serviceName,
    environment: state.environment,
    tracesSampleRate: state.tracesSampleRate,
  };
}

function captureException(err, { subsystem = 'http', requestId = '', statusCode = 500, role = '', tags = {}, extra = {} } = {}) {
  if (!err) return false;
  if (typeof err === 'object' && capturedErrors.has(err)) {
    metrics.dedupedExceptions += 1;
    return false;
  }
  if (typeof err === 'object') capturedErrors.add(err);
  metrics.capturedExceptions += 1;

  const cleanEvent = scrubEvent({
    subsystem,
    message: String(err?.message || err || 'Unknown error'),
    name: err?.name || 'Error',
    statusCode,
    tags: {
      subsystem,
      ...(requestId ? { request_id: requestId } : {}),
      ...(role ? { user_role: role } : {}),
      ...tags,
    },
    extra,
  });

  if (state.customSink) {
    try {
      state.customSink({ type: 'exception', event: cleanEvent });
    } catch {
      // Telemetry sink errors never disrupt request flow.
    }
  }

  if (state.sentryEnabled) {
    Sentry.withScope((scope) => {
      scope.setLevel(statusCode >= 500 ? 'error' : 'warning');
      if (cleanEvent.tags) scope.setTags(cleanEvent.tags);
      if (cleanEvent.extra) scope.setExtras(cleanEvent.extra);
      if (role) scope.setUser({ role });
      Sentry.captureException(err);
    });
  }

  return true;
}

function recordHttpRequest({ method, path, status, durationMs }) {
  metrics.totalRequests += 1;
  if (status >= 500) metrics.serverErrors += 1;
  if (durationMs >= 500) metrics.slowRequests += 1;

  metrics.durationSamplesMs.push(durationMs);
  if (metrics.durationSamplesMs.length > MAX_LATENCY_SAMPLES) {
    metrics.durationSamplesMs.shift();
  }

  const routeKey = `${method} ${String(path || '/').split('?')[0].replace(/\/[a-f0-9]{24}\b/gi, '/:id')}`;
  const prev = metrics.routes.get(routeKey) || { count: 0, errors: 0, totalMs: 0, maxMs: 0 };
  prev.count += 1;
  if (status >= 500) prev.errors += 1;
  prev.totalMs += durationMs;
  if (durationMs > prev.maxMs) prev.maxMs = durationMs;
  if (metrics.routes.size < 200 || metrics.routes.has(routeKey)) {
    metrics.routes.set(routeKey, prev);
  }
}

async function withExternalSpan(urlStr, method, fn) {
  let host = 'unknown';
  try {
    host = new URL(urlStr).host;
  } catch {
    host = 'invalid-url';
  }
  const tracer = trace.getTracer(state.serviceName);
  const t0 = process.hrtime.bigint();

  return tracer.startActiveSpan(`HTTP ${method} ${host}`, async (span) => {
    span.setAttribute('http.method', String(method || 'GET').toUpperCase());
    span.setAttribute('net.peer.name', host);
    metrics.externalRequests += 1;
    try {
      const result = await fn();
      const durationMs = Math.round((Number(process.hrtime.bigint() - t0) / 1e6) * 10) / 10;
      span.setAttribute('http.status_code', result?.status || 0);
      span.setAttribute('travex.duration_ms', durationMs);
      if (!result?.ok) {
        metrics.externalErrors += 1;
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(result?.error || `HTTP ${result?.status || 0}`) });
      } else {
        span.setStatus({ code: SpanStatusCode.OK });
      }
      if (state.customSink) {
        state.customSink({ type: 'external_http', host, method, status: result?.status || 0, ok: Boolean(result?.ok), durationMs });
      }
      return result;
    } catch (err) {
      metrics.externalErrors += 1;
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: String(err?.message || 'External HTTP error') });
      throw err;
    } finally {
      span.end();
    }
  });
}

function recordDbError(err, contextInfo = {}) {
  metrics.dbErrors += 1;
  captureException(err, { subsystem: 'database', statusCode: 503, extra: contextInfo });
}

function recordCacheFailure(err, operation = 'redis') {
  metrics.cacheErrors += 1;
  captureException(err instanceof Error ? err : new Error(String(err || 'Cache error')), {
    subsystem: 'cache',
    statusCode: 503,
    tags: { cache_op: operation },
  });
}

function recordNotificationFailure({ channel = 'email', provider = 'unknown', error = 'Delivery failed' } = {}) {
  metrics.notificationFailures.total += 1;
  if (channel === 'sms') metrics.notificationFailures.sms += 1;
  else metrics.notificationFailures.email += 1;
  const err = new Error(`[notification:${channel}] ${String(error || 'Delivery failed').slice(0, 200)}`);
  captureException(err, {
    subsystem: 'notifications',
    statusCode: 502,
    tags: { channel, provider },
  });
}

function getObservabilityMetrics() {
  const samples = [...metrics.durationSamplesMs].sort((a, b) => a - b);
  const count = samples.length;
  const avgDurationMs = count ? Math.round((samples.reduce((s, n) => s + n, 0) / count) * 10) / 10 : 0;
  const p95DurationMs = count ? samples[Math.min(count - 1, Math.floor(count * 0.95))] : 0;
  return {
    ...getObservabilityStatus(),
    requests: {
      total: metrics.totalRequests,
      serverErrors: metrics.serverErrors,
      slowOver500ms: metrics.slowRequests,
      avgDurationMs,
      p95DurationMs,
    },
    externalApi: {
      totalRequests: metrics.externalRequests,
      errors: metrics.externalErrors,
    },
    databaseErrors: metrics.dbErrors,
    cacheErrors: metrics.cacheErrors,
    notificationFailures: { ...metrics.notificationFailures },
    capturedExceptions: metrics.capturedExceptions,
    dedupedExceptions: metrics.dedupedExceptions,
  };
}

function resetObservabilityState() {
  state.customSink = null;
  metrics.totalRequests = 0;
  metrics.serverErrors = 0;
  metrics.slowRequests = 0;
  metrics.durationSamplesMs = [];
  metrics.routes.clear();
  metrics.externalRequests = 0;
  metrics.externalErrors = 0;
  metrics.dbErrors = 0;
  metrics.cacheErrors = 0;
  metrics.notificationFailures = { total: 0, email: 0, sms: 0 };
  metrics.capturedExceptions = 0;
  metrics.dedupedExceptions = 0;
}

function currentTraceIds() {
  const activeSpan = trace.getSpan(context.active());
  if (!activeSpan) return { traceId: null, spanId: null };
  const ctx = activeSpan.spanContext();
  return {
    traceId: ctx?.traceId && ctx.traceId !== '00000000000000000000000000000000' ? ctx.traceId : null,
    spanId: ctx?.spanId && ctx.spanId !== '0000000000000000' ? ctx.spanId : null,
  };
}

module.exports = {
  initObservability,
  getObservabilityStatus,
  getObservabilityMetrics,
  setTelemetrySink,
  resetObservabilityState,
  scrubUrl,
  scrubValue,
  scrubEvent,
  captureException,
  recordHttpRequest,
  withExternalSpan,
  recordDbError,
  recordCacheFailure,
  recordNotificationFailure,
  currentTraceIds,
};
