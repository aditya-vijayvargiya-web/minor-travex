/* Idempotent, non-destructive importer for the 152 pan-India curated itineraries
   (`processed/curated_trips_india.json`, built from `india_100_curated_trips.csv`).
   Creates verified regional operators (`isDemo: false`, `verifiedAt` set), published
   `TripPackage` listings with full metadata, and bookable upcoming `TripDeparture` batches,
   then links matching India directory `Place` references via `linkAllPackages()`. */
const fs = require('fs');
const path = require('path');
const {
  DatasetSource, Operator, TripPackage, TripDeparture,
} = require('../models');
const { linkAllPackages } = require('../migrations/v0_1');
const { loadPlatformRegistry } = require('../services/providers/mediaRegistry');
const { buildCuratedCatalog, OUT_JSON_PATH } = require('./buildCuratedTripsCatalog');

const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const dayAtMorningIst = (offsetDays) => {
  const d = new Date();
  d.setHours(6, 30, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d;
};

async function ingestCuratedTrips({ log = () => {}, rebuild = false } = {}) {
  const rawCsv = path.resolve(__dirname, '../../.local/datasets/india_100_curated_trips.csv');
  const catalog = (rebuild || !fs.existsSync(OUT_JSON_PATH)) && fs.existsSync(rawCsv)
    ? buildCuratedCatalog()
    : JSON.parse(fs.readFileSync(OUT_JSON_PATH, 'utf8'));

  await DatasetSource.updateOne(
    { sourceId: catalog.sourceId },
    {
      $set: {
        sourceId: catalog.sourceId,
        name: 'Pan-India 152 Curated Multi-Stop Itineraries',
        url: 'local://india_100_curated_trips.csv',
        license: 'Curated Partner Catalog',
        licenseUrl: '',
        attributionText: 'Pan-India multi-stop itineraries enriched with regional verified partner operators and GeoNames coordinates.',
        verificationPolicy: 'curated_marketplace',
        usageNotes: 'Normalized 152 pan-India multi-stop group itineraries across all 36 States & Union Territories.',
        recordCount: catalog.packages.length,
        rejectedCount: 0,
        lastIngestedAt: new Date(),
      },
    },
    { upsert: true },
  );

  // 1. Ensure verified regional partner operators exist (non-destructive)
  const User = require('../models/User');
  const primaryOrgUser = await User.findOne({ email: (process.env.DEMO_ORGANIZER_EMAIL || 'organizer@travex.demo').toLowerCase().trim(), role: 'operator' }, '_id').lean()
    || await User.findOne({ role: 'operator' }, '_id').lean();
  const registry = loadPlatformRegistry();
  const opSlugs = catalog.operators.map((o) => slugify(o.businessName));
  const existingOps = await Operator.find({ slug: { $in: opSlugs } }).lean();
  const opBySlug = new Map(existingOps.map((o) => [o.slug, o]));

  const opLogoOps = existingOps
    .map((op) => {
      const assigned = registry.byEntity.get(`operator:${op.slug}`)?.url || '';
      const needsOwner = Boolean(primaryOrgUser && !op.owner);
      const needsLogo = Boolean(assigned && !String(op.logoUrl || '').startsWith('/uploads/') && op.logoUrl !== assigned);
      if (!needsOwner && !needsLogo) return null;
      const $set = {};
      if (needsLogo) {
        op.logoUrl = assigned;
        $set.logoUrl = assigned;
      }
      if (needsOwner) {
        op.owner = primaryOrgUser._id;
        $set.owner = primaryOrgUser._id;
      }
      return {
        updateOne: {
          filter: { _id: op._id },
          update: { $set },
        },
      };
    })
    .filter(Boolean);
  if (opLogoOps.length) await Operator.bulkWrite(opLogoOps, { ordered: false });

  const missingOps = catalog.operators
    .filter((o) => !opBySlug.has(slugify(o.businessName)))
    .map((o) => {
      const slug = slugify(o.businessName);
      return {
        owner: primaryOrgUser ? primaryOrgUser._id : null,
        businessName: o.businessName,
        organiserType: o.organiserType || 'company',
        slug,
        logoUrl: registry.byEntity.get(`operator:${slug}`)?.url || '',
        description: o.description,
        contactEmail: o.contactEmail,
        contactPhone: o.contactPhone,
        location: o.location,
        instagram: o.instagram,
        website: '',
        foundedYear: o.foundedYear,
        status: 'approved',
        verifiedAt: new Date(),
        isDemo: false,
      };
    });

  if (missingOps.length) {
    const insertedOps = await Operator.insertMany(missingOps, { ordered: false });
    for (const op of insertedOps) opBySlug.set(op.slug, op);
  }
  const opByKey = new Map(
    catalog.operators.map((o) => [o.key, opBySlug.get(slugify(o.businessName))])
  );

  // 2. Insert missing curated TripPackage records (never overwrites existing trips)
  const pkgSlugs = catalog.packages.map((p) => p.slug);
  const existingPkgs = await TripPackage.find({ slug: { $in: pkgSlugs } }, '_id slug').lean();
  const existingPkgSlugSet = new Set(existingPkgs.map((p) => p.slug));

  const newPkgEntries = catalog.packages.filter((p) => !existingPkgSlugSet.has(p.slug));
  let packagesAdded = 0;
  let departuresAdded = 0;

  if (newPkgEntries.length) {
    const pkgDocs = newPkgEntries.map((p) => {
      const opDoc = opByKey.get(p.operatorKey);
      return {
        operator: opDoc._id,
        title: p.title,
        slug: p.slug,
        destination: p.destination,
        region: p.region,
        country: p.country || 'India',
        startLocation: p.startLocation,
        categories: p.categories,
        activities: p.activities,
        durationDays: p.durationDays,
        durationNights: p.durationNights,
        basePrice: p.basePrice,
        currency: 'INR',
        coverImage: p.coverImage,
        images: p.images,
        media: p.media || [],
        summary: p.summary,
        overview: p.overview,
        highlights: p.highlights,
        itinerary: p.itinerary,
        accommodation: p.accommodation,
        transport: p.transport,
        meals: p.meals,
        inclusions: p.inclusions,
        exclusions: p.exclusions,
        pickupInfo: p.pickupInfo,
        cancellationPolicy: p.cancellationPolicy,
        termsAndConditions: p.termsAndConditions,
        coordinates: p.coordinates,
        pickupCoordinates: p.pickupCoordinates,
        routeStops: p.routeStops || [],
        groupSize: p.groupSize,
        status: 'published',
        approvalStatus: 'approved',
        source: 'manual',
        isDemo: false,
      };
    });

    const insertedPkgs = await TripPackage.insertMany(pkgDocs, { ordered: false });
    packagesAdded = insertedPkgs.length;

    const insertedBySlug = new Map(insertedPkgs.map((doc) => [doc.slug, doc]));
    const depDocs = [];
    for (const p of newPkgEntries) {
      const pkgDoc = insertedBySlug.get(p.slug);
      const opDoc = opByKey.get(p.operatorKey);
      if (!pkgDoc || !opDoc) continue;
      for (const dep of p.departures) {
        const startDate = dayAtMorningIst(dep.offsetDays);
        const endDate = dayAtMorningIst(dep.offsetDays + Math.max(0, p.durationDays - 1));
        const bookingDeadline = new Date(startDate.getTime() - 18 * 60 * 60 * 1000);
        depDocs.push({
          package: pkgDoc._id,
          operator: opDoc._id,
          startDate,
          endDate,
          price: dep.price,
          totalCapacity: dep.totalCapacity,
          seatsAvailable: dep.seatsAvailable,
          confirmedSeats: 0,
          bookingDeadline,
          pickupPoint: `${p.startLocation} Central Assembly Point`,
          reportingTime: dep.reportingTime || '06:30 AM',
          status: 'open',
        });
      }
    }

    if (depDocs.length) {
      const insertedDeps = await TripDeparture.insertMany(depDocs, { ordered: false });
      departuresAdded = insertedDeps.length;
    }
  }

  // Sync updated coordinates & routeStops onto any existing curated packages safely
  const existingEntries = catalog.packages.filter((p) => existingPkgSlugSet.has(p.slug));
  if (existingEntries.length) {
    await TripPackage.bulkWrite(
      existingEntries.map((p) => ({
        updateOne: {
          filter: { slug: p.slug, coverImage: { $not: /^\/uploads\// } },
          update: {
            $set: {
              coverImage: p.coverImage,
              images: p.images || [],
              media: p.media || [],
              coordinates: p.coordinates,
              pickupCoordinates: p.pickupCoordinates,
              routeStops: p.routeStops || [],
            },
          },
        },
      })),
      { ordered: false }
    );
  }

  // 3. Link empty destinationRefs / departureCityRefs to India directory Places
  const linkSummary = await linkAllPackages();

  const summary = {
    operatorsAdded: missingOps.length,
    packagesAdded,
    departuresAdded,
    links: linkSummary,
  };
  log('[ingest:curated-trips]', summary);
  return summary;
}

if (require.main === module) {
  require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
  const { connectDB, disconnectDB } = require('../config/db');
  (async () => {
    await connectDB();
    const res = await ingestCuratedTrips({
      log: console.log,
      rebuild: process.argv.includes('--rebuild'),
    });
    console.log('Curated trips ingestion complete:', JSON.stringify(res, null, 2));
    await disconnectDB();
    process.exit(0);
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { ingestCuratedTrips };
