const sharp = require('sharp');
const { detectImageType } = require('../../utils/imageType');

const MAX_INPUT_PIXELS = Number(process.env.IMAGE_MAX_INPUT_PIXELS) || 25_000_000; // 5000 x 5000 cap vs decompression bombs
const MAX_DIMENSION = Number(process.env.IMAGE_MAX_DIMENSION) || 2048;
const MAX_SOURCE_DIMENSION = Number(process.env.IMAGE_MAX_SOURCE_DIMENSION) || 8192;
const WEBP_QUALITY = Math.min(95, Math.max(40, Number(process.env.IMAGE_WEBP_QUALITY) || 82));

const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'avif']);

const badImage = (message) => Object.assign(new Error(message), { statusCode: 400 });

/**
 * Decodes, validates, auto-orients, resizes, strips all EXIF/GPS/XMP/IPTC metadata,
 * and optimizes a user-uploaded image buffer into sanitized WebP bytes.
 *
 * @param {Buffer} buffer Raw uploaded bytes.
 * @param {string} claimedMime Client-declared MIME type.
 * @returns {Promise<{ buffer: Buffer, contentType: string, ext: string, width: number, height: number, size: number }>}
 */
async function sanitizeAndOptimizeImage(buffer, claimedMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw badImage("The file isn't a valid JPG, PNG, WebP or AVIF image");
  }
  const detectedMime = detectImageType(buffer);
  if (!detectedMime || (claimedMime && detectedMime !== claimedMime)) {
    throw badImage("The file isn't a valid JPG, PNG, WebP or AVIF image");
  }

  let metadata;
  try {
    metadata = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false }).metadata();
  } catch (err) {
    const msg = String(err?.message || '');
    if (/pixel limit|Input image exceeds/i.test(msg)) {
      throw badImage('Image resolution exceeds safe processing limits');
    }
    throw badImage('The uploaded file is corrupted or malformed and cannot be processed safely');
  }

  if (!metadata || !ALLOWED_SHARP_FORMATS.has(metadata.format)) {
    throw badImage("The file isn't a valid JPG, PNG, WebP or AVIF image");
  }
  if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) || metadata.width < 1 || metadata.height < 1) {
    throw badImage('Image dimensions are invalid');
  }
  if (metadata.width > MAX_SOURCE_DIMENSION || metadata.height > MAX_SOURCE_DIMENSION || (metadata.width * metadata.height) > MAX_INPUT_PIXELS) {
    throw badImage('Image dimensions exceed safe processing limits');
  }

  try {
    // `.rotate()` applies EXIF Orientation to pixel layout and strips EXIF/GPS/IPTC/XMP tags by omission.
    const { data, info } = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false })
      .rotate()
      .resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: WEBP_QUALITY, effort: 4 })
      .toBuffer({ resolveWithObject: true });

    if (!data || data.length === 0) {
      throw badImage('Image processing produced an empty output');
    }

    return {
      buffer: data,
      contentType: 'image/webp',
      ext: '.webp',
      width: info.width,
      height: info.height,
      size: data.length,
    };
  } catch (err) {
    if (err.statusCode === 400) throw err;
    throw badImage('The uploaded file could not be safely decoded as an image');
  }
}

module.exports = {
  sanitizeAndOptimizeImage,
  MAX_INPUT_PIXELS,
  MAX_DIMENSION,
  MAX_SOURCE_DIMENSION,
};
