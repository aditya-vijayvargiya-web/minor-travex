import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle, ArrowLeftRight, Crosshair, ExternalLink, GripHorizontal, Hand,
  Loader2, LocateFixed, MapPin, Minus, Navigation, Plus,
  RefreshCw, RotateCcw, Route, Search, Unlock, Lock, X,
} from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import LocationAutocomplete from './LocationAutocomplete';
import { cx } from './ui';

const INDIA_CENTER = [22.9734, 78.6569];
const INDIA_ZOOM = 5;
const INDIA_VIEW_BOUNDS = [[6.4, 68.0], [37.2, 97.6]];
const INDIA_MAX_BOUNDS = [[4.5, 65.5], [39.0, 99.5]];
const MIN_MAP_HEIGHT = 240;
const MAX_MAP_HEIGHT = 760;

const TILE_LAYERS = {
  osm: {
    label: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
  },
  esri: {
    label: 'Esri Street',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '© OpenStreetMap contributors · Esri',
  },
};

function validPoint(p) {
  if (!p || p.lat == null || p.lng == null) return false;
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

function clampHeight(h) {
  return Math.max(MIN_MAP_HEIGHT, Math.min(MAX_MAP_HEIGHT, Math.round(h)));
}

function popupEl(badgeText, title, subtitle, coordsText = '', hintText = '') {
  const wrap = document.createElement('div');
  wrap.className = 'text-xs leading-snug';
  const badge = document.createElement('div');
  badge.style.fontWeight = '800';
  badge.style.color = '#C84B17';
  badge.textContent = badgeText;
  wrap.appendChild(badge);

  const strong = document.createElement('div');
  strong.style.fontWeight = '700';
  strong.style.color = '#241F1B';
  strong.textContent = title;
  wrap.appendChild(strong);

  if (subtitle) {
    const sub = document.createElement('div');
    sub.style.color = '#5C544E';
    sub.textContent = subtitle;
    wrap.appendChild(sub);
  }
  if (coordsText) {
    const coords = document.createElement('div');
    coords.style.marginTop = '2px';
    coords.style.fontSize = '10px';
    coords.style.color = '#6B625B';
    coords.textContent = coordsText;
    wrap.appendChild(coords);
  }
  if (hintText) {
    const hint = document.createElement('div');
    hint.style.marginTop = '3px';
    hint.style.fontSize = '10px';
    hint.style.fontWeight = '600';
    hint.style.color = '#0F766E';
    hint.textContent = hintText;
    wrap.appendChild(hint);
  }
  return wrap;
}

function createPinIcon(code, bg, ring = '#FFFFFF') {
  return L.divIcon({
    className: 'travex-map-pin',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;background:${bg};color:#FFFFFF;border:2.5px solid ${ring};box-shadow:0 4px 10px rgba(0,0,0,0.28);font-weight:800;font-size:12px;line-height:1;cursor:grab;">${code}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -14],
  });
}

function formatProviderLabel(source) {
  if (!source) return '';
  if (source === 'haversine_estimate') return 'Estimated';
  if (source === 'mapbox_directions') return 'Mapbox';
  if (source === 'google_directions') return 'Google Maps';
  if (source === 'graphhopper') return 'GraphHopper';
  if (source === 'osrm') return 'OSRM Road';
  if (source === 'local_check') return 'Local';
  return source;
}

/* Interactive, resizable Leaflet + OpenStreetMap route map for TraveX Trip Planner:
   - Live pickup & destination search/autocomplete, click-to-pin, and draggable markers
   - Real road routing with alternative route comparison, clickable polylines, distance & travel time
   - Zoom, scroll-lock, current-location detection, reset-view, tile fallback, and drag/preset resizing */
export default function DynamicRouteMap({
  origin,
  destination,
  waypoints = [],
  route,
  attractions = [],
  stays = [],
  restaurants = [],
  itineraryDays = [],
  activeDay = 0,
  onSelectDay,
  selectedRouteIdx: controlledRouteIdx = null,
  onSelectRoute,
  onPickLocation,
  onSelectLocation,
  onSwapLocations,
  onDetectCurrentLocation,
  onRetryRoute,
  routeLoading = false,
  routeError = '',
  locating = false,
  interactive = true,
  defaultHeight = 380,
  className = '',
}) {
  const { t } = useTranslation(['common', 'itinerary']);
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const markersLayerRef = useRef(null);
  const poiLayerRef = useRef(null);

  const [mapHeight, setMapHeight] = useState(() => clampHeight(defaultHeight));
  const [zoomLevel, setZoomLevel] = useState(INDIA_ZOOM);
  const [scrollZoom, setScrollZoom] = useState(true);
  const [tileStyle, setTileStyle] = useState('osm');
  const [tileError, setTileError] = useState(false);
  const [pickMode, setPickMode] = useState('pan'); // 'pan' | 'origin' | 'destination'
  const [showInMapSearch, setShowInMapSearch] = useState(false);
  const [originDraft, setOriginDraft] = useState(null);
  const [destDraft, setDestDraft] = useState(null);
  const [selectedRouteState, setSelectedRouteState] = useState({ key: '', idx: 0 });
  const [showLayer, setShowLayer] = useState({ attractions: true, stays: false, restaurants: false });

  const pickModeRef = useRef(pickMode);
  const onPickLocationRef = useRef(onPickLocation);
  const onSelectRouteRef = useRef(onSelectRoute);
  const tileErrCountRef = useRef(0);
  const lastFitKeyRef = useRef('');

  useEffect(() => {
    pickModeRef.current = pickMode;
    onPickLocationRef.current = onPickLocation;
    onSelectRouteRef.current = onSelectRoute;
  }, [pickMode, onPickLocation, onSelectRoute]);

  const originInputVal = originDraft ?? (origin?.name || '');
  const destInputVal = destDraft ?? (destination?.name || '');

  const activeDayObj = useMemo(
    () => (activeDay > 0 ? itineraryDays.find((d) => Number(d.day) === Number(activeDay)) : null),
    [itineraryDays, activeDay],
  );

  // Build selectable list of primary + alternative road routes
  const routeOptions = useMemo(() => {
    const hasOrigin = validPoint(origin);
    const hasDest = validPoint(destination);
    if (!route?.available && !(hasOrigin && hasDest)) return [];

    const primaryGeom = Array.isArray(route?.geometry) && route.geometry.length >= 2
      ? route.geometry
      : (hasOrigin && hasDest ? [[Number(origin.lat), Number(origin.lng)], [Number(destination.lat), Number(destination.lng)]] : []);

    const list = [{
      index: 0,
      label: route?.alternatives?.length ? t('common:map.primaryRoute') : t('common:map.roadRoute'),
      distanceKm: route?.distanceKm || 0,
      durationMinutes: route?.durationMinutes || 0,
      durationText: route?.durationText || '',
      summary: route?.summary || '',
      geometry: primaryGeom,
      source: route?.source || '',
      isEstimate: route?.source === 'haversine_estimate' || !Array.isArray(route?.geometry) || route.geometry.length < 2,
    }];

    (route?.alternatives || []).forEach((alt, i) => {
      if (!Array.isArray(alt.geometry) || alt.geometry.length < 2) return;
      list.push({
        index: list.length,
        label: t('common:map.alternative', { n: i + 1 }),
        distanceKm: alt.distanceKm || 0,
        durationMinutes: alt.durationMinutes || 0,
        durationText: alt.durationText || '',
        summary: alt.summary || t('common:map.alternativeCorridor', { defaultValue: 'Alternative corridor' }),
        geometry: alt.geometry,
        source: alt.source || route?.source || '',
        isEstimate: false,
      });
    });

    return list;
  }, [origin, destination, route, t]);

  const routeResetKey = `${origin?.lat ?? ''},${origin?.lng ?? ''}->${destination?.lat ?? ''},${destination?.lng ?? ''}:${route?.distanceKm ?? ''}:${route?.alternatives?.length ?? 0}`;
  const selectedRouteIdx = controlledRouteIdx != null
    ? Math.min(Math.max(0, Number(controlledRouteIdx) || 0), Math.max(0, routeOptions.length - 1))
    : (selectedRouteState.key === routeResetKey ? selectedRouteState.idx : 0);

  const activeRoute = routeOptions[selectedRouteIdx] || routeOptions[0] || null;

  const fitMapToContent = useCallback((mapInstance = mapRef.current) => {
    if (!mapInstance) return;
    try {
      const dayStops = (activeDayObj?.stops || []).filter(validPoint);
      const pts = [];

      if (activeDay > 0 && dayStops.length) {
        dayStops.forEach((s) => pts.push([Number(s.lat), Number(s.lng)]));
      } else {
        if (validPoint(origin)) pts.push([Number(origin.lat), Number(origin.lng)]);
        waypoints.filter(validPoint).forEach((w) => pts.push([Number(w.lat), Number(w.lng)]));
        if (validPoint(destination)) pts.push([Number(destination.lat), Number(destination.lng)]);
        if (Array.isArray(activeRoute?.geometry) && activeRoute.geometry.length >= 2) {
          const step = Math.max(1, Math.floor(activeRoute.geometry.length / 24));
          for (let i = 0; i < activeRoute.geometry.length; i += step) {
            pts.push(activeRoute.geometry[i]);
          }
          pts.push(activeRoute.geometry[activeRoute.geometry.length - 1]);
        }
      }

      const unique = pts.filter((pt, idx) => pts.findIndex((o) => Math.hypot(o[0] - pt[0], o[1] - pt[1]) < 0.002) === idx);
      if (unique.length >= 2) {
        mapInstance.fitBounds(L.latLngBounds(unique).pad(0.18), { maxZoom: 13, animate: false });
      } else if (pts.length >= 1) {
        mapInstance.setView(pts[0], 11, { animate: false });
      } else {
        mapInstance.fitBounds(L.latLngBounds(INDIA_VIEW_BOUNDS), { padding: [14, 14], maxZoom: 6, animate: false });
      }
    } catch {
      // Ignore bounds edge errors
    }
  }, [activeDay, activeDayObj, activeRoute, destination, origin, waypoints]);

  // 1. Mount persistent Leaflet instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return undefined;

    let map;
    try {
      map = L.map(el, {
        center: INDIA_CENTER,
        zoom: INDIA_ZOOM,
        minZoom: 4,
        maxZoom: 18,
        maxBounds: INDIA_MAX_BOUNDS,
        maxBoundsViscosity: 0.85,
        zoomControl: false,
        dragging: true,
        touchZoom: true,
        doubleClickZoom: true,
        scrollWheelZoom: true,
        zoomAnimation: false,
        fadeAnimation: false,
        markerZoomAnimation: false,
      });
      map.fitBounds(L.latLngBounds(INDIA_VIEW_BOUNDS), { padding: [14, 14], maxZoom: 6, animate: false });

      L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
      routeLayerRef.current = L.layerGroup().addTo(map);
      markersLayerRef.current = L.layerGroup().addTo(map);
      poiLayerRef.current = L.layerGroup().addTo(map);

      map.on('zoomend', () => {
        setZoomLevel(map.getZoom());
      });

      map.on('click', (e) => {
        const mode = pickModeRef.current;
        if (mode !== 'origin' && mode !== 'destination') return;
        const lat = Number(e.latlng.lat.toFixed(5));
        const lng = Number(e.latlng.lng.toFixed(5));
        onPickLocationRef.current?.(mode, { lat, lng });
        setPickMode('pan');
      });

      mapRef.current = map;
      setZoomLevel(map.getZoom());
    } catch {
      return undefined;
    }

    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        try { mapRef.current?.invalidateSize({ pan: false }); } catch { /* noop */ }
      });
      ro.observe(el);
    }

    return () => {
      try { ro?.disconnect(); } catch { /* noop */ }
      try { map?.stop?.(); map?.remove(); } catch { /* noop */ }
      mapRef.current = null;
      tileLayerRef.current = null;
      routeLayerRef.current = null;
      markersLayerRef.current = null;
      poiLayerRef.current = null;
    };
  }, []);

  // 2. Sync tile layer style + error fallback
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      try { map.removeLayer(tileLayerRef.current); } catch { /* noop */ }
      tileLayerRef.current = null;
    }

    tileErrCountRef.current = 0;
    setTileError(false);

    const cfg = TILE_LAYERS[tileStyle] || TILE_LAYERS.osm;
    const layer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 18,
    });
    layer.on('tileerror', () => {
      tileErrCountRef.current += 1;
      if (tileErrCountRef.current >= 2) {
        if (tileStyle === 'osm') {
          setTileStyle('esri');
        } else {
          setTileError(true);
        }
      }
    });
    layer.addTo(map);
    tileLayerRef.current = layer;
  }, [tileStyle]);

  // 3. Sync scroll wheel zoom toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (scrollZoom) {
      map.scrollWheelZoom?.enable();
    } else {
      map.scrollWheelZoom?.disable();
    }
  }, [scrollZoom]);

  // 4. Sync map container resize invalidation
  useEffect(() => {
    try { mapRef.current?.invalidateSize({ pan: false }); } catch { /* noop */ }
  }, [mapHeight]);

  // 5. Render route polylines (primary + clickable alternatives)
  useEffect(() => {
    const layer = routeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (activeDay > 0) return;

    // Draw inactive alternative routes underneath so user can click directly on map
    routeOptions.forEach((opt) => {
      if (opt.index === selectedRouteIdx || !Array.isArray(opt.geometry) || opt.geometry.length < 2) return;
      const altLine = L.polyline(opt.geometry, {
        color: '#475569',
        weight: 4.5,
        opacity: 0.65,
        dashArray: '8 6',
      });
      altLine.bindTooltip(
        t('common:map.clickToSelect', { label: opt.label, km: opt.distanceKm, duration: opt.durationText }),
        { sticky: true },
      );
      altLine.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        setSelectedRouteState({ key: routeResetKey, idx: opt.index });
        onSelectRouteRef.current?.(opt.index, opt);
      });
      altLine.addTo(layer);
    });

    // Draw selected active route on top with crisp halo casing
    if (activeRoute && Array.isArray(activeRoute.geometry) && activeRoute.geometry.length >= 2) {
      L.polyline(activeRoute.geometry, {
        color: '#FFFFFF',
        weight: 9,
        opacity: 0.85,
      }).addTo(layer);

      const mainLine = L.polyline(activeRoute.geometry, {
        color: activeRoute.isEstimate ? '#F26A2E' : '#2563EB',
        weight: 5,
        opacity: 0.96,
        dashArray: activeRoute.isEstimate ? '9 7' : undefined,
      });
      if (activeRoute.distanceKm) {
        mainLine.bindTooltip(
          `${activeRoute.label}: ${activeRoute.distanceKm} km · ${activeRoute.durationText}`,
          { sticky: true },
        );
      }
      mainLine.addTo(layer);
    }
  }, [activeDay, activeRoute, routeOptions, routeResetKey, selectedRouteIdx, t]);

  // 6. Render draggable markers, waypoints, intermediate stops, or day circuit stops
  useEffect(() => {
    const markersLayer = markersLayerRef.current;
    const poiLayer = poiLayerRef.current;
    if (!markersLayer || !poiLayer) return;
    markersLayer.clearLayers();
    poiLayer.clearLayers();

    const hasOrigin = validPoint(origin);
    const hasDest = validPoint(destination);
    const dayStops = (activeDayObj?.stops || []).filter(validPoint);

    if (activeDay > 0 && dayStops.length) {
      const stopCoords = [];
      dayStops.forEach((s, idx) => {
        const ll = [Number(s.lat), Number(s.lng)];
        stopCoords.push(ll);
        L.circleMarker(ll, {
          radius: 9,
          fillColor: s.category === 'transit' ? '#241F1B' : '#F26A2E',
          color: '#FFFFFF',
          weight: 2.5,
          fillOpacity: 0.95,
        }).addTo(markersLayer).bindPopup(popupEl(
          t('common:map.dayStop', { day: activeDay, n: idx + 1 }),
          s.name,
          s.notes || '',
          `${Number(s.lat).toFixed(4)}, ${Number(s.lng).toFixed(4)}`,
        ));
      });
      if (stopCoords.length >= 2) {
        L.polyline(stopCoords, { color: '#F26A2E', weight: 3.5, dashArray: '6 5' }).addTo(markersLayer);
      }
    } else {
      if (hasOrigin) {
        const ll = [Number(origin.lat), Number(origin.lng)];
        const canDrag = Boolean(interactive && onPickLocation);
        const marker = L.marker(ll, {
          draggable: canDrag,
          icon: createPinIcon('P', '#0F766E', '#FFFFFF'),
          zIndexOffset: 500,
        }).addTo(markersLayer);
        marker.bindPopup(popupEl(
          t('common:map.pickup'),
          origin.name || t('common:map.pickup'),
          origin.label || '',
          `${ll[0].toFixed(4)}, ${ll[1].toFixed(4)}`,
          canDrag ? t('common:map.dragPickupPopup') : '',
        ));
        if (canDrag) {
          marker.on('dragend', (e) => {
            const pos = e.target.getLatLng();
            onPickLocation('origin', { lat: Number(pos.lat.toFixed(5)), lng: Number(pos.lng.toFixed(5)) });
          });
        }
      }

      waypoints.filter(validPoint).forEach((wp, idx) => {
        const ll = [Number(wp.lat), Number(wp.lng)];
        L.marker(ll, {
          draggable: false,
          icon: createPinIcon(String(idx + 1), '#D97706', '#FFFFFF'),
          zIndexOffset: 300,
        }).addTo(markersLayer).bindPopup(popupEl(
          t('common:map.stop', { n: idx + 1 }),
          wp.name,
          wp.label || '',
          `${ll[0].toFixed(4)}, ${ll[1].toFixed(4)}`,
        ));
      });

      if (hasDest) {
        const ll = [Number(destination.lat), Number(destination.lng)];
        const canDrag = Boolean(interactive && onPickLocation);
        const marker = L.marker(ll, {
          draggable: canDrag,
          icon: createPinIcon('D', '#F26A2E', '#241F1B'),
          zIndexOffset: 520,
        }).addTo(markersLayer);
        marker.bindPopup(popupEl(
          t('common:map.destination'),
          destination.name || t('common:map.destination'),
          destination.label || '',
          `${ll[0].toFixed(4)}, ${ll[1].toFixed(4)}`,
          canDrag ? t('common:map.dragDestPopup') : '',
        ));
        if (canDrag) {
          marker.on('dragend', (e) => {
            const pos = e.target.getLatLng();
            onPickLocation('destination', { lat: Number(pos.lat.toFixed(5)), lng: Number(pos.lng.toFixed(5)) });
          });
        }
      }

      (route?.intermediateStops || []).filter(validPoint).forEach((s) => {
        L.circleMarker([Number(s.lat), Number(s.lng)], {
          radius: 5,
          fillColor: '#16A34A',
          color: '#FFFFFF',
          weight: 1.5,
          fillOpacity: 0.92,
        }).addTo(markersLayer).bindPopup(popupEl(t('common:map.alongRoutePopup'), s.name, s.state || t('common:map.intermediateCity')));
      });

      if (showLayer.attractions) {
        attractions.filter(validPoint).slice(0, 12).forEach((a) => {
          L.circleMarker([Number(a.lat), Number(a.lng)], {
            radius: 5,
            fillColor: '#2563EB',
            color: '#FFFFFF',
            weight: 1.5,
            fillOpacity: 0.85,
          }).addTo(poiLayer).bindPopup(popupEl(a.bucket || t('common:map.attractionsLayer'), a.name, a.subtype || ''));
        });
      }
      if (showLayer.stays) {
        stays.filter(validPoint).slice(0, 10).forEach((st) => {
          L.circleMarker([Number(st.lat), Number(st.lng)], {
            radius: 5,
            fillColor: '#7C3AED',
            color: '#FFFFFF',
            weight: 1.5,
            fillOpacity: 0.85,
          }).addTo(poiLayer).bindPopup(popupEl(t('common:map.staysLayer'), st.name, st.subtype || ''));
        });
      }
      if (showLayer.restaurants) {
        restaurants.filter(validPoint).slice(0, 10).forEach((r) => {
          L.circleMarker([Number(r.lat), Number(r.lng)], {
            radius: 5,
            fillColor: '#0D9488',
            color: '#FFFFFF',
            weight: 1.5,
            fillOpacity: 0.85,
          }).addTo(poiLayer).bindPopup(popupEl(t('common:map.restaurantsLayer'), r.name, r.subtype || ''));
        });
      }
    }
  }, [activeDay, activeDayObj, attractions, destination, interactive, onPickLocation, origin, restaurants, route?.intermediateStops, showLayer, stays, t, waypoints]);

  // 7. Auto-fit bounds only when endpoints, day selection, or route geometry endpoints change
  const wpKey = waypoints.filter(validPoint).map((w) => `${w.lat},${w.lng}`).join('|');
  const fitKey = `${origin?.lat ?? ''},${origin?.lng ?? ''}|${destination?.lat ?? ''},${destination?.lng ?? ''}|${wpKey}|day:${activeDay}|geom:${routeOptions[0]?.geometry?.length ?? 0}`;
  useEffect(() => {
    if (lastFitKeyRef.current === fitKey) return;
    lastFitKeyRef.current = fitKey;
    fitMapToContent();
  }, [fitKey, fitMapToContent]);

  // Vertical drag-resize pointer handler
  const startVerticalResize = (startEvent) => {
    startEvent.preventDefault();
    const startY = startEvent.clientY;
    const startHeight = mapHeight;

    const handleMove = (moveEvent) => {
      const delta = moveEvent.clientY - startY;
      setMapHeight(clampHeight(startHeight + delta));
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleZoomIn = () => mapRef.current?.zoomIn();
  const handleZoomOut = () => mapRef.current?.zoomOut();
  const handleResetView = () => fitMapToContent();

  const osmDirectionsUrl = validPoint(origin) && validPoint(destination)
    ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${origin.lat}%2C${origin.lng}%3B${destination.lat}%2C${destination.lng}`
    : validPoint(destination)
      ? `https://www.openstreetmap.org/?mlat=${destination.lat}&mlon=${destination.lng}#map=11/${destination.lat}/${destination.lng}`
      : validPoint(origin)
        ? `https://www.openstreetmap.org/?mlat=${origin.lat}&mlon=${origin.lng}#map=11/${origin.lat}/${origin.lng}`
        : 'https://www.openstreetmap.org/#map=5/22.9734/78.6569';

  return (
    <section
      aria-label={t('common:map.interactiveAria')}
      data-testid="interactive-route-map"
      className={cx('overflow-hidden rounded-[24px] border border-line bg-white shadow-soft', className)}
    >
      {/* Top Route Summary & Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-bold text-ink">
          {validPoint(origin) && validPoint(destination) ? (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
              <Navigation className="size-3.5 shrink-0 text-brand" aria-hidden />
              <span className="min-w-0 truncate">{origin.name} → {destination.name}</span>
            </span>
          ) : validPoint(origin) ? (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
              <MapPin className="size-3.5 shrink-0 text-[#0F766E]" aria-hidden />
              <span className="min-w-0 break-words">{t('common:map.pickupPending', { name: origin.name })}</span>
            </span>
          ) : validPoint(destination) ? (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
              <MapPin className="size-3.5 shrink-0 text-brand" aria-hidden />
              <span className="min-w-0 break-words">{t('common:map.destPending', { name: destination.name })}</span>
            </span>
          ) : (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-subtle">
              <MapPin className="size-3.5 shrink-0 text-brand" aria-hidden />
              <span>{t('common:map.selectPrompt')}</span>
            </span>
          )}

          {activeRoute?.distanceKm ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-sand px-2.5 py-0.5 text-[11px] font-extrabold text-ink">
              <Route className="size-3 text-brand" aria-hidden />
              {activeRoute.distanceKm} km · {activeRoute.durationText}
            </span>
          ) : null}

          {activeRoute?.source && (
            <span className="rounded-full bg-ivory px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-subtle ring-1 ring-line">
              {formatProviderLabel(activeRoute.source)}
            </span>
          )}

          {routeLoading && (
            <span className="inline-flex items-center gap-1 rounded-full bg-peach px-2.5 py-0.5 text-[11px] font-extrabold text-brand-ink" role="status">
              <Loader2 className="size-3 animate-spin" aria-hidden />Updating route…
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {interactive && onSelectLocation && (
            <button
              type="button"
              onClick={() => {
                setOriginDraft(null);
                setDestDraft(null);
                setShowInMapSearch((v) => !v);
              }}
              aria-expanded={showInMapSearch}
              className={cx(
                'inline-flex min-h-9 items-center gap-1 rounded-full px-3 py-1 text-xs font-extrabold ring-1 transition sm:min-h-8',
                showInMapSearch ? 'bg-ink text-white ring-ink' : 'bg-ivory text-ink ring-line hover:ring-brand',
              )}
            >
              <Search className="size-3" aria-hidden />
              <span>{showInMapSearch ? t('common:map.hideMapSearch') : t('common:map.searchOnMap')}</span>
            </button>
          )}
          <a
            href={osmDirectionsUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 text-xs font-extrabold text-brand-ink hover:underline"
          >
            {t('common:map.openInOsm')} <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
      </div>

      {/* Optional In-Map Pickup & Destination Search Drawer */}
      {interactive && showInMapSearch && onSelectLocation && (
        <div className="grid gap-3 border-b border-line bg-ivory/60 px-4 py-3 sm:grid-cols-[1fr_auto_1fr] sm:px-5">
          <LocationAutocomplete
            label={t('common:map.pickupSearchLabel')}
            value={originInputVal}
            onChange={setOriginDraft}
            onSelect={(loc) => {
              setOriginDraft(null);
              onSelectLocation('origin', loc);
            }}
            allowCurrentLocation
            placeholder={t('common:map.pickupSearchPlaceholder')}
          />
          <div className="flex items-end justify-center pb-0.5">
            {onSwapLocations && (
              <button
                type="button"
                onClick={() => {
                  setOriginDraft(null);
                  setDestDraft(null);
                  onSwapLocations();
                }}
                aria-label={t('common:map.swapMapAria')}
                className="grid size-10 place-items-center rounded-full border border-line bg-white text-ink transition hover:border-brand hover:bg-peach"
              >
                <ArrowLeftRight className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <LocationAutocomplete
            label={t('common:map.destSearchLabel')}
            value={destInputVal}
            onChange={setDestDraft}
            onSelect={(loc) => {
              setDestDraft(null);
              onSelectLocation('destination', loc);
            }}
            placeholder={t('common:map.destSearchPlaceholder')}
          />
        </div>
      )}

      {/* Map Controls & Resizer Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-ivory/80 px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {interactive && onPickLocation && (
            <>
              <button
                type="button"
                onClick={() => setPickMode('pan')}
                aria-pressed={pickMode === 'pan'}
                aria-label={t('common:map.dragModeAria')}
                title={t('common:map.dragModeTitle')}
                className={cx(
                  'inline-flex min-h-10 items-center gap-1 rounded-full px-3 font-bold ring-1 transition sm:h-8 sm:min-h-0 sm:px-2.5',
                  pickMode === 'pan' ? 'bg-ink text-white ring-ink' : 'bg-white text-ink ring-line hover:ring-brand',
                )}
              >
                <Hand className="size-3.5" aria-hidden />
                <span>{t('common:map.dragLabel')}</span>
              </button>
              <button
                type="button"
                onClick={() => setPickMode((m) => (m === 'origin' ? 'pan' : 'origin'))}
                aria-pressed={pickMode === 'origin'}
                aria-label={t('common:map.pinPickupAria')}
                title={t('common:map.pinPickupTitle')}
                className={cx(
                  'inline-flex min-h-10 items-center gap-1 rounded-full px-3 font-bold ring-1 transition sm:h-8 sm:min-h-0 sm:px-2.5',
                  pickMode === 'origin' ? 'bg-[#0F766E] text-white ring-[#0F766E]' : 'bg-white text-ink ring-line hover:ring-[#0F766E]',
                )}
              >
                <Crosshair className="size-3.5" aria-hidden />
                <span>{t('common:map.pinPickupLabel')}</span>
              </button>
              <button
                type="button"
                onClick={() => setPickMode((m) => (m === 'destination' ? 'pan' : 'destination'))}
                aria-pressed={pickMode === 'destination'}
                aria-label={t('common:map.pinDestAria')}
                title={t('common:map.pinDestTitle')}
                className={cx(
                  'inline-flex min-h-10 items-center gap-1 rounded-full px-3 font-bold ring-1 transition sm:h-8 sm:min-h-0 sm:px-2.5',
                  pickMode === 'destination' ? 'bg-action text-white ring-action' : 'bg-white text-ink ring-line hover:ring-brand',
                )}
              >
                <Crosshair className="size-3.5" aria-hidden />
                <span>{t('common:map.pinDestLabel')}</span>
              </button>
            </>
          )}

          {onDetectCurrentLocation && (
            <button
              type="button"
              onClick={() => onDetectCurrentLocation('origin')}
              disabled={locating}
              aria-label={locating ? t('common:locationSearch.locateBusy') : t('common:map.myLocAria')}
              title={t('common:map.myLocTitle')}
              className="inline-flex min-h-10 items-center gap-1 rounded-full bg-white px-3 font-bold text-ink ring-1 ring-line transition hover:ring-brand disabled:opacity-60 sm:h-8 sm:min-h-0 sm:px-2.5"
            >
              {locating ? <Loader2 className="size-3.5 animate-spin text-brand" aria-hidden /> : <LocateFixed className="size-3.5 text-[#0F766E]" aria-hidden />}
              <span>{locating ? t('common:locationSearch.locateBusy') : t('common:map.myLocLabel')}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Zoom Controls */}
          <div className="inline-flex items-center overflow-hidden rounded-full bg-white ring-1 ring-line">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoomLevel <= 4}
              aria-label={t('common:map.zoomOut')}
              className="grid size-10 place-items-center text-ink transition hover:bg-sand disabled:opacity-40 sm:size-8"
            >
              <Minus className="size-3.5" aria-hidden />
            </button>
            <span className="border-x border-line px-2 text-[11px] font-extrabold text-subtle" aria-live="polite">
              {zoomLevel}x
            </span>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoomLevel >= 18}
              aria-label={t('common:map.zoomIn')}
              className="grid size-10 place-items-center text-ink transition hover:bg-sand disabled:opacity-40 sm:size-8"
            >
              <Plus className="size-3.5" aria-hidden />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setScrollZoom((v) => !v)}
            aria-pressed={scrollZoom}
            aria-label={scrollZoom ? t('common:map.wheelOnAria') : t('common:map.wheelOffAria')}
            title={scrollZoom ? t('common:map.wheelOnTitle') : t('common:map.wheelOffTitle')}
            className={cx(
              'inline-flex min-h-10 items-center gap-1 rounded-full px-3 font-bold ring-1 transition sm:h-8 sm:min-h-0 sm:px-2.5',
              scrollZoom ? 'bg-white text-ink ring-line hover:ring-brand' : 'bg-sand text-subtle ring-line',
            )}
          >
            {scrollZoom ? <Unlock className="size-3" aria-hidden /> : <Lock className="size-3" aria-hidden />}
            <span className="hidden sm:inline">{t('common:map.wheelLabel')}</span>
          </button>

          <button
            type="button"
            onClick={handleResetView}
            aria-label={t('common:map.resetViewAria')}
            className="inline-flex min-h-10 items-center gap-1 rounded-full bg-white px-3 font-bold text-ink ring-1 ring-line transition hover:ring-brand sm:h-8 sm:min-h-0 sm:px-2.5"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            <span>{t('common:map.resetLabel')}</span>
          </button>
        </div>
      </div>

      {/* Day Focus Strip (when itinerary days exist) */}
      {itineraryDays.length > 0 && onSelectDay && (
        <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-line bg-ivory/60 px-4 py-2 sm:flex-wrap">
          <button
            type="button"
            onClick={() => onSelectDay(0)}
            className={cx('min-h-9 shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold transition sm:min-h-8', activeDay === 0 ? 'bg-ink text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-soft')}
          >
            {t('itinerary:tab.allDaysMap')}
          </button>
          {itineraryDays.map((d) => (
            <button
              key={d.day}
              type="button"
              onClick={() => onSelectDay(d.day)}
              className={cx('min-h-9 shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold transition sm:min-h-8', Number(activeDay) === Number(d.day) ? 'bg-action text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-soft')}
            >
              {t('itinerary:tab.dayMapFocus', { day: d.day })}
            </button>
          ))}
        </div>
      )}

      {/* POI Layer Checkboxes */}
      {activeDay === 0 && (attractions.length > 0 || stays.length > 0 || restaurants.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 text-xs font-semibold text-subtle">
          <span className="inline-flex items-center gap-1 text-ink"><MapPin className="size-3.5 text-brand" aria-hidden /></span>
          {[
            ['attractions', `${t('common:map.attractionsLayer')} (${attractions.length})`, '#2563EB'],
            ['stays', `${t('common:map.staysLayer')} (${stays.length})`, '#7C3AED'],
            ['restaurants', `${t('common:map.restaurantsLayer')} (${restaurants.length})`, '#0D9488'],
          ].map(([key, label, dot]) => (
            <label key={key} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 text-ink sm:min-h-8">
              <input
                type="checkbox"
                checked={showLayer[key]}
                onChange={(e) => setShowLayer((prev) => ({ ...prev, [key]: e.target.checked }))}
                className="size-3.5 accent-[#F26A2E]"
              />
              <span className="size-2 rounded-full" style={{ background: dot }} aria-hidden />
              <span>{label}</span>
            </label>
          ))}
        </div>
      )}

      {/* Error & Fallback Notices */}
      {routeError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-danger-bg px-4 py-2 text-xs font-semibold text-danger">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            {routeError}
          </span>
          {onRetryRoute && (
            <button
              type="button"
              onClick={onRetryRoute}
              className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-extrabold text-ink ring-1 ring-line hover:ring-brand"
            >
              <RefreshCw className="size-3" aria-hidden />Retry
            </button>
          )}
        </div>
      )}

      {route?.source === 'haversine_estimate' && route?.notice && (
        <p className="border-b border-line bg-warning-bg px-4 py-2 text-xs font-semibold text-[#6b4a0c]">
          {route.notice}
        </p>
      )}

      {tileError && (
        <p className="border-b border-line bg-warning-bg px-4 py-2 text-xs font-semibold text-[#6b4a0c]">
          {t('common:map.tilesUnavailable')}
        </p>
      )}

      {/* Click-mode Hint Banner */}
      {pickMode !== 'pan' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-peach/70 px-4 py-2 text-xs font-bold text-ink">
          <span className="min-w-0 flex-1">
            {pickMode === 'origin'
              ? t('common:map.placePickupHint')
              : t('common:map.placeDestHint')}
          </span>
          <button
            type="button"
            onClick={() => setPickMode('pan')}
            aria-label={t('common:map.donePinAria')}
            title={t('common:map.donePinTitle')}
            className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-ink ring-1 ring-line"
          >
            <X className="size-3" aria-hidden />{t('common:done')}
          </button>
        </div>
      )}

      {/* Map Canvas */}
      <div className={cx('relative z-0 isolate w-full bg-sand', pickMode !== 'pan' && '[&_.leaflet-container]:!cursor-crosshair')}>
        <div
          ref={containerRef}
          data-testid="map-canvas"
          style={{ height: `${mapHeight}px` }}
          className="max-h-[60dvh] w-full bg-sand transition-[height] duration-100 sm:max-h-none"
          aria-label={t('common:map.showing', { place: destination?.name || origin?.name || t('common:map.indiaFallback') })}
        />
      </div>

      {/* Drag-to-Resize Handle */}
      <div
        role="slider"
        tabIndex={0}
        aria-label={t('common:map.resizeAria')}
        aria-orientation="vertical"
        aria-valuemin={MIN_MAP_HEIGHT}
        aria-valuemax={MAX_MAP_HEIGHT}
        aria-valuenow={mapHeight}
        aria-valuetext={`${mapHeight}px`}
        onPointerDown={startVerticalResize}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
            e.preventDefault();
            setMapHeight((h) => clampHeight(h + 40));
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
            e.preventDefault();
            setMapHeight((h) => clampHeight(h - 40));
          }
        }}
        className="flex h-9 cursor-row-resize touch-none select-none items-center justify-center gap-2 border-t border-line bg-ivory/70 text-[10px] font-bold text-subtle hover:bg-sand/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:h-6"
      >
        <GripHorizontal className="size-3.5" aria-hidden />
        <span aria-hidden="true">{t('common:map.resizeHint', { px: mapHeight })}</span>
      </div>

      {/* Navigation Details & Alternative Routes Bar */}
      {(validPoint(origin) || validPoint(destination) || routeOptions.length > 0) && (
        <div className="border-t border-line bg-ivory/60 px-4 py-3 sm:px-5">
          <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0 rounded-xl bg-white px-3 py-2 ring-1 ring-line">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-[#0F766E]">{t('common:map.pickupBadge')}</span>
              <span className="block truncate font-bold text-ink">{origin?.name || t('common:map.notSelected')}</span>
              {validPoint(origin) && (
                <span className="block text-[10px] text-subtle">{Number(origin.lat).toFixed(4)}, {Number(origin.lng).toFixed(4)}</span>
              )}
            </div>
            <div className="min-w-0 rounded-xl bg-white px-3 py-2 ring-1 ring-line">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-ink">{t('common:map.destBadge')}</span>
              <span className="block truncate font-bold text-ink">{destination?.name || t('common:map.notSelected')}</span>
              {validPoint(destination) && (
                <span className="block text-[10px] text-subtle">{Number(destination.lat).toFixed(4)}, {Number(destination.lng).toFixed(4)}</span>
              )}
            </div>
            <div className="min-w-0 rounded-xl bg-white px-3 py-2 ring-1 ring-line">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-subtle">{t('common:map.estDistance')}</span>
              <span className="block font-extrabold text-ink">
                {activeRoute?.distanceKm ? `${activeRoute.distanceKm} km` : '—'}
              </span>
              <span className="block truncate text-[10px] text-subtle">
                {activeRoute?.summary || t('common:map.selectBoth')}
              </span>
            </div>
            <div className="min-w-0 rounded-xl bg-white px-3 py-2 ring-1 ring-line">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-subtle">{t('common:map.estTravelTime')}</span>
              <span className="block font-extrabold text-ink">
                {activeRoute?.durationText || '—'}
              </span>
              <span className="block text-[10px] text-subtle">
                {routeOptions.length > 1 ? t('common:map.roadRoutesCount', { count: routeOptions.length }) : (activeRoute ? t('common:map.fastestCorridor') : t('common:map.awaitingRoute'))}
              </span>
            </div>
          </div>

          {routeOptions.length > 1 && activeDay === 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-subtle">{t('common:map.routesLabel')}</span>
              {routeOptions.map((opt) => {
                const isSelected = opt.index === selectedRouteIdx;
                return (
                  <button
                    key={`${opt.index}-${opt.distanceKm}`}
                    type="button"
                    onClick={() => {
                      setSelectedRouteState({ key: routeResetKey, idx: opt.index });
                      onSelectRoute?.(opt.index, opt);
                    }}
                    aria-pressed={isSelected}
                    className={cx(
                      'inline-flex min-h-9 max-w-full flex-wrap items-center gap-1.5 rounded-2xl px-3 py-1.5 text-left text-xs font-bold ring-1 transition sm:rounded-full',
                      isSelected ? 'bg-[#2563EB] text-white ring-[#2563EB]' : 'bg-white text-ink ring-line hover:ring-[#2563EB]',
                    )}
                  >
                    <span>{opt.label}:</span>
                    <span>{opt.distanceKm} km · {opt.durationText}</span>
                    {opt.summary && <span className={cx('hidden md:inline text-[10px]', isSelected ? 'text-white/90' : 'text-subtle')}>({opt.summary})</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
