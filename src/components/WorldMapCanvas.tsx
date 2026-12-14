import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APILoadingStatus,
  ColorScheme,
  InfoWindow,
  Map as GoogleMap,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { AlertTriangle, Compass, Eye, Navigation, X } from 'lucide-react';
import type {
  GeoLocation,
  JourneyStop,
  MapLayerVisibility,
  MapStyle,
  MemoryItem,
  NearbyPlace,
} from '../types/memorymap';
import { haversineKm } from '../lib/geo';

export interface WorldMapCanvasProps {
  mapStyle: MapStyle;
  selectedLocation: GeoLocation | null;
  savedLocations: GeoLocation[];
  memories: MemoryItem[];
  nearbyPlaces: NearbyPlace[];
  activeJourneyStops: JourneyStop[];
  replayPosition: { lat: number; lng: number; label: string } | null;
  userLocation: { lat: number; lng: number; accuracy?: number } | null;
  customMarkerMode: boolean;
  measureMode: boolean;
  measurePoints: Array<{ lat: number; lng: number }>;
  layerVisibility: MapLayerVisibility;
  showMemoriesOnMap: boolean;
  tilt3D?: boolean;
  mapsApiKey?: string;
  backendMode?: 'checking' | 'connected' | 'static-preview';
  onSwitchToGlobe?: () => void;
  streetViewTarget?: { lat: number; lng: number; name: string } | null;
  onCloseStreetView?: () => void;
  resizeTrigger?: string | boolean;
  onMapClick: (lat: number, lng: number) => void;
  onSelectLocation: (loc: GeoLocation) => void;
  onSelectMemory: (memory: MemoryItem) => void;
  onSelectNearby: (place: NearbyPlace) => void;
}

const DEFAULT_CENTER = { lat: 24, lng: 14 };
const DEFAULT_ZOOM = 2.6;

function triggerQuotaBannerIfError(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('429') ||
    msg.includes('Quota') ||
    msg.includes('OverQuota')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

/* Imperative overlays (Grid, Measurement Line, GPS Accuracy Circle, Journey Routes API Polyline) */
function MapImperativeOverlays({
  selectedLocation,
  userLocation,
  activeJourneyStops,
  measurePoints,
  layerVisibility,
  tilt3D,
  resizeTrigger,
}: {
  selectedLocation: GeoLocation | null;
  userLocation: { lat: number; lng: number; accuracy?: number } | null;
  activeJourneyStops: JourneyStop[];
  measurePoints: Array<{ lat: number; lng: number }>;
  layerVisibility: MapLayerVisibility;
  tilt3D: boolean;
  resizeTrigger?: string | boolean;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const coreLib = useMapsLibrary('core');

  const gridLinesRef = useRef<google.maps.Polyline[]>([]);
  const measureLineRef = useRef<google.maps.Polyline | null>(null);
  const gpsCircleRef = useRef<google.maps.Circle | null>(null);
  const journeyLinesRef = useRef<google.maps.Polyline[]>([]);

  const lastRouteKeyRef = useRef<string | null>(null);
  const routeInFlightRef = useRef<{
    key: string;
    promise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;
  } | null>(null);
  const lastFlownKeyRef = useRef<string | null>(null);

  // Resize notification when sidebars toggle
  useEffect(() => {
    if (!map) return;
    const t = window.setTimeout(() => {
      google.maps.event.trigger(map, 'resize');
    }, 180);
    return () => window.clearTimeout(t);
  }, [map, resizeTrigger]);

  // Smooth camera fly-to when selectedLocation changes
  useEffect(() => {
    if (!map || !selectedLocation) return;
    const key = `${selectedLocation.id}:${selectedLocation.lat.toFixed(5)},${selectedLocation.lng.toFixed(5)}`;
    if (lastFlownKeyRef.current === key) return;
    lastFlownKeyRef.current = key;

    const targetZoom = selectedLocation.zoomHint || 14;
    const currentZoom = map.getZoom() ?? 2;
    const nextZoom = currentZoom > targetZoom && targetZoom >= 12 ? currentZoom : targetZoom;
    map.panTo({ lat: selectedLocation.lat, lng: selectedLocation.lng });
    if (Math.abs(currentZoom - nextZoom) >= 0.4) {
      map.setZoom(nextZoom);
    }
  }, [map, selectedLocation?.id, selectedLocation?.lat, selectedLocation?.lng, selectedLocation?.zoomHint]);

  // 3D Building Tilt toggle
  useEffect(() => {
    if (!map) return;
    map.setTilt(tilt3D ? 45 : 0);
  }, [map, tilt3D]);

  // Latitude / Longitude Coordinate Grid
  useEffect(() => {
    gridLinesRef.current.forEach((l) => l.setMap(null));
    gridLinesRef.current = [];
    if (!map || !layerVisibility.grid) return;

    const created: google.maps.Polyline[] = [];
    for (let lat = -60; lat <= 60; lat += 30) {
      created.push(
        new google.maps.Polyline({
          map,
          path: [
            { lat, lng: -180 },
            { lat, lng: 0 },
            { lat, lng: 180 },
          ],
          geodesic: false,
          clickable: false,
          strokeColor: lat === 0 ? '#20D9C2' : '#438BFF',
          strokeWeight: lat === 0 ? 1.5 : 0.8,
          strokeOpacity: lat === 0 ? 0.5 : 0.25,
        })
      );
    }
    for (let lng = -150; lng <= 180; lng += 30) {
      created.push(
        new google.maps.Polyline({
          map,
          path: [
            { lat: -82, lng },
            { lat: 0, lng },
            { lat: 82, lng },
          ],
          geodesic: false,
          clickable: false,
          strokeColor: lng === 0 ? '#20D9C2' : '#438BFF',
          strokeWeight: lng === 0 ? 1.5 : 0.8,
          strokeOpacity: lng === 0 ? 0.5 : 0.25,
        })
      );
    }
    gridLinesRef.current = created;

    return () => {
      created.forEach((l) => l.setMap(null));
      gridLinesRef.current = [];
    };
  }, [map, layerVisibility.grid]);

  // Live GPS Accuracy Circle
  useEffect(() => {
    if (gpsCircleRef.current) {
      gpsCircleRef.current.setMap(null);
      gpsCircleRef.current = null;
    }
    if (!map || !userLocation || !userLocation.accuracy || userLocation.accuracy > 50000) {
      return;
    }
    const circle = new google.maps.Circle({
      map,
      center: { lat: userLocation.lat, lng: userLocation.lng },
      radius: userLocation.accuracy,
      strokeColor: '#438BFF',
      strokeOpacity: 0.7,
      strokeWeight: 1.5,
      fillColor: '#438BFF',
      fillOpacity: 0.14,
      clickable: false,
    });
    gpsCircleRef.current = circle;
    return () => {
      circle.setMap(null);
      gpsCircleRef.current = null;
    };
  }, [map, userLocation?.lat, userLocation?.lng, userLocation?.accuracy]);

  // Geodesic Measurement Polyline
  const measureKey = useMemo(
    () => measurePoints.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|'),
    [measurePoints]
  );

  useEffect(() => {
    if (measureLineRef.current) {
      measureLineRef.current.setMap(null);
      measureLineRef.current = null;
    }
    if (!map || measurePoints.length < 2) return;

    const line = new google.maps.Polyline({
      map,
      path: measurePoints.map((p) => ({ lat: p.lat, lng: p.lng })),
      geodesic: true,
      clickable: false,
      strokeColor: '#D6B875',
      strokeOpacity: 0.95,
      strokeWeight: 3,
    });
    measureLineRef.current = line;
    return () => {
      line.setMap(null);
      measureLineRef.current = null;
    };
  }, [map, measureKey]);

  // Journey Route via modern Routes API (Route.computeRoutes) with geodesic fallback
  const routeKey = useMemo(() => {
    if (!layerVisibility.route || activeJourneyStops.length === 0) return '';
    return activeJourneyStops
      .map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`)
      .join('->');
  }, [activeJourneyStops, layerVisibility.route]);

  useEffect(() => {
    if (!map) return;

    if (!routeKey) {
      journeyLinesRef.current.forEach((l) => l.setMap(null));
      journeyLinesRef.current = [];
      lastRouteKeyRef.current = null;
      return;
    }

    const stopsSnapshot = routeKey.split('->').map((pair) => {
      const [latStr, lngStr] = pair.split(',');
      return { lat: Number(latStr), lng: Number(lngStr) };
    });

    if (stopsSnapshot.length === 1) {
      journeyLinesRef.current.forEach((l) => l.setMap(null));
      journeyLinesRef.current = [];
      map.panTo(stopsSnapshot[0]);
      map.setZoom(12);
      lastRouteKeyRef.current = routeKey;
      return;
    }

    const drawGeodesicFallback = () => {
      journeyLinesRef.current.forEach((l) => l.setMap(null));
      const fallbackLine = new google.maps.Polyline({
        map,
        path: stopsSnapshot,
        geodesic: true,
        clickable: false,
        strokeColor: '#38BDF8',
        strokeOpacity: 0.9,
        strokeWeight: 3.5,
      });
      journeyLinesRef.current = [fallbackLine];
      if (coreLib) {
        const bounds = new coreLib.LatLngBounds();
        stopsSnapshot.forEach((pt) => bounds.extend(pt));
        map.fitBounds(bounds, 70);
      }
    };

    if (lastRouteKeyRef.current === routeKey) {
      journeyLinesRef.current.forEach((l) => {
        if (l.getMap() !== map) l.setMap(map);
      });
      return;
    }

    if (!routesLib) {
      drawGeodesicFallback();
      return;
    }

    // Use Route.computeRoutes for road-snapped paths when <= 10 stops and within regional distance
    const canTryRoadRoute = stopsSnapshot.length >= 2 && stopsSnapshot.length <= 10;
    if (!canTryRoadRoute) {
      lastRouteKeyRef.current = routeKey;
      drawGeodesicFallback();
      return;
    }

    let cancelled = false;
    const reuse = routeInFlightRef.current?.key === routeKey;
    let activePromise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;

    if (reuse && routeInFlightRef.current) {
      activePromise = routeInFlightRef.current.promise;
    } else {
      journeyLinesRef.current.forEach((l) => l.setMap(null));
      journeyLinesRef.current = [];

      const origin = stopsSnapshot[0];
      const destination = stopsSnapshot[stopsSnapshot.length - 1];
      const intermediates = stopsSnapshot.slice(1, -1).map((pt) => ({ location: pt }));

      const request: google.maps.routes.ComputeRoutesRequest = {
        origin,
        destination,
        ...(intermediates.length > 0 ? { intermediates } : {}),
        travelMode: 'DRIVING',
        fields: ['path', 'viewport'],
      };

      activePromise = routesLib.Route.computeRoutes(request);
      routeInFlightRef.current = { key: routeKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (routeInFlightRef.current?.key === routeKey) {
          routeInFlightRef.current = null;
        }
        lastRouteKeyRef.current = routeKey;

        if (!routes || routes.length === 0) {
          drawGeodesicFallback();
          return;
        }
        const route = routes[0];
        const polylines = route.createPolylines();
        polylines.forEach((p: google.maps.Polyline) => {
          p.setOptions({
            strokeColor: '#38BDF8',
            strokeOpacity: 0.92,
            strokeWeight: 4,
            clickable: false,
          });
          p.setMap(map);
        });
        journeyLinesRef.current = polylines;
        if (route.viewport) {
          map.fitBounds(route.viewport, 65);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (routeInFlightRef.current?.key === routeKey) {
          routeInFlightRef.current = null;
        }
        lastRouteKeyRef.current = routeKey;
        triggerQuotaBannerIfError(err);
        drawGeodesicFallback();
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, coreLib, routeKey]);

  useEffect(() => {
    return () => {
      journeyLinesRef.current.forEach((l) => l.setMap(null));
      journeyLinesRef.current = [];
    };
  }, []);

  return null;
}

/* Interactive 360° Google Street View Overlay */
function StreetViewModalOverlay({
  target,
  onClose,
}: {
  target: { lat: number; lng: number; name: string };
  onClose: () => void;
}) {
  const streetViewLib = useMapsLibrary('streetView');
  const panoDivRef = useRef<HTMLDivElement | null>(null);
  const panoInstanceRef = useRef<google.maps.StreetViewPanorama | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [panoAddress, setPanoAddress] = useState<string>('');

  const targetLat = target.lat;
  const targetLng = target.lng;

  useEffect(() => {
    if (!streetViewLib) return;
    let cancelled = false;
    setStatus('loading');
    setPanoAddress('');

    const sv = new streetViewLib.StreetViewService();
    sv.getPanorama({
      location: { lat: targetLat, lng: targetLng },
      radius: 250,
      preference: streetViewLib.StreetViewPreference.NEAREST,
      source: streetViewLib.StreetViewSource.DEFAULT,
    })
      .then(({ data }) => {
        if (cancelled || !panoDivRef.current || !data.location?.pano) {
          if (!cancelled) setStatus('unavailable');
          return;
        }
        setPanoAddress(data.location.description || data.location.shortDescription || '');
        const pano = new streetViewLib.StreetViewPanorama(panoDivRef.current, {
          pano: data.location.pano,
          pov: { heading: 0, pitch: 2 },
          visible: true,
          addressControl: false,
          enableCloseButton: false,
          fullscreenControl: true,
          zoomControl: true,
          motionTracking: false,
        });
        panoInstanceRef.current = pano;
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        triggerQuotaBannerIfError(err);
        setStatus('unavailable');
      });

    return () => {
      cancelled = true;
      if (panoInstanceRef.current) {
        panoInstanceRef.current.setVisible(false);
        panoInstanceRef.current = null;
      }
    };
  }, [streetViewLib, targetLat, targetLng]);

  return (
    <div className="absolute inset-0 z-30 bg-[#080E1C] flex flex-col">
      <div className="h-12 px-4 bg-[#0B1426] border-b border-white/10 flex items-center justify-between gap-3 shrink-0 text-white">
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-4 h-4 text-[#20D9C2] shrink-0" />
          <span className="text-xs font-semibold truncate">
            360° Street View · {target.name}
          </span>
          {panoAddress && (
            <span className="hidden sm:inline text-[11px] text-slate-400 truncate">
              ({panoAddress})
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] text-xs font-semibold flex items-center gap-1.5 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
          <span>Back to Map</span>
        </button>
      </div>

      <div className="relative flex-1 w-full min-h-[240px]">
        <div ref={panoDivRef} className="w-full h-full" />

        {status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#080E1C] text-xs text-slate-300">
            Loading 360° Street View imagery...
          </div>
        )}

        {status === 'unavailable' && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#080E1C] p-6">
            <div className="max-w-sm text-center space-y-3 p-6 rounded-2xl bg-[#101D32] border border-white/10 shadow-xl">
              <Compass className="w-8 h-8 text-[#D6B875] mx-auto" />
              <h4 className="font-display text-sm font-semibold text-white">
                No Street View Within 250 m
              </h4>
              <p className="text-xs text-slate-400 leading-relaxed">
                Google Street View ground imagery is not published directly at{' '}
                <span className="font-mono text-slate-200">
                  {target.lat.toFixed(4)}°, {target.lng.toFixed(4)}°
                </span>
                . Drag the yellow Pegman icon on the map onto any highlighted blue road to drop into Street View.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-[#20D9C2] text-[#080E1C] text-xs font-semibold"
              >
                Return to Map
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function WorldMapCanvas({
  mapStyle,
  selectedLocation,
  savedLocations,
  memories,
  nearbyPlaces,
  activeJourneyStops,
  replayPosition,
  userLocation,
  customMarkerMode,
  measureMode,
  measurePoints,
  layerVisibility,
  showMemoriesOnMap,
  tilt3D = false,
  mapsApiKey,
  backendMode = 'checking',
  onSwitchToGlobe,
  streetViewTarget = null,
  onCloseStreetView,
  resizeTrigger,
  onMapClick,
  onSelectLocation,
  onSelectMemory,
  onSelectNearby,
}: WorldMapCanvasProps) {
  const apiStatus = useApiLoadingStatus();
  const resolvedApiKey =
    mapsApiKey || (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

  const [hoveredTooltip, setHoveredTooltip] = useState<{
    id: string;
    title: string;
    subtitle?: string;
    lat: number;
    lng: number;
  } | null>(null);

  useEffect(() => {
    if (apiStatus === APILoadingStatus.AUTH_FAILURE) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  }, [apiStatus]);

  const handleMapClick = useCallback(
    (ev: { detail: { latLng: google.maps.LatLngLiteral | null } }) => {
      if (ev.detail.latLng) {
        setHoveredTooltip(null);
        onMapClick(ev.detail.latLng.lat, ev.detail.latLng.lng);
      }
    },
    [onMapClick]
  );

  const measureDistances = useMemo(() => {
    const out: string[] = [];
    let running = 0;
    measurePoints.forEach((pt, idx) => {
      if (idx === 0) {
        out.push('Origin');
      } else {
        running += haversineKm(
          measurePoints[idx - 1].lat,
          measurePoints[idx - 1].lng,
          pt.lat,
          pt.lng
        );
        out.push(`${running.toFixed(2)} km`);
      }
    });
    return out;
  }, [measurePoints]);

  if (!resolvedApiKey) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 dark:bg-[#080E1C] p-6">
        <div className="max-w-md text-center space-y-3 p-6 rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 shadow-xl">
          <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
          <h3 className="font-display text-sm font-semibold">Google Maps Key Not Configured</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {backendMode === 'static-preview' ? (
              <>
                Public static Share previews withhold your private API secrets and backend routes.
                Deploy the full-stack app to Cloud Run with{' '}
                <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> and{' '}
                <span className="font-mono">GEMINI_API_KEY</span> configured to enable live Google Maps.
              </>
            ) : (
              <>
                Set <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> in your environment
                secrets (or Cloud Run variables) to render Google Maps, Street View 360°, and route
                geometry.
              </>
            )}
          </p>
          {onSwitchToGlobe && (
            <button
              type="button"
              onClick={onSwitchToGlobe}
              className="mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] text-xs font-semibold transition-colors"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Explore on 3D Globe Instead</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (apiStatus === APILoadingStatus.FAILED || apiStatus === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 dark:bg-[#080E1C] p-6">
        <div className="max-w-md text-center space-y-3 p-6 rounded-2xl bg-white dark:bg-[#101D32] border border-amber-500/40 shadow-xl">
          <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
          <h3 className="font-display text-sm font-semibold">Google Maps Unavailable</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Google Maps could not initialize (check API quota, referrer restrictions, or network
            connection). Switch to the 3D Globe view to keep exploring.
          </p>
          {onSwitchToGlobe && (
            <button
              type="button"
              onClick={onSwitchToGlobe}
              className="mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] text-xs font-semibold transition-colors"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Switch to 3D Globe</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const mapTypeId = mapStyle === 'satellite' ? 'hybrid' : 'roadmap';
  const colorScheme = mapStyle === 'dark' ? ColorScheme.DARK : ColorScheme.LIGHT;

  return (
    <div
      className={`relative w-full h-full z-0 ${
        customMarkerMode || measureMode ? 'cursor-crosshair' : ''
      }`}
    >
      <GoogleMap
        key={mapStyle === 'dark' ? 'gmap-dark' : 'gmap-standard'}
        mapId="DEMO_MAP_ID"
        defaultCenter={
          selectedLocation
            ? { lat: selectedLocation.lat, lng: selectedLocation.lng }
            : DEFAULT_CENTER
        }
        defaultZoom={selectedLocation ? selectedLocation.zoomHint || 14 : DEFAULT_ZOOM}
        mapTypeId={mapTypeId}
        colorScheme={colorScheme}
        gestureHandling="greedy"
        disableDefaultUI={true}
        zoomControl={true}
        streetViewControl={true}
        rotateControl={true}
        scaleControl={true}
        clickableIcons={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        onClick={handleMapClick}
        className="w-full h-full"
        style={{ width: '100%', height: '100%' }}
      >
        <MapImperativeOverlays
          selectedLocation={selectedLocation}
          userLocation={userLocation}
          activeJourneyStops={activeJourneyStops}
          measurePoints={measurePoints}
          layerVisibility={layerVisibility}
          tilt3D={tilt3D}
          resizeTrigger={resizeTrigger}
        />

        {/* Saved Locations */}
        {layerVisibility.saved &&
          savedLocations.map((loc) => {
            const isSelected = selectedLocation?.id === loc.id;
            return (
              <AdvancedMarker
                key={`saved-${loc.id}`}
                position={{ lat: loc.lat, lng: loc.lng }}
                title={loc.name}
                zIndex={isSelected ? 750 : 300}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectLocation(loc);
                  setHoveredTooltip({
                    id: `saved-${loc.id}`,
                    title: loc.name,
                    subtitle: loc.category,
                    lat: loc.lat,
                    lng: loc.lng,
                  });
                }}
              >
                <div className="relative flex items-center justify-center w-7 h-7 cursor-pointer">
                  {isSelected && (
                    <span className="mm-marker-ring absolute inset-0 rounded-full border-2 border-[#20D9C2]" />
                  )}
                  <span
                    className={`rounded-full bg-[#20D9C2] border-2 border-[#080E1C] shadow-[0_2px_10px_rgba(32,217,194,0.6)] ${
                      isSelected ? 'w-3.5 h-3.5' : 'w-3 h-3'
                    }`}
                  />
                </div>
              </AdvancedMarker>
            );
          })}

        {/* Active Selected Coordinate (when not saved) */}
        {selectedLocation && !savedLocations.some((l) => l.id === selectedLocation.id) && (
          <AdvancedMarker
            key={`selected-${selectedLocation.id}`}
            position={{ lat: selectedLocation.lat, lng: selectedLocation.lng }}
            title={selectedLocation.name}
            zIndex={800}
            onClick={(e) => {
              e.stopPropagation();
              setHoveredTooltip({
                id: `sel-${selectedLocation.id}`,
                title: selectedLocation.name,
                subtitle: selectedLocation.category,
                lat: selectedLocation.lat,
                lng: selectedLocation.lng,
              });
            }}
          >
            <div className="relative flex items-center justify-center w-8 h-8 cursor-pointer">
              <span className="mm-marker-ring absolute inset-0 rounded-full border-2 border-[#20D9C2]" />
              <span className="w-3.5 h-3.5 rounded-full bg-[#20D9C2] border-2 border-white shadow-[0_2px_14px_rgba(32,217,194,0.75)]" />
            </div>
          </AdvancedMarker>
        )}

        {/* Nearby Landmarks */}
        {layerVisibility.nearby &&
          nearbyPlaces.map((place) => (
            <AdvancedMarker
              key={`nearby-${place.id}`}
              position={{ lat: place.lat, lng: place.lng }}
              title={`${place.name} (${place.category})`}
              zIndex={220}
              onClick={(e) => {
                e.stopPropagation();
                onSelectNearby(place);
                setHoveredTooltip({
                  id: `nearby-${place.id}`,
                  title: place.name,
                  subtitle: place.category,
                  lat: place.lat,
                  lng: place.lng,
                });
              }}
            >
              <div className="flex items-center justify-center w-5 h-5 cursor-pointer">
                <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8] border-2 border-[#080E1C] shadow-[0_2px_8px_rgba(56,189,248,0.55)]" />
              </div>
            </AdvancedMarker>
          ))}

        {/* Personal Memories */}
        {showMemoriesOnMap &&
          layerVisibility.memories &&
          memories.map((mem) => (
            <AdvancedMarker
              key={`mem-${mem.id}`}
              position={{ lat: mem.lat, lng: mem.lng }}
              title={`Memory: ${mem.title}`}
              zIndex={450}
              onClick={(e) => {
                e.stopPropagation();
                onSelectMemory(mem);
                setHoveredTooltip({
                  id: `mem-${mem.id}`,
                  title: mem.title,
                  subtitle: `${mem.locationName} · ${mem.date}`,
                  lat: mem.lat,
                  lng: mem.lng,
                });
              }}
            >
              <div className="flex items-center justify-center w-6 h-6 cursor-pointer">
                <span className="w-3 h-3 rounded-[3px] rotate-45 bg-[#D6B875] border-2 border-[#080E1C] shadow-[0_2px_10px_rgba(214,184,117,0.7)]" />
              </div>
            </AdvancedMarker>
          ))}

        {/* Live GPS Beacon */}
        {userLocation && (
          <AdvancedMarker
            position={{ lat: userLocation.lat, lng: userLocation.lng }}
            title="Your Live GPS Location"
            zIndex={900}
          >
            <div className="relative flex items-center justify-center w-8 h-8">
              <span className="mm-marker-ring absolute inset-0 rounded-full border-2 border-[#438BFF]" />
              <span className="w-3.5 h-3.5 rounded-full bg-[#438BFF] border-2 border-white shadow-[0_2px_12px_rgba(67,139,255,0.85)]" />
            </div>
          </AdvancedMarker>
        )}

        {/* Active Journey Numbered Stops */}
        {layerVisibility.route &&
          activeJourneyStops.map((stop, idx) => (
            <AdvancedMarker
              key={`stop-${stop.day}-${stop.order}-${idx}`}
              position={{ lat: stop.lat, lng: stop.lng }}
              title={`Stop ${idx + 1}: ${stop.name}`}
              zIndex={620}
              onClick={(e) => {
                e.stopPropagation();
                setHoveredTooltip({
                  id: `stop-${idx}`,
                  title: `Stop ${idx + 1}: ${stop.name}`,
                  subtitle: `Day ${stop.day} · ${stop.estimatedDuration}`,
                  lat: stop.lat,
                  lng: stop.lng,
                });
              }}
            >
              <div className="w-6 h-6 rounded-full bg-[#0284C7] text-white font-mono text-[11px] font-bold border-2 border-sky-100 shadow-md flex items-center justify-center cursor-pointer">
                {idx + 1}
              </div>
            </AdvancedMarker>
          ))}

        {/* Distance Measure Waypoints */}
        {measurePoints.map((pt, idx) => (
          <AdvancedMarker
            key={`measure-${idx}`}
            position={{ lat: pt.lat, lng: pt.lng }}
            zIndex={700}
          >
            <div className="flex flex-col items-center -translate-y-2">
              <div className="px-2 py-0.5 mb-1 rounded bg-[#0B1426]/95 border border-[#D6B875]/60 text-[10px] font-mono text-[#D6B875] whitespace-nowrap shadow">
                {measureDistances[idx]}
              </div>
              <span className="w-3 h-3 rounded-full bg-[#D6B875] border-2 border-[#080E1C] shadow" />
            </div>
          </AdvancedMarker>
        ))}

        {/* Journey Replay Active Beacon */}
        {replayPosition && (
          <AdvancedMarker
            position={{ lat: replayPosition.lat, lng: replayPosition.lng }}
            zIndex={1000}
          >
            <div className="flex flex-col items-center -translate-y-3">
              <div className="px-2.5 py-1 mb-1.5 rounded-md bg-[#0B1426]/95 border border-amber-400/70 text-[11px] font-medium text-amber-200 whitespace-nowrap shadow-lg flex items-center gap-1.5">
                <Navigation className="w-3 h-3 text-amber-400" />
                <span>{replayPosition.label}</span>
              </div>
              <div className="relative flex items-center justify-center w-8 h-8">
                <span className="mm-marker-ring absolute inset-0 rounded-full border-2 border-amber-400" />
                <span className="w-4 h-4 rounded-full bg-amber-400 border-2 border-white shadow-[0_0_16px_rgba(245,158,11,0.9)]" />
              </div>
            </div>
          </AdvancedMarker>
        )}

        {/* InfoWindow on clicked pin */}
        {hoveredTooltip && (
          <InfoWindow
            position={{ lat: hoveredTooltip.lat, lng: hoveredTooltip.lng }}
            pixelOffset={[0, -18]}
            onCloseClick={() => setHoveredTooltip(null)}
          >
            <div className="px-1 py-0.5 text-slate-900 max-w-[200px]">
              <div className="text-xs font-semibold leading-snug">{hoveredTooltip.title}</div>
              {hoveredTooltip.subtitle && (
                <div className="text-[11px] text-slate-500 mt-0.5">{hoveredTooltip.subtitle}</div>
              )}
            </div>
          </InfoWindow>
        )}
      </GoogleMap>

      {/* Embedded Interactive 360° Google Street View Overlay */}
      {streetViewTarget && onCloseStreetView && (
        <StreetViewModalOverlay target={streetViewTarget} onClose={onCloseStreetView} />
      )}
    </div>
  );
}
