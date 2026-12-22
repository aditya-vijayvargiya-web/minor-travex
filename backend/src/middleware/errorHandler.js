const { recordApiError } = require('../services/audit');
const { captureException, recordDbError } = require('../services/observability');
const { msg } = require('../locales/messages');
const { resolveRequestLang } = require('../utils/locale');

const reqLang = (req) => req?.lang || resolveRequestLang(req);

const errorHandler = (err, req, res, next) => { // eslint-disable-line no-unused-vars -- Express error handlers require 4 parameters
  const lang = reqLang(req);
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((e) => e.message);
    return res.status(400).json({ success: false, message: messages.join('. ') });
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ success: false, message: msg(lang, 'http.invalidParam', { path: err.path }) });
  }
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    return res.status(409).json({ success: false, message: msg(lang, 'http.duplicateField', { field }) });
  }
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ success: false, message: msg(lang, 'http.fileTooLarge') });
  }
  // Other upload errors (wrong field name, more than one file) are the client's mistake, not a 500.
  if (err.name === 'MulterError') {
    return res.status(400).json({ success: false, message: msg(lang, 'http.uploadSingleImage') });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: msg(lang, 'http.requestTooLarge') });
  }
  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400 && 'body' in err)) {
    return res.status(400).json({ success: false, message: 'Invalid JSON request body' });
  }

  const rawMsg = String(err && err.message ? err.message : '');
  const hasTransientLabel = Boolean(
    err?.errorLabelSet instanceof Set
    && (err.errorLabelSet.has('ResetPool') || err.errorLabelSet.has('PoolRequestedRetry') || err.errorLabelSet.has('RetryableWriteError')),
  );
  const isDbTransient = err.name === 'MongoServerSelectionError'
    || err.name === 'MongooseServerSelectionError'
    || err.name === 'MongoNetworkError'
    || err.name === 'MongoNetworkTimeoutError'
    || err.name === 'PoolClearedOnNetworkError'
    || err.name === 'MongoPoolClearedError'
    || err.name === 'MongoWaitQueueTimeoutError'
    || hasTransientLabel
    || /\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ReplicaSetNoPrimary|PoolClearedOnNetworkError)\b/i.test(rawMsg)
    || /interrupted due to server monitor timeout|connection .* timed out|wait queue/i.test(rawMsg);

  if (isDbTransient) {
    recordApiError({ method: req.method, path: req.path, status: 503, message: rawMsg, requestId: req.id });
    recordDbError(err, { requestId: req.id, method: req.method, path: req.path });
    console.error('[error]', JSON.stringify({
      time: new Date().toISOString(),
      level: 'error',
      requestId: req.id || null,
      method: req.method,
      path: req.path,
      status: 503,
    }), err);
    return res.status(503).json({
      success: false,
      code: 'DB_UNAVAILABLE',
      message: msg(lang, 'http.dbTransient'),
      ...(req.id ? { requestId: req.id } : {}),
    });
  }

  const statusCode = err.statusCode || 500;
  if (statusCode >= 500 && statusCode !== 503) {
    recordApiError({ method: req.method, path: req.path, status: statusCode, message: err.message, requestId: req.id });
    captureException(err, {
      subsystem: 'http',
      requestId: req.id || '',
      statusCode,
      role: req.user?.role || 'anonymous',
      tags: { method: req.method, path: req.path },
    });
    // The id is what a user can quote from the client, so the log line carries it with the error.
    // The format argument stays a constant (user values never sit in Node's format position) and
    // JSON.stringify escapes newlines and control characters, so log entries can't be forged.
    console.error('[error]', JSON.stringify({
      time: new Date().toISOString(),
      level: 'error',
      requestId: req.id || null,
      method: req.method,
      path: req.path,
      status: statusCode,
    }), err);
  }
  return res.status(statusCode).json({
    success: false,
    message: statusCode >= 500 && process.env.NODE_ENV === 'production' ? msg(lang, 'http.serverErrorProd') : err.message,
    ...(statusCode >= 500 && req.id ? { requestId: req.id } : {}),
    ...(err.details ? { details: err.details } : {}),
  });
};

const notFound = (req, res) => res.status(404).json({ success: false, message: msg(reqLang(req), 'http.routeNotFound', { url: req.originalUrl }) });

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { errorHandler, notFound, asyncHandler };
