/* Multi-modal route & travel comparison engine (Flight, Train, Bus, Outstation Cab, Self-Drive).
   Uses live OSRM road distance/duration + optional live Amadeus flight offers when configured,
   returning honest availability badges, cost/comfort trade-offs, and official booking links. */
const { fetchLiveFlightOffers, toIataCode } = require('../providers/partnerApis');
const { normalizeLanguage } = require('../../utils/locale');
const { formatDurationLocalized, formatInr, pt } = require('./i18n');
const { buildTravellerProfile } = require('./travellerProfile');

const round50 = (n) => Math.max(100, Math.round(n / 50) * 50);

function buildModeFareDetails(profile, modeKey, adultBaseMin, adultBaseMax, sharedTotal = null) {
  const members = profile?.members || [];
  if (!members.length) return { adultTypicalOneWay: 0, categoryFares: [], memberFares: [] };
  const adultTyp = Math.round((adultBaseMin + adultBaseMax) / 2);

  if (sharedTotal != null) {
    const share = Math.round(sharedTotal / members.length);
    const catMap = new Map();
    const memberFares = members.map((m) => {
      const entry = catMap.get(m.category) || { category: m.category, label: m.category === 'child' ? 'Child' : m.category === 'senior' ? 'Senior' : 'Adult', count: 0, total: 0 };
      entry.count += 1;
      entry.total += share;
      catMap.set(m.category, entry);
      return { index: m.index, age: m.age, category: m.category, label: m.label, fareInr: share };
    });
    const categoryFares = [...catMap.values()].map((c) => ({
      category: c.category,
      label: c.label,
      count: c.count,
      typicalPerPersonInr: Math.round(c.total / c.count),
    }));
    return { adultTypicalOneWay: share, categoryFares, memberFares };
  }

  const weightKey = modeKey === 'flight' ? 'flight' : modeKey === 'train' ? 'train' : 'bus';
  const catMap = new Map();
  const memberFares = members.map((m) => {
    const w = m.weights?.[weightKey] ?? 1;
    const fare = Math.round(adultTyp * w);
    const entry = catMap.get(m.category) || {
      category: m.category,
      label: m.category === 'child' ? 'Child' : m.category === 'senior' ? 'Senior' : 'Adult',
      count: 0,
      total: 0,
    };
    entry.count += 1;
    entry.total += fare;
    catMap.set(m.category, entry);
    return { index: m.index, age: m.age, category: m.category, label: m.label, fareInr: fare };
  });
  const categoryFares = [...catMap.values()].map((c) => ({
    category: c.category,
    label: c.label,
    count: c.count,
    typicalPerPersonInr: Math.round(c.total / c.count),
  }));
  return { adultTypicalOneWay: adultTyp, categoryFares, memberFares };
}

function bookingLinksFor(fromName, toName, dateStr) {
  const qFlight = encodeURIComponent(`Flights from ${fromName} to ${toName}${dateStr ? ` on ${dateStr}` : ''}`);
  const fromSlug = encodeURIComponent(fromName.toLowerCase().replace(/\s+/g, '-'));
  const toSlug = encodeURIComponent(toName.toLowerCase().replace(/\s+/g, '-'));
  return {
    flight: [
      { provider: 'Google Flights', url: `https://www.google.com/travel/flights?q=${qFlight}` },
      { provider: 'Skyscanner', url: `https://www.skyscanner.co.in/transport/flights/?q=${encodeURIComponent(`${fromName} to ${toName}`)}` },
      { provider: 'MakeMyTrip', url: 'https://www.makemytrip.com/flights/' },
      { provider: 'Kayak', url: `https://www.kayak.co.in/flights?q=${encodeURIComponent(`${fromName} to ${toName}`)}` },
      { provider: 'Expedia', url: 'https://www.expedia.co.in/Flights' },
      { provider: 'Trip.com', url: 'https://www.trip.com/flights/' },
    ],
    train: [
      { provider: 'IRCTC', url: 'https://www.irctc.co.in/nget/train-search' },
      { provider: 'ConfirmTkt / Rail', url: `https://www.confirmtkt.com/trains/${fromSlug}-to-${toSlug}` },
    ],
    bus: [
      { provider: 'RedBus', url: `https://www.redbus.in/bus-tickets/${fromSlug}-to-${toSlug}` },
      { provider: 'AbhiBus', url: 'https://www.abhibus.com/' },
    ],
    cab: [
      { provider: 'Savaari / Outstation', url: `https://www.savaari.com/` },
      { provider: 'Uber Intercity', url: 'https://www.uber.com/in/en/ride/intercity/' },
    ],
    self_drive: [
      { provider: 'Zoomcar', url: 'https://www.zoomcar.com/' },
      { provider: 'OpenStreetMap Route', url: 'https://www.openstreetmap.org/directions' },
    ],
  };
}

async function compareRouteModes({
  origin,
  destination,
  route,
  startDate = '',
  travellers = 2,
  travellerAges = undefined,
  travellerProfile = null,
  preference = 'balanced',
  sortBy = 'best',
  filters = {},
  allowLiveApis = true,
  lang = 'en',
}) {
  const code = normalizeLanguage(lang);
  const profile = travellerProfile || buildTravellerProfile({ travellers, travellerAges });
  const nTrav = profile.total;
  const roadKm = Math.max(5, route.distanceKm || 100);
  const straightKm = route.straightLineKm || Math.round(roadKm / 1.25);
  const roadMinutes = route.durationMinutes || Math.round((roadKm / 48) * 60);

  const flightGroupFactor = profile.weights.flightFactorSum;
  const trainGroupFactor = profile.weights.trainFactorSum;
  const busGroupFactor = profile.weights.busFactorSum;
  const ageNote = (profile.counts.hasChildren || profile.counts.hasSeniors)
    ? `Age-weighted (${profile.summaryLabel})`
    : '';

  if (route.samePlace || roadKm < 8) {
    return {
      from: origin.name,
      to: destination.name,
      distanceKm: roadKm,
      travellers: nTrav,
      currency: 'INR',
      sameCity: true,
      recommendations: {},
      modes: [
        {
          mode: 'local',
          label: pt(code, 'comparison.modes.cab'),
          sublabel: pt(code, 'comparison.places.doorstepDrop', { place: destination.name }),
          available: true,
          distanceKm: roadKm,
          durationMinutes: Math.max(15, roadMinutes),
          duration: formatDurationLocalized(Math.max(15, roadMinutes), code),
          minCostPerPerson: 120,
          maxCostPerPerson: 450,
          typicalCostPerPerson: 250,
          groupTotalTypical: 250 * Math.ceil(nTrav / 3),
          stops: 0,
          comfort: pt(code, 'comparison.comfort.cab'),
          pricingType: 'estimate',
          availabilityStatus: pt(code, 'comparison.availability.cab'),
          tradeOff: pt(code, 'comparison.disclaimer.default'),
          bookingLinks: [],
        },
      ],
      disclaimer: pt(code, 'comparison.disclaimer.default'),
    };
  }

  const links = bookingLinksFor(origin.name, destination.name, startDate);
  const flightEligible = straightKm >= 220;
  const liveFlights = (flightEligible && allowLiveApis)
    ? await fetchLiveFlightOffers({
      fromName: origin.name,
      toName: destination.name,
      departureDate: startDate,
      adults: nTrav,
    }).catch(() => ({ available: false }))
    : { available: false };

  // 1. Flight option (Live Amadeus when configured, otherwise distance-calibrated estimate + links)
  let flightMode;
  if (!flightEligible) {
    flightMode = {
      mode: 'flight',
      label: pt(code, 'comparison.modes.flight'),
      sublabel: pt(code, 'comparison.sublabels.flightEstimate'),
      available: false,
      distanceKm: straightKm,
      durationMinutes: null,
      duration: '—',
      minCostPerPerson: null,
      maxCostPerPerson: null,
      typicalCostPerPerson: null,
      groupTotalTypical: null,
      stops: 0,
      comfort: pt(code, 'comparison.comfort.flightEstimate'),
      pricingType: 'unavailable',
      availabilityStatus: '< 220 km',
      tradeOff: pt(code, 'comparison.tradeOff.flightShortest'),
      bookingLinks: links.flight,
    };
  } else if (liveFlights.available && liveFlights.offers?.length) {
    const prices = liveFlights.offers.map((o) => o.totalPriceInr).filter((p) => Number.isFinite(p) && p > 0);
    const first = liveFlights.offers[0];
    const hasVerifiedPrice = liveFlights.inventoryType === 'live_fare' && prices.length > 0;
    const airMins = Number.isFinite(first.durationMinutes) && first.durationMinutes > 0
      ? first.durationMinutes
      : Math.round((straightKm / 560) * 60 + first.stops * 70);
    const mins = airMins + 95;
    const minTotal = hasVerifiedPrice ? Math.min(...prices) : 0;
    const maxTotal = hasVerifiedPrice ? Math.max(...prices) : 0;
    const adultBaseMin = hasVerifiedPrice ? Math.round(minTotal / nTrav) : round50(2450 + straightKm * 4.2);
    const adultBaseMax = hasVerifiedPrice ? Math.round(maxTotal / nTrav) : round50(3850 + straightKm * 7.2);
    const avgFlightRatio = flightGroupFactor / nTrav;
    const perPersonMin = Math.round(adultBaseMin * avgFlightRatio);
    const perPersonMax = Math.round(adultBaseMax * avgFlightRatio);
    const groupTotalFlight = Math.round(((adultBaseMin + adultBaseMax) / 2) * flightGroupFactor);
    const perPersonTyp = Math.round(groupTotalFlight / nTrav);
    const flightDetails = buildModeFareDetails(profile, 'flight', adultBaseMin, adultBaseMax);
    const rawCabin = String(first.cabin || 'economy').toLowerCase();
    const cabinLabel = pt(code, `comparison.cabin.${rawCabin === 'business' || rawCabin === 'premium' ? rawCabin : 'economy'}`);
    flightMode = {
      mode: 'flight',
      label: pt(code, 'comparison.modes.flight'),
      sublabel: pt(code, 'comparison.sublabels.flightLive', {
        carrier: first.carrier,
        num: first.flightNumber ? ` (${first.flightNumber})` : '',
        cabin: cabinLabel,
      }),
      available: true,
      distanceKm: straightKm,
      durationMinutes: mins,
      airDurationMinutes: airMins,
      duration: formatDurationLocalized(mins, code),
      departureInfo: first.departureTime ? `${first.departureAirport} · ${first.departureTime.slice(11, 16)}` : pt(code, 'comparison.places.airportOf', { place: origin.name }),
      arrivalInfo: first.arrivalTime ? `${first.arrivalAirport} · ${first.arrivalTime.slice(11, 16)}` : pt(code, 'comparison.places.airportOf', { place: destination.name }),
      minCostPerPerson: perPersonMin,
      maxCostPerPerson: perPersonMax,
      typicalCostPerPerson: perPersonTyp,
      groupTotalTypical: groupTotalFlight,
      adultTypicalOneWay: flightDetails.adultTypicalOneWay,
      categoryFares: flightDetails.categoryFares,
      memberFares: flightDetails.memberFares,
      ageAdjustedNote: ageNote ? `${ageNote} · Infant/child airfare rules applied` : '',
      stops: first.stops,
      baggage: first.baggage || '',
      cabin: cabinLabel,
      comfort: first.baggage
        ? pt(code, 'comparison.comfort.flightBaggage', { cabin: cabinLabel, baggage: first.baggage })
        : pt(code, 'comparison.comfort.flightStandard'),
      pricingType: hasVerifiedPrice ? 'verified' : 'estimate',
      inventoryType: liveFlights.inventoryType,
      provider: liveFlights.provider,
      availabilityStatus: hasVerifiedPrice
        ? pt(code, 'comparison.availability.flightLive', { provider: liveFlights.provider })
        : pt(code, 'comparison.availability.flightSchedule', { provider: liveFlights.provider }),
      dataStatus: liveFlights.dataStatus,
      fetchedAt: liveFlights.fetchedAt,
      offers: liveFlights.offers.slice(0, 3),
      tradeOff: pt(code, 'comparison.tradeOff.flightHighest'),
      bookingLinks: links.flight,
    };
  } else {
    const needsLastMileTransfer = !toIataCode(destination.name) || ['manali', 'spiti', 'nainital', 'mussoorie', 'ooty', 'coorg', 'darjeeling', 'munnar', 'kasol'].some((k) => destination.name.toLowerCase().includes(k));
    const stops = (straightKm > 1100 && !toIataCode(origin.name)) || needsLastMileTransfer ? 1 : 0;
    const mins = Math.round((straightKm / 560) * 60 + 105 + (needsLastMileTransfer ? 180 : 0));
    const baseMinP = round50(2450 + straightKm * 4.2 + (needsLastMileTransfer ? 800 : 0));
    const baseMaxP = round50(3850 + straightKm * 7.2 + (needsLastMileTransfer ? 1600 : 0));
    const avgFlightRatio = flightGroupFactor / nTrav;
    const minP = Math.round(baseMinP * avgFlightRatio);
    const maxP = Math.round(baseMaxP * avgFlightRatio);
    const groupTotalFlight = Math.round(((baseMinP + baseMaxP) / 2) * flightGroupFactor);
    const typP = Math.round(groupTotalFlight / nTrav);
    const flightDetails = buildModeFareDetails(profile, 'flight', baseMinP, baseMaxP);
    flightMode = {
      mode: 'flight',
      label: pt(code, 'comparison.modes.flight'),
      sublabel: needsLastMileTransfer ? pt(code, 'comparison.sublabels.flightConnector') : pt(code, 'comparison.sublabels.flightEstimate'),
      available: true,
      distanceKm: straightKm,
      durationMinutes: mins,
      duration: formatDurationLocalized(mins, code),
      departureInfo: toIataCode(origin.name)
        ? `${toIataCode(origin.name)}`
        : pt(code, 'comparison.places.airportNear', { place: origin.name }),
      arrivalInfo: needsLastMileTransfer
        ? pt(code, 'comparison.places.airportHubTransfer', { place: destination.name })
        : (toIataCode(destination.name) ? `${toIataCode(destination.name)}` : pt(code, 'comparison.places.airportOf', { place: destination.name })),
      minCostPerPerson: minP,
      maxCostPerPerson: maxP,
      typicalCostPerPerson: typP,
      groupTotalTypical: groupTotalFlight,
      adultTypicalOneWay: flightDetails.adultTypicalOneWay,
      categoryFares: flightDetails.categoryFares,
      memberFares: flightDetails.memberFares,
      ageAdjustedNote: ageNote ? `${ageNote} · Infant/child airfare rules applied` : '',
      stops,
      comfort: pt(code, 'comparison.comfort.flightEstimate'),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'comparison.availability.flightEstimate'),
      tradeOff: needsLastMileTransfer ? pt(code, 'comparison.tradeOff.flightLastMile') : pt(code, 'comparison.tradeOff.flightShortest'),
      bookingLinks: links.flight,
    };
  }

  // 2. Train option (Indian Railways age rules: <5 free, 5–11 50%, 60+ 80% ref concession)
  const railDist = Math.round(straightKm * 1.15);
  const trainMinutes = Math.round(Math.max(90, (railDist / 56) * 60));
  const baseTrainMinP = round50(Math.max(250, railDist * 0.72));
  const baseTrainMaxP = round50(Math.max(550, railDist * 2.2));
  const avgTrainRatio = trainGroupFactor / nTrav;
  const trainMinP = Math.round(baseTrainMinP * avgTrainRatio);
  const trainMaxP = Math.round(baseTrainMaxP * avgTrainRatio);
  const trainGroupTotal = Math.round(((baseTrainMinP + baseTrainMaxP) / 2) * trainGroupFactor);
  const trainTypP = Math.round(trainGroupTotal / nTrav);
  const trainDetails = buildModeFareDetails(profile, 'train', baseTrainMinP, baseTrainMaxP);
  const hasHillLastMile = ['manali', 'kasol', 'spiti', 'leh', 'mussoorie', 'nainital', 'munnar', 'coorg'].some((k) => destination.name.toLowerCase().includes(k));
  const trainMode = {
    mode: 'train',
    label: pt(code, 'comparison.modes.train'),
    sublabel: hasHillLastMile ? pt(code, 'comparison.sublabels.trainConnector') : pt(code, 'comparison.sublabels.trainEstimate'),
    available: true,
    distanceKm: railDist,
    durationMinutes: trainMinutes + (hasHillLastMile ? 210 : 0),
    duration: formatDurationLocalized(trainMinutes + (hasHillLastMile ? 210 : 0), code),
    departureInfo: pt(code, 'comparison.places.junction', { place: origin.name }),
    arrivalInfo: hasHillLastMile
      ? pt(code, 'comparison.places.railheadTransfer', { place: destination.name })
      : pt(code, 'comparison.places.station', { place: destination.name }),
    minCostPerPerson: trainMinP,
    maxCostPerPerson: trainMaxP,
    typicalCostPerPerson: trainTypP,
    groupTotalTypical: trainGroupTotal,
    adultTypicalOneWay: trainDetails.adultTypicalOneWay,
    categoryFares: trainDetails.categoryFares,
    memberFares: trainDetails.memberFares,
    ageAdjustedNote: ageNote ? `${ageNote} · Child (<12) / Senior lower-berth tariff factored` : '',
    stops: hasHillLastMile ? 1 : 0,
    comfort: pt(code, 'comparison.comfort.train'),
    pricingType: 'estimate',
    availabilityStatus: pt(code, 'comparison.availability.train'),
    tradeOff: profile.counts.hasSeniors
      ? `${pt(code, 'comparison.tradeOff.train')} Request lower berths during IRCTC booking.`
      : pt(code, 'comparison.tradeOff.train'),
    bookingLinks: links.train,
  };

  // 3. Bus option (<5 free without seat, 5–11 child concession, 60+ state RTC concession)
  const busMinutes = Math.round(roadMinutes * 1.18);
  const baseBusMinP = round50(Math.max(250, roadKm * 1.35));
  const baseBusMaxP = round50(Math.max(450, roadKm * 2.45));
  const avgBusRatio = busGroupFactor / nTrav;
  const busMinP = Math.round(baseBusMinP * avgBusRatio);
  const busMaxP = Math.round(baseBusMaxP * avgBusRatio);
  const busGroupTotal = Math.round(((baseBusMinP + baseBusMaxP) / 2) * busGroupFactor);
  const busTypP = Math.round(busGroupTotal / nTrav);
  const busDetails = buildModeFareDetails(profile, 'bus', baseBusMinP, baseBusMaxP);
  const busMode = {
    mode: 'bus',
    label: pt(code, 'comparison.modes.bus'),
    sublabel: pt(code, 'comparison.sublabels.busCoach'),
    available: true,
    distanceKm: roadKm,
    durationMinutes: busMinutes,
    duration: formatDurationLocalized(busMinutes, code),
    departureInfo: pt(code, 'comparison.places.busTerminal', { place: origin.name }),
    arrivalInfo: pt(code, 'comparison.places.busStand', { place: destination.name }),
    minCostPerPerson: busMinP,
    maxCostPerPerson: busMaxP,
    typicalCostPerPerson: busTypP,
    groupTotalTypical: busGroupTotal,
    adultTypicalOneWay: busDetails.adultTypicalOneWay,
    categoryFares: busDetails.categoryFares,
    memberFares: busDetails.memberFares,
    ageAdjustedNote: ageNote ? `${ageNote} · Child/Senior RTC concession estimate` : '',
    stops: roadKm > 900 ? 1 : 0,
    comfort: pt(code, 'comparison.comfort.bus'),
    pricingType: 'estimate',
    availabilityStatus: pt(code, 'comparison.availability.bus'),
    tradeOff: (profile.counts.hasSeniors || profile.counts.hasInfants) && roadKm > 550
      ? `Long ${Math.round(busMinutes / 60)}h coach ride may tire seniors/young children; prefer train or flight.`
      : (roadKm > 1100 ? pt(code, 'comparison.tradeOff.busLong') : pt(code, 'comparison.tradeOff.busShort')),
    bookingLinks: links.bus,
  };

  // 4. Outstation Taxi / Private Cab (scales cleanly across travellers, 4 seats per sedan / 6 per SUV)
  const vehiclesNeeded = Math.ceil(nTrav / (nTrav > 4 ? 6 : 4));
  const perKmRate = nTrav > 4 ? 17 : 13;
  const cabMinutes = Math.round(roadMinutes * 1.05);
  const cabTotalEst = round50((roadKm * perKmRate * 1.25 + 600) * vehiclesNeeded);
  const cabPerPerson = Math.round(cabTotalEst / nTrav);
  const cabDetails = buildModeFareDetails(profile, 'cab', cabPerPerson, cabPerPerson, cabTotalEst);
  const cabMode = {
    mode: 'cab',
    label: pt(code, 'comparison.modes.cab'),
    sublabel: pt(code, nTrav > 4 ? 'comparison.sublabels.cabSuv' : 'comparison.sublabels.cabSedan', { count: vehiclesNeeded }),
    available: roadKm <= 2200,
    distanceKm: roadKm,
    durationMinutes: cabMinutes,
    duration: formatDurationLocalized(cabMinutes, code),
    departureInfo: pt(code, 'comparison.places.doorstepPickup', { place: origin.name }),
    arrivalInfo: pt(code, 'comparison.places.doorstepDrop', { place: destination.name }),
    minCostPerPerson: Math.round(cabPerPerson * 0.9),
    maxCostPerPerson: Math.round(cabPerPerson * 1.25),
    typicalCostPerPerson: cabPerPerson,
    groupTotalTypical: cabTotalEst,
    adultTypicalOneWay: cabPerPerson,
    categoryFares: cabDetails.categoryFares,
    memberFares: cabDetails.memberFares,
    stops: 0,
    comfort: pt(code, 'comparison.comfort.cab'),
    pricingType: 'estimate',
    availabilityStatus: pt(code, 'comparison.availability.cab'),
    tradeOff: nTrav >= 3 ? pt(code, 'comparison.tradeOff.cabGroup') : pt(code, 'comparison.tradeOff.cabSolo'),
    bookingLinks: links.cab,
  };

  // 5. Private Car / Self-Drive (fuel + highway tolls split across travellers)
  const fuelCostTotal = round50(((roadKm / 15) * 102) + roadKm * 1.45);
  const selfDriveGroup = fuelCostTotal * Math.ceil(nTrav / 5);
  const selfDrivePerPerson = Math.round(selfDriveGroup / nTrav);
  const selfDriveDetails = buildModeFareDetails(profile, 'self_drive', selfDrivePerPerson, selfDrivePerPerson, selfDriveGroup);
  const selfDriveMode = {
    mode: 'self_drive',
    label: pt(code, 'comparison.modes.self_drive'),
    sublabel: pt(code, 'comparison.sublabels.selfDrive'),
    available: roadKm <= 2500,
    distanceKm: roadKm,
    durationMinutes: roadMinutes,
    duration: formatDurationLocalized(roadMinutes, code),
    departureInfo: origin.name,
    arrivalInfo: destination.name,
    minCostPerPerson: Math.round(selfDrivePerPerson * 0.85),
    maxCostPerPerson: Math.round(selfDrivePerPerson * 1.2),
    typicalCostPerPerson: selfDrivePerPerson,
    groupTotalTypical: selfDriveGroup,
    adultTypicalOneWay: selfDrivePerPerson,
    categoryFares: selfDriveDetails.categoryFares,
    memberFares: selfDriveDetails.memberFares,
    stops: 0,
    comfort: pt(code, 'comparison.comfort.self_drive'),
    pricingType: 'estimate',
    availabilityStatus: pt(code, 'comparison.availability.self_drive'),
    tradeOff: pt(code, 'comparison.tradeOff.self_drive'),
    bookingLinks: links.self_drive,
  };

  let allModes = [flightMode, trainMode, busMode, cabMode, selfDriveMode];

  // Apply user filters
  if (filters.directOnly) {
    allModes = allModes.map((m) => (m.stops > 0 ? { ...m, filteredOut: true } : m));
  }
  if (filters.maxCost && Number(filters.maxCost) > 0) {
    const cap = Number(filters.maxCost);
    allModes = allModes.map((m) => (m.typicalCostPerPerson && m.typicalCostPerPerson > cap ? { ...m, filteredOut: true } : m));
  }
  if (filters.maxHours && Number(filters.maxHours) > 0) {
    const maxMins = Number(filters.maxHours) * 60;
    allModes = allModes.map((m) => (m.durationMinutes && m.durationMinutes > maxMins ? { ...m, filteredOut: true } : m));
  }

  const eligible = allModes.filter((m) => m.available && !m.filteredOut && m.typicalCostPerPerson != null);
  const anyAvailable = allModes.filter((m) => m.available && m.typicalCostPerPerson != null);
  const pool = eligible.length ? eligible : anyAvailable;

  const cheapest = pool.reduce((b, c) => (c.typicalCostPerPerson < b.typicalCostPerPerson ? c : b), pool[0]);
  const fastest = pool.reduce((b, c) => (c.durationMinutes < b.durationMinutes ? c : b), pool[0]);

  // Balanced value score combining normalized price, time, transfers, and user preference
  const maxCost = Math.max(...pool.map((m) => m.typicalCostPerPerson || 1));
  const maxTime = Math.max(...pool.map((m) => m.durationMinutes || 1));
  const bestBalanced = pool.reduce((best, cur) => {
    const costWeight = preference === 'budget' ? 0.65 : preference === 'luxury' ? 0.2 : 0.45;
    const timeWeight = preference === 'luxury' ? 0.55 : 0.35;
    const transferWeight = 0.2;
    const needsGentleComfort = profile.counts.hasSeniors || profile.counts.hasInfants;
    const comfortAdj = needsGentleComfort
      ? (cur.mode === 'bus' && (cur.durationMinutes || 0) > 480 ? 0.16 : (cur.mode === 'train' || cur.mode === 'cab' || cur.mode === 'flight' ? -0.04 : 0))
      : 0;
    const score = (
      (cur.typicalCostPerPerson / maxCost) * costWeight
      + (cur.durationMinutes / maxTime) * timeWeight
      + ((cur.stops > 0 ? 1 : 0) * transferWeight)
      + comfortAdj
    );
    if (!best || score < best._score) return { ...cur, _score: score };
    return best;
  }, null);

  const sorters = {
    cheapest: (a, b) => (a.typicalCostPerPerson ?? 1e9) - (b.typicalCostPerPerson ?? 1e9),
    fastest: (a, b) => (a.durationMinutes ?? 1e9) - (b.durationMinutes ?? 1e9),
    shortest: (a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9),
    transfers: (a, b) => (a.stops ?? 9) - (b.stops ?? 9) || (a.durationMinutes ?? 1e9) - (b.durationMinutes ?? 1e9),
    convenience: (a, b) => {
      const rank = { cab: 1, flight: 2, self_drive: 3, train: 4, bus: 5 };
      return (rank[a.mode] || 9) - (rank[b.mode] || 9);
    },
    best: (a, b) => {
      if (a.mode === bestBalanced?.mode) return -1;
      if (b.mode === bestBalanced?.mode) return 1;
      return (a.typicalCostPerPerson ?? 1e9) - (b.typicalCostPerPerson ?? 1e9);
    },
  };

  const sortedModes = [...allModes].sort((a, b) => {
    if (a.available !== b.available) return a.available ? -1 : 1;
    return (sorters[sortBy] || sorters.best)(a, b);
  });

  const maxModeCost = pool.reduce((m, cur) => Math.max(m, cur.typicalCostPerPerson || 0), 0);
  const minModeCost = pool.reduce((m, cur) => Math.min(m, cur.typicalCostPerPerson || Infinity), Infinity);

  return {
    from: origin.name,
    to: destination.name,
    distanceKm: roadKm,
    straightLineKm: straightKm,
    roadDurationText: route.durationText,
    travellers: nTrav,
    travellerProfile: profile,
    currency: 'INR',
    routeDataStatus: route.dataStatus,
    routeSource: route.source,
    recommendations: {
      cheapest: cheapest ? {
        mode: cheapest.mode,
        label: cheapest.label,
        cost: cheapest.typicalCostPerPerson,
        duration: cheapest.duration,
        why: pt(code, 'comparison.why.cheapest', {
          cost: formatInr(cheapest.typicalCostPerPerson, code),
          savings: formatInr(maxModeCost - minModeCost, code),
        }),
      } : null,
      fastest: fastest ? {
        mode: fastest.mode,
        label: fastest.label,
        cost: fastest.typicalCostPerPerson,
        duration: fastest.duration,
        why: pt(code, 'comparison.why.fastest', {
          dest: destination.name,
          duration: fastest.duration,
        }),
      } : null,
      bestBalanced: bestBalanced ? {
        mode: bestBalanced.mode,
        label: bestBalanced.label,
        cost: bestBalanced.typicalCostPerPerson,
        duration: bestBalanced.duration,
        why: pt(code, 'comparison.why.bestBalanced', {
          duration: bestBalanced.duration,
          cost: formatInr(bestBalanced.typicalCostPerPerson, code),
        }),
      } : null,
    },
    modes: sortedModes,
    flightProvider: liveFlights.available ? liveFlights.provider : null,
    flightInventoryType: liveFlights.inventoryType || 'unavailable',
    disclaimer: liveFlights.available && liveFlights.inventoryType === 'live_fare'
      ? pt(code, 'comparison.disclaimer.liveFare', { provider: liveFlights.provider })
      : liveFlights.available && liveFlights.inventoryType === 'schedule_only'
        ? pt(code, 'comparison.disclaimer.scheduleOnly', { provider: liveFlights.provider })
        : pt(code, 'comparison.disclaimer.default'),
  };
}

module.exports = { compareRouteModes };
