const crypto = require('crypto');
const { Readable } = require('stream');
const { isSet } = require('../../config/sentinel');

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

function getR2Config(env = process.env) {
  const endpoint = String(env.R2_ENDPOINT || '').trim().replace(/\/+$/, '');
  const bucket = String(env.R2_BUCKET || '').trim();
  const accessKeyId = String(env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY || '').trim();
  const publicBaseUrl = String(env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const prefix = String(env.R2_KEY_PREFIX || 'uploads').trim().replace(/^\/+|\/+$/g, '');

  const configured = isSet(endpoint) && isSet(bucket) && isSet(accessKeyId) && isSet(secretAccessKey);
  return {
    configured,
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    publicBaseUrl: isSet(publicBaseUrl) ? publicBaseUrl : '',
    prefix,
    region: String(env.R2_REGION || 'auto').trim() || 'auto',
  };
}

function signR2Request({ method, urlStr, headers = {}, payloadHash = 'UNSIGNED-PAYLOAD', cfg }) {
  const u = new URL(urlStr);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const host = u.host;

  const allHeaders = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])),
  };

  const sortedKeys = Object.keys(allHeaders).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${allHeaders[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [
    method.toUpperCase(),
    u.pathname,
    u.searchParams.toString(),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    ...allHeaders,
    authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/**
 * Compatible Cloudflare R2 / S3 object-storage adapter using AWS SigV4 over HTTPS.
 * Existing files on disk/GridFS are never auto-migrated; fallback adapters continue serving them.
 * Buckets stay private by default (`/uploads/<filename>` proxied with X-Content-Type-Options: nosniff).
 */
function createR2Storage({ fetchImpl = global.fetch, env = process.env } = {}) {
  const objectKey = (cfg, filename) => (cfg.prefix ? `${cfg.prefix}/${filename}` : filename);
  const objectUrl = (cfg, filename) => `${cfg.endpoint}/${cfg.bucket}/${objectKey(cfg, filename)}`;

  function assertCfg() {
    const cfg = getR2Config(env);
    if (!cfg.configured) {
      throw Object.assign(new Error('Object storage is not configured'), { statusCode: 503 });
    }
    return cfg;
  }

  return {
    name: 'r2',
    async save({ buffer, filename, contentType }) {
      const cfg = assertCfg();
      const urlStr = objectUrl(cfg, filename);
      const payloadHash = sha256Hex(buffer);
      const headers = signR2Request({
        method: 'PUT',
        urlStr,
        payloadHash,
        headers: {
          'content-type': contentType || 'application/octet-stream',
          'content-length': String(buffer.length),
          'cache-control': 'public, max-age=31536000, immutable',
        },
        cfg,
      });
      const res = await fetchImpl(urlStr, {
        method: 'PUT',
        headers,
        body: buffer,
        signal: AbortSignal.timeout(Number(env.R2_TIMEOUT_MS) || 12000),
      });
      if (!res.ok) {
        throw Object.assign(new Error('Image storage service returned an error'), { statusCode: 502 });
      }
      // Keep canonical /uploads/<filename> URL unless explicit approved public CDN base URL is set.
      const url = cfg.publicBaseUrl ? `${cfg.publicBaseUrl}/${objectKey(cfg, filename)}` : `/uploads/${filename}`;
      return { url };
    },
    async open(filename) {
      const cfg = assertCfg();
      const urlStr = objectUrl(cfg, filename);
      const headers = signR2Request({ method: 'GET', urlStr, cfg });
      const res = await fetchImpl(urlStr, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(Number(env.R2_TIMEOUT_MS) || 12000),
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        throw Object.assign(new Error('Unable to retrieve image from storage'), { statusCode: 502 });
      }
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      return {
        stream: Readable.from(buf),
        contentType: res.headers.get('content-type') || 'application/octet-stream',
        size: Number(res.headers.get('content-length')) || buf.length,
      };
    },
    async remove(filename) {
      const cfg = assertCfg();
      const urlStr = objectUrl(cfg, filename);
      const headers = signR2Request({ method: 'DELETE', urlStr, cfg });
      const res = await fetchImpl(urlStr, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(Number(env.R2_TIMEOUT_MS) || 12000),
      });
      if (!res.ok && res.status !== 404) {
        throw Object.assign(new Error('Unable to delete image from storage'), { statusCode: 502 });
      }
    },
  };
}

module.exports = { createR2Storage, getR2Config, signR2Request };
