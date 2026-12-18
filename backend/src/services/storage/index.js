// Picks where uploaded photos are stored. UPLOAD_STORAGE=disk (default), gridfs, or r2.
// Every adapter has the same three methods:
//   save({ buffer, filename, contentType }) -> { url }
//   open(filename) -> { stream, contentType, size } | null
//   remove(filename)
// Read at call time (not require time) so tests and hosts can switch it with the environment.
const path = require('path');
const { createDiskStorage } = require('./disk');
const { createGridFsStorage } = require('./gridfs');
const { createR2Storage } = require('./r2');

const uploadDir = () => process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', '..', 'uploads');

const adapters = new Map();
function cached(key, create) {
  if (!adapters.has(key)) adapters.set(key, create());
  return adapters.get(key);
}

const diskStorage = () => { const dir = uploadDir(); return cached(`disk:${dir}`, () => createDiskStorage(dir)); };
const gridFsStorage = () => cached('gridfs', () => createGridFsStorage());
const r2Storage = () => cached('r2', () => createR2Storage());

function getStorage() {
  const fallbackDefault = process.env.VERCEL ? 'gridfs' : 'disk';
  const mode = (process.env.UPLOAD_STORAGE || fallbackDefault).toLowerCase();
  if (mode === 'r2') return r2Storage();
  if (mode === 'gridfs') return gridFsStorage();
  if (mode === 'disk') return diskStorage();
  throw new Error(`Unknown UPLOAD_STORAGE "${process.env.UPLOAD_STORAGE}". Use "disk", "gridfs", or "r2".`);
}

// While migrating storage backends (e.g. disk -> gridfs -> r2), older files remain readable
// without forcing an automatic migration of existing uploads.
function getFallbackStorages() {
  const mode = getStorage().name;
  if (mode === 'r2') return [gridFsStorage(), diskStorage()];
  if (mode === 'gridfs') return [diskStorage()];
  return [];
}

const getFallbackStorage = () => getFallbackStorages()[0] || null;

module.exports = { getStorage, getFallbackStorage, getFallbackStorages };
