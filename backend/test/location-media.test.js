const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongod;
let server;
let base;

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test_media_secret_minimum_32_characters_long';
  process.env.DATA_MODE = 'test';

  await mongoose.connect(process.env.MONGO_URI);
  const { runFoundation } = require('../src/migrations/v0_1');
  const { seedIfEmpty } = require('../src/seedData');
  const { ensureDatasetsSeeded } = require('../src/datasets/ingestDatasets');
  await runFoundation();
  await seedIfEmpty();
  await ensureDatasetsSeeded();

  const app = require('../src/app');
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('CentralImageRegistry blocks duplicate URLs, resized variants, cropped stems, and matching SHA-1 hashes', () => {
  const { CentralImageRegistry, canonicalMediaKeys } = require('../src/services/providers/mediaRegistry');
  const reg = new CentralImageRegistry();

  const original = {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/69/Udaipur_City_Palace.jpg/960px-Udaipur_City_Palace.jpg',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Udaipur_City_Palace.jpg',
    credit: 'Henrik Bennetsen',
    sha1: 'abc123def456',
  };
  assert.equal(reg.claim('place:udaipur', original, { entityType: 'place' }).claimed, true);

  // Resized variant of the same image must be blocked
  const resized = {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/69/Udaipur_City_Palace.jpg/500px-Udaipur_City_Palace.jpg',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Udaipur_City_Palace.jpg',
  };
  assert.equal(reg.claim('trip:udaipur-lakes', resized, { entityType: 'trip_cover' }).claimed, false);

  // Cropped variant with "(cropped)" in filename stem must be blocked
  const cropped = {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/12/Udaipur_City_Palace_(cropped).jpg/960px-Udaipur_City_Palace_(cropped).jpg',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Udaipur_City_Palace_(cropped).jpg',
  };
  assert.equal(reg.claim('destination:udaipur', cropped, { entityType: 'destination' }).claimed, false);

  // Different filename with identical SHA-1 hash must be blocked
  const sameHash = {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/99/Alternate_File_Name.jpg/960px-Alternate_File_Name.jpg',
    sha1: 'abc123def456',
  };
  assert.equal(reg.claim('landmark:udaipur:city-palace', sameHash, { entityType: 'landmark' }).claimed, false);

  // Releasing allows reuse cleanly
  reg.release('place:udaipur');
  assert.equal(reg.claim('destination:udaipur', original, { entityType: 'destination' }).claimed, true);
  assert.ok(canonicalMediaKeys(cropped).includes('wmstem:udaipur city palace'));
});

test('Verified photo catalog resolves authentic location-specific photos and central registry has zero duplicates across platform', () => {
  const { lookupCatalogPhotos, cleanCredit, hasDistinctiveMatch, normalizePhotoRecord } = require('../src/services/providers/media');
  const { loadPlatformRegistry, canonicalMediaKeys } = require('../src/services/providers/mediaRegistry');
  const { LANDSCAPES, CITIES, PLACES } = require('../src/content/india');

  for (const l of LANDSCAPES) {
    const hits = lookupCatalogPhotos(l.name, { slug: `landscape:${l.slug}` });
    assert.ok(hits.length >= 1, `Landscape ${l.slug} has verified photo`);
    assert.ok(hits[0].credit && hits[0].sourceUrl, `Landscape ${l.slug} has attribution`);
    if (l.slug === 'desert') {
      assert.ok(!hits.some((h) => /Mahindra_Thar/i.test(h.url)), 'Desert landscape never serves SUV homonym photos');
    }
  }
  for (const p of [...CITIES, ...PLACES]) {
    const hits = lookupCatalogPhotos(p.name, { state: p.state, slug: p.slug });
    assert.ok(hits.length >= 1, `Place ${p.slug} has verified photo`);
    assert.ok(!/montage|flag|locator/i.test(hits[0].url), `Place ${p.slug} photo is not montage/flag`);
  }

  const tripuraUdaipur = lookupCatalogPhotos('Udaipur', { state: 'Tripura' });
  const rajasthanUdaipur = lookupCatalogPhotos('Udaipur', { state: 'Rajasthan' });
  assert.ok(tripuraUdaipur[0]?.url !== rajasthanUdaipur[0]?.url, 'Tripura Udaipur resolves distinct photo from Rajasthan Udaipur');

  // Assert zero overlapping URLs or canonical fingerprints across the entire Central Image Registry
  const reg = loadPlatformRegistry();
  const assignments = reg.getAllAssignments();
  assert.ok(assignments.length >= 250, `Central registry populated (${assignments.length})`);
  const seenUrls = new Set();
  const seenFingerprints = new Set();
  for (const item of assignments) {
    assert.ok(!seenUrls.has(item.url), `Duplicate registry URL detected on ${item.entityKey}: ${item.url}`);
    seenUrls.add(item.url);
    for (const fp of canonicalMediaKeys(item)) {
      assert.ok(!seenFingerprints.has(fp), `Duplicate canonical fingerprint (${fp}) on ${item.entityKey}`);
      seenFingerprints.add(fp);
    }
  }

  assert.equal(cleanCredit('<i>Photo by Jane Doe</i>'), 'Jane Doe');
  assert.equal(hasDistinctiveMatch('Lake Pichola', 'Lake Pichola (Udaipur)'), true);
  assert.equal(hasDistinctiveMatch('Lake Pichola', 'Taj Mahal'), false);
  assert.equal(normalizePhotoRecord({ url: 'javascript:alert(1)' }), null);
});

test('India directory, Demo packages, and Recommender serve disjoint location-authentic photography with attribution', async () => {
  const { TripPackage, Place, Landscape } = require('../src/models');
  const { recommendDestinations } = require('../src/services/discovery/recommender');

  const [demoPkgs, dbPlaces, dbLandscapes] = await Promise.all([
    TripPackage.find({ isDemo: true }).lean(),
    Place.find({}).lean(),
    Landscape.find({}).lean(),
  ]);

  const seenPlatformUrls = new Set();
  for (const pkg of demoPkgs) {
    if (!pkg.coverImage) continue;
    assert.ok(pkg.coverImage.startsWith('https://'), `${pkg.slug} has verified HTTPS coverImage`);
    assert.ok(!seenPlatformUrls.has(pkg.coverImage), `Demo trip ${pkg.slug} coverImage must not duplicate any other entity`);
    seenPlatformUrls.add(pkg.coverImage);
    assert.ok(Array.isArray(pkg.media) && pkg.media.length >= 1, `${pkg.slug} has media attribution`);
  }

  for (const l of dbLandscapes) {
    for (const a of (l.assets || []).filter((x) => x.kind === 'photo' && x.url)) {
      assert.ok(!seenPlatformUrls.has(a.url), `Landscape ${l.slug} photo repeats another platform image`);
      seenPlatformUrls.add(a.url);
    }
  }

  for (const p of dbPlaces) {
    const placePhotos = (p.assets || []).filter((x) => x.kind === 'photo' && x.url);
    for (const a of placePhotos) {
      assert.ok(!seenPlatformUrls.has(a.url), `Place ${p.slug} photo repeats another platform image`);
      seenPlatformUrls.add(a.url);
    }
    for (const lm of (p.landmarks || [])) {
      if (lm.asset?.kind === 'photo' && lm.asset.url) {
        assert.ok(!seenPlatformUrls.has(lm.asset.url), `Landmark ${p.slug}:${lm.slug} repeats another platform image`);
        seenPlatformUrls.add(lm.asset.url);
      }
    }
  }

  const landscapesRes = await (await fetch(`${base}/api/india/landscapes`)).json();
  assert.equal(landscapesRes.success, true);
  assert.equal(landscapesRes.data.length, 6);
  for (const l of landscapesRes.data) {
    assert.ok(l.imageUrl?.startsWith('https://'), `Landscape ${l.slug} has HTTPS hero imageUrl`);
    assert.ok(Boolean(l.imageMeta?.credit), `Landscape ${l.slug} has attribution credit`);
  }

  const citiesRes = await (await fetch(`${base}/api/india/cities`)).json();
  assert.equal(citiesRes.success, true);
  assert.equal(citiesRes.data.length, 10);
  for (const c of citiesRes.data) {
    assert.ok(c.imageUrl?.startsWith('https://'), `Featured city ${c.slug} has HTTPS imageUrl`);
    assert.ok(Boolean(c.imageMeta?.credit), `Featured city ${c.slug} has attribution credit`);
    assert.ok(c.landmarks.every((m) => m.imageUrl?.startsWith('https://')), `All landmarks in ${c.slug} have imageUrl`);
  }

  const discoverRes = await (await fetch(`${base}/api/discover/destinations?limit=60`)).json();
  assert.equal(discoverRes.success, true);
  assert.ok(discoverRes.data.length >= 50, `Expected >= 50 destinations, got ${discoverRes.data.length}`);
  for (const d of discoverRes.data) {
    assert.ok(d.imageUrl?.startsWith('https://'), `Destination ${d.slug} has HTTPS imageUrl`);
    assert.ok(Boolean(d.imageMeta?.credit), `Destination ${d.slug} has credit`);
  }
  const puneRes = await (await fetch(`${base}/api/discover/destinations?q=pune`)).json();
  assert.equal(puneRes.data.some((d) => d.slug === 'pune' && d.imageUrl?.startsWith('https://') && d.imageMeta?.credit), true, 'Pune explorer destination has image and credit');

  const jaipurRes = await (await fetch(`${base}/api/india/places/jaipur`)).json();
  assert.equal(jaipurRes.success, true);
  assert.ok(jaipurRes.data.imageUrl?.startsWith('https://'), 'Jaipur place exposes hero imageUrl');
  assert.ok(jaipurRes.data.imageMeta?.credit && jaipurRes.data.imageMeta?.sourceUrl, 'Jaipur place exposes imageMeta credit/sourceUrl');

  const spitiRes = await (await fetch(`${base}/api/india/places/spiti-valley`)).json();
  assert.equal(spitiRes.success, true);
  assert.ok(spitiRes.data.imageUrl?.startsWith('https://'), 'Spiti Valley resolves verified photograph');

  const recRes = await recommendDestinations({ likes: ['heritage', 'lakes'], limit: 6 });
  assert.ok(recRes.recommendations.length >= 1);
  for (const rec of recRes.recommendations) {
    if (rec.imageUrl) {
      assert.ok(!seenPlatformUrls.has(rec.imageUrl), `Recommended destination ${rec.slug} must not reuse Place/Landscape/Trip photo`);
      seenPlatformUrls.add(rec.imageUrl);
      assert.ok(Boolean(rec.imageMeta?.credit), `${rec.slug} recommendation includes credit`);
    }
  }
});

test('Location photo proxy validates photo reference safely and never leaks keys', async () => {
  const bad = await fetch(`${base}/api/locations/photo?ref=bad`);
  assert.equal(bad.status, 400);
  const missing = await fetch(`${base}/api/locations/photo?ref=valid_ref_identifier_1234567890`);
  assert.ok([404, 502].includes(missing.status));
});

test('Wikimedia thumbnail relay blocks non-Wikimedia and insecure URLs (SSRF protection)', async () => {
  await Promise.all([
    'http://thumb.wikimedia.org/wikipedia/commons/thumb/a/a9/test.jpg',
    'https://evil.example.com/wikipedia/commons/test.jpg',
    'https://169.254.169.254/latest/meta-data',
    'https://thumb.wikimedia.org/wiki/Main_Page',
    'not-a-url',
  ].map(async (unsafe) => {
    const r = await fetch(`${base}/api/locations/wikimedia-thumb?url=${encodeURIComponent(unsafe)}`);
    assert.equal(r.status, 400, `Blocked unsafe URL: ${unsafe}`);
  }));
});
