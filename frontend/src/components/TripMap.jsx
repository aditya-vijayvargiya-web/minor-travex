import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, MapPin, Navigation } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

function isValidCoord(c) {
  if (!c || c.lat == null || c.lng == null) return false;
  const lat = Number(c.lat);
  const lng = Number(c.lng);
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

function makePopupContent(label, text) {
  const wrap = document.createElement('div');
  const strong = document.createElement('strong');
  strong.textContent = `${label}: `;
  wrap.appendChild(strong);
  wrap.appendChild(document.createTextNode(text));
  return wrap;
}

function sameSpot(a, b, degTol = 0.006) {
  return a && b && Math.hypot(Number(a.lat) - Number(b.lat), Number(a.lng) - Number(b.lng)) < degTol;
}

/* Interactive map powered by Leaflet + OpenStreetMap (zero paid API key required).
   Shows multi-stop trip routes, destination highlight, and pickup point with safe zoom clamping. */
export default function TripMap({
  destination,
  destinationCoords,
  pickupLabel,
  pickupCoords,
  stops = [],
  className = '',
}) {
  const { t } = useTranslation('common');
  const containerRef = useRef(null);
  const [tileError, setTileError] = useState(false);

  const hasDest = isValidCoord(destinationCoords);
  const hasPickup = isValidCoord(pickupCoords);
  const stopsKey = JSON.stringify(stops || []);
  const validStops = useMemo(() => (Array.isArray(stops) ? stops : []).filter(isValidCoord), [stopsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const destLat = hasDest ? Number(destinationCoords.lat) : null;
  const destLng = hasDest ? Number(destinationCoords.lng) : null;
  const pickupLat = hasPickup ? Number(pickupCoords.lat) : null;
  const pickupLng = hasPickup ? Number(pickupCoords.lng) : null;
  const pickupMatchesDest = hasDest && hasPickup && sameSpot(destinationCoords, pickupCoords);

  useEffect(() => {
    if (!containerRef.current || (!hasDest && !hasPickup && !validStops.length)) return undefined;
    let map;
    try {
      const center = validStops[0]
        ? [Number(validStops[0].lat), Number(validStops[0].lng)]
        : hasDest
          ? [destLat, destLng]
          : [pickupLat, pickupLng];
      map = L.map(containerRef.current, {
        minZoom: 4,
        maxBounds: [[4.5, 65.5], [39.0, 99.5]],
        maxBoundsViscosity: 0.8,
        scrollWheelZoom: false,
        zoomAnimation: false,
        fadeAnimation: false,
        markerZoomAnimation: false,
      }).setView(center, 10, { animate: false });

      let switchedToFallback = false;
      const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
        maxZoom: 18,
      });
      tiles.on('tileerror', () => {
        if (!switchedToFallback) {
          switchedToFallback = true;
          try { map.removeLayer(tiles); } catch { /* noop */ }
          const fallbackTiles = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
            attribution: '© OpenStreetMap contributors · Esri',
            maxZoom: 18,
          });
          fallbackTiles.on('tileerror', () => setTileError(true));
          fallbackTiles.addTo(map);
          return;
        }
        setTileError(true);
      });
      tiles.addTo(map);

      const boundsPoints = [];
      const lineCoords = [];

      if (hasPickup) {
        const ll = [pickupLat, pickupLng];
        boundsPoints.push(ll);
        lineCoords.push(ll);
        const label = pickupMatchesDest && validStops.length < 2
          ? `${pickupLabel || t('map.pickup')} (${destination || t('map.destination')})`
          : (pickupLabel || t('map.pickup'));
        L.circleMarker(ll, {
          radius: 9,
          fillColor: '#241F1B',
          color: '#FFF7EF',
          weight: 2.5,
          fillOpacity: 0.95,
        }).addTo(map).bindPopup(makePopupContent(t('map.pickup'), label));
      }

      if (validStops.length) {
        validStops.forEach((st, idx) => {
          const ll = [Number(st.lat), Number(st.lng)];
          boundsPoints.push(ll);
          if (!lineCoords.length || Math.hypot(lineCoords[lineCoords.length - 1][0] - ll[0], lineCoords[lineCoords.length - 1][1] - ll[1]) >= 0.002) {
            lineCoords.push(ll);
          }
          if (hasPickup && idx === 0 && Math.hypot(Number(st.lat) - pickupLat, Number(st.lng) - pickupLng) < 0.006) return;
          const isHighlight = idx === validStops.length - 1 || (hasDest && Math.hypot(Number(st.lat) - destLat, Number(st.lng) - destLng) < 0.006);
          L.circleMarker(ll, {
            radius: isHighlight ? 9 : 7,
            fillColor: '#F26A2E',
            color: '#241F1B',
            weight: 2,
            fillOpacity: 0.95,
          }).addTo(map).bindPopup(makePopupContent(`${t('map.stop', { n: idx + 1 })}`, `${st.name} (${Number(st.lat).toFixed(2)}, ${Number(st.lng).toFixed(2)})`));
        });
      } else if (hasDest && !pickupMatchesDest) {
        const ll = [destLat, destLng];
        boundsPoints.push(ll);
        lineCoords.push(ll);
        L.circleMarker(ll, {
          radius: 9,
          fillColor: '#F26A2E',
          color: '#241F1B',
          weight: 2,
          fillOpacity: 0.95,
        }).addTo(map).bindPopup(makePopupContent(t('map.destination'), destination || t('map.destination')));
      }

      if (lineCoords.length >= 2) {
        L.polyline(lineCoords, { color: '#F26A2E', weight: 3, dashArray: '6 6', opacity: 0.9 }).addTo(map);
      }

      const uniqueBounds = boundsPoints.filter((pt, idx) => boundsPoints.findIndex((o) => Math.hypot(o[0] - pt[0], o[1] - pt[1]) < 0.005) === idx);
      if (uniqueBounds.length >= 2) {
        map.fitBounds(L.latLngBounds(uniqueBounds), { padding: [36, 36], maxZoom: 12, animate: false });
      } else if (uniqueBounds.length === 1) {
        map.setView(uniqueBounds[0], 11, { animate: false });
      }
    } catch {
      /* coordinate header below remains accessible even if map canvas fails to initialize */
    }
    let ro;
    if (map && containerRef.current && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        try { map.invalidateSize({ pan: false }); } catch { /* noop */ }
      });
      ro.observe(containerRef.current);
    }
    return () => {
      try { ro?.disconnect(); } catch { /* noop */ }
      try { map?.remove(); } catch { /* ignore cleanup error */ }
    };
  }, [hasDest, hasPickup, pickupMatchesDest, destination, destLat, destLng, pickupLabel, pickupLat, pickupLng, validStops, t]);

  if (!hasDest && !hasPickup && !validStops.length) return null;

  const osmUrl = validStops.length >= 2
    ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${validStops.map((s) => `${Number(s.lat)}%2C${Number(s.lng)}`).join('%3B')}`
    : hasPickup && hasDest && !pickupMatchesDest
      ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${pickupLat}%2C${pickupLng}%3B${destLat}%2C${destLng}`
      : hasDest
        ? `https://www.openstreetmap.org/?mlat=${destLat}&mlon=${destLng}#map=11/${destLat}/${destLng}`
        : `https://www.openstreetmap.org/?mlat=${pickupLat}&mlon=${pickupLng}#map=11/${pickupLat}/${pickupLng}`;

  return (
    <div className={`overflow-hidden rounded-3xl border border-line bg-white ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-sm font-bold">
          {hasDest && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <MapPin className="size-4 shrink-0 text-brand" aria-hidden />
              <span className="min-w-0 break-words">{destination} ({destLat.toFixed(2)}, {destLng.toFixed(2)})</span>
            </span>
          )}
          {hasPickup && (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-subtle">
              <Navigation className="size-4 shrink-0 text-ink" aria-hidden />
              <span className="min-w-0 break-words">{t('map.pickup')}: {pickupLabel} ({pickupLat.toFixed(2)}, {pickupLng.toFixed(2)})</span>
            </span>
          )}
        </div>
        <a href={osmUrl} target="_blank" rel="noreferrer noopener" className="inline-flex shrink-0 items-center gap-1 text-xs font-extrabold text-brand-ink hover:underline">
          {t('map.openInOsm')} <ExternalLink className="size-3.5 shrink-0" aria-hidden />
        </a>
      </div>
      {tileError && (
        <p className="border-b border-line bg-warning-bg px-4 py-2 text-xs font-semibold text-[#6b4a0c] sm:px-5">
          {t('map.tilesUnavailable')}
        </p>
      )}
      <div className="relative z-0 isolate">
        <div ref={containerRef} className="h-[240px] max-h-[55dvh] w-full bg-sand sm:h-[260px] sm:max-h-none" aria-label={t('map.showing', { place: destination || '' })} />
      </div>
      {validStops.length >= 2 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line bg-ivory/60 px-4 py-2.5 text-xs font-semibold text-ink/80 sm:px-5">
          {validStops.map((s, idx) => (
            <span key={`${s.name}-${idx}`} className="inline-flex items-center gap-1.5">
              <span className="inline-grid size-4 shrink-0 place-items-center rounded-full bg-brand text-[10px] font-extrabold text-white">{idx + 1}</span>
              <span>{s.name}</span>
              {idx < validStops.length - 1 && <span className="text-subtle" aria-hidden>→</span>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
