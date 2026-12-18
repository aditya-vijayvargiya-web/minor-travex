const crypto = require('crypto');
const router = require('express').Router();
const multer = require('multer');
const { verifyToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/roleGuard');
const { sanitizeAndOptimizeImage } = require('../services/media/imageProcessor');
const { getStorage } = require('../services/storage');
const { reqMsg } = require('../locales/messages');

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);

const badImage = (message) => Object.assign(new Error(message), { statusCode: 400 });

// Files are buffered in memory (capped at 5 MB) so leading magic bytes AND full pixel decoding,
// EXIF/GPS metadata stripping, auto-orientation, dimension limits, and WebP re-encoding run via
// sharp before anything reaches the active storage adapter (disk, GridFS, or Cloudflare R2).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIMES.has(file.mimetype)) return cb(null, true);
    return cb(badImage(reqMsg(req, 'misc.allowedImageTypes')));
  },
});

router.post('/', verifyToken, requireRole('operator', 'admin'), upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: reqMsg(req, 'misc.chooseImage') });
    const processed = await sanitizeAndOptimizeImage(req.file.buffer, req.file.mimetype);
    const filename = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}${processed.ext}`;
    const { url } = await getStorage().save({
      buffer: processed.buffer,
      filename,
      contentType: processed.contentType,
    });
    return res.status(201).json({ success: true, data: { url } });
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) return next(err);
    const safeErr = Object.assign(new Error(reqMsg(req, 'misc.imageStoreFailed')), { statusCode: err.statusCode || 502 });
    return next(safeErr);
  }
});

module.exports = router;
