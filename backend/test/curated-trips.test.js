const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-curated-trips-test-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.LOG_REQUESTS = 'false';

const { connectDB, disconnectDB } = require('../src/config/db');
const { upsertContent } = require('../src/migrations/v0_1');
const { ingestCuratedTrips } = require('../src/datasets/ingestCuratedTrips');
const { Operator, TripPackage, TripDeparture, DatasetSource, Place } = require('../src/models');
const app = require('../src/app');

let server;
let base;

before(async () => {
  await connectDB();
  await upsertContent();
  await ingestCuratedTrips();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('All 152 curated India trips ingest cleanly with verified operators, valid coords, and zero seed boilerplate', async () => {
  const [ops, pkgs, deps, src] = await Promise.all([
    Operator.find({ isDemo: false, status: 'approved' }).lean(),
    TripPackage.find({ isDemo: false, status: 'published' }).lean(),
    TripDeparture.find({ status: 'open', seatsAvailable: { $gt: 0 } }).lean(),
    DatasetSource.findOne({ sourceId: 'india_100_curated_trips' }).lean(),
  ]);

  assert.equal(ops.length, 8);
  assert.ok(ops.every((o) => Boolean(o.verifiedAt)), 'every regional partner operator is verified');
  assert.equal(pkgs.length, 152);
  assert.equal(deps.length, 152 * 3);
  assert.equal(src?.recordCount, 152);

  for (const pkg of pkgs) {
    assert.ok(pkg.coordinates?.lat >= 6 && pkg.coordinates?.lat <= 38, `${pkg.slug}: valid India lat`);
    assert.ok(pkg.coordinates?.lng >= 67 && pkg.coordinates?.lng <= 98, `${pkg.slug}: valid India lng`);
    assert.ok(pkg.pickupCoordinates?.lat >= 6 && pkg.pickupCoordinates?.lat <= 38, `${pkg.slug}: valid pickup lat`);
    if (pkg.coverImage) {
      assert.ok(pkg.coverImage.startsWith('https://'), `${pkg.slug}: verified HTTPS location photo`);
      assert.ok(Array.isArray(pkg.media) && pkg.media.length >= 1, `${pkg.slug}: photo attribution metadata populated`);
      assert.ok(pkg.media[0].url === pkg.coverImage && pkg.media[0].credit && pkg.media[0].sourceUrl, `${pkg.slug}: cover media includes source and credit`);
    }
    assert.ok(pkg.itinerary?.length === pkg.durationDays, `${pkg.slug}: day-wise itinerary matches duration`);
    assert.ok(pkg.inclusions?.length >= 4 && pkg.exclusions?.length >= 3, `${pkg.slug}: inclusions & exclusions populated`);
    assert.match(pkg.cancellationPolicy, /refund/i, `${pkg.slug}: cancellation policy mentions refund`);
    assert.ok(!/Curated planning seed|Not live inventory|verify route-specific/i.test(JSON.stringify(pkg)), `${pkg.slug}: no raw CSV boilerplate`);
    assert.ok(Array.isArray(pkg.routeStops) && pkg.routeStops.length >= 1, `${pkg.slug}: populated routeStops`);
    const sepDeg = Math.hypot(pkg.coordinates.lat - pkg.pickupCoordinates.lat, pkg.coordinates.lng - pkg.pickupCoordinates.lng);
    assert.ok(sepDeg >= 0.02, `${pkg.slug}: destination and pickup coordinates are distinct`);
  }

  const withCovers = pkgs.filter((p) => Boolean(p.coverImage));
  assert.ok(withCovers.length >= 140, `Expected wide verified photo coverage (>= 140), got ${withCovers.length}`);
  const uniqueCoverImages = new Set(withCovers.map((p) => p.coverImage));
  assert.equal(uniqueCoverImages.size, withCovers.length, 'Every curated trip coverImage must be 100% unique (zero repetition)');
  const allCuratedUrls = pkgs.flatMap((p) => p.images || []).filter(Boolean);
  assert.equal(new Set(allCuratedUrls).size, allCuratedUrls.length, 'Curated trip gallery URLs must never repeat across trips');
  const udaipurPkg = pkgs.find((p) => p.slug === 'udaipur-lakes-kumbhalgarh');
  assert.ok(udaipurPkg && /udaipur|pichola|kumbhalgarh/i.test(`${udaipurPkg.coverImage} ${udaipurPkg.media?.[0]?.attractionName || ''}`), 'Udaipur trip shows Udaipur photography, not Taj Mahal');

  // Linked to India directory Places
  const delhi = await Place.findOne({ slug: 'delhi' }).lean();
  const delhiTrips = await TripPackage.countDocuments({
    $or: [{ destinationRefs: delhi._id }, { departureCityRefs: delhi._id }],
  });
  assert.ok(delhiTrips >= 7, `Expected Delhi to link curated trips covering Delhi departures/stops, got ${delhiTrips}`);
});

test('Curated trips importer is idempotent and API serves verified listings without Demo badges', async () => {
  const second = await ingestCuratedTrips();
  assert.equal(second.operatorsAdded, 0);
  assert.equal(second.packagesAdded, 0);
  assert.equal(second.departuresAdded, 0);
  assert.equal(await TripPackage.countDocuments({ isDemo: false }), 152);

  const listRes = await (await fetch(`${base}/api/trips?limit=12`)).json();
  assert.equal(listRes.success, true);
  assert.equal(listRes.data.total, 152);
  assert.equal(listRes.data.items.length, 12);
  assert.ok(listRes.data.items.every((t) => t.isDemo === false && t.operator.verified === true));

  const detailRes = await (await fetch(`${base}/api/trips/golden-triangle-heritage-trail`)).json();
  assert.equal(detailRes.success, true);
  assert.equal(detailRes.data.departures.length, 3);
  assert.ok(detailRes.data.departures.every((d) => d.isBookable === true));
  assert.equal(detailRes.data.operator.verified, true);
  assert.ok(detailRes.data.media?.length >= 1 && detailRes.data.media[0].credit, 'Trip detail includes location photo attribution');
  assert.ok(detailRes.data.routeStops?.length === 3, 'Golden Triangle returns Delhi, Agra, and Jaipur route stops');
  assert.ok(Math.abs(detailRes.data.coordinates.lat - 27.1767) < 0.05, 'Golden Triangle destination pin centers on Agra rather than collapsing on Delhi pickup');
});
