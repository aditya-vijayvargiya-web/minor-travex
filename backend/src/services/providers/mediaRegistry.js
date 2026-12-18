/* Central Image Registry & Deduplication Engine.
   Maintains a single authoritative record of every assigned photograph across
   landscapes, places, landmarks, trips, itineraries, recommendations, and destinations.
   Detects duplicates by SHA-1 hash, Wikimedia filename, cropped/edited filename stem,
   Unsplash/Pexels photo ID, and normalized URL path so cropped or resized versions
   of the same underlying photograph can never appear across multiple items. */

const fs = require('fs');
const path = require('path');

const REGISTRY_PATH = path.resolve(__dirname, '../../datasets/processed/central_image_registry.json');

const SAFE_STEM_SUFFIX_RE = /(\(_?cropped[^)]*\)|_?cropped\b|_crop\b|_edit\d*|\(\d+\)|\bdetail\b|\bclose[-_ ]?up\b|\bpanorama\b|\bview[-_ ]\d+\b|\bretouched\b|\benhanced\b)/gi;

function extractWikimediaFileName(rawUrl = '', sourceUrl = '') {
  const candidates = [sourceUrl, rawUrl].filter(Boolean);
  for (const s of candidates) {
    const fileMatch = String(s).match(/\/File:([^?#]+)/i);
    if (fileMatch) return decodeURIComponent(fileMatch[1]).replace(/\s+/g, '_');
    const thumbMatch = String(s).match(/\/thumb\/[0-9a-f]+\/[0-9a-f]+\/([^/?#]+)\//i)
      || String(s).match(/\/thumb\/[0-9a-f]+\/[0-9a-f]+\/([^/?#]+)/i);
    if (thumbMatch) return decodeURIComponent(thumbMatch[1]).replace(/\s+/g, '_');
    const origMatch = String(s).match(/\/wikipedia\/[a-z]+\/[0-9a-f]+\/[0-9a-f]+\/([^/?#]+)/i);
    if (origMatch) return decodeURIComponent(origMatch[1]).replace(/\s+/g, '_');
  }
  return '';
}

function canonicalMediaKeys(photoOrUrl) {
  if (!photoOrUrl) return [];
  const rawUrl = typeof photoOrUrl === 'string' ? photoOrUrl : (photoOrUrl.url || '');
  const sourceUrl = typeof photoOrUrl === 'object' ? (photoOrUrl.sourceUrl || '') : '';
  const sha1 = typeof photoOrUrl === 'object' ? String(photoOrUrl.sha1 || '').trim().toLowerCase() : '';
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl && !sourceUrl && !sha1) return [];

  const keys = new Set();
  if (sha1) keys.add(`sha1:${sha1}`);

  const wmFile = extractWikimediaFileName(cleanUrl, sourceUrl).toLowerCase();
  if (wmFile) {
    const cleanFile = wmFile.replace(/^\d+px-/, '');
    keys.add(`wmfile:${cleanFile}`);
    const baseNoExt = cleanFile.replace(/\.(jpe?g|png|webp|gif|tiff?)$/i, '');
    // Normalize filename stem to catch cropped, edited, rotated, or numbered duplicates of the same original photo
    const stem = baseNoExt
      .replace(SAFE_STEM_SUFFIX_RE, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (stem.length >= 6) keys.add(`wmstem:${stem}`);
  }

  const unsplashMatch = cleanUrl.match(/images\.unsplash\.com\/photo-([A-Za-z0-9-]+)/i);
  if (unsplashMatch) keys.add(`unsplash:${unsplashMatch[1].toLowerCase()}`);

  const pexelsMatch = cleanUrl.match(/images\.pexels\.com\/photos\/(\d+)/i);
  if (pexelsMatch) keys.add(`pexels:${pexelsMatch[1]}`);

  const gpMatch = cleanUrl.match(/[?&]ref=([A-Za-z0-9_-]+)/);
  if (gpMatch) keys.add(`gphoto:${gpMatch[1]}`);

  if (cleanUrl) {
    try {
      const u = new URL(cleanUrl, 'https://travex.local');
      const normPath = `${u.origin}${u.pathname}`.replace(/\/(?:[^/?#]*?)(\d+)px-([^/]+)$/, '/$2');
      keys.add(`url:${normPath.toLowerCase()}`);
    } catch {
      keys.add(`raw:${cleanUrl.toLowerCase()}`);
    }
  }

  return [...keys];
}

function primaryCanonicalKey(photoOrUrl) {
  const keys = canonicalMediaKeys(photoOrUrl);
  return (
    keys.find((k) => k.startsWith('sha1:'))
    || keys.find((k) => k.startsWith('wmstem:'))
    || keys.find((k) => k.startsWith('unsplash:'))
    || keys.find((k) => k.startsWith('pexels:'))
    || keys.find((k) => k.startsWith('wmfile:'))
    || keys[0]
    || ''
  );
}

class CentralImageRegistry {
  constructor(initialAssignments = []) {
    this.byEntity = new Map();
    this.fpToEntity = new Map();
    for (const item of initialAssignments) {
      if (item?.entityKey && item?.url) {
        this.claim(item.entityKey, item, {
          entityType: item.entityType || 'place',
          slotRole: item.slotRole || 'primary',
          allowOverwriteSameEntity: true,
        });
      }
    }
  }

  isAvailable(photoOrUrl, { allowEntityKey = '' } = {}) {
    const keys = canonicalMediaKeys(photoOrUrl);
    if (!keys.length) return false;
    for (const k of keys) {
      const owner = this.fpToEntity.get(k);
      if (owner && owner !== allowEntityKey) return false;
    }
    return true;
  }

  getOwner(photoOrUrl) {
    for (const k of canonicalMediaKeys(photoOrUrl)) {
      const owner = this.fpToEntity.get(k);
      if (owner) return owner;
    }
    return null;
  }

  release(entityKey) {
    const existing = this.byEntity.get(entityKey);
    if (!existing) return false;
    for (const k of existing.fingerprints || []) {
      if (this.fpToEntity.get(k) === entityKey) {
        this.fpToEntity.delete(k);
      }
    }
    this.byEntity.delete(entityKey);
    return true;
  }

  releasePrefix(prefix) {
    let removed = 0;
    for (const key of [...this.byEntity.keys()]) {
      if (key.startsWith(prefix)) {
        if (this.release(key)) removed += 1;
      }
    }
    return removed;
  }

  clear() {
    this.byEntity.clear();
    this.fpToEntity.clear();
  }

  claim(entityKey, photo, { entityType = 'place', slotRole = 'primary', allowOverwriteSameEntity = true } = {}) {
    if (!entityKey || !photo?.url) return { claimed: false, reason: 'invalid_input', record: null };
    if (!allowOverwriteSameEntity && this.byEntity.has(entityKey)) {
      return { claimed: false, reason: 'entity_already_assigned', record: this.byEntity.get(entityKey) };
    }
    if (!this.isAvailable(photo, { allowEntityKey: entityKey })) {
      return { claimed: false, reason: 'duplicate_image', owner: this.getOwner(photo), record: null };
    }

    this.release(entityKey);
    const fingerprints = canonicalMediaKeys(photo);
    const record = {
      entityKey,
      entityType,
      slotRole,
      url: photo.url,
      canonicalKey: primaryCanonicalKey(photo),
      fingerprints,
      sha1: String(photo.sha1 || ''),
      locationName: String(photo.locationName || ''),
      attractionName: String(photo.attractionName || ''),
      caption: String(photo.caption || ''),
      sourceUrl: String(photo.sourceUrl || ''),
      credit: String(photo.credit || ''),
      license: String(photo.license || photo.licence || ''),
      provider: String(photo.provider || 'wikimedia_commons'),
    };
    this.byEntity.set(entityKey, record);
    for (const k of fingerprints) {
      this.fpToEntity.set(k, entityKey);
    }
    return { claimed: true, record };
  }

  pickFirstAvailable(candidates, entityKey, meta = {}) {
    for (const cand of candidates || []) {
      if (!cand?.url) continue;
      if (this.isAvailable(cand, { allowEntityKey: entityKey })) {
        const res = this.claim(entityKey, cand, meta);
        if (res.claimed) return cand;
      }
    }
    return null;
  }

  pickManyAvailable(candidates, baseEntityKey, maxCount = 3, meta = {}) {
    const picked = [];
    for (const cand of candidates || []) {
      if (picked.length >= maxCount) break;
      if (!cand?.url) continue;
      const slotKey = picked.length === 0 ? baseEntityKey : `${baseEntityKey}:gallery:${picked.length}`;
      const slotRole = picked.length === 0 ? (meta.slotRole || 'primary') : 'gallery';
      if (this.isAvailable(cand, { allowEntityKey: slotKey })) {
        const res = this.claim(slotKey, cand, { ...meta, slotRole });
        if (res.claimed) picked.push(cand);
      }
    }
    return picked;
  }

  getAllAssignments() {
    return [...this.byEntity.values()];
  }

  getStats() {
    const byType = {};
    for (const rec of this.byEntity.values()) {
      byType[rec.entityType] = (byType[rec.entityType] || 0) + 1;
    }
    return {
      totalAssigned: this.byEntity.size,
      totalFingerprints: this.fpToEntity.size,
      byType,
    };
  }

  toJSON() {
    return {
      generatedAt: new Date().toISOString(),
      stats: this.getStats(),
      assignments: this.getAllAssignments(),
    };
  }

  saveToFile(filePath = REGISTRY_PATH) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `${JSON.stringify(this.toJSON(), null, 2)}\n`);
  }

  static loadFromFile(filePath = REGISTRY_PATH) {
    if (!fs.existsSync(filePath)) return new CentralImageRegistry([]);
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return new CentralImageRegistry(parsed?.assignments || []);
    } catch {
      return new CentralImageRegistry([]);
    }
  }

  async syncToMongo(MediaAssignmentModel) {
    if (!MediaAssignmentModel) return { upserted: 0 };
    const assignments = this.getAllAssignments();
    if (!assignments.length) return { upserted: 0 };
    const ops = assignments.map((a) => ({
      updateOne: {
        filter: { entityKey: a.entityKey },
        update: { $set: a },
        upsert: true,
      },
    }));
    await MediaAssignmentModel.bulkWrite(ops, { ordered: false });
    return { upserted: assignments.length };
  }
}

let cachedRegistry = null;

function loadPlatformRegistry() {
  if (!cachedRegistry) {
    cachedRegistry = CentralImageRegistry.loadFromFile(REGISTRY_PATH);
  }
  return cachedRegistry;
}

function resetPlatformRegistryCache() {
  cachedRegistry = null;
}

module.exports = {
  REGISTRY_PATH,
  CentralImageRegistry,
  canonicalMediaKeys,
  primaryCanonicalKey,
  loadPlatformRegistry,
  resetPlatformRegistryCache,
};
