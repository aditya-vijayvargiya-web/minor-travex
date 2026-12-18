/* Honest reporting of connected travel data providers and optional partner API keys. */
const { isSet } = require('../../config/sentinel');
const { getGeocodingProviders } = require('./geocoding');
const { getRoutingProviders } = require('./routing');
const { getPoiProviders } = require('./attractions');

function getProviderStatuses() {
  const googleMaps = isSet(process.env.GOOGLE_MAPS_API_KEY);
  const mapbox = isSet(process.env.MAPBOX_ACCESS_TOKEN);
  const graphHopper = isSet(process.env.GRAPHHOPPER_API_KEY);
  const openTripMap = isSet(process.env.OPENTRIPMAP_API_KEY);
  const amadeus = isSet(process.env.AMADEUS_API_KEY) && isSet(process.env.AMADEUS_API_SECRET);
  const aviationstack = isSet(process.env.AVIATIONSTACK_API_KEY);

  return {
    geocoding: {
      active: googleMaps ? 'Google Geocoding + OpenStreetMap' : mapbox ? 'Mapbox + OpenStreetMap' : 'OpenStreetMap Nominatim & Photon',
      configured: true,
      requiresKey: false,
      supportedAdapters: getGeocodingProviders(),
      optionalProviders: { googleMaps, mapbox },
    },
    routing: {
      active: graphHopper ? 'GraphHopper + OSRM' : mapbox ? 'Mapbox Directions + OSRM' : googleMaps ? 'Google Directions + OSRM' : 'OSRM (OpenStreetMap Road Routing)',
      configured: true,
      requiresKey: false,
      supportedAdapters: getRoutingProviders(),
      optionalProviders: { graphHopper, mapbox, googleDirections: googleMaps },
    },
    weather: {
      active: 'Open-Meteo Forecast API',
      configured: true,
      requiresKey: false,
    },
    attractionsAndPois: {
      active: googleMaps ? 'Google Places + OSM Overpass + Wikipedia' : openTripMap ? 'OpenTripMap + OSM Overpass + Wikipedia' : 'OSM Overpass + Wikipedia + Wikimedia',
      configured: true,
      requiresKey: false,
      supportedAdapters: getPoiProviders(),
      optionalProviders: { openTripMap, googlePlaces: googleMaps },
    },
    currencyAndHolidays: {
      active: 'Frankfurter ECB Rates + Nager.Date Public Holidays',
      configured: true,
      requiresKey: false,
    },
    liveFlightsAndHotels: {
      active: amadeus
        ? 'Amadeus Enterprise Flight & Hotel API'
        : aviationstack
          ? 'Aviationstack Schedules + Reference Estimates'
          : 'Transparent Distance Estimates + Official Booking Links',
      configured: amadeus || aviationstack,
      requiresKey: true,
      capabilities: {
        liveFlightFares: amadeus,
        liveFlightSchedules: amadeus || aviationstack,
        liveHotelInventory: amadeus,
      },
      missingCredentials: [
        ...(!amadeus ? ['AMADEUS_API_KEY', 'AMADEUS_API_SECRET'] : []),
        ...(!aviationstack ? ['AVIATIONSTACK_API_KEY'] : []),
      ],
      note: 'Amadeus decommissioned public Self-Service keys in July 2026 in favor of Amadeus Enterprise agreements; Aviationstack supplies schedules without ticket pricing.',
    },
  };
}

module.exports = { getProviderStatuses };
