// Non-destructively adds any missing trips & operators from seedData.js + curated_trips_india.json
// and links India Places:
//   npm run seed:trips
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const { connectDB, disconnectDB } = require('./config/db');
const { seedAdditionalTrips } = require('./seedData');
const { runFoundation } = require('./migrations/v0_1');
const { ingestCuratedTrips } = require('./datasets/ingestCuratedTrips');

async function main() {
  await connectDB();
  const added = await seedAdditionalTrips({ log: console.log });
  const foundation = await runFoundation({ log: console.log });
  const curated = await ingestCuratedTrips({ log: console.log });
  console.log('Trips seed summary:', JSON.stringify({ added, foundation, curated }, null, 2));
  await disconnectDB();
  process.exit(0);
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { main };
