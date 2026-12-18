const router = require('express').Router();
const { verifyToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/roleGuard');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest } = require('../utils/http');
const { rateLimit } = require('../middleware/rateLimit');
const ai = require('../services/ai');
const { effectiveLang } = require('../utils/locale');
const { msg } = require('../locales/messages');

// Each extraction is a paid provider call, so cap it per signed-in organiser (not per IP).
const extractLimiter = rateLimit({
  windowMs: 60 * 60000,
  max: Number(process.env.AI_EXTRACTIONS_PER_HOUR) || 30,
  name: 'ai-extract',
  key: (req) => String(req.user._id),
});

router.use(verifyToken, requireRole('operator', 'admin'));

router.get('/status', (req, res) => res.json({ success: true, data: ai.status() }));

router.post('/extract-package', extractLimiter, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const text = String(req.body?.text || '').trim();
  if (text.length < 30) throw badRequest(msg(lang, 'http.aiMinText'));
  if (text.length > 8000) throw badRequest(msg(lang, 'http.aiMaxText'));
  const result = await ai.extractPackage(text, { lang });
  res.json({ success: true, data: result });
}));

module.exports = router;
