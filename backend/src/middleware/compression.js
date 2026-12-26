const zlib = require('node:zlib');

const COMPRESSIBLE_RE = /^(?:text\/|application\/(?:json|javascript|ecmascript|xml|xhtml\+xml|rss\+xml|wasm)|image\/svg\+xml)/i;

function isCompressibleType(contentType) {
  if (!contentType) return true;
  const mime = String(contentType).split(';', 1)[0].trim().toLowerCase();
  if (!mime) return true;
  return COMPRESSIBLE_RE.test(mime) || mime.endsWith('+json') || mime.endsWith('+xml');
}

function chooseEncoding(header = '') {
  const raw = String(header || '').toLowerCase();
  if (!raw) return '';
  if (/\bbr\b/.test(raw)) return 'br';
  if (/\bgzip\b/.test(raw)) return 'gzip';
  if (/\bdeflate\b/.test(raw)) return 'deflate';
  return '';
}

function createCompressStream(encoding, level) {
  if (encoding === 'br') {
    return zlib.createBrotliCompress({
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: Math.min(6, Math.max(1, level)) },
    });
  }
  return encoding === 'gzip'
    ? zlib.createGzip({ level })
    : zlib.createDeflate({ level });
}

function compressBuffer(encoding, buf, level, cb) {
  if (encoding === 'br') {
    return zlib.brotliCompress(
      buf,
      { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: Math.min(6, Math.max(1, level)) } },
      cb,
    );
  }
  const fn = encoding === 'gzip' ? zlib.gzip : zlib.deflate;
  return fn(buf, { level }, cb);
}

function appendVary(res) {
  const cur = res.getHeader('Vary');
  if (!cur) {
    res.setHeader('Vary', 'Accept-Encoding');
    return;
  }
  const vals = String(cur).split(',').map((s) => s.trim().toLowerCase());
  if (!vals.includes('accept-encoding')) {
    res.setHeader('Vary', `${cur}, Accept-Encoding`);
  }
}

function compression({ threshold = 1024, level = 4 } = {}) {
  return (req, res, next) => {
    if (req.method === 'HEAD' || req.headers['x-no-compression'] || req.headers.range) {
      return next();
    }
    const encoding = chooseEncoding(req.headers['accept-encoding']);
    if (!encoding) return next();

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    let state = 'pending'; // 'pending' | 'pass' | 'compress'
    let stream = null;
    let needDrain = false;
    let firstArg = null;

    const shouldBypass = (singleChunk) => {
      if (res.headersSent) return true;
      if (res.statusCode === 204 || res.statusCode === 304) return true;
      if (res.getHeader('Content-Encoding')) return true;
      const cacheCtrl = String(res.getHeader('Cache-Control') || '').toLowerCase();
      if (cacheCtrl.includes('no-transform')) return true;
      const ctype = String(res.getHeader('Content-Type') || '').toLowerCase();
      if (ctype.includes('text/event-stream')) return true;
      if (!isCompressibleType(ctype)) return true;

      const contentLen = Number(res.getHeader('Content-Length'));
      if (Number.isFinite(contentLen) && contentLen > 0 && contentLen < threshold) return true;
      if (singleChunk !== undefined) {
        const len = Buffer.isBuffer(singleChunk)
          ? singleChunk.length
          : Buffer.byteLength(String(singleChunk || ''), 'utf8');
        if (len < threshold) return true;
      }
      return false;
    };

    const initStream = () => {
      state = 'compress';
      appendVary(res);
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', encoding);
      stream = createCompressStream(encoding, level);
      stream.on('data', (chunk) => {
        if (!origWrite(chunk)) {
          stream.pause();
        }
      });
      stream.on('drain', () => {
        if (needDrain) {
          needDrain = false;
          res.emit('drain');
        }
      });
      res.on('drain', () => {
        if (stream && !stream.destroyed) stream.resume();
      });
      res.on('close', () => {
        if (stream && !stream.destroyed) stream.destroy();
      });
      stream.on('error', () => {
        if (!res.writableEnded) origEnd();
      });
      stream.on('end', () => {
        origEnd();
      });
    };

    res.write = (chunk, enc, cb) => {
      if (state === 'pass') return origWrite(chunk, enc, cb);
      if (state === 'pending') {
        if (shouldBypass()) {
          state = 'pass';
          return origWrite(chunk, enc, cb);
        }
        initStream();
      }
      if (!chunk) {
        if (typeof cb === 'function') cb();
        return true;
      }
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), typeof enc === 'string' ? enc : 'utf8');
      const ok = stream.write(buf, cb);
      if (!ok) needDrain = true;
      return ok;
    };

    res.end = (chunk, enc, cb) => {
      let callback = cb;
      let encodingArg = enc;
      if (typeof chunk === 'function') {
        callback = chunk;
        chunk = undefined;
        encodingArg = undefined;
      } else if (typeof encodingArg === 'function') {
        callback = encodingArg;
        encodingArg = undefined;
      }

      if (state === 'pass') {
        return origEnd(chunk, encodingArg, callback);
      }

      if (state === 'pending') {
        firstArg = chunk;
        if (shouldBypass(firstArg)) {
          state = 'pass';
          return origEnd(chunk, encodingArg, callback);
        }
        // Single-shot compression avoids stream overhead on JSON responses.
        const buf = !chunk
          ? Buffer.alloc(0)
          : Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(String(chunk), typeof encodingArg === 'string' ? encodingArg : 'utf8');
        if (buf.length < threshold) {
          state = 'pass';
          return origEnd(chunk, encodingArg, callback);
        }
        appendVary(res);
        res.removeHeader('Content-Length');
        res.setHeader('Content-Encoding', encoding);
        state = 'compress';
        compressBuffer(encoding, buf, level, (err, compressed) => {
          if (err) {
            res.removeHeader('Content-Encoding');
            origEnd(buf, undefined, callback);
            return;
          }
          if (!res.headersSent) res.setHeader('Content-Length', String(compressed.length));
          origEnd(compressed, undefined, callback);
        });
        return res;
      }

      if (chunk) {
        const buf = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(String(chunk), typeof encodingArg === 'string' ? encodingArg : 'utf8');
        stream.end(buf);
      } else {
        stream.end();
      }
      if (typeof callback === 'function') {
        stream.once('end', callback);
      }
      return res;
    };

    return next();
  };
}

module.exports = { compression };
