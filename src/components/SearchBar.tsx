import { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { Camera, LocateFixed, MapPin, Search, X } from 'lucide-react';
import { apiUrl, fallbackGeocodeSearch, parseJsonResponse } from '../lib/http';

export interface UnifiedSearchResult {
  id: string;
  name: string;
  displayName: string;
  country: string;
  region: string;
  category: string;
  zoomHint?: number;
  lat?: number;
  lng?: number;
  googlePrediction?: google.maps.places.PlacePrediction;
}

interface SearchBarProps {
  hasMapsProvider: boolean;
  liveTracking: boolean;
  locatingNow: boolean;
  liveLabel: string;
  onSelectResult: (result: UnifiedSearchResult) => void;
  onOpenVision: () => void;
  onToggleLiveLocation: () => void;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('429') ||
    msg.includes('Quota') ||
    msg.includes('OverQuota')
  );
}

/* Headless bridge only mounted inside <APIProvider> */
function GooglePlacesFetcher({
  query,
  onResults,
  onFallbackToOsm,
}: {
  query: string;
  onResults: (items: UnifiedSearchResult[], loading: boolean) => void;
  onFallbackToOsm: (q: string) => void;
}) {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const onResultsRef = useRef(onResults);
  onResultsRef.current = onResults;
  const onFallbackRef = useRef(onFallbackToOsm);
  onFallbackRef.current = onFallbackToOsm;

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      lastFetchedKeyRef.current = null;
      sessionTokenRef.current = null;
      onResultsRef.current([], false);
      return;
    }

    if (!placesLib) {
      const t = window.setTimeout(() => onFallbackRef.current(trimmed), 280);
      return () => window.clearTimeout(t);
    }

    if (lastFetchedKeyRef.current === trimmed) return;

    let cancelled = false;
    let completed = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = trimmed;
      onResultsRef.current([], true);

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current,
      })
        .then((res) => {
          if (cancelled) return;
          completed = true;
          const mapped: UnifiedSearchResult[] = (res.suggestions || [])
            .filter((s) => Boolean(s.placePrediction))
            .slice(0, 7)
            .map((s) => {
              const pred = s.placePrediction!;
              const mainText = pred.mainText?.text || pred.text.text;
              const secondary = pred.secondaryText?.text || '';
              return {
                id: `gp-${pred.placeId}`,
                name: mainText,
                displayName: pred.text.text,
                country: secondary.split(',').pop()?.trim() || '',
                region: secondary || pred.text.text,
                category: pred.types?.[0]?.replace(/_/g, ' ') || 'Place',
                googlePrediction: pred,
              };
            });
          if (mapped.length > 0) {
            onResultsRef.current(mapped, false);
          } else {
            onFallbackRef.current(trimmed);
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          completed = true;
          if (isQuotaError(err)) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          onFallbackRef.current(trimmed);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (!completed && lastFetchedKeyRef.current === trimmed) {
        lastFetchedKeyRef.current = null;
      }
    };
  }, [placesLib, query]);

  return null;
}

export function SearchBar({
  hasMapsProvider,
  liveTracking,
  locatingNow,
  liveLabel,
  onSelectResult,
  onOpenVision,
  onToggleLiveLocation,
}: SearchBarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState<UnifiedSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [focused, setFocused] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const osmTimerRef = useRef<number | null>(null);

  const runOsmSearch = useCallback(async (q: string) => {
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(apiUrl(`/api/geocode/search?q=${encodeURIComponent(q)}`));
      const json = await parseJsonResponse<{ results?: UnifiedSearchResult[] }>(res);
      setResults(json.results || []);
    } catch {
      const fallbackResults = await fallbackGeocodeSearch(q);
      setResults(fallbackResults);
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (hasMapsProvider) return;
    if (osmTimerRef.current) window.clearTimeout(osmTimerRef.current);
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    osmTimerRef.current = window.setTimeout(() => {
      void runOsmSearch(trimmed);
    }, 280);
    return () => {
      if (osmTimerRef.current) window.clearTimeout(osmTimerRef.current);
    };
  }, [hasMapsProvider, searchQuery, runOsmSearch]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setFocused(false);
        setHighlightedIdx(-1);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, []);

  const pickResult = useCallback(
    async (item: UnifiedSearchResult) => {
      setFocused(false);
      setHighlightedIdx(-1);
      setSearchQuery(item.name);

      if (item.googlePrediction) {
        try {
          const place = item.googlePrediction.toPlace();
          await place.fetchFields({
            fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
          });
          if (place.location) {
            onSelectResult({
              ...item,
              name: place.displayName || item.name,
              displayName: place.formattedAddress || item.displayName,
              lat: place.location.lat(),
              lng: place.location.lng(),
              zoomHint: 14,
            });
            return;
          }
        } catch (err) {
          if (isQuotaError(err)) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
        }
      }

      if (Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
        onSelectResult(item);
        return;
      }

      // Fallback geocode by name if Place details failed
      try {
        const res = await fetch(
          apiUrl(`/api/geocode/search?q=${encodeURIComponent(item.displayName)}`)
        );
        const json = await parseJsonResponse<{ results?: UnifiedSearchResult[] }>(res);
        const first = json.results?.[0];
        if (first) {
          onSelectResult(first);
          return;
        }
      } catch {
        // Fallback to direct Nominatim search when backend is unavailable
      }
      const fallback = await fallbackGeocodeSearch(item.displayName);
      if (fallback[0]) {
        onSelectResult(fallback[0]);
      }
    },
    [onSelectResult]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!focused || results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[highlightedIdx >= 0 ? highlightedIdx : 0];
      if (target) void pickResult(target);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-w-[220px] max-w-md pointer-events-auto"
    >
      {hasMapsProvider && (
        <GooglePlacesFetcher
          query={searchQuery}
          onResults={(items, isLoading) => {
            if (!isLoading) setResults(items);
            setSearching(isLoading);
          }}
          onFallbackToOsm={(q) => void runOsmSearch(q)}
        />
      )}

      <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white/95 dark:bg-[#0B1426]/95 border border-slate-200 dark:border-slate-700/70 shadow-xl">
        <div className="relative flex-1 flex items-center">
          <Search className="w-3.5 h-3.5 text-slate-400 ml-2.5 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={searchQuery}
            onFocus={() => setFocused(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setHighlightedIdx(-1);
              setFocused(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search Google Places, cities, landmarks... ( / )"
            className="w-full px-2.5 py-1.5 text-xs bg-transparent focus:outline-none placeholder:text-slate-400"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setResults([]);
                setHighlightedIdx(-1);
              }}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenVision}
          title="Identify landmark from photo"
          className="p-1.5 rounded-lg text-slate-500 hover:text-[#20D9C2] hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
          aria-label="Photo landmark identification"
        >
          <Camera className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onToggleLiveLocation}
          title="Toggle live GPS location"
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
            liveTracking
              ? 'bg-[#438BFF] text-white'
              : 'bg-slate-100 dark:bg-[#101D32] hover:text-[#438BFF] text-slate-700 dark:text-slate-200'
          }`}
        >
          <LocateFixed className={`w-3.5 h-3.5 ${locatingNow ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">
            {locatingNow
              ? 'Locating...'
              : liveTracking
              ? liveLabel
                ? liveLabel.split(',')[0]
                : 'Live GPS'
              : 'Live GPS'}
          </span>
        </button>
      </div>

      {focused && (results.length > 0 || searching) && (
        <div className="absolute left-0 right-0 mt-1.5 rounded-xl bg-white/98 dark:bg-[#0B1426]/98 border border-slate-200 dark:border-slate-700/70 shadow-2xl overflow-hidden z-50 max-h-72 overflow-y-auto">
          {searching ? (
            <div className="px-4 py-3 text-xs text-slate-500">Searching Google Places...</div>
          ) : (
            results.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setHighlightedIdx(idx)}
                onClick={() => void pickResult(item)}
                className={`w-full text-left px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800/70 last:border-0 text-xs transition-colors flex items-start gap-2.5 ${
                  highlightedIdx === idx
                    ? 'bg-[#20D9C2]/15 dark:bg-[#20D9C2]/15'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <MapPin className="w-3.5 h-3.5 text-[#20D9C2] mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate">{item.name}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {item.region}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
