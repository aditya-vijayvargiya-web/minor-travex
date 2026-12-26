// Serves uploaded photos at /uploads/<filename> from the active storage adapter, so the URLs
// stored in the database are the same whichever adapter is in use.
const router = require('express').Router();
const { getStorage, getFallbackStorages } = require('../services/storage');
const { createLocalCache } = require('../services/cache/localCache');

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_CACHED_FILE_BYTES = 2 * 1024 * 1024;
const fileBufferCache = createLocalCache({ max: 48, defaultTtlMs: 600_000 });

function sendFileHeaders(res, { contentType, size, etag }) {
  res.set({
    'Content-Type': contentType,
    'Content-Length': String(size),
    'Cache-Control': 'public, max-age=604800, stale-while-revalidate=86400',
    ETag: etag,
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
  });
}

router.get('/:name', async (req, res, next) => {
  const { name } = req.params;
  // Organizer ID proofs and verification documents are restricted to authenticated admins.
  if (!SAFE_NAME.test(name) || name.startsWith('orgdoc-')) return res.status(404).end();
  try {
    const cached = fileBufferCache.get(name);
    if (cached) {
      if (req.headers['if-none-match'] === cached.etag) {
        return res.status(304).end();
      }
      sendFileHeaders(res, cached);
      return res.end(cached.buffer);
    }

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

    const etag = `W/"travex-${name}-${file.size}"`;
    if (req.headers['if-none-match'] === etag) {
      file.stream?.destroy?.();
      return res.status(304).end();
    }

    sendFileHeaders(res, { contentType: file.contentType, size: file.size, etag });

    if (Number.isFinite(file.size) && file.size > 0 && file.size <= MAX_CACHED_FILE_BYTES) {
      const chunks = [];
      file.stream.on('data', (chunk) => chunks.push(chunk));
      file.stream.once('end', () => {
        const buffer = Buffer.concat(chunks);
        fileBufferCache.set(name, { buffer, contentType: file.contentType, size: buffer.length, etag });
        if (!res.writableEnded) res.end(buffer);
      });
      file.stream.once('error', () => {
        if (res.headersSent) return res.destroy();
        return next(Object.assign(new Error('Failed to stream requested file'), { statusCode: 500 }));
      });
      return undefined;
    }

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
