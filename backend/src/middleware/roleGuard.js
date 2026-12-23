const Operator = require('../models/Operator');
const { isOrganizerBlocked, organizerBlockedPayload } = require('./auth');
const { msg } = require('../locales/messages');
const { resolveRequestLang } = require('../utils/locale');

const reqLang = (req) => req?.lang || resolveRequestLang(req);

const requireRole = (...roles) => (req, res, next) => {
  const lang = reqLang(req);
  if (!req.user) return res.status(401).json({ success: false, message: msg(lang, 'http.loginRequired') });
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ success: false, message: msg(lang, 'http.forbiddenArea') });
  }
  if (isOrganizerBlocked(req.user)) {
    const blocked = organizerBlockedPayload(req.user);
    return res.status(403).json({ success: false, code: blocked.code, message: blocked.message });
  }
  return next();
};

// Loads all operator profiles owned by the logged-in user.
const loadOperator = ({ required = true, lean = true } = {}) => async (req, res, next) => {
  const q = Operator.find({ owner: req.user._id }).sort({ isDemo: -1, createdAt: 1 });
  const ops = await (lean ? q.lean() : q);
  const op = ops.find((o) => o.contactEmail === req.user.email) || ops[0] || null;
  if (!op && required) {
    return res.status(409).json({ success: false, code: 'ONBOARDING_REQUIRED', message: msg(reqLang(req), 'http.onboardingRequired') });
  }
  req.operator = op;
  req.operators = ops;
  req.operatorIds = ops.map((o) => o._id);
  return next();
};

module.exports = { requireRole, loadOperator };
