// Serves uploaded photos at /uploads/<filename> from the active storage adapter, so the URLs
// stored in the database are the same whichever adapter is in use.
const router = require('express').Router();
const { getStorage, getFallbackStorages } = require('../services/storage');

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

router.get('/:name', async (req, res, next) => {
  const { name } = req.params;
  // Organizer ID proofs and verification documents are restricted to authenticated admins.
  if (!SAFE_NAME.test(name) || name.startsWith('orgdoc-')) return res.status(404).end();
  try {
    const primary = getStorage();
    const fallbacks = getFallbackStorages();
    const chain = [primary, ...fallbacks];
    let file = null;
    let lastErr = null;

    for (let i = 0; i < chain.length; i += 1) {
      const adapter = chain[i];
      try {
        // eslint-disable-next-line no-await-in-loop -- ordered storage fallback resolution
        file = await adapter.open(name);
        if (file) break;
      } catch (err) {
        lastErr = err;
        if (i === chain.length - 1 && fallbacks.length === 0) {
          throw Object.assign(new Error('Unable to read stored file'), { statusCode: err.statusCode || 503 });
        }
      }
    }
    if (!file && lastErr && !fallbacks.length) {
      throw Object.assign(new Error('Unable to read stored file'), { statusCode: lastErr.statusCode || 503 });
    }
    if (!file) return res.status(404).end();

    res.set({
      'Content-Type': file.contentType,
      'Content-Length': String(file.size),
      'Cache-Control': 'public, max-age=604800',
      'X-Content-Type-Options': 'nosniff',
    });
    file.stream.once('error', () => {
      if (res.headersSent) return res.destroy();
      return next(Object.assign(new Error('Failed to stream requested file'), { statusCode: 500 }));
    });
    return file.stream.pipe(res);
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) return next(err);
    return next(Object.assign(new Error('Unable to retrieve requested file'), { statusCode: err.statusCode || 503 }));
  }
});

module.exports = router;
