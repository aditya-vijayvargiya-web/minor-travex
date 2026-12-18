const { AuditLog } = require('../models');

const RECENT_ERRORS = [];
const MAX_ERRORS = 100;

function recordApiError({ method, path, status, message, requestId }) {
  RECENT_ERRORS.unshift({
    at: new Date().toISOString(),
    method,
    path,
    status,
    message: String(message || '').slice(0, 300),
    requestId: requestId || '',
  });
  if (RECENT_ERRORS.length > MAX_ERRORS) RECENT_ERRORS.length = MAX_ERRORS;
}

function getRecentApiErrors() {
  return [...RECENT_ERRORS];
}

// Fire-and-forget audit trail writer; never breaks the primary operation.
async function recordAudit({ actor, action, targetType = '', targetId = '', summary, metadata = null, req = null }) {
  try {
    await AuditLog.create({
      actor: actor?._id || null,
      actorEmail: actor?.email || '',
      actorRole: actor?.role || (actor ? 'user' : 'anonymous'),
      action,
      targetType,
      targetId: targetId ? String(targetId) : '',
      summary: String(summary || action).slice(0, 500),
      metadata,
      ip: req?.ip || '',
    });
  } catch (err) {
    if (process.env.LOG_REQUESTS !== 'false') {
      console.warn(`[audit] failed to write ${action}: ${err.message}`);
    }
  }
}

module.exports = { recordAudit, recordApiError, getRecentApiErrors };
