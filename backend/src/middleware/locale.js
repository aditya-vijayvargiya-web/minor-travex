const { extractExplicitRequestLang, getBcp47, resolveRequestLang } = require('../utils/locale');

function attachLocale() {
  return (req, res, next) => {
    const explicit = extractExplicitRequestLang(req);
    req.explicitLang = explicit || '';
    req.lang = resolveRequestLang(req);
    res.setHeader('Content-Language', getBcp47(req.lang));
    next();
  };
}

module.exports = { attachLocale };
