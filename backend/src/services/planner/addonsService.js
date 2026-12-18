/* Context-aware dynamic Travel Add-ons & Local Services module.
   Generates destination-relevant stays (from discovered OSM hotels/guesthouses + Amadeus when configured),
   local transportation, terrain-specific activities, and essential travel services with honest pricing tags. */
const { fetchLiveHotelOffers } = require('../providers/partnerApis');
const { normalizeLanguage } = require('../../utils/locale');
const { formatInr, pt } = require('./i18n');
const { buildTravellerProfile, evaluateActivityEligibility, evaluateStaySuitability } = require('./travellerProfile');

const round50 = (n) => Math.max(200, Math.round(n / 50) * 50);

function destinationAddOnLinks(name) {
  const q = encodeURIComponent(name);
  return {
    booking: `https://www.booking.com/searchresults.html?ss=${q}`,
    agoda: `https://www.agoda.com/search?textToSearch=${q}`,
    makemytrip: 'https://www.makemytrip.com/hotels/',
    expedia: `https://www.expedia.com/Hotel-Search?destination=${q}`,
    tripcom: `https://www.trip.com/hotels/list?keyword=${q}`,
    viator: `https://www.viator.com/searchResults/all?text=${q}`,
    getyourguide: `https://www.getyourguide.com/s/?q=${q}`,
  };
}

const ACCOMMODATION_CONFIG = {
  hostel: { nightRate: 950, label: 'Hostel / Backpacker Dorm', rx: /\b(hostel|dorm|backpacker|zostel)\b/i },
  hotel: { nightRate: 3400, label: '3-Star Hotel / Boutique Guesthouse', rx: /\b(hotel|inn|lodge|motel)\b/i },
  homestay: { nightRate: 2400, label: 'Homestay / Heritage Guest House', rx: /\b(guest_house|guesthouse|homestay|bed_and_breakfast|bnb|villa|heritage)\b/i },
  resort: { nightRate: 8800, label: 'Luxury Resort / Heritage Suite', rx: /\b(resort|chalet|palace|suite|spa)\b/i },
};

async function getDynamicAddOns({
  location,
  exploreData,
  days = 3,
  travellers = 2,
  travellerAges = undefined,
  travellerProfile = null,
  style = 'balanced',
  accommodationType = '',
  interests = [],
  startDate = '',
  endDate = '',
  lang = 'en',
}) {
  const code = normalizeLanguage(lang);
  const profile = travellerProfile || buildTravellerProfile({ travellers, travellerAges });
  const nTrav = profile.total;
  const dest = location?.name || 'Destination';
  const tags = exploreData?.profile?.terrainTags || ['urban_culture'];
  const staysFromOsm = exploreData?.stays || [];
  const attractions = exploreData?.attractions || [];
  const links = destinationAddOnLinks(dest);

  const liveHotels = await fetchLiveHotelOffers({
    lat: location?.lat,
    lng: location?.lng,
    checkInDate: startDate,
    checkOutDate: endDate,
    adults: Math.max(1, profile.counts.adults + profile.counts.seniors),
  }).catch(() => ({ available: false }));
  const nDays = Math.max(1, Number(days) || 3);
  const nights = Math.max(1, nDays - 1);
  const { roomsNeeded: rooms, childExtraBeds, roomEquivalentUnits } = profile.accommodation;

  const styleRates = {
    budget: { hotelNight: 1600, label: 'Budget Stay / Hostel / Homestay' },
    balanced: { hotelNight: 3400, label: '3-Star Hotel / Boutique Guesthouse' },
    comfort: { hotelNight: 5800, label: 'Premium Hotel / Resort' },
    luxury: { hotelNight: 11500, label: 'Luxury Resort / Heritage Suite' },
  };
  const tier = styleRates[style] || styleRates.balanced;
  const effectiveAccomm = accommodationType || profile.accommodation.recommendedType;
  const accommCfg = ACCOMMODATION_CONFIG[String(effectiveAccomm || '').toLowerCase()] || null;
  const targetNightRate = accommCfg
    ? round50(tier.hotelNight * 0.45 + accommCfg.nightRate * 0.55)
    : tier.hotelNight;
  const targetTierLabel = accommCfg ? accommCfg.label : tier.label;

  const rawStayList = liveHotels.available && liveHotels.hotels?.length
    ? liveHotels.hotels
    : staysFromOsm;
  const staySourceList = [...rawStayList].sort((a, b) => {
    const aHit = accommCfg && accommCfg.rx.test(`${a.subtype || ''} ${a.roomCategory || ''} ${a.name || ''}`) ? 10 : 0;
    const bHit = accommCfg && accommCfg.rx.test(`${b.subtype || ''} ${b.roomCategory || ''} ${b.name || ''}`) ? 10 : 0;
    const aSuit = evaluateStaySuitability(a, profile).scoreBoost;
    const bSuit = evaluateStaySuitability(b, profile).scoreBoost;
    return (bHit + bSuit) - (aHit + aSuit);
  });

  const bedLabel = childExtraBeds > 0
    ? `${rooms} room${rooms > 1 ? 's' : ''} + ${childExtraBeds} child extra bed`
    : `${rooms} room${rooms > 1 ? 's' : ''}`;

  const stayItems = [];
  if (staySourceList.length) {
    staySourceList.slice(0, 4).forEach((s, idx) => {
      const suit = evaluateStaySuitability(s, profile);
      const hasLiveRate = liveHotels.inventoryType === 'live_inventory'
        && s.priceStatus === 'verified'
        && Number(s.nightlyPriceInr) > 0;
      const nightly = hasLiveRate
        ? Math.round(s.nightlyPriceInr)
        : round50(targetNightRate * (0.85 + idx * 0.15));
      const estTotal = hasLiveRate && Number(s.totalPriceInr) > 0
        ? Math.round(Number(s.totalPriceInr) * roomEquivalentUnits)
        : Math.round(nightly * nights * roomEquivalentUnits);
      stayItems.push({
        id: `stay-${s.id || idx}`,
        category: 'accommodation',
        name: s.name,
        description: `${s.roomCategory ? `${s.roomCategory} · ` : ''}${s.subtype ? `${s.subtype} · ` : ''}${s.distanceKm != null ? `${s.distanceKm} km from center · ` : ''}${bedLabel} × ${nights} night${nights > 1 ? 's' : ''}${suit.note ? ` · ${suit.note}` : ''}`,
        recommendedForGroup: suit.suitable !== false,
        suitabilityBadge: suit.badge,
        location: dest,
        lat: s.lat ?? null,
        lng: s.lng ?? null,
        unitPriceInr: nightly,
        estimatedTotalInr: estTotal,
        pricingLabel: hasLiveRate
          ? `${pt(code, 'addons.pricePerNight', { price: formatInr(nightly, code) }).replace(/^~/, '')}`
          : pt(code, 'addons.pricePerNight', { price: formatInr(nightly, code) }),
        pricingType: hasLiveRate ? 'verified' : 'estimate',
        inventoryType: hasLiveRate ? 'live_inventory' : (liveHotels.available ? 'directory_only' : 'estimate'),
        roomCategory: s.roomCategory || '',
        boardType: s.boardType || '',
        cancellationSummary: s.cancellationSummary || '',
        fetchedAt: liveHotels.fetchedAt || null,
        availabilityStatus: hasLiveRate
          ? `${pt(code, 'addons.stayLiveAvail', { provider: liveHotels.provider })}${s.cancellationSummary ? ` · ${s.cancellationSummary}` : ''}`
          : liveHotels.available
            ? pt(code, 'addons.stayDirAvail', { provider: liveHotels.provider })
            : pt(code, 'addons.stayRefAvail'),
        provider: hasLiveRate
          ? `${liveHotels.provider} (Live Inventory)`
          : liveHotels.available
            ? `${liveHotels.provider} + Partner Links`
            : 'OpenStreetMap Directory + Partner Links',
        bookingUrl: links.booking,
        alternateUrls: [
          { label: 'Agoda', url: links.agoda },
          { label: 'Expedia', url: links.expedia },
          { label: 'MakeMyTrip', url: links.makemytrip },
        ],
      });
    });
  } else {
    stayItems.push({
      id: `stay-ref-${accommodationType || style}`,
      category: 'accommodation',
      name: pt(code, 'addons.stayFallbackName', { tierLabel: targetTierLabel, dest }),
      description: `${pt(code, 'addons.stayEstDesc', { nights, rooms, style: accommCfg ? `${effectiveAccomm} · ${style}` : style })}${childExtraBeds > 0 ? ` · Includes ${childExtraBeds} child bed(s)` : ''}`,
      suitabilityBadge: profile.counts.hasSeniors ? 'Senior comfort priority' : (profile.counts.hasChildren ? 'Family room configuration' : ''),
      location: dest,
      unitPriceInr: targetNightRate,
      estimatedTotalInr: Math.round(targetNightRate * nights * roomEquivalentUnits),
      pricingLabel: pt(code, 'addons.pricePerNight', { price: formatInr(targetNightRate, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.stayRefAvail'),
      provider: pt(code, 'addons.refProvider'),
      bookingUrl: links.booking,
      alternateUrls: [
        { label: 'Agoda', url: links.agoda },
        { label: 'MakeMyTrip', url: links.makemytrip },
      ],
    });
  }

  // Local Transportation Add-ons (adapted to mountain vs coastal vs urban terrain)
  const transportItems = [
    {
      id: 'tr-airport-pickup',
      category: 'transportation',
      name: pt(code, 'addons.airportTransferName', { dest }),
      description: pt(code, 'addons.airportTransferDesc'),
      location: dest,
      unitPriceInr: 750,
      estimatedTotalInr: 750 * Math.ceil((Number(travellers) || 1) / 4),
      pricingLabel: pt(code, 'addons.pricePerTransfer', { price: formatInr(750, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.airportTransferAvail'),
      provider: pt(code, 'addons.airportTransferProv'),
      bookingUrl: 'https://www.uber.com/in/en/',
    },
  ];

  if (tags.includes('mountain')) {
    transportItems.push({
      id: 'tr-hill-cab',
      category: 'transportation',
      name: pt(code, 'addons.hillCabName', { dest }),
      description: pt(code, 'addons.hillCabDesc', { dest }),
      location: dest,
      unitPriceInr: 2800,
      estimatedTotalInr: 2800 * Math.max(1, nDays - 1),
      pricingLabel: pt(code, 'addons.pricePerDay', { price: formatInr(2800, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.hillCabAvail'),
      provider: pt(code, 'addons.hillCabProv'),
      bookingUrl: 'https://www.savaari.com/',
    });
  } else if (tags.includes('coastal')) {
    const eligibleRiders = Math.max(1, profile.counts.adults + profile.counts.seniors + profile.counts.teens);
    transportItems.push({
      id: 'tr-scooter-rental',
      category: 'transportation',
      name: pt(code, 'addons.scooterName', { dest }),
      description: pt(code, 'addons.scooterDesc'),
      location: dest,
      unitPriceInr: 500,
      estimatedTotalInr: 500 * Math.max(1, nDays - 1) * Math.max(1, Math.ceil(eligibleRiders / 2)),
      pricingLabel: pt(code, 'addons.pricePerDay', { price: formatInr(500, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.scooterAvail'),
      provider: pt(code, 'addons.scooterProv'),
      bookingUrl: 'https://www.royalbrothers.com/',
    });
  } else {
    transportItems.push({
      id: 'tr-city-cab',
      category: 'transportation',
      name: pt(code, 'addons.cityCabName', { dest }),
      description: pt(code, 'addons.cityCabDesc'),
      location: dest,
      unitPriceInr: 2100,
      estimatedTotalInr: 2100 * Math.max(1, Math.min(3, nDays)),
      pricingLabel: pt(code, 'addons.pricePerDay', { price: formatInr(2100, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.cityCabAvail'),
      provider: pt(code, 'addons.cityCabProv'),
      bookingUrl: 'https://www.savaari.com/',
    });
  }

  // Destination-Specific Activities (strictly driven by actual destination terrain & OSM POIs)
  const activityItems = [];
  if (tags.includes('mountain')) {
    activityItems.push(
      {
        id: 'act-guided-trek',
        category: 'activities',
        name: pt(code, 'addons.trekName', { dest }),
        description: pt(code, 'addons.trekDesc', { dest }),
        location: dest,
        unitPriceInr: 1200,
        estimatedTotalInr: Math.round(1200 * profile.weights.activityFactorSum),
        pricingLabel: pt(code, 'addons.pricePerPerson', { price: formatInr(1200, code) }),
        pricingType: 'estimate',
        availabilityStatus: pt(code, 'addons.trekAvail'),
        provider: pt(code, 'addons.trekProv'),
        bookingUrl: links.viator,
      },
      {
        id: 'act-mountain-camp',
        category: 'activities',
        name: pt(code, 'addons.campName', { dest }),
        description: pt(code, 'addons.campDesc'),
        location: dest,
        unitPriceInr: 1500,
        estimatedTotalInr: Math.round(1500 * profile.weights.activityFactorSum),
        pricingLabel: pt(code, 'addons.pricePerPerson', { price: formatInr(1500, code) }),
        pricingType: 'estimate',
        availabilityStatus: pt(code, 'addons.campAvail'),
        provider: pt(code, 'addons.campProv'),
        bookingUrl: links.getyourguide,
      },
    );
  }
  if (tags.includes('coastal')) {
    activityItems.push({
      id: 'act-water-sports',
      category: 'activities',
      name: pt(code, 'addons.waterName', { dest }),
      description: pt(code, 'addons.waterDesc'),
      location: dest,
      unitPriceInr: 1600,
      estimatedTotalInr: Math.round(1600 * profile.weights.activityFactorSum),
      pricingLabel: pt(code, 'addons.pricePerPerson', { price: formatInr(1600, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.waterAvail'),
      provider: pt(code, 'addons.waterProv'),
      bookingUrl: links.getyourguide,
    });
  }
  if (tags.includes('spiritual') || tags.includes('heritage')) {
    const landmarkHint = attractions[0]?.name ? ` (${attractions[0].name})` : '';
    activityItems.push({
      id: 'act-heritage-walk',
      category: 'activities',
      name: pt(code, 'addons.heritageName', { dest }),
      description: pt(code, 'addons.heritageDesc', { landmarkHint }),
      location: dest,
      unitPriceInr: 850,
      estimatedTotalInr: Math.round(850 * profile.weights.activityFactorSum),
      pricingLabel: pt(code, 'addons.pricePerPerson', { price: formatInr(850, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.heritageAvail'),
      provider: pt(code, 'addons.heritageProv'),
      bookingUrl: links.viator,
    });
  }
  if (interests.includes('food') || tags.includes('urban_culture') || activityItems.length < 2) {
    activityItems.push({
      id: 'act-food-trail',
      category: 'activities',
      name: pt(code, 'addons.foodName', { dest }),
      description: pt(code, 'addons.foodDesc', { dest }),
      location: dest,
      unitPriceInr: 950,
      estimatedTotalInr: Math.round(950 * profile.weights.activityFactorSum),
      pricingLabel: pt(code, 'addons.pricePerPerson', { price: formatInr(950, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.foodAvail'),
      provider: pt(code, 'addons.foodProv'),
      bookingUrl: links.viator,
    });
  }

  for (const act of activityItems) {
    act.eligibility = evaluateActivityEligibility(act, profile);
  }

  // Additional Services (Insurance, SIM/Connectivity, Meal Plan, Licensed Guide)
  const mealPerDay = style === 'budget' ? 550 : style === 'luxury' ? 1800 : 900;
  const serviceItems = [
    {
      id: 'svc-insurance',
      category: 'services',
      name: pt(code, 'addons.insName'),
      description: profile.counts.hasSeniors ? `${pt(code, 'addons.insDesc')} · Recommended with senior health coverage.` : pt(code, 'addons.insDesc'),
      location: dest,
      unitPriceInr: 199,
      estimatedTotalInr: 199 * nTrav,
      pricingLabel: pt(code, 'addons.pricePerPerson', { price: formatInr(199, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.insAvail'),
      provider: pt(code, 'addons.insProv'),
      bookingUrl: 'https://www.policybazaar.com/travel-insurance/',
    },
    {
      id: 'svc-meal-package',
      category: 'services',
      name: pt(code, 'addons.mealName', { nights }),
      description: pt(code, 'addons.mealDesc'),
      location: dest,
      unitPriceInr: mealPerDay,
      estimatedTotalInr: Math.round(mealPerDay * nDays * profile.weights.foodFactorSum),
      pricingLabel: pt(code, 'addons.pricePerPersonDay', { price: formatInr(mealPerDay, code) }),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.mealAvail'),
      provider: pt(code, 'addons.mealProv'),
      bookingUrl: '',
    },
    {
      id: 'svc-connectivity',
      category: 'services',
      name: location?.countryCode && location.countryCode !== 'IN' ? pt(code, 'addons.esimName', { dest }) : pt(code, 'addons.networkName'),
      description: location?.countryCode && location.countryCode !== 'IN'
        ? pt(code, 'addons.esimDesc')
        : (tags.includes('mountain') ? pt(code, 'addons.networkMountainDesc') : pt(code, 'addons.networkUrbanDesc')),
      location: dest,
      unitPriceInr: location?.countryCode && location.countryCode !== 'IN' ? 899 : 0,
      estimatedTotalInr: location?.countryCode && location.countryCode !== 'IN'
        ? 899 * Math.max(1, nTrav - profile.counts.infants - profile.counts.youngChildren)
        : 0,
      pricingLabel: location?.countryCode && location.countryCode !== 'IN' ? formatInr(899, code) : pt(code, 'addons.advisoryFree'),
      pricingType: 'estimate',
      availabilityStatus: pt(code, 'addons.connAvail'),
      provider: pt(code, 'addons.connProv'),
      bookingUrl: location?.countryCode && location.countryCode !== 'IN' ? 'https://www.airalo.com/' : '',
    },
  ];

  const all = [...stayItems, ...transportItems, ...activityItems, ...serviceItems];
  return {
    destination: dest,
    categories: {
      accommodation: stayItems,
      transportation: transportItems,
      activities: activityItems,
      services: serviceItems,
    },
    items: all,
    disclaimer: liveHotels.inventoryType === 'live_inventory'
      ? pt(code, 'addons.disclaimerLive', { provider: liveHotels.provider })
      : liveHotels.available
        ? pt(code, 'addons.disclaimerDir', { provider: liveHotels.provider })
        : pt(code, 'addons.disclaimerDefault'),
  };
}

module.exports = { getDynamicAddOns };
