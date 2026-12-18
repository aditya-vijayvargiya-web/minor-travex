/* Demo data for TraveX. Every record is marked isDemo.
   Strictly TWO demo User login accounts exist:
     1. organizer@travex.demo (role: operator / Organizer)
     2. user@travex.demo (role: traveler / Registered User)
   Additional clearly-labelled Demo Operator profiles (owner: null) exist solely to
   demonstrate multi-provider search and side-by-side trip comparison. */
const crypto = require('crypto');
const {
  User, Operator, OperatorVerification, TripPackage, TripDeparture, Booking, PaymentRecord,
  TripAnnouncement, Review, Report, TrustedContact, SharedTrip, NotificationLog, AuditLog, SearchLog,
} = require('./models');
const { lookupCatalogPhotos } = require('./services/providers/media');
const { loadPlatformRegistry } = require('./services/providers/mediaRegistry');

const slugifyTitle = (title) => String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const DEMO_MEDIA_QUERIES = {
  'manali-kasol-escape': [
    { name: 'Solang Valley', attractionName: 'Solang Valley' },
    { name: 'Manali', slug: 'manali' },
    { name: 'Kasol' },
  ],
  'manali-adventure-trail-from-indore': [
    { name: 'Manali', slug: 'manali' },
    { name: 'Solang Valley', attractionName: 'Solang Valley' },
  ],
  'spiti-valley-expedition': [
    { name: 'Spiti Valley', attractionName: 'Key Monastery', state: 'Himachal Pradesh' },
    { name: 'Spiti Valley', slug: 'spiti-valley', state: 'Himachal Pradesh' },
    { name: 'Spiti Valley', attractionName: 'Tabo Monastery', state: 'Himachal Pradesh' },
    { name: 'Spiti Valley', attractionName: 'Chandra Taal', state: 'Himachal Pradesh' },
    { name: 'Spiti Valley', attractionName: 'Kibber Wildlife Sanctuary Zone', state: 'Himachal Pradesh' },
    { name: 'Dhankar Monastery', state: 'Himachal Pradesh' },
  ],
  'rishikesh-adventure-weekend': [
    { name: 'Laxman Jhula', attractionName: 'Laxman Jhula', state: 'Uttarakhand' },
    { name: 'Rishikesh', slug: 'rishikesh', state: 'Uttarakhand' },
  ],
  'meghalaya-explorer': [
    { name: 'Living root bridge', state: 'Meghalaya' },
    { name: 'Sohra (Cherrapunji)', attractionName: 'Nohkalikai Falls', state: 'Meghalaya' },
    { name: 'Shillong', slug: 'shillong', state: 'Meghalaya' },
    { name: 'Dawki', state: 'Meghalaya' },
  ],
  'rajasthan-cultural-journey': [
    { name: 'Jaipur', slug: 'jaipur', attractionName: 'Hawa Mahal', state: 'Rajasthan' },
    { name: 'Jodhpur', slug: 'jodhpur', attractionName: 'Mehrangarh Fort', state: 'Rajasthan' },
    { name: 'Jaisalmer', slug: 'jaisalmer', attractionName: 'Jaisalmer Fort', state: 'Rajasthan' },
  ],
  'bali-group-experience': [
    { name: 'Pura Ulun Danu Bratan', state: 'Bali', attractionName: 'Ulun Danu Beratan Temple' },
    { name: 'Tanah Lot', state: 'Bali' },
    { name: 'Tegallalang', state: 'Bali' },
    { name: 'Nusa Penida', state: 'Bali' },
  ],
  'nainital-lakes-weekend': [
    { name: 'Nainital', slug: 'nainital', state: 'Uttarakhand' },
    { name: 'Nainital Lake', state: 'Uttarakhand' },
  ],
  'goa-beach-weekend': [
    { name: 'North Goa', state: 'Goa', attractionName: 'Fort Aguada' },
    { name: 'Palolem Beach', state: 'Goa' },
  ],
  'vietnam-hanoi-ha-long-bay': [
    { name: 'Hanoi & Ha Long Bay', state: 'Vietnam' },
    { name: 'Vietnam', state: 'Vietnam', attractionName: 'Hanoi' },
  ],
  'kashmir-valley-gulmarg-escape': [
    { name: 'Dal Lake', attractionName: 'Dal Lake', state: 'Jammu and Kashmir' },
    { name: 'Gulmarg', slug: 'gulmarg', state: 'Jammu and Kashmir' },
    { name: 'Betaab Valley', attractionName: 'Betaab Valley', state: 'Jammu and Kashmir' },
  ],
  'leh-ladakh-pangong-pass': [
    { name: 'Pangong Tso', state: 'Ladakh' },
    { name: 'Leh', slug: 'leh', state: 'Ladakh' },
    { name: 'Nubra Valley', state: 'Ladakh' },
  ],
  'varanasi-sarnath-ayodhya-spiritual-circuit': [
    { name: 'Varanasi', slug: 'varanasi', attractionName: 'Dashashwamedh Ghat', state: 'Uttar Pradesh' },
    { name: 'Sarnath', state: 'Uttar Pradesh' },
    { name: 'Ayodhya', state: 'Uttar Pradesh' },
  ],
  'ranthambore-tiger-safari-weekend': [
    { name: 'Ranthambore', slug: 'ranthambore', state: 'Rajasthan' },
    { name: 'Ranthambore Fort', state: 'Rajasthan' },
  ],
  'kaziranga-wildlife-brahmaputra-trail': [
    { name: 'Kaziranga', slug: 'kaziranga', state: 'Assam' },
  ],
  'sundarbans-mangrove-wildlife-cruise': [
    { name: 'Sundarbans', slug: 'sundarbans', state: 'West Bengal' },
  ],
  'munnar-tea-hills-mist-retreat': [
    { name: 'Munnar', slug: 'munnar', state: 'Kerala' },
  ],
  'coorg-coffee-estates-mysuru-heritage': [
    { name: 'Coorg', slug: 'coorg', state: 'Karnataka' },
    { name: 'Mysuru', slug: 'mysuru', attractionName: 'Mysore Palace', state: 'Karnataka' },
  ],
  'hampi-boulders-heritage-cycling-trail': [
    { name: 'Hampi', slug: 'hampi', state: 'Karnataka' },
  ],
  'kedarkantha-winter-summit-trek': [
    { name: 'Kedarkantha', state: 'Uttarakhand' },
    { name: 'Sankri', state: 'Uttarakhand' },
  ],
  'darjeeling-gangtok-himalayan-loop': [
    { name: 'Darjeeling', slug: 'darjeeling', state: 'West Bengal' },
    { name: 'Gangtok', slug: 'gangtok', state: 'Sikkim' },
    { name: 'Lake Tsomgo', state: 'Sikkim' },
  ],
  'andaman-islands-havelock-neil': [
    { name: 'Radhanagar Beach', state: 'Andaman & Nicobar' },
    { name: 'Port Blair', state: 'Andaman & Nicobar' },
    { name: 'Neil Island', state: 'Andaman & Nicobar' },
  ],
  'varkala-cliffs-backwater-kayaking': [
    { name: 'Varkala', slug: 'varkala', state: 'Kerala' },
    { name: 'Alappuzha', state: 'Kerala' },
  ],
  'lonavala-rajmachi-sahyadri-trek': [
    { name: 'Lonavala', slug: 'lonavala', state: 'Maharashtra' },
    { name: 'Rajmachi', state: 'Maharashtra' },
    { name: 'Karla Caves', attractionName: 'Karla Caves', state: 'Maharashtra' },
    { name: 'Bhaja Caves', attractionName: 'Bhaja Caves', state: 'Maharashtra' },
    { name: 'Lohagad Fort', attractionName: 'Lohagad Fort', state: 'Maharashtra' },
  ],
  'bhutan-thimphu-punakha-paro': [
    { name: 'Paro Taktsang', slug: 'thimphu-punakha-paro', state: 'Bhutan' },
    { name: 'Bhutan', attractionName: 'Punakha Dzong', state: 'Bhutan' },
    { name: 'Bhutan', attractionName: 'Thimphu', state: 'Bhutan' },
    { name: 'Bhutan', attractionName: 'Dochula Pass', state: 'Bhutan' },
    { name: 'Bhutan', attractionName: 'Buddha Dordenma', state: 'Bhutan' },
  ],
  'gokarna-beach-trek-weekend': [
    { name: 'Gokarna', slug: 'gokarna', state: 'Karnataka' },
    { name: 'Om Beach, Gokarna', state: 'Karnataka' },
  ],
};

function resolveDemoMedia(slug, data = {}) {
  const registry = loadPlatformRegistry();
  const regPrimary = registry.byEntity.get(`trip:${slug}`);
  if (regPrimary) {
    const gallery = [1, 2, 3, 4, 5, 6, 7]
      .map((i) => registry.byEntity.get(`trip:${slug}:gallery:${i}`))
      .filter(Boolean);
    const media = [regPrimary, ...gallery].map((h) => ({
      url: h.url,
      locationName: h.locationName || data.destination || '',
      attractionName: h.attractionName || h.locationName || data.destination || '',
      caption: h.caption || h.attractionName || data.destination || '',
      sourceUrl: h.sourceUrl || '',
      credit: h.credit || 'Wikimedia Commons',
      license: h.license || 'CC BY-SA',
      provider: h.provider || 'wikimedia_commons',
    }));
    return {
      coverImage: media[0]?.url || '',
      images: media.map((m) => m.url),
      media,
    };
  }
  if (registry.byEntity.size > 0) {
    return { coverImage: '', images: [], media: [] };
  }

  const specs = [
    ...(DEMO_MEDIA_QUERIES[slug] || []),
    ...(data.routeStops || []).map((st) => ({ name: st.name, state: data.region })),
    ...String(data.destination || '').split(/[,&]+/).map((s) => ({ name: s.trim(), state: data.region })).filter((x) => x.name),
  ];
  const seenUrls = new Set();
  const media = [];
  for (const spec of specs) {
    const hits = lookupCatalogPhotos(spec.name, {
      state: spec.state || data.region || '',
      slug: spec.slug || '',
      attractionName: spec.attractionName || '',
      excludeFingerprints: registry,
    });
    for (const h of hits) {
      if (h?.url && !seenUrls.has(h.url) && registry.isAvailable(h)) {
        seenUrls.add(h.url);
        media.push({
          url: h.url,
          locationName: h.locationName || spec.name,
          attractionName: h.attractionName || spec.attractionName || spec.name,
          caption: h.caption || h.attractionName || spec.name,
          sourceUrl: h.sourceUrl || '',
          credit: h.credit || 'Wikimedia Commons',
          license: h.license || 'CC BY-SA',
          provider: h.provider || 'wikimedia_commons',
        });
      }
      if (media.length >= 4) break;
    }
    if (media.length >= 4) break;
  }
  return {
    coverImage: media[0]?.url || '',
    images: media.map((m) => m.url),
    media,
  };
}

function getDemoOperatorSpecs() {
  return OPERATORS.map((o) => ({
    key: o.key,
    slug: slugifyTitle(o.businessName),
    businessName: o.businessName,
    location: o.location,
    isDemo: true,
  }));
}

function getDemoPackageSpecs() {
  return [
    ...PACKAGES.map((p) => ({
      slug: slugifyTitle(p.title),
      title: p.title,
      destination: p.destination,
      region: p.region,
      startLocation: p.startLocation,
      routeStops: p.routeStops || [],
    })),
    {
      slug: 'gokarna-beach-trek-weekend',
      title: 'Gokarna Beach Trek Weekend',
      destination: 'Gokarna',
      region: 'Karnataka',
      startLocation: 'Bengaluru',
      routeStops: [],
    },
  ];
}

const DEFAULT_DEMO_ORGANIZER_EMAIL = 'organizer@travex.demo';
const DEFAULT_DEMO_ORGANIZER_PASSWORD = 'Organizer@TraveX';
const DEFAULT_DEMO_USER_EMAIL = 'user@travex.demo';
const DEFAULT_DEMO_USER_PASSWORD = 'User@Demo';

const OBSOLETE_DEMO_EMAILS = [
  'traveller@ghumo.demo',
  'operator@ghumo.demo',
  'newoperator@ghumo.demo',
  'admin@ghumo.demo',
  'organizer@travex',
  'user@travex',
];

function demoConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  // Demo accounts are disabled by default in production unless explicitly enabled via env.
  const enabled = isProd ? env.DEMO_ACCOUNTS_ENABLED === 'true' : env.DEMO_ACCOUNTS_ENABLED !== 'false';
  const organizerEmail = (env.DEMO_ORGANIZER_EMAIL || DEFAULT_DEMO_ORGANIZER_EMAIL).toLowerCase().trim();
  const organizerPassword = env.DEMO_ORGANIZER_PASSWORD || DEFAULT_DEMO_ORGANIZER_PASSWORD;
  const userEmail = (env.DEMO_USER_EMAIL || DEFAULT_DEMO_USER_EMAIL).toLowerCase().trim();
  const userPassword = env.DEMO_USER_PASSWORD || DEFAULT_DEMO_USER_PASSWORD;
  return {
    enabled,
    isProd,
    organizer: { email: organizerEmail, password: organizerPassword, usingDefault: organizerPassword === DEFAULT_DEMO_ORGANIZER_PASSWORD },
    user: { email: userEmail, password: userPassword, usingDefault: userPassword === DEFAULT_DEMO_USER_PASSWORD },
  };
}

const day = (n) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };

// Exactly one primary editable organizer linked to organizer@travex.demo, plus clearly-labelled
// sample provider profiles (no login accounts) to showcase multi-provider search & comparison.
const OPERATORS = [
  {
    key: 'primary', hasLogin: true, businessName: 'TraveX Demo Organizer', location: 'New Delhi',
    description: 'Sample flagship organizer account on TraveX running Himalayan, central-India, and weekend group departures with verified-style structured itineraries.',
    contactPhone: '+91 98100 00001', instagram: '@travex.demo.org', website: 'https://travex.example.com', foundedYear: 2019, status: 'approved',
  },
  {
    key: 'altitude', hasLogin: false, email: 'altitude-sample@travex.demo', businessName: 'High Altitude Collective (Demo)', location: 'Chandigarh',
    description: 'Sample provider profile: Road expeditions into Spiti, Lahaul and Ladakh with acclimatisation built into every itinerary.',
    contactPhone: '+91 98100 00002', instagram: '@highaltitude.demo', foundedYear: 2017, status: 'approved',
  },
  {
    key: 'northeast', hasLogin: false, email: 'northeast-sample@travex.demo', businessName: 'Northeast Trails (Demo)', location: 'Guwahati',
    description: 'Sample provider profile: Community-led journeys across Meghalaya and Assam with local Khasi village guides.',
    contactPhone: '+91 98100 00003', instagram: '@northeasttrails.demo', foundedYear: 2020, status: 'approved',
  },
  {
    key: 'desert', hasLogin: false, email: 'desert-sample@travex.demo', businessName: 'Desert Route Travels (Demo)', location: 'Jaipur',
    description: 'Sample provider profile: Heritage-focused small group tours through Rajasthan: forts, havelis, folk music and desert camps.',
    contactPhone: '+91 98100 00004', instagram: '@desertroute.demo', foundedYear: 2015, status: 'approved',
  },
  {
    key: 'island', hasLogin: false, email: 'island-sample@travex.demo', businessName: 'Island Circle Holidays (Demo)', location: 'Mumbai',
    description: 'Sample provider profile: International group departures with an Indian trip leader from the moment you land.',
    contactPhone: '+91 98100 00005', instagram: '@islandcircle.demo', foundedYear: 2021, status: 'approved',
  },
  {
    key: 'southern', hasLogin: false, email: 'southern-sample@travex.demo', businessName: 'Southern Trails Collective (Demo)', location: 'Bengaluru',
    description: 'Sample provider profile: Western Ghats coffee highlands, Kerala mist hills, Deccan heritage ruins, and cliffside getaways from Bengaluru and Kochi.',
    contactPhone: '+91 98100 00007', instagram: '@southerntrails.demo', foundedYear: 2018, status: 'approved',
  },
  {
    key: 'pending', hasLogin: false, email: 'coastal-sample@travex.demo', businessName: 'Coastal Weekenders (Demo)', location: 'Bengaluru',
    description: 'Sample pending provider profile: Weekend coastal getaways from Bengaluru applying to list on TraveX.',
    contactPhone: '+91 98100 00006', instagram: '@coastalweekenders.demo', foundedYear: 2023, status: 'pending',
  },
];

const STD_CANCEL = 'Free cancellation up to 21 days before departure. 50% refund between 20 and 8 days. No refund within 7 days of departure. If the organiser cancels, you get a full refund.';
const STD_TERMS = 'Carry valid government photo ID. Itinerary order may adjust for weather or road safety. Standard group travel terms apply.';

const PACKAGES = [
  {
    op: 'primary', title: 'Manali & Kasol Escape', destination: 'Manali & Kasol', region: 'Himachal Pradesh', startLocation: 'Delhi',
    categories: ['mountains', 'adventure'], activities: ['Snow point exploration', 'Café hopping', 'Riverside trek', 'Bonfire night'],
    durationDays: 5, durationNights: 4, basePrice: 8499, groupSize: '12–24 travellers',
    coordinates: { lat: 32.2432, lng: 77.1892 }, pickupCoordinates: { lat: 28.6139, lng: 77.2090 },
    routeStops: [
      { name: 'Delhi', lat: 28.6139, lng: 77.2090 },
      { name: 'Manali', lat: 32.2432, lng: 77.1892 },
      { name: 'Solang Valley', lat: 32.3164, lng: 77.1575 },
      { name: 'Kasol', lat: 32.0100, lng: 77.3150 },
    ],
    coverImage: '', images: [],
    summary: 'Snow at Solang, riverside cafés in Kasol and a bonfire night under the pines.',
    overview: 'Our most-loved Himalayan starter trip. Overnight Volvo from Delhi, two nights in Manali for Solang Valley and Old Manali, then over to the Parvati Valley for Kasol, Chalal and Manikaran.',
    highlights: ['Solang Valley snow point', 'Old Manali café trail', 'Kasol to Chalal riverside walk', 'Manikaran Sahib hot springs', 'Bonfire and music night'],
    itinerary: [
      { title: 'Overnight Volvo from Delhi', description: 'Board the semi-sleeper Volvo from Majnu ka Tilla at 7:00 PM. Meet your trip captain and the group.', meals: '', stay: 'Overnight bus' },
      { title: 'Manali arrival & Old Manali', description: 'Reach Manali by 9:00 AM and check in. Visit Hadimba Temple, then walk the café lanes of Old Manali in the evening.', meals: 'Dinner', stay: 'Hotel in Manali (3-star, twin/triple sharing)' },
      { title: 'Solang Valley', description: 'Full day at Solang Valley. Optional paragliding and ATV rides, paid directly. Bonfire and DJ night at the hotel.', meals: 'Breakfast, Dinner', stay: 'Hotel in Manali' },
      { title: 'Kasol, Chalal & Manikaran', description: 'Drive to Kasol (3 hrs). Riverside walk to Chalal village, then visit Manikaran Sahib. Board the Volvo back to Delhi at 6:00 PM.', meals: 'Breakfast', stay: 'Overnight bus' },
      { title: 'Arrive in Delhi', description: 'Reach Delhi by 7:00 AM. The trip ends here.', meals: '', stay: '' },
    ],
    accommodation: '2 nights in a 3-star hotel in Manali on twin/triple sharing. Rooms have heaters and hot water.',
    transport: 'Delhi–Manali–Delhi by AC semi-sleeper Volvo. Local sightseeing by tempo traveller.',
    meals: '2 breakfasts and 2 dinners (vegetarian, with egg options)',
    inclusions: ['Delhi–Manali–Delhi Volvo tickets', '2 nights hotel stay', '2 breakfasts and 2 dinners', 'All local transfers by tempo traveller', 'Bonfire and DJ night', 'Trip captain throughout'],
    exclusions: ['Paragliding, ATV and other adventure activities', 'Lunches and snacks', 'Personal expenses and tips', 'Anything not listed under inclusions'],
    pickupInfo: 'Pickup from Majnu ka Tilla, New Delhi (exact pin shared 24 hrs before). Reporting time 6:30 PM.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[9, 8499, 24], [23, 8499, 24], [37, 8999, 20], [58, 9499, 24]],
  },
  {
    op: 'primary', title: 'Manali Adventure Trail from Indore', destination: 'Manali', region: 'Himachal Pradesh', startLocation: 'Indore',
    categories: ['mountains', 'adventure'], activities: ['Solang Valley snow trek', 'Beas river rafting', 'Paragliding option', 'Old Manali walk', 'Bonfire'],
    durationDays: 5, durationNights: 4, basePrice: 13499, groupSize: '10–20 travellers',
    coordinates: { lat: 32.2432, lng: 77.1892 }, pickupCoordinates: { lat: 22.7196, lng: 75.8577 },
    coverImage: '', images: [],
    summary: 'Five-day Himalayan adventure from Indore to Manali with rafting, Solang snow trek and group bonfire.',
    overview: 'Built for central-India travellers departing from Indore. Includes coordinated train/coach transfer via Delhi into Manali, Solang adventure activities, Beas rafting, and guided Old Manali walks.',
    highlights: ['Coordinated Indore group departure', 'Solang Valley adventure day', 'Beas river rafting', 'Hadimba Temple & Old Manali cafés'],
    itinerary: [
      { title: 'Depart Indore for Delhi–Manali', description: 'Meet the group at Indore Junction / Vijay Nagar pickup point and board the onward Volvo connection.', meals: '', stay: 'Overnight transit' },
      { title: 'Arrive in Manali & Old Manali walk', description: 'Check in to mountain cottages, rest, and explore Hadimba Temple and Old Manali.', meals: 'Dinner', stay: 'Mountain cottages in Manali' },
      { title: 'Solang Valley adventure day', description: 'Full day in Solang Valley for snow activities, zipline and optional paragliding.', meals: 'Breakfast, Dinner', stay: 'Mountain cottages in Manali' },
      { title: 'Kullu river rafting & return departure', description: 'Morning Beas river rafting stretch in Kullu, then board the evening return coach.', meals: 'Breakfast', stay: 'Overnight transit' },
      { title: 'Return arrival to Indore', description: 'Arrive back in Indore with group memories.', meals: '', stay: '' },
    ],
    accommodation: '2 nights in heated mountain cottages in Manali on twin/triple sharing.',
    transport: 'Indore–Delhi–Manali–Indore coordinated group train/Volvo & local tempo traveller.',
    meals: '2 breakfasts and 2 dinners',
    inclusions: ['Coordinated Indore–Manali transfers', '2 nights cottage stay', '2 breakfasts & 2 dinners', 'Beas rafting session', 'Trip captain throughout'],
    exclusions: ['Paragliding & snow gear rentals', 'Lunches & personal snacks', 'Travel insurance'],
    pickupInfo: 'Pickup from Vijay Nagar Square & Indore Junction (exact pin shared 24 hrs prior). Reporting 4:30 PM.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[12, 13499, 20], [27, 13999, 20], [45, 13499, 18]],
  },
  {
    op: 'altitude', title: 'Spiti Valley Expedition', destination: 'Spiti Valley', region: 'Himachal Pradesh', startLocation: 'Chandigarh',
    categories: ['mountains', 'adventure', 'trek'], activities: ['High-altitude road trip', 'Monastery visits', 'Chandratal camping', 'Fossil village walk'],
    durationDays: 8, durationNights: 7, basePrice: 21999, groupSize: '8–14 travellers',
    coordinates: { lat: 32.2461, lng: 78.0349 }, pickupCoordinates: { lat: 30.7333, lng: 76.7794 },
    coverImage: '', images: [],
    summary: 'A full Spiti circuit via Kinnaur: Key Monastery, Chandratal and the world\'s highest villages.',
    overview: 'A slow, acclimatisation-first road expedition through Kinnaur into Spiti and out over Kunzum La.',
    highlights: ['Key Monastery at sunrise', 'Hikkim, Komic and Langza villages', 'Chandratal lake', 'Kunzum La pass', 'Night sky over Kaza'],
    itinerary: [
      { title: 'Chandigarh to Narkanda', description: 'Early start from Chandigarh, drive through Shimla to Narkanda (7 hrs).', meals: 'Dinner', stay: 'Hotel in Narkanda' },
      { title: 'Narkanda to Chitkul', description: 'Follow the Sutlej into Kinnaur and reach Chitkul.', meals: 'Breakfast, Dinner', stay: 'Guesthouse in Chitkul' },
      { title: 'Chitkul to Nako', description: 'Drive via Reckong Peo to Nako village and its high-altitude lake.', meals: 'Breakfast, Dinner', stay: 'Homestay in Nako' },
      { title: 'Nako to Kaza via Tabo', description: 'Visit the 1,000-year-old Tabo Monastery and Dhankar on the way to Kaza.', meals: 'Breakfast, Dinner', stay: 'Hotel in Kaza' },
      { title: 'Key, Kibber & Chicham', description: 'Key Monastery, Kibber village and Chicham bridge.', meals: 'Breakfast, Dinner', stay: 'Hotel in Kaza' },
      { title: 'Langza, Hikkim & Komic', description: 'Fossil hunting at Langza and the high-altitude post office in Hikkim.', meals: 'Breakfast, Dinner', stay: 'Homestay in Langza' },
      { title: 'Chandratal via Kunzum La', description: 'Cross Kunzum La to camp near Chandratal lake.', meals: 'Breakfast, Dinner', stay: 'Camps at Chandratal (shared)' },
      { title: 'Chandratal to Manali', description: 'Drive over Atal Tunnel to Manali.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: 'Mix of hotels, homestays and camps on triple sharing.',
    transport: 'Tempo traveller with an experienced mountain driver from Chandigarh to Manali. Oxygen cylinder on board.',
    meals: '7 breakfasts and 7 dinners',
    inclusions: ['All transport Chandigarh to Manali', '7 nights stay', '7 breakfasts and 7 dinners', 'Inner line permits', 'Trip leader and first-aid kit', 'Oxygen cylinder on board'],
    exclusions: ['Travel to Chandigarh and from Manali', 'Lunches', 'Monastery donations', 'Personal expenses'],
    pickupInfo: 'Pickup at Chandigarh ISBT Sector 43 at 5:30 AM. Drop at Manali Mall Road.',
    cancellationPolicy: 'Free cancellation up to 30 days before departure. 50% refund between 29 and 15 days. No refund within 14 days.',
    termsAndConditions: STD_TERMS,
    departures: [[19, 21999, 14], [47, 21999, 14], [75, 23499, 12]],
  },
  {
    op: 'primary', title: 'Rishikesh Adventure Weekend', destination: 'Rishikesh', region: 'Uttarakhand', startLocation: 'Delhi',
    categories: ['weekend', 'adventure'], activities: ['16 km river rafting', 'Riverside camping', 'Waterfall hike', 'Ganga aarti'],
    durationDays: 3, durationNights: 2, basePrice: 4999, groupSize: '15–30 travellers',
    coordinates: { lat: 30.0869, lng: 78.2676 }, pickupCoordinates: { lat: 28.6139, lng: 77.2090 },
    coverImage: '', images: [],
    summary: '16 km of Ganga rapids, riverside camping and the Triveni Ghat aarti, all in one weekend.',
    overview: 'Leave Delhi on Friday night and be back by Monday morning. Raft the Shivpuri to Rishikesh stretch, sleep in riverside Swiss tents, and watch the evening Ganga aarti.',
    highlights: ['16 km river rafting (grade II–III)', 'Riverside camping', 'Ganga aarti at Triveni Ghat', 'Neer Garh waterfall hike'],
    itinerary: [
      { title: 'Friday night departure', description: 'Depart Delhi at 10:00 PM by AC tempo traveller.', meals: '', stay: 'Overnight travel' },
      { title: 'Rafting & camp', description: 'Arrive at camp, breakfast, then 16 km of rafting from Shivpuri. Evening bonfire.', meals: 'Breakfast, Lunch, Dinner', stay: 'Riverside Swiss tents (triple sharing)' },
      { title: 'Waterfall hike, aarti & return', description: 'Morning hike to Neer Garh waterfall, Triveni Ghat aarti, then depart for Delhi.', meals: 'Breakfast', stay: 'Overnight travel' },
    ],
    accommodation: '1 night in riverside Swiss tents with attached washrooms, triple sharing.',
    transport: 'Delhi–Rishikesh–Delhi by AC tempo traveller.',
    meals: '2 breakfasts, 1 lunch, 1 dinner',
    inclusions: ['AC transport from Delhi', '1 night riverside camping', '16 km rafting with certified guides', '4 meals', 'Bonfire', 'Trip captain'],
    exclusions: ['Bungee and cliff jumping', 'Meals during transit', 'Personal expenses'],
    pickupInfo: 'Pickup at Akshardham Metro Station Gate 2, Delhi. Reporting time 9:30 PM Friday.',
    cancellationPolicy: 'Free cancellation up to 7 days before departure. 50% refund within 7 days. No refund within 48 hours.',
    termsAndConditions: STD_TERMS,
    departures: [[3, 4999, 30], [10, 4999, 30], [17, 5299, 30], [31, 4999, 30]],
  },
  {
    op: 'northeast', title: 'Meghalaya Explorer', destination: 'Shillong & Cherrapunji', region: 'Meghalaya', startLocation: 'Guwahati',
    categories: ['mountains', 'adventure', 'cultural'], activities: ['Living root bridge trek', 'Dawki river boating', 'Waterfall sightseeing', 'Village homestay'],
    durationDays: 6, durationNights: 5, basePrice: 18500, groupSize: '8–16 travellers',
    coordinates: { lat: 25.2702, lng: 91.7323 }, pickupCoordinates: { lat: 26.1445, lng: 91.7362 },
    coverImage: '', images: [],
    summary: 'Living root bridges, the crystal-clear Umngot river and Mawlynnong village with local Khasi guides.',
    overview: 'Six days across the abode of clouds. Walk to the double-decker living root bridge at Nongriat, float on the glass-clear Umngot at Dawki, and spend a night in a village homestay.',
    highlights: ['Double-decker living root bridge trek', 'Boating on Umngot river, Dawki', 'Mawlynnong village', 'Nohkalikai & Seven Sisters falls'],
    itinerary: [
      { title: 'Guwahati to Shillong', description: 'Pickup from Guwahati airport or station. Stop at Umiam Lake on the way to Shillong.', meals: 'Dinner', stay: 'Hotel in Shillong' },
      { title: 'Shillong to Cherrapunji', description: 'Elephant Falls, Mawkdok valley, then Nohkalikai and Seven Sisters falls.', meals: 'Breakfast, Dinner', stay: 'Resort in Cherrapunji' },
      { title: 'Double-decker root bridge trek', description: 'The 3,500-step trek to Nongriat with a local guide.', meals: 'Breakfast, Packed lunch, Dinner', stay: 'Resort in Cherrapunji' },
      { title: 'Mawlynnong & Dawki', description: 'Mawlynnong village and its sky walk, then boating on the Umngot river.', meals: 'Breakfast, Dinner', stay: 'Homestay near Dawki' },
      { title: 'Back to Shillong', description: 'Laitlum canyons at sunrise, then a free evening at Police Bazaar.', meals: 'Breakfast, Dinner', stay: 'Hotel in Shillong' },
      { title: 'Departure', description: 'Drop at Guwahati airport or station by 1:00 PM.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: 'Hotels in Shillong, a resort in Cherrapunji and a village homestay near Dawki. Twin sharing.',
    transport: 'Private SUVs (Innova or similar) from Guwahati and back.',
    meals: '5 breakfasts, 5 dinners, 1 packed lunch',
    inclusions: ['Guwahati pickup and drop', '5 nights stay, twin sharing', 'Breakfast and dinner daily', 'Local Khasi guide for the root bridge trek', 'Dawki boating', 'All entry fees'],
    exclusions: ['Flights or trains to Guwahati', 'Lunches (except trek day)', 'Camera fees at viewpoints', 'Personal expenses'],
    pickupInfo: 'Guwahati airport (LGBI) or Guwahati railway station. Reporting by 11:00 AM on day 1.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[26, 18500, 16], [54, 18500, 16]],
  },
  {
    op: 'desert', title: 'Rajasthan Cultural Journey', destination: 'Jaipur, Jodhpur & Jaisalmer', region: 'Rajasthan', startLocation: 'Jaipur',
    categories: ['cultural', 'family'], activities: ['Heritage fort walks', 'Bazaar food walk', 'Desert camel ride', 'Folk music evening'],
    durationDays: 6, durationNights: 5, basePrice: 16999, groupSize: '10–18 travellers',
    coordinates: { lat: 26.9157, lng: 70.9083 }, pickupCoordinates: { lat: 26.9124, lng: 75.7873 },
    routeStops: [
      { name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
      { name: 'Jodhpur', lat: 26.2389, lng: 73.0243 },
      { name: 'Jaisalmer', lat: 26.9157, lng: 70.9083 },
      { name: 'Sam Sand Dunes', lat: 26.8284, lng: 70.5075 },
    ],
    coverImage: '', images: [],
    summary: 'Pink City bazaars, the blue lanes of Jodhpur and a night in the Thar under the stars.',
    overview: 'Three of Rajasthan\'s great cities with hosts who live in them. Old-city walks, folk music evenings and a desert camp beyond Sam dunes.',
    highlights: ['Amber Fort and Hawa Mahal', 'Blue city walk in Jodhpur', 'Mehrangarh Fort', 'Jaisalmer Fort', 'Desert camp with folk music'],
    itinerary: [
      { title: 'Arrive in Jaipur', description: 'Check in by 1:00 PM. Hawa Mahal and Johari Bazaar walk.', meals: 'Dinner', stay: 'Heritage hotel, Jaipur' },
      { title: 'Amber Fort & Jaipur', description: 'Amber Fort in the morning, then City Palace and Jantar Mantar.', meals: 'Breakfast, Dinner', stay: 'Heritage hotel, Jaipur' },
      { title: 'Jaipur to Jodhpur', description: 'Drive to Jodhpur. Evening walk through Navchokiya.', meals: 'Breakfast, Dinner', stay: 'Haveli stay, Jodhpur' },
      { title: 'Mehrangarh to Jaisalmer', description: 'Mehrangarh Fort in the morning, then drive to Jaisalmer.', meals: 'Breakfast, Dinner', stay: 'Hotel, Jaisalmer' },
      { title: 'Golden Fort & desert camp', description: 'Jaisalmer Fort and havelis, then sunset on Sam dunes with folk music.', meals: 'Breakfast, Dinner', stay: 'Swiss tent desert camp' },
      { title: 'Departure', description: 'Drop at Jaisalmer railway station or airport by 11:00 AM.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: 'Heritage hotels and havelis on twin sharing, plus 1 night in a Swiss tent desert camp.',
    transport: 'Private AC coach for the whole trip.',
    meals: '5 breakfasts and 5 dinners',
    inclusions: ['5 nights stay', 'Breakfast and dinner daily', 'AC coach Jaipur to Jaisalmer', 'Monument entry fees', 'Camel ride and desert cultural evening', 'Local city hosts'],
    exclusions: ['Travel to Jaipur and from Jaisalmer', 'Lunches', 'Jeep safari', 'Camera fees', 'Tips'],
    pickupInfo: 'Meet at the group hotel in Jaipur (address shared on confirmation) by 1:00 PM on day 1.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[14, 16999, 18], [42, 17499, 18], [70, 16999, 18]],
  },
  {
    op: 'island', title: 'Bali Group Experience', destination: 'Bali', region: 'Bali', country: 'Indonesia', startLocation: 'Mumbai',
    categories: ['international', 'beach'], activities: ['Rice terrace tour', 'Nusa Penida speedboat', 'Balinese cooking class', 'Temple sunset'],
    durationDays: 7, durationNights: 6, basePrice: 64999, groupSize: '12–20 travellers',
    coordinates: { lat: -8.5069, lng: 115.2625 }, pickupCoordinates: { lat: 19.0760, lng: 72.8777 },
    coverImage: '', images: [],
    summary: 'Ubud rice terraces, a Nusa Penida day trip and sunsets at Tanah Lot, with an Indian trip leader.',
    overview: 'A first-international-trip favourite. Three nights in Ubud, then three nights by the beach in Seminyak with a full-day speedboat trip to Nusa Penida.',
    highlights: ['Tegallalang rice terraces', 'Ulun Danu Beratan temple', 'Nusa Penida: Kelingking beach', 'Tanah Lot sunset', 'Balinese cooking class'],
    itinerary: [
      { title: 'Arrive in Bali', description: 'Airport pickup and transfer to Ubud. Welcome dinner.', meals: 'Dinner', stay: '4-star resort, Ubud' },
      { title: 'Ubud highlights', description: 'Tegallalang terraces, Tirta Empul temple and a coffee plantation.', meals: 'Breakfast', stay: '4-star resort, Ubud' },
      { title: 'North Bali', description: 'Ulun Danu Beratan temple, Handara gate and Banyumala twin waterfalls.', meals: 'Breakfast', stay: '4-star resort, Ubud' },
      { title: 'Cooking class & Seminyak', description: 'Morning Balinese cooking class, then transfer to Seminyak.', meals: 'Breakfast, Lunch', stay: '4-star hotel, Seminyak' },
      { title: 'Nusa Penida', description: 'Speedboat day trip: Kelingking, Broken Beach and Angel\'s Billabong.', meals: 'Breakfast, Lunch', stay: '4-star hotel, Seminyak' },
      { title: 'Tanah Lot & free day', description: 'Free morning at the beach, then sunset at Tanah Lot.', meals: 'Breakfast, Dinner', stay: '4-star hotel, Seminyak' },
      { title: 'Departure', description: 'Airport transfer for your flight home.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '6 nights in 4-star properties (3 in Ubud, 3 in Seminyak), twin sharing.',
    transport: 'Private AC coach in Bali and a speedboat to Nusa Penida. Flights are not included.',
    meals: '6 breakfasts, 2 lunches, 2 dinners',
    inclusions: ['6 nights in 4-star hotels', 'Daily breakfast and listed meals', 'Airport transfers in Bali', 'All sightseeing with entry fees', 'Nusa Penida speedboat trip', 'Indian trip leader'],
    exclusions: ['International flights', 'Indonesia visa on arrival', 'Travel insurance', 'Personal expenses'],
    pickupInfo: 'Meet your trip leader at Ngurah Rai International Airport (DPS) arrivals.',
    cancellationPolicy: 'Free cancellation up to 45 days before departure. 50% refund between 44 and 21 days. No refund within 20 days.',
    termsAndConditions: STD_TERMS,
    departures: [[34, 64999, 20], [64, 66999, 20]],
  },
  {
    op: 'primary', title: 'Nainital Lakes Weekend', destination: 'Nainital', region: 'Uttarakhand', startLocation: 'Delhi',
    categories: ['weekend', 'mountains', 'family'], activities: ['Naini Lake boating', 'Tiffin Top sunrise walk', 'Lake tour'],
    durationDays: 3, durationNights: 2, basePrice: 6499, groupSize: '12–24 travellers',
    coordinates: { lat: 29.3919, lng: 79.4542 }, pickupCoordinates: { lat: 28.6139, lng: 77.2090 },
    coverImage: '', images: [],
    summary: 'Boating on Naini Lake, sunrise at Tiffin Top and a lazy evening on Mall Road.',
    overview: 'An easy hill weekend for groups and families who want fresh air without long drives.',
    highlights: ['Naini Lake boating', 'Tiffin Top sunrise walk', 'Bhimtal and Sattal lakes', 'Mall Road evening'],
    itinerary: [
      { title: 'Friday night departure', description: 'Depart Delhi at 10:00 PM by AC tempo traveller.', meals: '', stay: 'Overnight travel' },
      { title: 'Nainital lakes', description: 'Check in, Naini Lake boating, Naina Devi temple, then Mall Road.', meals: 'Breakfast, Dinner', stay: 'Hotel in Nainital (twin/triple sharing)' },
      { title: 'Tiffin Top & return', description: 'Sunrise walk to Tiffin Top, visit Bhimtal and Sattal, then return to Delhi.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '2 nights in a hotel near Mall Road, twin/triple sharing.',
    transport: 'Delhi–Nainital–Delhi by AC tempo traveller.',
    meals: '2 breakfasts and 1 dinner',
    inclusions: ['AC transport from Delhi', '2 nights hotel stay', '2 breakfasts and 1 dinner', 'Sightseeing as per itinerary', 'Trip captain'],
    exclusions: ['Boating tickets', 'Lunches', 'Personal expenses'],
    pickupInfo: 'Pickup at Akshardham Metro Station Gate 2, Delhi. Reporting time 9:30 PM Friday.',
    cancellationPolicy: 'Free cancellation up to 7 days before departure. 50% refund within 7 days. No refund within 48 hours.',
    termsAndConditions: STD_TERMS,
    departures: [[10, 6499, 24], [24, 6499, 24], [38, 6999, 24]],
  },
  {
    op: 'desert', title: 'Goa Beach Weekend', destination: 'North Goa', region: 'Goa', startLocation: 'Mumbai',
    categories: ['weekend', 'beach'], activities: ['Beach hopping', 'Mandovi sunset cruise', 'Fontainhas heritage walk'],
    durationDays: 3, durationNights: 2, basePrice: 7999, groupSize: '15–30 travellers',
    coordinates: { lat: 15.5439, lng: 73.7553 }, pickupCoordinates: { lat: 19.0760, lng: 72.8777 },
    coverImage: '', images: [],
    summary: 'Beach-hopping in North Goa, a sunset cruise on the Mandovi and Fontainhas walks.',
    overview: 'A sociable beach weekend with a fixed group. Overnight sleeper bus from Mumbai and two nights near Calangute.',
    highlights: ['Baga, Calangute and Anjuna beaches', 'Mandovi sunset cruise', 'Fontainhas Latin Quarter walk', 'Fort Aguada'],
    itinerary: [
      { title: 'Overnight from Mumbai', description: 'Board the AC sleeper bus from Borivali at 8:00 PM.', meals: '', stay: 'Overnight bus' },
      { title: 'North Goa beaches', description: 'Fort Aguada, Candolim and a Mandovi sunset cruise.', meals: 'Breakfast, Dinner', stay: 'Beach resort, Calangute (triple sharing)' },
      { title: 'Panjim & return', description: 'Fontainhas walk and Basilica of Bom Jesus, then bus back.', meals: 'Breakfast', stay: 'Overnight bus' },
    ],
    accommodation: '1 night at a beachside resort in Calangute, triple sharing.',
    transport: 'Mumbai–Goa–Mumbai by AC sleeper bus. Local sightseeing by tempo traveller.',
    meals: '2 breakfasts and 1 dinner',
    inclusions: ['AC sleeper bus from Mumbai', '1 night resort stay', '2 breakfasts and 1 dinner', 'Mandovi sunset cruise', 'Trip captain'],
    exclusions: ['Water sports', 'Lunches and drinks', 'Scooter rentals', 'Personal expenses'],
    pickupInfo: 'Pickup at Borivali Station (East), Mumbai. Reporting time 7:30 PM.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[11, 7999, 30], [25, 7999, 30]],
  },
  {
    op: 'island', title: 'Vietnam: Hanoi & Ha Long Bay', destination: 'Hanoi & Ha Long Bay', region: 'Northern Vietnam', country: 'Vietnam', startLocation: 'Delhi',
    categories: ['international', 'cultural'], activities: ['Ha Long Bay cruise', 'Kayaking', 'Old Quarter food walk', 'Ninh Binh cycling'],
    durationDays: 6, durationNights: 5, basePrice: 54999, groupSize: '12–18 travellers',
    coordinates: { lat: 21.0285, lng: 105.8542 }, pickupCoordinates: { lat: 28.6139, lng: 77.2090 },
    coverImage: '', images: [],
    summary: 'Old Quarter street food, an overnight cruise in Ha Long Bay and the Ninh Binh karsts.',
    overview: 'A compact first trip to Vietnam. Two nights in Hanoi\'s Old Quarter, a night on a cruise in Ha Long Bay, and a day cycling through Ninh Binh.',
    highlights: ['Overnight Ha Long Bay cruise', 'Hanoi Old Quarter food walk', 'Ninh Binh boat ride and cycling', 'Train Street café'],
    itinerary: [
      { title: 'Arrive in Hanoi', description: 'Airport pickup and check-in. Evening Old Quarter food walk.', meals: 'Dinner', stay: '4-star hotel, Hanoi' },
      { title: 'Hanoi city', description: 'Hoan Kiem Lake, Temple of Literature and Train Street.', meals: 'Breakfast', stay: '4-star hotel, Hanoi' },
      { title: 'Ha Long Bay cruise', description: 'Drive to Ha Long and board the cruise, with kayaking and Sung Sot cave.', meals: 'Breakfast, Lunch, Dinner', stay: 'Overnight cruise cabin (twin sharing)' },
      { title: 'Back to Hanoi', description: 'Tai chi on deck at sunrise, brunch, then return to Hanoi.', meals: 'Breakfast, Brunch', stay: '4-star hotel, Hanoi' },
      { title: 'Ninh Binh', description: 'Trang An boat ride and cycling through rice fields.', meals: 'Breakfast, Lunch', stay: '4-star hotel, Hanoi' },
      { title: 'Departure', description: 'Airport transfer for your flight home.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '4 nights in a 4-star hotel in Hanoi and 1 night on a Ha Long Bay cruise, twin sharing.',
    transport: 'Private AC coach in Vietnam. International flights are not included.',
    meals: '5 breakfasts, 3 lunches, 2 dinners',
    inclusions: ['5 nights stay', 'Listed meals', 'Airport transfers in Hanoi', 'Ha Long Bay overnight cruise', 'Ninh Binh day trip', 'Indian trip leader'],
    exclusions: ['International flights', 'Vietnam e-visa', 'Travel insurance', 'Tips and personal expenses'],
    pickupInfo: 'Meet your trip leader at Noi Bai International Airport (HAN) arrivals.',
    cancellationPolicy: 'Free cancellation up to 45 days before departure. 50% refund between 44 and 21 days. No refund within 20 days.',
    termsAndConditions: STD_TERMS,
    departures: [[40, 54999, 18], [68, 56999, 18]],
  },
  {
    op: 'altitude', title: 'Kashmir Valley & Gulmarg Escape', destination: 'Srinagar, Gulmarg & Pahalgam', region: 'Jammu and Kashmir', startLocation: 'Srinagar',
    categories: ['mountains', 'family', 'cultural'], activities: ['Dal Lake shikara ride', 'Gulmarg gondola', 'Betaab Valley walk', 'Mughal gardens'],
    durationDays: 6, durationNights: 5, basePrice: 19999, groupSize: '10–16 travellers',
    coordinates: { lat: 34.0484, lng: 74.3805 }, pickupCoordinates: { lat: 34.0837, lng: 74.7973 },
    routeStops: [
      { name: 'Srinagar', lat: 34.0837, lng: 74.7973 },
      { name: 'Gulmarg', lat: 34.0484, lng: 74.3805 },
      { name: 'Pahalgam', lat: 34.0161, lng: 75.3150 },
    ],
    coverImage: '', images: [],
    summary: 'Dal Lake houseboats, snow meadows in Gulmarg and riverside trails through Pahalgam.',
    overview: 'Six unhurried days across the Kashmir Valley starting from Srinagar. Spend a night on a classic Dal Lake houseboat, ride the Gulmarg gondola up to Apharwat ridge, and explore Pahalgam’s pine valleys.',
    highlights: ['Evening shikara ride on Dal Lake', 'Stay on a heritage Dal Lake houseboat', 'Gulmarg Phase 1 gondola ride', 'Betaab and Aru Valley excursion', 'Shalimar and Nishat Mughal gardens'],
    itinerary: [
      { title: 'Arrive in Srinagar & Dal Lake', description: 'Airport pickup in Srinagar and check in to a wooden houseboat. Sunset shikara cruise along floating markets.', meals: 'Dinner', stay: 'Heritage houseboat, Dal Lake' },
      { title: 'Mughal gardens & old city', description: 'Visit Shalimar Bagh, Nishat Bagh and Hazratbal Shrine, followed by a Kashmiri wazwan tasting.', meals: 'Breakfast, Dinner', stay: 'Hotel in Srinagar' },
      { title: 'Gulmarg meadow day', description: 'Drive to Gulmarg (2 hrs). Optional gondola ride to Kongdoori and snow meadow walks.', meals: 'Breakfast, Dinner', stay: 'Hotel in Gulmarg' },
      { title: 'Gulmarg to Pahalgam', description: 'Scenic drive past saffron fields in Pampore to Pahalgam along the Lidder river.', meals: 'Breakfast, Dinner', stay: 'Riverside resort, Pahalgam' },
      { title: 'Aru & Betaab valleys', description: 'Guided pony or union cab excursion through Aru and Betaab valleys, returning to Srinagar by evening.', meals: 'Breakfast, Dinner', stay: 'Hotel in Srinagar' },
      { title: 'Srinagar departure', description: 'Morning drop at Srinagar airport for onward flights.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '1 night on a Dal Lake houseboat and 4 nights in 3-star heated hotels/resorts on twin sharing.',
    transport: 'Private AC Innova or Tempo Traveller from Srinagar airport and throughout the circuit.',
    meals: '5 breakfasts and 5 dinners',
    inclusions: ['Srinagar airport pickup and drop', '5 nights stay (houseboat + hotels)', '5 breakfasts and 5 dinners', '1-hour Dal Lake shikara ride', 'All local sightseeing transfers', 'Local trip captain'],
    exclusions: ['Flights to and from Srinagar', 'Gulmarg gondola tickets', 'Union cab charges at Aru/Betaab', 'Lunches and personal expenses'],
    pickupInfo: 'Meet your trip captain at Sheikh ul-Alam International Airport (SXR), Srinagar by 12:30 PM.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[16, 19999, 16], [34, 20999, 16], [56, 21499, 14]],
  },
  {
    op: 'altitude', title: 'Leh Ladakh & Pangong Pass', destination: 'Leh, Nubra & Pangong', region: 'Ladakh', startLocation: 'Srinagar',
    categories: ['mountains', 'adventure', 'trek'], activities: ['High-altitude mountain passes', 'Nubra sand dunes', 'Pangong Lake camping', 'Monastery visits'],
    durationDays: 8, durationNights: 7, basePrice: 25999, groupSize: '8–14 travellers',
    coordinates: { lat: 34.1526, lng: 77.5771 }, pickupCoordinates: { lat: 34.0837, lng: 74.7973 },
    routeStops: [
      { name: 'Srinagar', lat: 34.0837, lng: 74.7973 },
      { name: 'Kargil', lat: 34.5539, lng: 76.1349 },
      { name: 'Leh', lat: 34.1526, lng: 77.5771 },
      { name: 'Nubra Valley', lat: 34.6863, lng: 77.5673 },
      { name: 'Pangong Tso', lat: 33.7595, lng: 78.6674 },
    ],
    coverImage: '', images: [],
    summary: 'Gradual acclimatisation from Srinagar through Kargil to Leh, Khardung La, Nubra and Pangong Tso.',
    overview: 'Cross the Himalayan spine from Kashmir into Ladakh at an acclimatisation-friendly pace. Follow the Indus river past Lamayuru and Alchi into Leh, then cross Khardung La to Nubra Valley and Pangong Lake.',
    highlights: ['Zoji La & Fotu La mountain passes', 'Magnetic Hill and Sangam confluence', 'Khardung La pass crossing', 'Hunder dunes in Nubra Valley', 'Lakeside camps at Pangong Tso'],
    itinerary: [
      { title: 'Srinagar to Kargil via Sonamarg', description: 'Early departure crossing Zoji La pass with a stop at Dras War Memorial before reaching Kargil.', meals: 'Dinner', stay: 'Hotel in Kargil' },
      { title: 'Kargil to Leh via Lamayuru', description: 'Visit Mulbekh Chamba, Lamayuru monastery moonland and Magnetic Hill on arrival into Leh.', meals: 'Breakfast, Dinner', stay: 'Hotel in Leh' },
      { title: 'Leh acclimatisation & monasteries', description: 'Easy day visiting Thiksey Monastery, Shey Palace and Shanti Stupa for acclimatisation.', meals: 'Breakfast, Dinner', stay: 'Hotel in Leh' },
      { title: 'Leh to Nubra Valley', description: 'Cross Khardung La pass down to Diskit Monastery and Hunder sand dunes.', meals: 'Breakfast, Dinner', stay: 'Swiss camps in Hunder' },
      { title: 'Turtuk day trip', description: 'Excursion to Balti border village of Turtuk along the Shyok river.', meals: 'Breakfast, Dinner', stay: 'Swiss camps in Hunder' },
      { title: 'Nubra to Pangong Lake', description: 'Drive along the Shyok river corridor to the blue waters of Pangong Tso.', meals: 'Breakfast, Dinner', stay: 'Lakeside cottages/camps, Pangong' },
      { title: 'Pangong to Leh via Chang La', description: 'Morning by the lake, then cross Chang La pass back to Leh market.', meals: 'Breakfast, Dinner', stay: 'Hotel in Leh' },
      { title: 'Leh departure', description: 'Morning drop at Leh Kushok Bakula Rimpochee Airport.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: 'Hotels in Kargil and Leh, plus comfortable heated Swiss camps in Nubra and Pangong on twin/triple sharing.',
    transport: 'Innova / Tempo Traveller from Srinagar to Leh with backup oxygen cylinder and oximeter.',
    meals: '7 breakfasts and 7 dinners',
    inclusions: ['All overland transport Srinagar to Leh', '7 nights stay', '7 breakfasts and 7 dinners', 'Inner line permits for Nubra & Pangong', 'Oxygen cylinder & first-aid kit', 'Expedition leader'],
    exclusions: ['Flights to Srinagar and from Leh', 'Lunches and café stops', 'Camel rides & monastery entry fees', 'Personal expenses'],
    pickupInfo: 'Pickup at Srinagar Lal Chowk / Airport arrival lounge at 7:00 AM on Day 1.',
    cancellationPolicy: 'Free cancellation up to 30 days before departure. 50% refund between 29 and 15 days. No refund within 14 days.',
    termsAndConditions: STD_TERMS,
    departures: [[20, 25999, 14], [48, 26999, 14], [76, 27999, 12]],
  },
  {
    op: 'primary', title: 'Varanasi, Sarnath & Ayodhya Spiritual Circuit', destination: 'Varanasi, Sarnath & Ayodhya', region: 'Uttar Pradesh', startLocation: 'Indore',
    categories: ['spiritual', 'cultural', 'family'], activities: ['Sunrise Ganga boat ride', 'Dashashwamedh aarti', 'Sarnath stupa walk', 'Sarayu ghat visit'],
    durationDays: 5, durationNights: 4, basePrice: 12499, groupSize: '12–20 travellers',
    coordinates: { lat: 25.3176, lng: 82.9739 }, pickupCoordinates: { lat: 22.7196, lng: 75.8577 },
    routeStops: [
      { name: 'Indore', lat: 22.7196, lng: 75.8577 },
      { name: 'Varanasi', lat: 25.3176, lng: 82.9739 },
      { name: 'Sarnath', lat: 25.3811, lng: 83.0214 },
      { name: 'Ayodhya', lat: 26.7922, lng: 82.1998 },
    ],
    coverImage: '', images: [],
    summary: 'Sunrise boats on the Ganga, evening Dashashwamedh aarti, Buddhist Sarnath and Ayodhya.',
    overview: 'A thoughtfully paced spiritual and heritage group journey departing Indore. Experience dawn boat rides past Banaras ghats, evening Ganga aarti, Sarnath’s Ashokan stupa, and a full day in Ayodhya.',
    highlights: ['Sunrise boat ride from Assi Ghat', 'Evening Ganga aarti at Dashashwamedh Ghat', 'Kashi Vishwanath Corridor darshan', 'Sarnath Archaeological Museum & Dhamek Stupa', 'Ram Janmabhoomi & Sarayu Ghat in Ayodhya'],
    itinerary: [
      { title: 'Depart Indore by group train', description: 'Meet your trip coordinator at Indore Junction and board the evening overnight train to Varanasi.', meals: '', stay: 'Overnight train (3AC)' },
      { title: 'Varanasi arrival & evening aarti', description: 'Check in near the ghats, walk old Banaras lanes for kachori-jalebi, and witness the evening Ganga aarti.', meals: 'Dinner', stay: 'Heritage boutique hotel, Varanasi' },
      { title: 'Sunrise boat ride & Sarnath', description: 'Dawn boat ride across the ghats, Kashi Vishwanath temple visit, and afternoon excursion to Sarnath.', meals: 'Breakfast, Dinner', stay: 'Heritage boutique hotel, Varanasi' },
      { title: 'Ayodhya day excursion & return', description: 'Early drive to Ayodhya for temple darshan, Hanuman Garhi and Sarayu evening lamps, then board return train.', meals: 'Breakfast', stay: 'Overnight train (3AC)' },
      { title: 'Arrive back in Indore', description: 'Morning arrival at Indore Junction.', meals: '', stay: '' },
    ],
    accommodation: '2 nights in a clean centrally located boutique hotel near Assi Ghat, twin sharing.',
    transport: 'Indore–Varanasi–Indore 3AC group train tickets plus AC tempo traveller for Sarnath & Ayodhya.',
    meals: '2 breakfasts and 2 dinners (pure vegetarian)',
    inclusions: ['Round-trip 3AC group rail tickets from Indore', '2 nights hotel stay', '2 breakfasts and 2 dinners', 'Sunrise Ganga boat ride', 'AC coach for Sarnath & Ayodhya', 'Local heritage host'],
    exclusions: ['Meals during train transit', 'Special temple VIP passes', 'Lunches and personal offerings', 'Tips and shopping'],
    pickupInfo: 'Assemble at Indore Junction Platform 1 Main Concourse at 5:30 PM on Day 1.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[13, 12499, 20], [29, 12499, 20], [51, 13299, 18]],
  },
  {
    op: 'desert', title: 'Ranthambore Tiger Safari Weekend', destination: 'Ranthambore', region: 'Rajasthan', startLocation: 'Jaipur',
    categories: ['wildlife', 'weekend', 'adventure'], activities: ['Two jungle safaris', 'Ranthambore Fort walk', 'Wildlife spotting', 'Campfire dinner'],
    durationDays: 3, durationNights: 2, basePrice: 8999, groupSize: '8–16 travellers',
    coordinates: { lat: 26.0173, lng: 76.5026 }, pickupCoordinates: { lat: 26.9124, lng: 75.7873 },
    coverImage: '', images: [],
    summary: 'Two scheduled tiger-reserve safaris, UNESCO Ranthambore Fort and forest lodge evenings from Jaipur.',
    overview: 'A focused weekend wildlife getaway from Jaipur to Sawai Madhopur. Includes two shared canter safaris into core Ranthambore zones, a guided climb to Ranthambore Fort, and relaxed lodge meals.',
    highlights: ['Morning and afternoon Ranthambore core-zone safaris', 'UNESCO Ranthambore Hill Fort & Trinetra Ganesh temple', 'Naturalist briefing on tiger territories', 'Bonfire dinner at jungle lodge'],
    itinerary: [
      { title: 'Jaipur to Ranthambore & afternoon safari', description: 'Morning pickup from Jaipur, check in to the jungle lodge, lunch, and head out for the afternoon core-zone safari.', meals: 'Lunch, Dinner', stay: 'Jungle lodge near Sawai Madhopur' },
      { title: 'Morning safari & Ranthambore Fort', description: 'Dawn wildlife drive, post-breakfast rest, and afternoon walk up to Ranthambore Fort overlooking Padam Talao.', meals: 'Breakfast, Lunch, Dinner', stay: 'Jungle lodge near Sawai Madhopur' },
      { title: 'Birding walk & return to Jaipur', description: 'Early nature trail around the buffer lake, breakfast, and drive back to Jaipur by 2:00 PM.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '2 nights in AC cottages at a wildlife lodge near Sawai Madhopur, twin sharing.',
    transport: 'Private AC tempo traveller Jaipur–Ranthambore–Jaipur plus forest-department safari vehicles.',
    meals: '2 breakfasts, 2 lunches, 2 dinners',
    inclusions: ['AC transport from Jaipur and back', '2 nights lodge stay', 'All 6 meals at the lodge', '2 shared canter safari permits & naturalist guide', 'Ranthambore Fort visit'],
    exclusions: ['Travel to Jaipur', 'Camera fees charged by forest department', 'Gypsy upgrade difference', 'Personal expenses'],
    pickupInfo: 'Pickup from Sindhi Camp & Jaipur Railway Station at 6:30 AM on Day 1.',
    cancellationPolicy: 'Free cancellation up to 15 days before departure. Safari permit charges are non-refundable once issued; remaining amount follows standard refund rules.',
    termsAndConditions: STD_TERMS,
    departures: [[8, 8999, 16], [22, 8999, 16], [43, 9499, 14]],
  },
  {
    op: 'northeast', title: 'Kaziranga Wildlife & Brahmaputra Trail', destination: 'Kaziranga', region: 'Assam', startLocation: 'Kolkata',
    categories: ['wildlife', 'adventure', 'family'], activities: ['Jeep safari in Kohora & Bagori', 'Elephant grass birding', 'Tea estate tasting', 'Orchid park visit'],
    durationDays: 5, durationNights: 4, basePrice: 17499, groupSize: '8–14 travellers',
    coordinates: { lat: 26.5775, lng: 93.1711 }, pickupCoordinates: { lat: 22.5726, lng: 88.3639 },
    coverImage: '', images: [],
    summary: 'Two jeep safaris across Kaziranga’s rhino wetlands, Assamese tea gardens and Brahmaputra views.',
    overview: 'Departing from Kolkata via coordinated overnight rail/flight hub transfer, spend four days exploring Kaziranga National Park’s Central and Western ranges, home to greater one-horned rhinoceroses, wild water buffalo and swamp deer.',
    highlights: ['Central Kohora & Western Bagori jeep safaris', 'Kaziranga National Orchid & Biodiversity Park', 'Assam heritage tea garden walk & tasting', 'Bihu folk cultural evening'],
    itinerary: [
      { title: 'Kolkata departure toward Assam', description: 'Group meet-up at Howrah / Kolkata airport for coordinated transit toward Upper Assam.', meals: '', stay: 'Overnight train (3AC)' },
      { title: 'Arrive at Kaziranga & tea estate walk', description: 'Transfer to eco-lodge in Kohora, lunch, and afternoon walk through an Assam tea garden.', meals: 'Dinner', stay: 'Eco-lodge in Kohora, Kaziranga' },
      { title: 'Western & Central range jeep safaris', description: 'Dawn safari in Bagori wetlands and afternoon safari in Kohora grassland range, plus Orchid Park.', meals: 'Breakfast, Dinner', stay: 'Eco-lodge in Kohora, Kaziranga' },
      { title: 'Morning wildlife trail & return', description: 'Morning birding walk and Assamese lunch before boarding the evening return connection.', meals: 'Breakfast, Lunch', stay: 'Overnight train (3AC)' },
      { title: 'Arrive in Kolkata', description: 'Morning return to Kolkata.', meals: '', stay: '' },
    ],
    accommodation: '2 nights at an eco-lodge in Kohora, Kaziranga on twin sharing.',
    transport: 'Coordinated Kolkata–Guwahati/Furkating rail transit plus private SUVs in Assam and 4x4 safari jeeps.',
    meals: '2 breakfasts, 1 lunch, 2 dinners',
    inclusions: ['Coordinated rail transfers from Kolkata', '2 nights eco-lodge stay', '2 4x4 jeep safaris with forest permits', 'Orchid Park entry', 'Trip leader and local naturalist'],
    exclusions: ['Camera fees inside Kaziranga', 'Meals in transit', 'Personal expenses and tips'],
    pickupInfo: 'Meet the group at Howrah Junction Old Complex Enquiry Counter at 3:00 PM on Day 1.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[18, 17499, 14], [46, 17999, 14]],
  },
  {
    op: 'northeast', title: 'Sundarbans Mangrove & Wildlife Cruise', destination: 'Sundarbans', region: 'West Bengal', startLocation: 'Kolkata',
    categories: ['wildlife', 'weekend', 'cultural'], activities: ['Mangrove boat safari', 'Watchtower wildlife spotting', 'Village walk', 'Folk theatre'],
    durationDays: 3, durationNights: 2, basePrice: 6999, groupSize: '12–20 travellers',
    coordinates: { lat: 21.9497, lng: 89.1833 }, pickupCoordinates: { lat: 22.5726, lng: 88.3639 },
    coverImage: '', images: [],
    summary: 'Slow riverboat cruise through Sundarbans tidal creeks, Sajnekhali watchtower and village stays.',
    overview: 'Leave Kolkata early Friday morning for Godkhali and board our private wooden riverboat into the Sundarbans mangrove delta. Cruise silent creeks past Sajnekhali, Sudhanyakhali and Dobanki canopy walks.',
    highlights: ['Full-day mangrove creek boat safari', 'Dobanki canopy walk and Sajnekhali museum', 'Spotting estuarine crocodiles, kingfishers and spotted deer', 'Evening Bonbibi folk performance'],
    itinerary: [
      { title: 'Kolkata to Sundarbans', description: 'Morning drive to Godkhali jetty, board the riverboat to Gosaba Hamilton Bungalow and check in.', meals: 'Lunch, Dinner', stay: 'Eco-resort, Pakhiralay' },
      { title: 'Creek safari & watchtowers', description: 'Full-day boat cruise visiting Sajnekhali, Sudhanyakhali and Dobanki canopy walk with onboard Bengali meals.', meals: 'Breakfast, Lunch, Dinner', stay: 'Eco-resort, Pakhiralay' },
      { title: 'Village walk & return to Kolkata', description: 'Morning village walk, honey-collectors interaction, and drive back to Kolkata by 6:00 PM.', meals: 'Breakfast, Lunch', stay: '' },
    ],
    accommodation: '2 nights in AC cottage rooms at a riverside eco-resort on twin sharing.',
    transport: 'AC coach Kolkata–Godkhali–Kolkata and private licensed tourist riverboat.',
    meals: '2 breakfasts, 3 lunches, 2 dinners (fresh local Bengali dishes)',
    inclusions: ['AC transport from Kolkata', '2 nights resort stay', 'All 7 freshly cooked meals', 'Forest entry permits & guide', 'Private boat cruise & folk evening'],
    exclusions: ['Camera fees at watchtowers', 'Bottled mineral water', 'Personal expenses'],
    pickupInfo: 'Pickup at Esplanade & Science City Bus Stop, Kolkata at 6:30 AM.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[9, 6999, 20], [23, 6999, 20], [39, 7499, 20]],
  },
  {
    op: 'southern', title: 'Munnar Tea Hills & Mist Retreat', destination: 'Munnar', region: 'Kerala', startLocation: 'Kochi',
    categories: ['mountains', 'weekend', 'family'], activities: ['Tea plantation walk', 'Eravikulam National Park', 'Top Station sunrise', 'Waterfall stops'],
    durationDays: 3, durationNights: 2, basePrice: 7499, groupSize: '10–18 travellers',
    coordinates: { lat: 10.0889, lng: 77.0595 }, pickupCoordinates: { lat: 9.9312, lng: 76.2673 },
    coverImage: '', images: [],
    summary: 'Winding tea-estate roads from Kochi, Nilgiri tahr trails in Eravikulam and misty Kolukkumalai mornings.',
    overview: 'A refreshing Western Ghats hill weekend starting from Kochi. Stop at Cheeyappara and Valara waterfalls on the ascent, walk emerald tea slopes, and watch sunrise over the Tamil Nadu plains from Top Station.',
    highlights: ['Cheeyappara & Attukad waterfalls', 'Eravikulam National Park ridge walk', 'Tata Tea Museum tasting', 'Mattupetty Dam & Top Station viewpoint'],
    itinerary: [
      { title: 'Kochi to Munnar ascent', description: 'Depart Kochi at 7:00 AM, pause at spice gardens and waterfalls, and watch sunset from Pothamedu viewpoint.', meals: 'Dinner', stay: 'Tea-estate resort, Munnar' },
      { title: 'Eravikulam, Tea Museum & Top Station', description: 'Morning visit to Eravikulam National Park, Mattupetty Dam, Echo Point and Top Station ridge.', meals: 'Breakfast, Dinner', stay: 'Tea-estate resort, Munnar' },
      { title: 'Morning estate walk & return to Kochi', description: 'Guided tea-estate trail after breakfast, then drive back to Kochi by 5:30 PM.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '2 nights in hillside resort rooms overlooking tea gardens, twin sharing.',
    transport: 'Private AC tempo traveller Kochi–Munnar–Kochi.',
    meals: '2 breakfasts and 2 dinners',
    inclusions: ['Kochi pickup and drop', '2 nights hillside stay', '2 breakfasts and 2 dinners', 'Eravikulam & Tea Museum entry fees', 'Trip captain'],
    exclusions: ['Travel to and from Kochi', 'Lunches and café stops', 'Jeep ride to Kolukkumalai (optional)', 'Personal expenses'],
    pickupInfo: 'Pickup at Ernakulam South Junction & Vyttila Hub, Kochi at 7:00 AM.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[7, 7499, 18], [21, 7499, 18], [35, 7999, 16]],
  },
  {
    op: 'southern', title: 'Coorg Coffee Estates & Mysuru Heritage', destination: 'Coorg & Mysuru', region: 'Karnataka', startLocation: 'Bengaluru',
    categories: ['weekend', 'cultural', 'family'], activities: ['Coffee estate tour', 'Abbey Falls walk', 'Namdroling monastery', 'Mysore Palace'],
    durationDays: 3, durationNights: 2, basePrice: 6799, groupSize: '12–22 travellers',
    coordinates: { lat: 12.3375, lng: 75.8069 }, pickupCoordinates: { lat: 12.9716, lng: 77.5946 },
    routeStops: [
      { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
      { name: 'Bylakuppe', lat: 12.4347, lng: 75.9682 },
      { name: 'Madikeri (Coorg)', lat: 12.4244, lng: 75.7382 },
      { name: 'Mysuru', lat: 12.2958, lng: 76.6394 },
    ],
    coverImage: '', images: [],
    summary: 'Coffee plantation walks in Kodagu, Bylakuppe golden monastery and Mysore Palace illumination.',
    overview: 'Leave Bengaluru early Friday for Kodagu’s cool coffee hills. Explore Bylakuppe Tibetan settlement, Abbey Falls, Raja’s Seat sunset and a stop at Mysore Palace on the drive home.',
    highlights: ['Working Arabica coffee plantation walk', 'Namdroling Monastery in Bylakuppe', 'Abbey Falls & Mandalpatti ridge', 'Mysore Palace & Devaraja Market'],
    itinerary: [
      { title: 'Bengaluru to Coorg via Bylakuppe', description: 'Morning departure from Bengaluru with breakfast stop, visit Golden Temple in Bylakuppe and check into estate stay.', meals: 'Dinner', stay: 'Coffee-estate homestay, Madikeri' },
      { title: 'Mandalpatti, Abbey Falls & Raja’s Seat', description: 'Morning jeep trail to Mandalpatti viewpoint, Abbey Falls, and evening sunset at Raja’s Seat.', meals: 'Breakfast, Dinner', stay: 'Coffee-estate homestay, Madikeri' },
      { title: 'Mysuru heritage & return to Bengaluru', description: 'Drive to Mysuru for Mysore Palace and Devaraja flower market before evening arrival in Bengaluru.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '2 nights at a Coorg coffee-estate homestay on twin/triple sharing.',
    transport: 'Bengaluru–Coorg–Mysuru–Bengaluru by AC pushback mini-coach.',
    meals: '2 breakfasts and 2 dinners (Kodava & South Indian meals)',
    inclusions: ['AC mini-coach from Bengaluru', '2 nights estate stay', '2 breakfasts and 2 dinners', 'Coffee estate tour & Mandalpatti jeep', 'Mysore Palace entry ticket', 'Trip captain'],
    exclusions: ['Lunches on the highway', 'Camera fees', 'Personal expenses'],
    pickupInfo: 'Pickup at Indiranagar 100ft Road & Majestic, Bengaluru at 6:00 AM.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[6, 6799, 22], [13, 6799, 22], [27, 7199, 20]],
  },
  {
    op: 'southern', title: 'Hampi Boulders & Heritage Cycling Trail', destination: 'Hampi', region: 'Karnataka', startLocation: 'Bengaluru',
    categories: ['cultural', 'adventure', 'trek'], activities: ['Ruins cycling tour', 'Tungabhadra coracle ride', 'Matanga Hill sunrise', 'Boulder scrambling'],
    durationDays: 4, durationNights: 3, basePrice: 8299, groupSize: '10–18 travellers',
    coordinates: { lat: 15.3350, lng: 76.4600 }, pickupCoordinates: { lat: 12.9716, lng: 77.5946 },
    coverImage: '', images: [],
    summary: 'Overnight train or coach from Bengaluru to Vijayanagara stone chariots, sunrise boulders and coracle rides.',
    overview: 'Discover Hampi’s granite boulder landscapes and 14th-century Vijayanagara architecture with local heritage storytellers. Cycle between royal enclosures, climb Matanga Hill at dawn, and cross the Tungabhadra in a traditional coracle.',
    highlights: ['Vittala Temple & Stone Chariot', 'Matanga Hill sunrise hike', 'Cycling trail across Royal Enclosure & Lotus Mahal', 'Coracle ride on Tungabhadra river', 'Hippie Lane café sunset'],
    itinerary: [
      { title: 'Overnight departure from Bengaluru', description: 'Board the overnight AC sleeper coach from Bengaluru at 9:30 PM.', meals: '', stay: 'Overnight AC sleeper coach' },
      { title: 'Virupaksha, Hemakuta & sunset', description: 'Reach Hospet/Hampi by morning, visit Virupaksha Temple and Hemakuta boulders for sunset.', meals: 'Breakfast, Dinner', stay: 'Boutique guesthouse, Hampi' },
      { title: 'Matanga sunrise & cycling tour', description: 'Climb Matanga Hill at sunrise, cycle through Vittala Temple and Royal Enclosure, and take a coracle ride.', meals: 'Breakfast, Dinner', stay: 'Boutique guesthouse, Hampi' },
      { title: 'Sanapur lake & overnight return', description: 'Visit Anjanadri Hill and Sanapur reservoir before boarding the night coach back to Bengaluru.', meals: 'Breakfast', stay: 'Overnight AC sleeper coach' },
    ],
    accommodation: '2 nights in clean AC guesthouse rooms near Hampi Bazaar on twin sharing.',
    transport: 'Bengaluru–Hampi–Bengaluru overnight AC sleeper coach plus rented bicycles and local autos.',
    meals: '3 breakfasts and 2 dinners',
    inclusions: ['Round-trip AC sleeper coach from Bengaluru', '2 nights stay', '3 breakfasts and 2 dinners', 'Bicycle rental & heritage guide', 'ASI monument tickets & coracle ride', 'Trip captain'],
    exclusions: ['Lunches and café stops', 'Cliff jumping or water activities', 'Personal expenses'],
    pickupInfo: 'Pickup at Anand Rao Circle & Yeshwanthpur, Bengaluru at 9:00 PM.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[15, 8299, 18], [33, 8499, 18], [55, 8799, 16]],
  },
  {
    op: 'altitude', title: 'Kedarkantha Winter Summit Trek', destination: 'Kedarkantha & Sankri', region: 'Uttarakhand', startLocation: 'Dehradun',
    categories: ['trek', 'mountains', 'adventure'], activities: ['Alpine summit hike', 'Snow camping', 'Forest ridge trail', 'Stargazing'],
    durationDays: 6, durationNights: 5, basePrice: 10499, groupSize: '10–18 travellers',
    coordinates: { lat: 31.0219, lng: 78.1714 }, pickupCoordinates: { lat: 30.3165, lng: 78.0322 },
    coverImage: '', images: [],
    summary: 'Classic Garhwal summit trek to 12,500 ft via Juda Ka Talab pine forests and alpine ridges from Dehradun.',
    overview: 'One of India’s finest beginner-friendly Himalayan summit treks. Ascend from Sankri base village through oak and pine woods past frozen Juda Ka Talab up to Kedarkantha peak for panoramic 360-degree views of Swargarohini and Bandarpoonch.',
    highlights: ['Juda Ka Talab alpine forest lake', 'Kedarkantha summit sunrise at 12,500 ft', '360-degree views of Garhwal peaks', 'Certified NIM/HMI trek leader and alpine tents'],
    itinerary: [
      { title: 'Dehradun to Sankri village', description: 'Morning drive from Dehradun through Mussoorie, Naugaon and Mori to Sankri base village.', meals: 'Dinner', stay: 'Wooden homestay, Sankri' },
      { title: 'Trek Sankri to Juda Ka Talab', description: 'Gradual 4 km climb through pine trails and maple meadows to Juda Ka Talab campsite.', meals: 'Breakfast, Lunch, Dinner', stay: 'Alpine tents (twin sharing)' },
      { title: 'Trek Juda Ka Talab to Base Camp', description: 'Short scenic trek up to Kedarkantha Base Camp overlooking snow-lined ridges.', meals: 'Breakfast, Lunch, Dinner', stay: 'Alpine tents (twin sharing)' },
      { title: 'Summit day & descend to Hargaon', description: '3:00 AM alpine push to Kedarkantha summit for sunrise, then descend to Hargaon camp.', meals: 'Breakfast, Lunch, Dinner', stay: 'Alpine tents (twin sharing)' },
      { title: 'Descend to Sankri', description: 'Easy morning descent back to Sankri village for hot showers and celebratory dinner.', meals: 'Breakfast, Lunch, Dinner', stay: 'Wooden homestay, Sankri' },
      { title: 'Sankri to Dehradun', description: 'Morning drive back to Dehradun railway station, arriving by 6:30 PM.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '2 nights in Sankri village homestay and 3 nights in high-altitude 4-person dome tents (2 per tent).',
    transport: 'Dehradun–Sankri–Dehradun by shared Bolero / Tempo Traveller.',
    meals: 'All nutritious vegetarian trek meals from Day 1 dinner to Day 6 breakfast',
    inclusions: ['Dehradun–Sankri–Dehradun transfers', '5 nights homestay & dome tent stay', 'All trek meals & evening soup', 'Forest & Govind Wildlife Sanctuary permits', 'Microspikes, gaiters & medical kit', 'Certified trek leader'],
    exclusions: ['Travel to and from Dehradun', 'Backpack offloading charges', 'Personal trekking gear rentals', 'Travel insurance'],
    pickupInfo: 'Meet at Dehradun Railway Station Main Exit at 6:30 AM on Day 1.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[14, 10499, 18], [28, 10999, 18], [49, 11499, 16]],
  },
  {
    op: 'northeast', title: 'Darjeeling & Gangtok Himalayan Loop', destination: 'Darjeeling & Gangtok', region: 'Sikkim & West Bengal', startLocation: 'Kolkata',
    categories: ['mountains', 'cultural', 'family'], activities: ['Tiger Hill sunrise', 'Toy train ride', 'Tsomgo glacial lake', 'Monastery visits'],
    durationDays: 6, durationNights: 5, basePrice: 18999, groupSize: '10–16 travellers',
    coordinates: { lat: 27.0410, lng: 88.2663 }, pickupCoordinates: { lat: 22.5726, lng: 88.3639 },
    routeStops: [
      { name: 'Kolkata', lat: 22.5726, lng: 88.3639 },
      { name: 'Darjeeling', lat: 27.0410, lng: 88.2663 },
      { name: 'Gangtok', lat: 27.3314, lng: 88.6138 },
      { name: 'Tsomgo Lake', lat: 27.3746, lng: 88.7634 },
    ],
    coverImage: '', images: [],
    summary: 'Kangchenjunga sunrises at Tiger Hill, Darjeeling tea estates, Gangtok MG Marg and Tsomgo glacial lake.',
    overview: 'A relaxed Eastern Himalayan circuit connecting Kolkata with Darjeeling and Gangtok. Ride the heritage Toy Train loop, sip first-flush tea in lush hillsides, and drive up to high-altitude Tsomgo Lake.',
    highlights: ['Tiger Hill sunrise over Kangchenjunga', 'Batasia Loop & Ghoom Monastery', 'Happy Valley tea estate tasting', 'Tsomgo Lake & Baba Mandir excursion', 'Rumtek Monastery & MG Marg walk'],
    itinerary: [
      { title: 'Kolkata to NJP / Bagdogra & Darjeeling', description: 'Meet the group at Bagdogra/NJP after morning arrival from Kolkata and ascend to Darjeeling.', meals: 'Dinner', stay: 'Heritage hill hotel, Darjeeling' },
      { title: 'Tiger Hill, Toy Train & Tea Estate', description: 'Dawn view at Tiger Hill, Batasia Loop, heritage Toy Train joyride, and Happy Valley tea walk.', meals: 'Breakfast, Dinner', stay: 'Heritage hill hotel, Darjeeling' },
      { title: 'Darjeeling to Gangtok', description: 'Drive along the Teesta river gorge into Sikkim’s capital, evening walk on MG Marg.', meals: 'Breakfast, Dinner', stay: 'Hotel in Gangtok' },
      { title: 'Tsomgo Lake & Baba Mandir', description: 'High-altitude excursion to glacial Tsomgo Lake and Baba Harbhajan Singh Mandir.', meals: 'Breakfast, Dinner', stay: 'Hotel in Gangtok' },
      { title: 'Rumtek Monastery & viewpoints', description: 'Visit Rumtek Monastery, Namgyal Institute of Tibetology and Tashi View Point.', meals: 'Breakfast, Dinner', stay: 'Hotel in Gangtok' },
      { title: 'Gangtok to Bagdogra / NJP', description: 'Morning drop at NJP station or Bagdogra airport for onward return to Kolkata.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '5 nights in warm 3-star hill hotels in Darjeeling and Gangtok on twin sharing.',
    transport: 'Private Innova / Xylo mountain vehicles from NJP/Bagdogra and throughout Sikkim & Darjeeling.',
    meals: '5 breakfasts and 5 dinners',
    inclusions: ['NJP/Bagdogra pickup and drop', '5 nights hotel stay', '5 breakfasts and 5 dinners', 'Protected Area Permits for Tsomgo Lake', 'Toy Train joyride ticket', 'Trip captain'],
    exclusions: ['Flights or train tickets between Kolkata and Bagdogra/NJP', 'Lunches', 'Nathula Pass optional permit', 'Personal expenses'],
    pickupInfo: 'Meet at Bagdogra Airport (IXB) Arrivals / NJP Railway Station at 11:30 AM on Day 1.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[21, 18999, 16], [44, 19499, 16]],
  },
  {
    op: 'island', title: 'Andaman Islands: Havelock & Neil', destination: 'Andaman Islands', region: 'Andaman & Nicobar', startLocation: 'Mumbai',
    categories: ['beach', 'adventure', 'family'], activities: ['Snorkelling at Elephant Beach', 'Radhanagar sunset', 'Kayaking', 'Cellular Jail light show'],
    durationDays: 6, durationNights: 5, basePrice: 28999, groupSize: '10–18 travellers',
    coordinates: { lat: 11.9761, lng: 92.9876 }, pickupCoordinates: { lat: 19.0760, lng: 72.8777 },
    coverImage: '', images: [],
    summary: 'Coral reefs at Elephant Beach, Radhanagar sands, natural rock bridges on Neil and Port Blair heritage.',
    overview: 'An island-hopping group escape from Port Blair across Havelock (Swaraj Dweep) and Neil (Shaheed Dweep), coordinated for Mumbai travellers. Includes high-speed private ferries, coral snorkelling and calm sunset beaches.',
    highlights: ['Radhanagar Beach sunset on Havelock', 'Guided reef snorkelling at Elephant Beach', 'Natural Coral Bridge walk on Neil Island', 'Cellular Jail & Ross Island historical tour'],
    itinerary: [
      { title: 'Arrive Port Blair & Cellular Jail', description: 'Meet your trip leader at Port Blair airport, visit Corbyn’s Cove and Cellular Jail sound & light show.', meals: 'Dinner', stay: '3-star hotel, Port Blair' },
      { title: 'Ferry to Havelock & Radhanagar Beach', description: 'Board high-speed Makruzz ferry to Havelock and spend the evening at Radhanagar Beach.', meals: 'Breakfast, Dinner', stay: 'Beach resort, Havelock' },
      { title: 'Elephant Beach snorkelling', description: 'Speedboat to Elephant Beach for a complimentary guided coral snorkelling session and beach time.', meals: 'Breakfast, Dinner', stay: 'Beach resort, Havelock' },
      { title: 'Havelock to Neil Island', description: 'Morning ferry to Neil Island. Explore Natural Rock Bridge and Laxmanpur sunset point.', meals: 'Breakfast, Dinner', stay: 'Island resort, Neil Island' },
      { title: 'Bharatpur beach & return to Port Blair', description: 'Morning free at Bharatpur lagoon, afternoon ferry back to Port Blair and Chidiya Tapu sunset.', meals: 'Breakfast, Dinner', stay: '3-star hotel, Port Blair' },
      { title: 'Departure', description: 'Morning drop at Veer Savarkar International Airport, Port Blair.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '5 nights in clean beachside resorts and hotels across Port Blair, Havelock and Neil on twin sharing.',
    transport: 'Private AC vehicles on all islands plus high-speed private catamarans between islands.',
    meals: '5 breakfasts and 5 dinners',
    inclusions: ['Port Blair airport transfers', '5 nights resort/hotel stay', '5 breakfasts and 5 dinners', 'Makruzz/Nautika ferry tickets', '1 guided snorkelling session at Elephant Beach', 'Trip captain'],
    exclusions: ['Flights from Mumbai to Port Blair', 'Scuba diving or sea-walk upgrades', 'Lunches', 'Personal expenses'],
    pickupInfo: 'Meet your trip leader at Port Blair Airport (IXZ) arrivals by 1:00 PM (Mumbai morning connecting group flight recommended).',
    cancellationPolicy: 'Free cancellation up to 30 days before departure. 50% refund between 29 and 15 days. No refund within 14 days.',
    termsAndConditions: STD_TERMS,
    departures: [[17, 28999, 16], [41, 29999, 16], [69, 30999, 14]],
  },
  {
    op: 'southern', title: 'Varkala Cliffs & Backwater Kayaking', destination: 'Varkala', region: 'Kerala', startLocation: 'Bengaluru',
    categories: ['beach', 'weekend', 'adventure'], activities: ['Cliff walk & surfing', 'Mangrove kayaking', 'Kappil backwaters', 'Jatayu Earth Center'],
    durationDays: 3, durationNights: 2, basePrice: 7299, groupSize: '12–20 travellers',
    coordinates: { lat: 8.7379, lng: 76.7163 }, pickupCoordinates: { lat: 12.9716, lng: 77.5946 },
    coverImage: '', images: [],
    summary: 'Red laterite cliff cafés, sunrise mangrove kayaking in Kappil and Arabian Sea waves from Bengaluru.',
    overview: 'A vibrant coastal weekend getaway from Bengaluru to Kerala’s only cliff-top beach town. Paddle through quiet mangrove canals at dawn, try an optional beginner surf session, and unwind on Varkala’s North Cliff.',
    highlights: ['Sunrise mangrove kayaking at Paravur / Kappil', 'Varkala North Cliff promenade & Papanasam beach', 'Jatayu Earth Center cable car visit', 'Munroe Island backwater canoe ride'],
    itinerary: [
      { title: 'Overnight train/coach from Bengaluru', description: 'Board the overnight train or AC sleeper coach from Bengaluru in the evening.', meals: '', stay: 'Overnight transit' },
      { title: 'Varkala Cliff & Jatayu Center', description: 'Morning arrival in Varkala, check into cliff cottages, visit Jatayu sculpture park and watch sunset from North Cliff.', meals: 'Breakfast, Dinner', stay: 'Cliff cottages, Varkala' },
      { title: 'Mangrove kayaking & overnight return', description: 'Early morning guided kayaking in Kappil mangroves, afternoon free for surf/cafés, then evening departure back.', meals: 'Breakfast', stay: 'Overnight transit' },
    ],
    accommodation: '1 night in breezy AC cliffside cottages near North Cliff, twin/triple sharing.',
    transport: 'Bengaluru–Varkala–Bengaluru overnight AC sleeper coach and local tempo traveller.',
    meals: '2 breakfasts and 1 dinner',
    inclusions: ['Round-trip AC sleeper coach from Bengaluru', '1 night cliffside stay', '2 breakfasts and 1 dinner', 'Guided mangrove kayaking session', 'Trip captain'],
    exclusions: ['Surfing lessons', 'Jatayu cable car ticket', 'Lunches and cliff-café orders', 'Personal expenses'],
    pickupInfo: 'Pickup at Silk Board & Madiwala, Bengaluru at 8:00 PM on Day 1.',
    cancellationPolicy: STD_CANCEL,
    termsAndConditions: STD_TERMS,
    departures: [[16, 7299, 20], [30, 7499, 20], [52, 7499, 20]],
  },
  {
    op: 'primary', title: 'Lonavala & Rajmachi Sahyadri Trek', destination: 'Lonavala', region: 'Maharashtra', startLocation: 'Mumbai',
    categories: ['weekend', 'mountains', 'trek'], activities: ['Rajmachi fort trek', 'Firefly & village walk', 'Kataldhar waterfall trail', 'Bonfire night'],
    durationDays: 2, durationNights: 1, basePrice: 3499, groupSize: '12–24 travellers',
    coordinates: { lat: 18.7557, lng: 73.4091 }, pickupCoordinates: { lat: 19.0760, lng: 72.8777 },
    coverImage: '', images: [],
    summary: 'Sahyadri ridge trek to Rajmachi’s twin citadels with village homestay dinner and waterfall trails from Mumbai.',
    overview: 'A brisk 2-day Sahyadri mountain escape right from Mumbai. Hike across forest ridges from Tungarli/Kondhane to Udhewadi village, spend the night in rustic village rooms, and climb Shrivardhan & Manaranjan forts at sunrise.',
    highlights: ['Rajmachi twin forts (Shrivardhan & Manaranjan)', 'Udhewadi village hospitality & bonfire', 'Sahyadri valley viewpoints', 'Guided night trail & local trek leader'],
    itinerary: [
      { title: 'Mumbai to Lonavala & Udhewadi trek', description: 'Early morning train/bus from Mumbai to Lonavala, trek 14 km along scenic forest paths to Udhewadi base village.', meals: 'Lunch, Dinner', stay: 'Village homestay, Udhewadi (shared)' },
      { title: 'Fort sunrise & descend to Mumbai', description: 'Sunrise hike up Shrivardhan Fort, rustic breakfast, descend via Kondhane caves and return to Mumbai by evening.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '1 night in clean Udhewadi village homestay rooms/tents on multi-sharing.',
    transport: 'Mumbai–Lonavala local rail/coach and return transfer from Karjat/Lonavala.',
    meals: '1 breakfast, 1 lunch, 1 dinner (authentic rural Maharashtrian fare)',
    inclusions: ['Coordinated Mumbai–Lonavala transfers', '1 night village homestay', '3 freshly prepared meals', 'Certified Sahyadri trek lead & first aid'],
    exclusions: ['Personal snacks & hydration', 'Porter charges', 'Personal expenses'],
    pickupInfo: 'Meet at Dadar East & Vashi Highway Stop, Mumbai at 6:00 AM on Saturday.',
    cancellationPolicy: 'Free cancellation up to 7 days before departure. 50% refund within 7 days. No refund within 48 hours.',
    termsAndConditions: STD_TERMS,
    departures: [[5, 3499, 24], [12, 3499, 24], [19, 3699, 24]],
  },
  {
    op: 'island', title: 'Bhutan: Thimphu, Punakha & Paro', destination: 'Thimphu, Punakha & Paro', region: 'Western Bhutan', country: 'Bhutan', startLocation: 'Kolkata',
    categories: ['international', 'mountains', 'cultural', 'spiritual'], activities: ['Tiger’s Nest hike', 'Punakha Dzong tour', 'Dochula Pass 108 chortens', 'Local archery & farmhouse dinner'],
    durationDays: 6, durationNights: 5, basePrice: 44999, groupSize: '10–16 travellers',
    coordinates: { lat: 27.4728, lng: 89.6390 }, pickupCoordinates: { lat: 22.5726, lng: 88.3639 },
    coverImage: '', images: [],
    summary: 'Tiger’s Nest cliff monastery, Dochula Pass, Punakha suspension bridge and Bhutanese farmhouses.',
    overview: 'Experience the Land of the Thunder Dragon with a small group starting via Paro/Bagdogra connection from Kolkata. Walk through emerald Punakha valleys, visit ancient dzongs, and hike up to iconic Paro Taktsang (Tiger’s Nest).',
    highlights: ['Guided hike to Paro Taktsang (Tiger’s Nest)', 'Dochula Pass panoramic 108 chortens', 'Punakha Dzong & Pho Chhu suspension bridge', 'Buddha Dordenma in Thimphu', 'Traditional Bhutanese hot-stone bath option'],
    itinerary: [
      { title: 'Arrive in Paro & transfer to Thimphu', description: 'Airport meet-and-greet at Paro, riverside drive to Thimphu, evening stroll along Clock Tower Square.', meals: 'Dinner', stay: '3-star boutique hotel, Thimphu' },
      { title: 'Thimphu sights & Buddha Dordenma', description: 'Visit Buddha Dordenma, Memorial Chorten, Folk Heritage Museum and Centenary Farmers Market.', meals: 'Breakfast, Dinner', stay: '3-star boutique hotel, Thimphu' },
      { title: 'Thimphu to Punakha via Dochula Pass', description: 'Cross Dochula Pass (10,170 ft) with Himalayan views, visit Chimi Lhakhang and Punakha Dzong.', meals: 'Breakfast, Dinner', stay: 'Valley resort, Punakha' },
      { title: 'Punakha bridge to Paro', description: 'Cross the Punakha suspension bridge and drive back to Paro Valley; evening farmhouse dinner.', meals: 'Breakfast, Dinner', stay: '3-star hotel, Paro' },
      { title: 'Tiger’s Nest Monastery hike', description: 'Full-day guided hike through pine ridges up to Paro Taktsang monastery.', meals: 'Breakfast, Lunch, Dinner', stay: '3-star hotel, Paro' },
      { title: 'Departure from Paro', description: 'Morning drop at Paro International Airport for your flight back to Kolkata.', meals: 'Breakfast', stay: '' },
    ],
    accommodation: '5 nights in TCB-certified 3-star Bhutanese hotels/resorts in Thimphu, Punakha and Paro on twin sharing.',
    transport: 'Private AC tourist coach inside Bhutan. Flights to and from Paro are not included.',
    meals: '5 breakfasts, 1 lunch, 5 dinners',
    inclusions: ['5 nights TCB-approved hotel stay', 'Listed meals', 'Paro airport pickup and drop', 'Bhutan Sustainable Development Fee (SDF) processing assistance', 'English-speaking local Bhutanese guide + Indian trip leader', 'All sightseeing transfers'],
    exclusions: ['Return flights Kolkata–Paro', 'Bhutan SDF government fee (payable at actuals as per passport)', 'Monument entrance tickets', 'Travel insurance and tips'],
    pickupInfo: 'Meet your trip leader at Paro International Airport (PBH) arrivals (aligned with morning Kolkata flight).',
    cancellationPolicy: 'Free cancellation up to 45 days before departure. 50% refund between 44 and 21 days. No refund within 20 days.',
    termsAndConditions: STD_TERMS,
    departures: [[24, 44999, 16], [53, 46999, 16]],
  },
];

async function clearAll() {
  await Promise.all([
    User, Operator, OperatorVerification, TripPackage, TripDeparture, Booking, PaymentRecord,
    TripAnnouncement, Review, Report, TrustedContact, SharedTrip, NotificationLog, AuditLog, SearchLog,
  ].map((M) => M.deleteMany({})));
}

// Legacy compatibility wrapper for tests that import DEMO_PASSWORD.
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || DEFAULT_DEMO_USER_PASSWORD;

// Enforces password-rotation flag in production when public demo credentials are kept unchanged.
async function rotatePublicDemoPasswords() {
  const cfg = demoConfig();
  if (!cfg.isProd || !cfg.enabled) return [];
  const emails = [cfg.organizer.email, cfg.user.email];
  const users = await User.find({ email: { $in: emails }, isDemo: true }).select('+passwordHash');
  const updates = [];
  for (const u of users) {
    const acc = u.email === cfg.organizer.email ? cfg.organizer : cfg.user;
    if (acc.usingDefault && !u.mustChangePassword) {
      u.mustChangePassword = true;
      updates.push(u.save().then(() => u.email));
    }
  }
  const rotated = await Promise.all(updates);
  if (rotated.length) {
    console.warn(`[seed] Demo accounts (${rotated.join(', ')}) have mustChangePassword enabled for production safety.`);
  }
  return rotated;
}

async function seed({ forceDemoUsers } = {}) {
  const cfg = demoConfig();
  const seedUsers = forceDemoUsers !== undefined ? forceDemoUsers : cfg.enabled;

  let orgUser = null;
  let travUser = null;
  if (seedUsers) {
    orgUser = await User.create({
      name: 'TraveX Demo Organizer',
      email: cfg.organizer.email,
      passwordHash: cfg.organizer.password,
      role: 'operator',
      phone: '+91 98100 00001',
      emailVerified: true,
      emailVerifiedAt: new Date(),
      mustChangePassword: cfg.isProd && cfg.organizer.usingDefault,
      isDemo: true,
    });
    travUser = await User.create({
      name: 'TraveX Demo User',
      email: cfg.user.email,
      passwordHash: cfg.user.password,
      role: 'traveler',
      phone: '+91 90000 00000',
      emailVerified: true,
      emailVerifiedAt: new Date(),
      mustChangePassword: cfg.isProd && cfg.user.usingDefault,
      preferences: { departureCity: 'Indore', maxBudget: 15000, categories: ['mountains', 'adventure'], moods: ['mountains', 'adventure'] },
      isDemo: true,
    });
  }

  const registry = loadPlatformRegistry();
  const createdOps = await Promise.all(
    OPERATORS.map(async (o) => {
      const slug = o.businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const op = await Operator.create({
        owner: o.hasLogin && orgUser ? orgUser._id : null,
        businessName: o.businessName,
        organiserType: 'company',
        slug,
        logoUrl: registry.byEntity.get(`operator:${slug}`)?.url || '',
        description: o.description,
        contactEmail: o.hasLogin ? cfg.organizer.email : o.email,
        contactPhone: o.contactPhone,
        location: o.location,
        instagram: o.instagram,
        website: o.website || '',
        foundedYear: o.foundedYear,
        status: o.status,
        isDemo: true,
      });
      return [o.key, op];
    })
  );
  const ops = Object.fromEntries(createdOps);

  await OperatorVerification.create({
    operator: ops.primary._id,
    registrationType: 'gst',
    registrationNumber: 'DEMO-GSTIN-0000',
    legalName: 'TraveX Demo Organizer (sample)',
    notes: 'Sample submission for verification workflow demonstration.',
  });

  const createdPackages = await Promise.all(
    PACKAGES.map(async (p) => {
      const { op, departures, ...data } = p;
      const slug = slugifyTitle(data.title);
      const mediaFields = resolveDemoMedia(slug, data);
      const pkg = await TripPackage.create({
        ...data,
        ...mediaFields,
        itinerary: data.itinerary.map((d, i) => ({ day: i + 1, ...d })),
        operator: ops[op]._id,
        slug,
        status: 'published',
        approvalStatus: 'approved',
        isDemo: true,
      });
      await Promise.all(
        departures.map(([offset, price, cap]) => {
          const startDate = day(offset);
          return TripDeparture.create({
            package: pkg._id,
            operator: ops[op]._id,
            startDate,
            endDate: day(offset + data.durationDays - 1),
            price,
            totalCapacity: cap,
            seatsAvailable: cap,
            bookingDeadline: day(offset - 2),
            pickupPoint: data.pickupInfo.split('.')[0],
            status: 'open',
          });
        })
      );
      return pkg;
    })
  );

  // A draft from the pending sample provider, for the admin moderation queue.
  await TripPackage.create({
    operator: ops.pending._id,
    title: 'Gokarna Beach Trek Weekend',
    slug: 'gokarna-beach-trek-weekend',
    destination: 'Gokarna',
    region: 'Karnataka',
    startLocation: 'Bengaluru',
    categories: ['weekend', 'beach'],
    durationDays: 3,
    durationNights: 2,
    basePrice: 5499,
    ...resolveDemoMedia('gokarna-beach-trek-weekend', { destination: 'Gokarna', region: 'Karnataka' }),
    summary: 'Five-beach trek, cliffside sunsets and a night by the sea.',
    status: 'draft',
    isDemo: true,
  });

  if (travUser && createdPackages.length >= 2) {
    travUser.savedTrips = [createdPackages[0]._id, createdPackages[1]._id];
    await travUser.save();
    await TrustedContact.create({
      user: travUser._id,
      name: 'Ananya Verma (Demo Contact)',
      email: 'trusted-contact@travex.demo',
      phone: '+91 98260 00001',
      relationship: 'family',
      notes: 'Sample trusted contact for safety trip sharing demonstration.',
      isPrimary: true,
    });
  }
}

// Controlled idempotent migration: removes known obsolete demo/Ghummoo accounts without touching
// real user data, and ensures the two official TraveX demo accounts exist when demo seeding is on.
async function syncDemoAccounts() {
  const cfg = demoConfig();
  const obsoleteFilter = {
    email: { $in: OBSOLETE_DEMO_EMAILS.filter((e) => e !== cfg.organizer.email && e !== cfg.user.email) },
  };
  const obsoleteUsers = await User.find(obsoleteFilter, '_id email').lean();
  if (obsoleteUsers.length) {
    const oldIds = obsoleteUsers.map((u) => u._id);
    await User.deleteMany({ _id: { $in: oldIds } });
  }
  if (!cfg.enabled) return;

  let orgUser = await User.findOne({ email: cfg.organizer.email }).select('+passwordHash');
  if (!orgUser) {
    orgUser = await User.create({
      name: 'TraveX Demo Organizer',
      email: cfg.organizer.email,
      passwordHash: cfg.organizer.password,
      role: 'operator',
      phone: '+91 98100 00001',
      emailVerified: true,
      emailVerifiedAt: new Date(),
      mustChangePassword: cfg.isProd && cfg.organizer.usingDefault,
      isDemo: true,
    });
  } else {
    let dirty = false;
    if (!orgUser.emailVerified) {
      orgUser.emailVerified = true;
      orgUser.emailVerifiedAt = new Date();
      dirty = true;
    }
    if (!cfg.isProd && orgUser.isDemo && !(await orgUser.comparePassword(cfg.organizer.password))) {
      orgUser.passwordHash = cfg.organizer.password;
      dirty = true;
    }
    if (dirty) await orgUser.save();
  }

  // Re-link the primary demo operator profile if it belonged to an obsolete demo organizer.
  await Operator.updateMany(
    { isDemo: true, slug: 'travex-demo-organizer' },
    { $set: { owner: orgUser._id, contactEmail: cfg.organizer.email } }
  );

  let travUser = await User.findOne({ email: cfg.user.email }).select('+passwordHash');
  if (!travUser) {
    travUser = await User.create({
      name: 'TraveX Demo User',
      email: cfg.user.email,
      passwordHash: cfg.user.password,
      role: 'traveler',
      phone: '+91 90000 00000',
      emailVerified: true,
      emailVerifiedAt: new Date(),
      mustChangePassword: cfg.isProd && cfg.user.usingDefault,
      preferences: { departureCity: 'Indore', maxBudget: 15000, categories: ['mountains', 'adventure'], moods: ['mountains', 'adventure'] },
      isDemo: true,
    });
  } else {
    let dirty = false;
    if (!travUser.emailVerified) {
      travUser.emailVerified = true;
      travUser.emailVerifiedAt = new Date();
      dirty = true;
    }
    if (!cfg.isProd && travUser.isDemo && !(await travUser.comparePassword(cfg.user.password))) {
      travUser.passwordHash = cfg.user.password;
      dirty = true;
    }
    if (dirty) await travUser.save();
  }
}

const slugify = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Non-destructive, idempotent catalog expansion: inserts any missing demo operators,
// trip packages, and their departures without wiping existing users, bookings, or edits.
async function seedAdditionalTrips({ log = () => {} } = {}) {
  const cfg = demoConfig();
  const orgUser = await User.findOne({ email: cfg.organizer.email }).select('_id').lean();
  const ops = {};
  const registry = loadPlatformRegistry();
  let operatorsAdded = 0;

  for (const o of OPERATORS) {
    const slug = slugify(o.businessName);
    const assignedLogoUrl = registry.byEntity.get(`operator:${slug}`)?.url || '';
    // eslint-disable-next-line no-await-in-loop -- sequential lookup/insert per demo operator
    let op = await Operator.findOne({ slug });
    if (!op) {
      // eslint-disable-next-line no-await-in-loop -- sequential operator creation
      op = await Operator.create({
        owner: o.hasLogin && orgUser ? orgUser._id : null,
        businessName: o.businessName,
        organiserType: 'company',
        slug,
        logoUrl: assignedLogoUrl,
        description: o.description,
        contactEmail: o.hasLogin ? cfg.organizer.email : o.email,
        contactPhone: o.contactPhone,
        location: o.location,
        instagram: o.instagram,
        website: o.website || '',
        foundedYear: o.foundedYear,
        status: o.status,
        isDemo: true,
      });
      operatorsAdded += 1;
    } else if (assignedLogoUrl && !String(op.logoUrl || '').startsWith('/uploads/') && op.logoUrl !== assignedLogoUrl) {
      // eslint-disable-next-line no-await-in-loop -- backfill missing/updated verified location logo
      await Operator.updateOne({ _id: op._id }, { $set: { logoUrl: assignedLogoUrl } });
      op.logoUrl = assignedLogoUrl;
    }
    ops[o.key] = op;
  }

  let packagesAdded = 0;
  let departuresAdded = 0;

  for (const p of PACKAGES) {
    const { op, departures, ...data } = p;
    const slug = slugify(data.title);
    const mediaFields = resolveDemoMedia(slug, data);
    // eslint-disable-next-line no-await-in-loop -- sequential existence check avoids duplicate slugs
    const existing = await TripPackage.findOne({ slug }, '_id isDemo coverImage').lean();
    if (existing) {
      const patch = {};
      if (data.routeStops || data.coordinates) {
        patch.coordinates = data.coordinates || null;
        patch.pickupCoordinates = data.pickupCoordinates || null;
        patch.routeStops = data.routeStops || [];
      }
      if (existing.isDemo && !String(existing.coverImage || '').startsWith('/uploads/')) {
        patch.coverImage = mediaFields.coverImage;
        patch.images = mediaFields.images;
        patch.media = mediaFields.media;
      }
      if (Object.keys(patch).length) {
        // eslint-disable-next-line no-await-in-loop -- keep existing demo package coordinates and media synchronized
        await TripPackage.updateOne({ _id: existing._id }, { $set: patch });
      }
      continue;
    }

    // eslint-disable-next-line no-await-in-loop -- sequential package creation
    const pkg = await TripPackage.create({
      ...data,
      ...mediaFields,
      itinerary: data.itinerary.map((d, i) => ({ day: i + 1, ...d })),
      operator: ops[op]._id,
      slug,
      status: 'published',
      approvalStatus: 'approved',
      isDemo: true,
    });
    packagesAdded += 1;

    // eslint-disable-next-line no-await-in-loop -- create departures per newly inserted package
    await Promise.all(
      departures.map(([offset, price, cap]) => {
        const startDate = day(offset);
        return TripDeparture.create({
          package: pkg._id,
          operator: ops[op]._id,
          startDate,
          endDate: day(offset + data.durationDays - 1),
          price,
          totalCapacity: cap,
          seatsAvailable: cap,
          bookingDeadline: day(offset - 2),
          pickupPoint: data.pickupInfo.split('.')[0],
          status: 'open',
        });
      })
    );
    departuresAdded += departures.length;
  }

  const gokarnaExisting = await TripPackage.findOne({ slug: 'gokarna-beach-trek-weekend' }, '_id isDemo coverImage').lean();
  if (gokarnaExisting?.isDemo && !String(gokarnaExisting.coverImage || '').startsWith('/uploads/')) {
    const gokarnaMedia = resolveDemoMedia('gokarna-beach-trek-weekend', { destination: 'Gokarna', region: 'Karnataka' });
    await TripPackage.updateOne({ _id: gokarnaExisting._id }, { $set: gokarnaMedia });
  }

  log(`[seed:trips] operators added: ${operatorsAdded}, packages added: ${packagesAdded}, departures added: ${departuresAdded}`);
  return { operatorsAdded, packagesAdded, departuresAdded };
}

async function seedIfEmpty() {
  if (await TripPackage.exists({})) {
    await syncDemoAccounts();
    return false;
  }
  const cfg = demoConfig();
  if (cfg.isProd && !cfg.enabled) {
    console.log('[seed] DEMO_ACCOUNTS_ENABLED is false in production: skipping demo account seeding.');
  }
  console.log('[seed] no trips found: loading TraveX demonstration data');
  await seed({ forceDemoUsers: cfg.enabled });
  console.log('[seed] done');
  return true;
}

module.exports = {
  seed,
  seedIfEmpty,
  seedAdditionalTrips,
  syncDemoAccounts,
  clearAll,
  demoConfig,
  DEMO_PASSWORD,
  DEFAULT_DEMO_ORGANIZER_EMAIL,
  DEFAULT_DEMO_ORGANIZER_PASSWORD,
  DEFAULT_DEMO_USER_EMAIL,
  DEFAULT_DEMO_USER_PASSWORD,
  OBSOLETE_DEMO_EMAILS,
  rotatePublicDemoPasswords,
  getDemoPackageSpecs,
  getDemoOperatorSpecs,
  DEMO_MEDIA_QUERIES,
  // Legacy test helper compatibility
  demoAdminPassword: () => crypto.randomBytes(24).toString('base64url'),
  demoAccountPassword: () => demoConfig(process.env).user.password,
};
