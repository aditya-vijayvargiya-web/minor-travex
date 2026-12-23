const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { effectiveLang, getBcp47 } = require('../utils/locale');
const { msg } = require('../locales/messages');

function readToken(req) {
  if (req.cookies && req.cookies.token) return req.cookies.token;
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) return h.slice(7);
  return null;
}

async function resolveUser(req) {
  const token = readToken(req);
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).lean();
    if (!user) return null;
    if ((user.tokenVersion || 0) !== (decoded.tv ?? 0)) return null;
    return user;
  } catch {
    return null;
  }
}

function isOrganizerBlocked(user) {
  return Boolean(user && user.role === 'operator' && ['pending', 'rejected'].includes(user.organizerApprovalStatus));
}

function organizerBlockedPayload(user) {
  if (user?.organizerApprovalStatus === 'rejected') {
    const reason = user.organizerRejectionReason ? ` Reason: ${user.organizerRejectionReason}` : '';
    return {
      code: 'ORGANIZER_NOT_APPROVED',
      status: 'rejected',
      message: `Your organizer verification request was rejected.${reason} Submit a new verification request on the registration page.`,
    };
  }
  return {
    code: 'ORGANIZER_NOT_APPROVED',
    status: 'pending',
    message: 'Your organizer account is pending admin verification approval.',
  };
}

const verifyToken = async (req, res, next) => {
  const user = await resolveUser(req);
  const lang = effectiveLang(req);
  if (!user) return res.status(401).json({ success: false, message: msg(lang, 'http.loginRequired') });
  req.user = user;
  const resolvedLang = effectiveLang(req);
  req.lang = resolvedLang;
  res.setHeader('Content-Language', getBcp47(resolvedLang));
  if (user.status === 'suspended') {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_SUSPENDED',
      message: user.suspendedReason
        ? msg(resolvedLang, 'http.accountSuspendedReason', { reason: user.suspendedReason })
        : msg(resolvedLang, 'http.accountSuspended'),
    });
  }
  if (isOrganizerBlocked(user)) {
    const blocked = organizerBlockedPayload(user);
    return res.status(403).json({
      success: false,
      code: blocked.code,
      message: blocked.message,
      details: { organizerApprovalStatus: blocked.status },
    });
  }
  return next();
};

// Attaches req.user when a valid token is present, but never blocks.
const optionalAuth = async (req, res, next) => {
  const user = await resolveUser(req);
  req.user = user && user.status !== 'suspended' && !isOrganizerBlocked(user) ? user : null;
  const resolvedLang = effectiveLang(req);
  req.lang = resolvedLang;
  res.setHeader('Content-Language', getBcp47(resolvedLang));
  next();
};

module.exports = { verifyToken, optionalAuth, isOrganizerBlocked, organizerBlockedPayload };
