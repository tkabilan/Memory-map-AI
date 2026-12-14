import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Check,
  Clock,
  Compass,
  Copy,
  Droplets,
  ExternalLink,
  Eye,
  History,
  Image as ImageIcon,
  MapPin,
  MessageSquare,
  Mountain,
  Plus,
  Route,
  Ruler,
  Sun,
  Wind,
  X,
} from 'lucide-react';
import type {
  GeoLocation,
  NearbyPlace,
  PlacePhoto,
  PlaceWeather,
  SourceLink,
} from '../types/memorymap';
import { isSafeHttpUrl } from '../lib/geo';
import { apiUrl, fallbackPhotos, fallbackWeather, parseJsonResponse } from '../lib/http';

interface WhatHappenedData {
  summary: string;
  periods: Array<{ era: string; description: string }>;
  events: Array<{ year: string; title: string; detail: string; certainty?: string }>;
  notablePeople: Array<{ name: string; role: string }>;
  folkloreNote?: string;
}

interface LocationIntelligencePanelProps {
  location: GeoLocation;
  nearbyPlaces: NearbyPlace[];
  isSaved: boolean;
  isLoadingLocation: boolean;
  isLiveUserLocation?: boolean;
  onClose: () => void;
  onToggleSave: (loc: GeoLocation) => void;
  onAskAi: (prompt?: string) => void;
  onOpenTimeTravel: () => void;
  onFindNearby: () => void;
  onPlanJourney: () => void;
  onAddMemory: () => void;
  onMeasureFromHere: (loc: GeoLocation) => void;
  onSelectNearby: (place: NearbyPlace) => void;
  onOpenStreetView?: (loc: GeoLocation) => void;
}

type InfoTab = 'overview' | 'weather' | 'photos' | 'nearby';

export function LocationIntelligencePanel({
  location,
  nearbyPlaces,
  isSaved,
  isLoadingLocation,
  isLiveUserLocation = false,
  onClose,
  onToggleSave,
  onAskAi,
  onOpenTimeTravel,
  onFindNearby,
  onPlanJourney,
  onAddMemory,
  onMeasureFromHere,
  onSelectNearby,
  onOpenStreetView,
}: LocationIntelligencePanelProps) {
  const [activeTab, setActiveTab] = useState<InfoTab>('overview');
  const [whatHappenedOpen, setWhatHappenedOpen] = useState(false);
  const [whatHappenedLoading, setWhatHappenedLoading] = useState(false);
  const [whatHappenedError, setWhatHappenedError] = useState<string | null>(null);
  const [whatHappenedData, setWhatHappenedData] = useState<WhatHappenedData | null>(null);
  const [whatHappenedSources, setWhatHappenedSources] = useState<SourceLink[]>([]);
  const [followUpQuestion, setFollowUpQuestion] = useState('');
  const [imgError, setImgError] = useState(false);
  const [failedPhotoIds, setFailedPhotoIds] = useState<Record<string, boolean>>({});
  const [copiedCoords, setCopiedCoords] = useState(false);

  // Live weather + local time + Wikimedia photo strip
  const [weather, setWeather] = useState<PlaceWeather | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [photos, setPhotos] = useState<PlacePhoto[]>([]);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<PlacePhoto | null>(null);

  useEffect(() => {
    setImgError(false);
    setFailedPhotoIds({});
    setWhatHappenedOpen(false);
    setWhatHappenedData(null);
    setActiveTab('overview');
    setWeather(null);
    setPhotos([]);
    setLightboxPhoto(null);

    let cancelled = false;
    setWeatherLoading(true);
    fetch(apiUrl(`/api/place/weather?lat=${location.lat}&lng=${location.lng}`))
      .then((r) => parseJsonResponse<{ weather?: PlaceWeather }>(r))
      .then((d) => {
        if (!cancelled && d.weather) setWeather(d.weather);
      })
      .catch(async () => {
        const fb = await fallbackWeather(location.lat, location.lng);
        if (!cancelled && fb) setWeather(fb);
      })
      .finally(() => {
        if (!cancelled) setWeatherLoading(false);
      });

    setPhotosLoading(true);
    fetch(apiUrl(`/api/place/photos?lat=${location.lat}&lng=${location.lng}`))
      .then((r) => parseJsonResponse<{ photos?: PlacePhoto[] }>(r))
      .then((d) => {
        if (!cancelled && Array.isArray(d.photos)) setPhotos(d.photos);
      })
      .catch(async () => {
        const fb = await fallbackPhotos(location.lat, location.lng);
        if (!cancelled && fb.length > 0) setPhotos(fb);
      })
      .finally(() => {
        if (!cancelled) setPhotosLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [location.id, location.lat, location.lng]);

  const handleWhatHappenedHere = async () => {
    setWhatHappenedOpen(true);
    setWhatHappenedLoading(true);
    setWhatHappenedError(null);
    try {
      const res = await fetch(apiUrl('/api/ai/what-happened-here'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location }),
      });
      const json = await parseJsonResponse<{
        data: WhatHappenedData;
        sources?: SourceLink[];
      }>(res);
      setWhatHappenedData(json.data);
      setWhatHappenedSources(json.sources || []);
    } catch (err) {
      setWhatHappenedError(
        err instanceof Error ? err.message : 'Unable to retrieve historical briefing.'
      );
    } finally {
      setWhatHappenedLoading(false);
    }
  };

  const handleCopyCoords = () => {
    const coordText = `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`;
    navigator.clipboard?.writeText(coordText).catch(() => {});
    setCopiedCoords(true);
    setTimeout(() => setCopiedCoords(false), 1800);
  };

  const streetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${location.lat},${location.lng}`;
  const heroPhoto = location.imageUrl || photos[0]?.thumbUrl;
  const visiblePhotos = photos.filter((p) => !failedPhotoIds[p.id]);

  return (
    <div className="relative w-full max-w-[388px] max-h-[calc(100vh-11.5rem)] lg:max-h-[calc(100vh-6.2rem)] flex flex-col rounded-2xl bg-white/95 dark:bg-[#0F1B30]/94 backdrop-blur-2xl border border-slate-200/90 dark:border-white/12 shadow-[0_24px_60px_rgba(2,6,23,0.55)] overflow-hidden text-slate-900 dark:text-slate-100 transition-all duration-200">
      {/* Header Media */}
      <div className="relative h-40 shrink-0 bg-[#080E1C] overflow-hidden">
        {heroPhoto && !imgError ? (
          <img
            src={heroPhoto}
            alt={location.name}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#132544] via-[#0B1426] to-[#080E1C] px-4 text-center">
            <Compass className="w-6 h-6 text-[#20D9C2]/80 mb-1.5" />
            <span className="text-[11px] font-mono text-slate-300 tabular-nums">
              {location.lat.toFixed(4)}°, {location.lng.toFixed(4)}°
            </span>
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#080E1C] via-[#080E1C]/40 to-transparent" />

        {/* Live Climate Micro-Telemetry Top-Left */}
        {weather && (
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-[#080E1C]/75 backdrop-blur-md border border-white/15 text-[11px] text-white flex items-center gap-2 font-mono tabular-nums">
            <Sun className="w-3.5 h-3.5 text-[#D6B875]" />
            <span>{weather.temperatureC}°C</span>
            <span className="text-slate-400">·</span>
            <span className="font-sans text-slate-200 truncate max-w-[110px]">
              {weather.localTime || weather.condition}
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          aria-label="Close location panel"
          className="absolute top-3 right-3 w-7 h-7 rounded-lg bg-[#080E1C]/70 hover:bg-[#080E1C] text-slate-200 border border-white/15 flex items-center justify-center transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>

        <div className="absolute bottom-3 left-4 right-4 text-white">
          <div className="text-[11px] font-medium text-[#20D9C2] flex items-center gap-1.5">
            <span>{isLiveUserLocation ? 'Live GPS Position' : location.category}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate text-slate-200">{location.country}</span>
          </div>
          <h3 className="font-display text-base font-semibold leading-snug truncate mt-0.5">
            {isLoadingLocation ? 'Resolving coordinates...' : location.name}
          </h3>
        </div>
      </div>

      {/* Segmented Intelligence Tabs */}
      <div className="px-3 pt-2.5 pb-2 border-b border-slate-200 dark:border-white/10 shrink-0">
        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#080E1C]/80 text-[11px] font-medium">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'weather', label: 'Climate' },
              { id: 'photos', label: `Photos${visiblePhotos.length ? ` (${visiblePhotos.length})` : ''}` },
              { id: 'nearby', label: `Nearby${nearbyPlaces.length ? ` (${nearbyPlaces.length})` : ''}` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`py-1.5 px-1.5 rounded-md truncate transition-colors ${
                activeTab === t.id
                  ? 'bg-white dark:bg-[#162744] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Intelligence Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* Primary Action Strip (always reachable) */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onAskAi()}
            className="py-2 px-3 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Ask AI</span>
          </button>
          <button
            type="button"
            onClick={handleWhatHappenedHere}
            className="py-2 px-3 rounded-lg bg-[#438BFF] hover:bg-[#5b9bff] text-white font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <History className="w-3.5 h-3.5" />
            <span>What Happened?</span>
          </button>
        </div>

        {/* Utility Action Bar */}
        <div className="grid grid-cols-5 gap-1.5">
          <button
            type="button"
            onClick={() => onToggleSave(location)}
            className="py-2 px-1 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#20D9C2]/60 flex flex-col items-center gap-1 text-[10px] transition-colors"
          >
            {isSaved ? (
              <BookmarkCheck className="w-3.5 h-3.5 text-[#20D9C2]" />
            ) : (
              <Bookmark className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>{isSaved ? 'Saved' : 'Save'}</span>
          </button>
          <button
            type="button"
            onClick={onAddMemory}
            className="py-2 px-1 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#D6B875]/60 flex flex-col items-center gap-1 text-[10px] transition-colors"
          >
            <Plus className="w-3.5 h-3.5 text-[#D6B875]" />
            <span>Memory</span>
          </button>
          <button
            type="button"
            onClick={onFindNearby}
            className="py-2 px-1 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#20D9C2]/60 flex flex-col items-center gap-1 text-[10px] transition-colors"
          >
            <MapPin className="w-3.5 h-3.5 text-[#20D9C2]" />
            <span>Nearby</span>
          </button>
          <button
            type="button"
            onClick={() => onMeasureFromHere(location)}
            className="py-2 px-1 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#D6B875]/60 flex flex-col items-center gap-1 text-[10px] transition-colors"
          >
            <Ruler className="w-3.5 h-3.5 text-[#D6B875]" />
            <span>Measure</span>
          </button>
          <button
            type="button"
            onClick={onPlanJourney}
            className="py-2 px-1 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#438BFF]/60 flex flex-col items-center gap-1 text-[10px] transition-colors"
          >
            <Route className="w-3.5 h-3.5 text-[#438BFF]" />
            <span>Journey</span>
          </button>
        </div>

        {activeTab === 'overview' && (
          <>
            <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-white/10">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-500 dark:text-slate-400">
                  Location & Coordinates
                </span>
                {onOpenStreetView ? (
                  <button
                    type="button"
                    onClick={() => onOpenStreetView(location)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#438BFF]/12 hover:bg-[#438BFF]/20 text-[11px] font-medium text-[#438BFF] transition-colors"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Street View 360°</span>
                  </button>
                ) : (
                  <a
                    href={streetViewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#438BFF] hover:underline"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Street View 360°</span>
                  </a>
                )}
              </div>
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                {location.fullAddress || location.region}
              </p>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {location.lat.toFixed(5)}°, {location.lng.toFixed(5)}°
                  {location.postalCode ? ` · ${location.postalCode}` : ''}
                </span>
                <button
                  type="button"
                  onClick={handleCopyCoords}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-[#20D9C2] transition-colors"
                >
                  {copiedCoords ? <Check className="w-3 h-3 text-[#20D9C2]" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedCoords ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-white/10">
              <div className="font-medium text-slate-500 dark:text-slate-400">Overview</div>
              <p className="leading-relaxed text-slate-700 dark:text-slate-300">
                {location.description}
              </p>
            </div>

            {location.historicalSummary && (
              <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-white/10">
                <div className="font-medium text-slate-500 dark:text-slate-400">
                  Regional & Historical Context
                </div>
                <p className="leading-relaxed text-slate-600 dark:text-slate-300">
                  {location.historicalSummary}
                </p>
              </div>
            )}

            {location.facts && location.facts.length > 0 && (
              <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-white/10">
                <div className="font-medium text-slate-500 dark:text-slate-400">Key Facts</div>
                <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                  {location.facts.map((fact, idx) => (
                    <li key={idx}>{fact}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {activeTab === 'weather' && (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-white/10">
            <div className="font-medium text-slate-500 dark:text-slate-400">
              Live Climate, Timezone & Elevation
            </div>
            {weatherLoading ? (
              <div className="h-28 rounded-xl bg-slate-100 dark:bg-[#080E1C]/70 animate-pulse" />
            ) : weather ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#080E1C]/80 border border-slate-200 dark:border-white/10 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {weather.condition} · Feels like {weather.apparentC}°C
                    </div>
                    <div className="font-mono text-2xl font-semibold text-[#20D9C2] tabular-nums mt-0.5">
                      {weather.temperatureC}°C
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-xs font-medium tabular-nums">
                      {weather.localTime}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {weather.timezone}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-[#080E1C]/70 border border-slate-200 dark:border-white/10">
                    <div className="flex items-center gap-1 text-[10px] text-slate-500">
                      <Droplets className="w-3 h-3 text-[#438BFF]" />
                      <span>Humidity</span>
                    </div>
                    <div className="font-mono text-sm font-semibold tabular-nums mt-1">
                      {weather.humidity}%
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-[#080E1C]/70 border border-slate-200 dark:border-white/10">
                    <div className="flex items-center gap-1 text-[10px] text-slate-500">
                      <Wind className="w-3 h-3 text-[#20D9C2]" />
                      <span>Wind</span>
                    </div>
                    <div className="font-mono text-sm font-semibold tabular-nums mt-1">
                      {weather.windKmh} km/h
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-[#080E1C]/70 border border-slate-200 dark:border-white/10">
                    <div className="flex items-center gap-1 text-[10px] text-slate-500">
                      <Mountain className="w-3 h-3 text-[#D6B875]" />
                      <span>Elevation</span>
                    </div>
                    <div className="font-mono text-sm font-semibold tabular-nums mt-1">
                      {weather.elevationMeters !== null ? `${weather.elevationMeters} m` : '—'}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-slate-500 dark:text-slate-400">
                Real-time climate data unavailable for this coordinate.
              </p>
            )}
          </div>
        )}

        {activeTab === 'photos' && (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-white/10">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-500 dark:text-slate-400">
                Geotagged Photography ({visiblePhotos.length})
              </span>
              {onOpenStreetView ? (
                <button
                  type="button"
                  onClick={() => onOpenStreetView(location)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#438BFF]/12 hover:bg-[#438BFF]/20 text-[11px] font-medium text-[#438BFF] transition-colors"
                >
                  <Eye className="w-3 h-3" />
                  <span>360° Street View</span>
                </button>
              ) : (
                <a
                  href={streetViewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-[#438BFF] hover:underline"
                >
                  <Eye className="w-3 h-3" />
                  <span>360° Street View</span>
                </a>
              )}
            </div>
            {photosLoading ? (
              <div className="grid grid-cols-2 gap-2 animate-pulse">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 rounded-lg bg-slate-200 dark:bg-[#080E1C]" />
                ))}
              </div>
            ) : visiblePhotos.length === 0 ? (
              <div className="py-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-white/10 space-y-2">
                <ImageIcon className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="text-slate-500 dark:text-slate-400">
                  No geotagged Commons photos found within 6 km.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {visiblePhotos.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => setLightboxPhoto(photo)}
                    className="group relative h-24 rounded-lg overflow-hidden bg-[#080E1C] border border-slate-200 dark:border-white/10 text-left"
                  >
                    <img
                      src={photo.thumbUrl}
                      alt={photo.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedPhotoIds((prev) => ({ ...prev, [photo.id]: true }))
                      }
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-1.5">
                      <div className="text-[10px] text-white truncate">{photo.title}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'nearby' && (
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-white/10">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-500 dark:text-slate-400">
                Nearby Documented Sites
              </span>
              <button
                type="button"
                onClick={onFindNearby}
                className="text-[11px] font-medium text-[#20D9C2] hover:underline"
              >
                Refresh Radar
              </button>
            </div>
            {nearbyPlaces.length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400 py-3">
                Click Nearby above to scan landmarks around this point.
              </p>
            ) : (
              <div className="space-y-1.5">
                {nearbyPlaces.slice(0, 8).map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    onClick={() => onSelectNearby(place)}
                    className="w-full text-left p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-white/5 border border-transparent hover:border-slate-200 dark:hover:border-white/10 flex items-center gap-2.5 transition-colors"
                  >
                    {place.imageUrl && !failedPhotoIds[place.id] ? (
                      <img
                        src={place.imageUrl}
                        alt={place.name}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedPhotoIds((prev) => ({ ...prev, [place.id]: true }))
                        }
                        className="w-10 h-10 rounded-md object-cover shrink-0 bg-[#080E1C]"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-md bg-slate-100 dark:bg-[#080E1C] flex items-center justify-center shrink-0">
                        <MapPin className="w-4 h-4 text-[#20D9C2]" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{place.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {place.category}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[#20D9C2] shrink-0 tabular-nums">
                      {(place.distanceMeters / 1000).toFixed(1)} km
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Footer Links */}
        <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-white/10">
          <button
            type="button"
            onClick={onOpenTimeTravel}
            className="inline-flex items-center gap-1.5 text-slate-500 hover:text-[#20D9C2] transition-colors"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Time Travel</span>
          </button>
          {isSafeHttpUrl(location.sourceUrl) && (
            <a
              href={location.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#438BFF] hover:underline"
            >
              <span>Wikipedia</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>

      {/* Photo Lightbox Overlay */}
      {lightboxPhoto && (
        <div className="absolute inset-0 z-40 bg-[#080E1C]/95 backdrop-blur-xl flex flex-col p-4 justify-between">
          <div className="flex items-center justify-between gap-2 text-white">
            <span className="text-xs font-medium truncate">{lightboxPhoto.title}</span>
            <button
              type="button"
              onClick={() => setLightboxPhoto(null)}
              className="p-1.5 rounded-lg hover:bg-white/10"
              aria-label="Close photo preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <img
            src={lightboxPhoto.fullUrl}
            alt={lightboxPhoto.title}
            referrerPolicy="no-referrer"
            onError={(e) => {
              if (e.currentTarget.src !== lightboxPhoto.thumbUrl) {
                e.currentTarget.src = lightboxPhoto.thumbUrl;
              }
            }}
            className="w-full max-h-64 object-contain rounded-lg my-auto"
          />
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Source: {lightboxPhoto.source}</span>
            {isSafeHttpUrl(lightboxPhoto.pageUrl) && (
              <a
                href={lightboxPhoto.pageUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[#20D9C2] hover:underline inline-flex items-center gap-1"
              >
                <span>Open Archive Page</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* What Happened Here Drawer */}
      {whatHappenedOpen && (
        <div className="absolute inset-0 z-30 bg-white dark:bg-[#0F1B30] flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-white/10">
            <div className="min-w-0">
              <div className="text-[11px] text-[#20D9C2] font-medium">
                Historical Briefing
              </div>
              <h4 className="font-display text-sm font-semibold truncate">{location.name}</h4>
            </div>
            <button
              type="button"
              onClick={() => setWhatHappenedOpen(false)}
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close briefing"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {whatHappenedLoading && (
              <div className="space-y-3 animate-pulse">
                <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-3/4" />
                <div className="h-16 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-24 bg-slate-200 dark:bg-slate-800 rounded" />
              </div>
            )}

            {whatHappenedError && (
              <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                {whatHappenedError}
              </div>
            )}

            {!whatHappenedLoading && whatHappenedData && (
              <>
                <p className="leading-relaxed text-slate-700 dark:text-slate-200">
                  {whatHappenedData.summary}
                </p>

                {whatHappenedData.periods?.length > 0 && (
                  <div className="space-y-2">
                    <h5 className="font-semibold text-slate-500 dark:text-slate-400">
                      Historical Periods
                    </h5>
                    {whatHappenedData.periods.map((p, i) => (
                      <div key={i} className="pb-2 border-b border-slate-200 dark:border-white/10">
                        <div className="font-medium text-[#20D9C2]">{p.era}</div>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5">{p.description}</p>
                      </div>
                    ))}
                  </div>
                )}

                {whatHappenedData.events?.length > 0 && (
                  <div className="space-y-2">
                    <h5 className="font-semibold text-slate-500 dark:text-slate-400">
                      Documented Events
                    </h5>
                    {whatHappenedData.events.map((ev, i) => (
                      <div key={i} className="pb-2 border-b border-slate-200 dark:border-white/10">
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums font-semibold text-[#438BFF]">
                            {ev.year}
                          </span>
                          <span className="font-medium">{ev.title}</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5">{ev.detail}</p>
                      </div>
                    ))}
                  </div>
                )}

                {whatHappenedData.notablePeople?.length > 0 && (
                  <div className="space-y-1">
                    <h5 className="font-semibold text-slate-500 dark:text-slate-400">
                      Historical Figures
                    </h5>
                    {whatHappenedData.notablePeople.map((person, i) => (
                      <div key={i} className="text-slate-700 dark:text-slate-200">
                        <span className="font-medium">{person.name}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="text-slate-500 dark:text-slate-400">{person.role}</span>
                      </div>
                    ))}
                  </div>
                )}

                {whatHappenedSources.length > 0 && (
                  <div className="space-y-1 pt-2 border-t border-slate-200 dark:border-white/10">
                    <h5 className="font-semibold text-slate-500 dark:text-slate-400">Sources</h5>
                    {whatHappenedSources.map(
                      (src, idx) =>
                        isSafeHttpUrl(src.uri) && (
                          <a
                            key={idx}
                            href={src.uri}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1 text-[#438BFF] hover:underline truncate"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span className="truncate">{src.title}</span>
                          </a>
                        )
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!followUpQuestion.trim()) return;
              const q = followUpQuestion.trim();
              setFollowUpQuestion('');
              setWhatHappenedOpen(false);
              onAskAi(q);
            }}
            className="p-3 border-t border-slate-200 dark:border-white/10 flex items-center gap-2"
          >
            <input
              type="text"
              value={followUpQuestion}
              onChange={(e) => setFollowUpQuestion(e.target.value)}
              placeholder="Ask a follow-up question..."
              className="flex-1 px-3 py-2 text-xs rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none"
            />
            <button
              type="submit"
              className="px-3 py-2 rounded-lg bg-[#20D9C2] text-[#080E1C] font-semibold text-xs"
            >
              Ask
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
