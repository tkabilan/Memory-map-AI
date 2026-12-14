import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Compass,
  ExternalLink,
  MapPin,
  MessageSquare,
  Radar,
  RefreshCw,
} from 'lucide-react';
import type { GeoLocation, NearbyPlace } from '../types/memorymap';
import { isSafeHttpUrl } from '../lib/geo';
import { ApiUnavailableError, apiUrl, fallbackNearbyPlaces, parseJsonResponse } from '../lib/http';

interface HiddenGemsWorkspaceProps {
  selectedLocation: GeoLocation | null;
  nearbyPlaces: NearbyPlace[];
  savedLocations: GeoLocation[];
  onUpdateNearbyPlaces: (places: NearbyPlace[]) => void;
  onShowOnMap: (place: NearbyPlace) => void;
  onExploreWithAi: (place: NearbyPlace) => void;
  onToggleSavePlace: (place: NearbyPlace) => void;
}

const GEM_CATEGORIES = [
  'All',
  'Hidden Historical Place',
  'Local Landmark',
  'Natural Location',
  'Cultural Destination',
  'Notable Architecture',
  'College & University',
];

const RADIUS_OPTIONS = [
  { label: '2 km', meters: 2000 },
  { label: '5 km', meters: 5000 },
  { label: '10 km', meters: 10000 },
];

export function HiddenGemsWorkspace({
  selectedLocation,
  nearbyPlaces,
  savedLocations,
  onUpdateNearbyPlaces,
  onShowOnMap,
  onExploreWithAi,
  onToggleSavePlace,
}: HiddenGemsWorkspaceProps) {
  const [category, setCategory] = useState('All');
  const [radiusMeters, setRadiusMeters] = useState(8000);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const scanNearby = async (cat: string, radiusVal = radiusMeters) => {
    if (!selectedLocation) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        apiUrl(
          `/api/places/nearby?lat=${selectedLocation.lat}&lng=${selectedLocation.lng}&radius=${radiusVal}&category=${encodeURIComponent(
            cat === 'All' ? 'all' : cat
          )}`
        )
      );
      const json = await parseJsonResponse<{ places?: NearbyPlace[] }>(res);
      onUpdateNearbyPlaces(json.places || []);
    } catch (err) {
      if (err instanceof ApiUnavailableError || err instanceof TypeError) {
        const fb = await fallbackNearbyPlaces(selectedLocation.lat, selectedLocation.lng, radiusVal);
        if (fb.length > 0) {
          onUpdateNearbyPlaces(fb);
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Unable to scan real places nearby.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setFailedImages({});
    if (!selectedLocation) return;
    const needsEnrichment =
      nearbyPlaces.length === 0 ||
      nearbyPlaces.every((p) => p.category === 'Nearby Place' || !p.description);
    if (needsEnrichment) {
      scanNearby(category, radiusMeters);
    }
  }, [selectedLocation?.id]);

  const filtered =
    category === 'All'
      ? nearbyPlaces
      : nearbyPlaces.filter((p) =>
          p.category.toLowerCase().includes(category.toLowerCase())
        );

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-[#080E1C] text-slate-900 dark:text-slate-100 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-4 shrink-0 bg-white/60 dark:bg-[#0B1426]/60 backdrop-blur-md">
        <div>
          <h2 className="font-display text-lg font-semibold flex items-center gap-2">
            <Radar className="w-5 h-5 text-[#20D9C2]" />
            <span>Hidden Gems Radar</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Documented landmarks, campuses, architecture, and cultural sites near{' '}
            {selectedLocation ? selectedLocation.name : 'your selected map point'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#101D32] border border-slate-200 dark:border-white/10">
            {RADIUS_OPTIONS.map((opt) => (
              <button
                key={opt.meters}
                type="button"
                onClick={() => {
                  setRadiusMeters(opt.meters);
                  if (selectedLocation) scanNearby(category, opt.meters);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-mono tabular-nums transition-colors ${
                  radiusMeters === opt.meters
                    ? 'bg-white dark:bg-[#080E1C] text-slate-900 dark:text-white shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => scanNearby(category, radiusMeters)}
            disabled={loading || !selectedLocation}
            className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs flex items-center gap-1.5 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Scanning Area...' : 'Scan Area'}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-[#101D32] border border-slate-200 dark:border-white/10 overflow-x-auto max-w-full">
          {GEM_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                category === cat
                  ? 'bg-white dark:bg-[#080E1C] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 animate-pulse">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="h-64 rounded-xl bg-slate-200 dark:bg-[#101D32]" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-3 border border-dashed border-slate-300 dark:border-white/15 rounded-2xl bg-white/40 dark:bg-[#101D32]/35 max-w-xl mx-auto">
            <Compass className="w-9 h-9 text-[#20D9C2] mx-auto" />
            <div className="text-sm font-semibold">
              {selectedLocation ? 'No documented places in this filter' : 'Pick any destination on the map first'}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              Select any city or landmark on the Explore World map, or switch to &quot;All&quot; and click Scan Area to discover nearby sites.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {filtered.map((place) => {
              const isSaved = savedLocations.some((l) => l.id === place.id);
              const showImage = Boolean(place.imageUrl) && !failedImages[place.id];
              return (
                <article
                  key={place.id}
                  className="rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 hover:border-[#20D9C2]/60 transition-colors overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className="h-40 bg-[#080E1C] relative overflow-hidden">
                      {showImage ? (
                        <img
                          src={place.imageUrl}
                          alt={place.name}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImages((prev) => ({ ...prev, [place.id]: true }))
                          }
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#132544] to-[#080E1C]">
                          <MapPin className="w-6 h-6 text-[#20D9C2]/80 mb-1" />
                          <span className="font-mono text-[11px] text-[#20D9C2] tabular-nums">
                            {place.lat.toFixed(3)}°, {place.lng.toFixed(3)}°
                          </span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleSavePlace(place)}
                        title={isSaved ? 'Saved to Places' : 'Save location'}
                        className="absolute top-2.5 right-2.5 w-8 h-8 rounded-lg bg-[#080E1C]/75 hover:bg-[#080E1C] text-white border border-white/15 flex items-center justify-center transition-colors"
                        aria-label={isSaved ? 'Remove from saved places' : 'Save place'}
                      >
                        {isSaved ? (
                          <BookmarkCheck className="w-4 h-4 text-[#20D9C2]" />
                        ) : (
                          <Bookmark className="w-4 h-4 text-slate-300" />
                        )}
                      </button>
                    </div>
                    <div className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="text-[#20D9C2] font-medium truncate">
                          {place.category}
                        </span>
                        <span className="font-mono tabular-nums shrink-0">
                          {(place.distanceMeters / 1000).toFixed(2)} km
                        </span>
                      </div>
                      <h3 className="font-display text-sm font-semibold line-clamp-1">
                        {place.name}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                        {place.description}
                      </p>
                    </div>
                  </div>

                  <div className="px-4 py-3 border-t border-slate-100 dark:border-white/10 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onShowOnMap(place)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/50 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <MapPin className="w-3 h-3 text-[#20D9C2]" />
                        <span>Map</span>
                      </button>
                      {isSafeHttpUrl(place.sourceUrl) && (
                        <a
                          href={place.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-[#438BFF]"
                          title="Open Wikipedia record"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onExploreWithAi(place)}
                      className="px-3 py-1.5 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>Ask AI</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
