// Upload & media-security tests: magic signature validation, sharp pixel decode,
// EXIF/GPS stripping, auto-orientation, WebP conversion, malformed-image rejection,
// GridFS fallback, and Cloudflare R2 S3-compatible storage adapter.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-uploads-test-'));
const uploadDir = path.join(tmp, 'uploads');
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-secret-0123456789abcdef012345';
process.env.UPLOAD_DIR = uploadDir;
delete process.env.RATE_LIMIT;

const { connectDB, disconnectDB } = require('../src/config/db');
const { seed, DEFAULT_DEMO_ORGANIZER_EMAIL, DEFAULT_DEMO_ORGANIZER_PASSWORD } = require('../src/seedData');
const app = require('../src/app');
const { detectImageType } = require('../src/utils/imageType');
const { sanitizeAndOptimizeImage } = require('../src/services/media/imageProcessor');
const { createR2Storage } = require('../src/services/storage/r2');

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0]);
const WEBP_HEADER = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const avifStub = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftyp'), Buffer.from(brand), Buffer.alloc(4)]);

let realPng;
let realJpeg;
let realWebp;
let realAvif;
let exifJpeg;

let server;
let base;
let cookie = '';
let csrfToken = '';

const files = () => (fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : []);

async function upload(bytes, type, name = 'photo') {
  const form = new FormData();
  form.append('image', new Blob([bytes], { type }), name);
  const res = await fetch(`${base}/api/uploads`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrfToken }, body: form });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  const baseCanvas = { create: { width: 24, height: 12, channels: 3, background: { r: 210, g: 110, b: 45 } } };
  [realPng, realJpeg, realWebp, realAvif, exifJpeg] = await Promise.all([
    sharp(baseCanvas).png().toBuffer(),
    sharp(baseCanvas).jpeg().toBuffer(),
    sharp(baseCanvas).webp().toBuffer(),
    sharp(baseCanvas).avif().toBuffer(),
    sharp(baseCanvas)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExif({
        IFD0: { Make: 'TestCam' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '28/1 36/1 50/1', GPSLongitudeRef: 'E', GPSLongitude: '77/1 12/1 32/1' },
      })
      .toBuffer(),
  ]);

  await connectDB();
  await seed();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  const csrfRes = await fetch(`${base}/api/auth/csrf`);
  const csrfCookie = (csrfRes.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  csrfToken = csrfRes.headers.get('x-csrf-token') || '';
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:5173', cookie: csrfCookie, 'x-csrf-token': csrfToken },
    body: JSON.stringify({ email: DEFAULT_DEMO_ORGANIZER_EMAIL, password: DEFAULT_DEMO_ORGANIZER_PASSWORD }),
  });
  cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  csrfToken = res.headers.get('x-csrf-token') || csrfToken;
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('detectImageType recognises each supported signature', () => {
  assert.equal(detectImageType(JPEG_HEADER), 'image/jpeg');
  assert.equal(detectImageType(PNG_HEADER), 'image/png');
  assert.equal(detectImageType(WEBP_HEADER), 'image/webp');
  assert.equal(detectImageType(avifStub('avif')), 'image/avif');
  assert.equal(detectImageType(avifStub('avis')), 'image/avif');
});

test('detectImageType rejects text, empty, truncated and look-alike buffers', () => {
  assert.equal(detectImageType(Buffer.from('<html><script>alert(1)</script>')), null);
  assert.equal(detectImageType(Buffer.alloc(0)), null);
  assert.equal(detectImageType(PNG_HEADER.subarray(0, 4)), null, 'truncated PNG');
  assert.equal(detectImageType(Buffer.from([0xff, 0xd8])), null, 'truncated JPEG');
  assert.equal(detectImageType(Buffer.from('RIFF\0\0\0\0WAVEfmt ')), null, 'RIFF but not WebP');
  assert.equal(detectImageType(avifStub('heic')), null, 'ftyp with another brand');
  assert.equal(detectImageType(Buffer.from('RIFF')), null, 'RIFF only');
  assert.equal(detectImageType('not a buffer'), null);
});

test('valid PNG, JPEG, WebP and AVIF images decode cleanly and convert to WebP', async () => {
  for (const [bytes, type] of [
    [realPng, 'image/png'],
    [realJpeg, 'image/jpeg'],
    [realWebp, 'image/webp'],
    [realAvif, 'image/avif'],
  ]) {
    const res = await upload(bytes, type);
    assert.equal(res.status, 201, type);
    assert.match(res.body.data.url, /^\/uploads\/[\w-]+\.webp$/);
    const storedPath = path.join(uploadDir, path.basename(res.body.data.url));
    assert.ok(fs.existsSync(storedPath), `${type} optimized WebP file exists on disk`);
    const served = await fetch(`${base}${res.body.data.url}`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/webp');
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
    await served.arrayBuffer();
  }
});

test('EXIF metadata, GPS coordinates, and orientation tag are stripped and rotation applied', async () => {
  const beforeMeta = await sharp(exifJpeg).metadata();
  assert.ok(beforeMeta.exif, 'raw fixture contains EXIF+GPS payload before upload');
  assert.equal(beforeMeta.orientation, 6);
  assert.equal(beforeMeta.width, 24);
  assert.equal(beforeMeta.height, 12);

  const res = await upload(exifJpeg, 'image/jpeg', 'vacation.jpg');
  assert.equal(res.status, 201);
  assert.match(res.body.data.url, /^\/uploads\/[\w-]+\.webp$/);

  const servedRes = await fetch(`${base}${res.body.data.url}`);
  assert.equal(servedRes.status, 200);
  const servedBuf = Buffer.from(await servedRes.arrayBuffer());
  const afterMeta = await sharp(servedBuf).metadata();

  assert.equal(afterMeta.format, 'webp');
  assert.equal(afterMeta.exif, undefined, 'EXIF & GPS metadata stripped completely');
  assert.equal(afterMeta.xmp, undefined, 'XMP stripped');
  assert.equal(afterMeta.iptc, undefined, 'IPTC stripped');
  // Orientation 6 (90° CW) rotates 24x12 pixels into 12x24 and clears orientation metadata.
  assert.equal(afterMeta.width, 12);
  assert.equal(afterMeta.height, 24);
});

test('malformed, spoofed, truncated, and oversized images are refused without storing files or leaking paths', async () => {
  const beforeCount = files().length;

  const text = await upload(Buffer.from('<html><body>not an image</body></html>'), 'image/png');
  assert.equal(text.status, 400);
  assert.equal(text.body.message, "The file isn't a valid JPG, PNG, WebP or AVIF image");

  const mismatch = await upload(realPng, 'image/jpeg');
  assert.equal(mismatch.status, 400, 'PNG bytes sent as image/jpeg');

  const empty = await upload(Buffer.alloc(0), 'image/webp');
  assert.equal(empty.status, 400, 'empty file');

  // Polyglot / header-only stub fails real sharp decoding and leaks zero internal filesystem paths.
  const corruptedPng = await upload(Buffer.concat([PNG_HEADER, Buffer.alloc(1024, 7)]), 'image/png');
  assert.equal(corruptedPng.status, 400, 'malformed image with PNG magic bytes refused');
  assert.ok(!corruptedPng.body.message.includes(tmp) && !corruptedPng.body.message.includes('vips'));

  const oversize = await upload(Buffer.concat([realPng, Buffer.alloc(5 * 1024 * 1024)]), 'image/png');
  assert.equal(oversize.status, 400);
  assert.equal(oversize.body.message, 'Image must be smaller than 5 MB');

  const nonImage = await upload(Buffer.from('hello'), 'text/plain');
  assert.equal(nonImage.status, 400);

  // Dimension limit test against oversized pixel edge (decompression/dimension guard).
  const widePng = await sharp({
    create: { width: 8300, height: 2, channels: 3, background: { r: 10, g: 20, b: 30 } },
  }).png().toBuffer();
  await assert.rejects(
    sanitizeAndOptimizeImage(widePng, 'image/png'),
    (err) => err.statusCode === 400 && /exceed safe processing limits/i.test(err.message)
  );

  assert.equal(files().length, beforeCount, 'no rejected file left on disk');
});

test('unknown, malformed and traversal names are 404', async () => {
  for (const name of ['nope.png', '..%2Fapp.js', '.hidden', '%2e%2e%2fpackage.json']) {
    const res = await fetch(`${base}/uploads/${name}`);
    assert.equal(res.status, 404, name);
    await res.arrayBuffer();
  }
});

test('gridfs: upload optimizes to WebP, keeps response shape, and survives deleting local uploads dir', async () => {
  process.env.UPLOAD_STORAGE = 'gridfs';
  try {
    const beforeCount = files().length;
    const { status, body } = await upload(realJpeg, 'image/jpeg');
    assert.equal(status, 201);
    assert.deepEqual(Object.keys(body.data), ['url']);
    assert.match(body.data.url, /^\/uploads\/[\w-]+\.webp$/);
    assert.equal(files().length, beforeCount, 'nothing written to disk');

    fs.rmSync(uploadDir, { recursive: true, force: true });
    const res = await fetch(`${base}${body.data.url}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/webp');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    const fetchedMeta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    assert.equal(fetchedMeta.format, 'webp');

    assert.equal((await fetch(`${base}/uploads/nope.webp`)).status, 404);
  } finally {
    delete process.env.UPLOAD_STORAGE;
  }
});

test('gridfs: legacy photos still on local disk continue serving cleanly without auto-migration', async () => {
  const name = 'legacy-photo.png';
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.writeFileSync(path.join(uploadDir, name), realPng);
  process.env.UPLOAD_STORAGE = 'gridfs';
  try {
    const res = await fetch(`${base}/uploads/${name}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(realPng));
  } finally {
    delete process.env.UPLOAD_STORAGE;
  }
});

test('disk & gridfs remove files cleanly, and Cloudflare R2 adapter signs requests privately by default', async () => {
  const { getStorage } = require('../src/services/storage');
  for (const mode of ['disk', 'gridfs']) {
    process.env.UPLOAD_STORAGE = mode;
    const storage = getStorage();
    const filename = `rm-${mode}.webp`;
    await storage.save({ buffer: realWebp, filename, contentType: 'image/webp' });
    const opened = await storage.open(filename);
    assert.ok(opened);
    opened.stream.destroy();
    await storage.remove(filename);
    assert.equal(await storage.open(filename), null);
  }
  process.env.UPLOAD_STORAGE = 'bogus';
  assert.throws(() => getStorage(), /Unknown UPLOAD_STORAGE/);
  delete process.env.UPLOAD_STORAGE;

  // Mocked Cloudflare R2 S3 adapter (no real network call or credentials needed).
  const calls = [];
  const store = new Map();
  const r2 = createR2Storage({
    env: {
      R2_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
      R2_BUCKET: 'travex-private',
      R2_ACCESS_KEY_ID: 'R2TESTACCESS',
      R2_SECRET_ACCESS_KEY: 'r2-test-secret-key',
    },
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers });
      if (init.method === 'PUT') {
        store.set(url, { buf: init.body, ct: init.headers['content-type'] });
        return new Response(null, { status: 200 });
      }
      if (init.method === 'GET') {
        const hit = store.get(url);
        if (!hit) return new Response(null, { status: 404 });
        return new Response(hit.buf, { status: 200, headers: { 'content-type': hit.ct, 'content-length': String(hit.buf.length) } });
      }
      if (init.method === 'DELETE') {
        store.delete(url);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 500 });
    },
  });

  const saved = await r2.save({ buffer: realWebp, filename: 'sample.webp', contentType: 'image/webp' });
  assert.equal(saved.url, '/uploads/sample.webp', 'private bucket uses proxied /uploads URL when R2_PUBLIC_BASE_URL is unset');
  assert.match(calls[0].headers.authorization, /^AWS4-HMAC-SHA256 Credential=R2TESTACCESS\//);
  const opened = await r2.open('sample.webp');
  assert.ok(opened);
  opened.stream.destroy();
  await r2.remove('sample.webp');
  assert.equal(await r2.open('sample.webp'), null);

  const unconfiguredR2 = createR2Storage({ env: {} });
  await assert.rejects(
    unconfiguredR2.save({ buffer: realWebp, filename: 'x.webp', contentType: 'image/webp' }),
    (err) => err.statusCode === 503 && !/SECRET|KEY/i.test(err.message)
  );
});
