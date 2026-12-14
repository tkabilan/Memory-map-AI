import { useEffect, useState } from 'react';
import { Clock, ExternalLink, Info, MapPin, Search } from 'lucide-react';
import type { GeoLocation, SourceLink } from '../types/memorymap';
import { WORLD_JUMP_DESTINATIONS, isSafeHttpUrl } from '../lib/geo';
import { apiUrl, fallbackGeocodeSearch, fallbackReverseGeocode, parseJsonResponse } from '../lib/http';

interface TimeTravelSnapshot {
  eraTitle: string;
  historicalSnapshot: string;
  modernComparison: string;
  keyEventsAroundYear: Array<{ year: string; event: string }>;
  archivalNote: string;
}

interface TimeTravelWorkspaceProps {
  selectedLocation: GeoLocation | null;
  savedLocations: GeoLocation[];
  onSelectLocation: (loc: GeoLocation) => void;
  onGoToMap: () => void;
  onAskAi: (question: string) => void;
}

const PRESET_YEARS = [
  { year: -300, label: '300 BCE' },
  { year: 800, label: '800 CE' },
  { year: 1450, label: '1450' },
  { year: 1750, label: '1750' },
  { year: 1880, label: '1880' },
  { year: 1926, label: '1926' },
  { year: 1975, label: '1975' },
  { year: 2026, label: '2026' },
];

export function TimeTravelWorkspace({
  selectedLocation,
  savedLocations,
  onSelectLocation,
  onGoToMap,
  onAskAi,
}: TimeTravelWorkspaceProps) {
  const activeLoc = selectedLocation || savedLocations[0] || null;
  const [year, setYear] = useState<number>(1926);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<TimeTravelSnapshot | null>(null);
  const [sources, setSources] = useState<SourceLink[]>([]);
  const [quickPlace, setQuickPlace] = useState('');
  const [heroImgError, setHeroImgError] = useState(false);

  useEffect(() => {
    setHeroImgError(false);
  }, [activeLoc?.id, activeLoc?.imageUrl]);

  const fetchEra = async (targetYear: number, locOverride?: GeoLocation) => {
    const loc = locOverride || activeLoc;
    if (!loc) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/ai/time-travel'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location: loc, year: targetYear }),
      });
      const json = await parseJsonResponse<{ snapshot: TimeTravelSnapshot; sources?: SourceLink[] }>(res);
      setSnapshot(json.snapshot);
      setSources(json.sources || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load era comparison.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activeLoc) {
      fetchEra(year, activeLoc);
    }
  }, [activeLoc?.id]);

  const handleQuickSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPlace.trim()) return;
    try {
      let first: {
        id: string;
        name: string;
        country?: string;
        region: string;
        category?: string;
        lat: number;
        lng: number;
        displayName: string;
      } | undefined;
      try {
        const res = await fetch(
          apiUrl(`/api/geocode/search?q=${encodeURIComponent(quickPlace.trim())}`)
        );
        const json = await parseJsonResponse<{ results?: typeof first[] }>(res);
        first = json.results?.[0];
      } catch {
        const fb = await fallbackGeocodeSearch(quickPlace.trim());
        first = fb[0];
      }
      if (first) {
        let revLoc: GeoLocation | undefined;
        try {
          const revRes = await fetch(
            apiUrl(`/api/geocode/reverse?lat=${first.lat}&lng=${first.lng}`)
          );
          const revJson = await parseJsonResponse<{ location?: GeoLocation }>(revRes);
          revLoc = revJson.location;
        } catch {
          const fbRev = await fallbackReverseGeocode(first.lat, first.lng);
          revLoc = fbRev.location;
        }
        onSelectLocation(
          revLoc || {
            id: first.id,
            name: first.name,
            country: first.country || 'World',
            region: first.region,
            category: first.category || 'Place',
            lat: first.lat,
            lng: first.lng,
            description: first.displayName,
          }
        );
        setQuickPlace('');
      }
    } catch {
      setError('Could not find that place.');
    }
  };

  const handleJumpShortcut = async (dest: (typeof WORLD_JUMP_DESTINATIONS)[number]) => {
    try {
      const revRes = await fetch(apiUrl(`/api/geocode/reverse?lat=${dest.lat}&lng=${dest.lng}`));
      const revJson = await parseJsonResponse<{ location?: GeoLocation }>(revRes);
      if (revJson.location) {
        onSelectLocation({ ...revJson.location, name: dest.name, zoomHint: dest.zoom });
        return;
      }
    } catch {
      try {
        const fb = await fallbackReverseGeocode(dest.lat, dest.lng);
        onSelectLocation({ ...fb.location, name: dest.name, country: dest.country, zoomHint: dest.zoom });
        return;
      } catch {
        // Fallback below
      }
    }
    onSelectLocation({
      id: `jump-${dest.name.toLowerCase()}`,
      name: dest.name,
      country: dest.country,
      region: dest.region,
      category: 'City',
      lat: dest.lat,
      lng: dest.lng,
      description: `${dest.name}, ${dest.country}`,
      zoomHint: dest.zoom,
    });
  };

  const formatYear = (y: number) => (y < 0 ? `${Math.abs(y)} BCE` : `${y} CE`);

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-[#080E1C] text-slate-900 dark:text-slate-100 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-4 shrink-0 bg-white/60 dark:bg-[#0B1426]/60 backdrop-blur-md">
        <div>
          <h2 className="font-display text-lg font-semibold flex items-center gap-2">
            <Clock className="w-5 h-5 text-[#20D9C2]" />
            <span>Time Travel Mode</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeLoc
              ? `Exploring ${activeLoc.name} across historical eras`
              : 'Pick any city or landmark to travel through its documented past'}
          </p>
        </div>

        <form onSubmit={handleQuickSearch} className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={quickPlace}
              onChange={(e) => setQuickPlace(e.target.value)}
              placeholder="Switch city or landmark..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
            />
          </div>
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs transition-colors"
          >
            Go
          </button>
        </form>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {!activeLoc ? (
          <div className="py-16 text-center space-y-4 border border-dashed border-slate-300 dark:border-white/15 rounded-2xl max-w-2xl mx-auto px-6 bg-white/40 dark:bg-[#101D32]/35">
            <Clock className="w-10 h-10 text-[#20D9C2] mx-auto" />
            <h3 className="font-display text-base font-semibold">Select a place to travel through time</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
              Search any city or landmark above, click on the Explore Map, or launch an exploration shortcut below:
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {WORLD_JUMP_DESTINATIONS.slice(0, 4).map((dest) => (
                <button
                  key={dest.name}
                  type="button"
                  onClick={() => handleJumpShortcut(dest)}
                  className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/15 hover:border-[#20D9C2] text-xs font-medium transition-colors"
                >
                  {dest.name}
                </button>
              ))}
              <button
                type="button"
                onClick={onGoToMap}
                className="px-4 py-1.5 rounded-lg bg-[#20D9C2] text-[#080E1C] font-semibold text-xs"
              >
                Open Map
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto space-y-6">
            {/* Destination Context Hero */}
            <div className="relative rounded-2xl overflow-hidden bg-[#101D32] border border-slate-200 dark:border-white/10 min-h-[140px] flex items-end p-5 text-white">
              {activeLoc.imageUrl && !heroImgError && (
                <img
                  src={activeLoc.imageUrl}
                  alt={activeLoc.name}
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgError(true)}
                  className="absolute inset-0 w-full h-full object-cover opacity-45"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-r from-[#080E1C] via-[#080E1C]/80 to-[#080E1C]/40" />
              <div className="relative z-10 w-full flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="text-xs text-[#D6B875] font-medium">
                    {activeLoc.region || activeLoc.country}
                  </div>
                  <h3 className="font-display text-2xl font-semibold mt-0.5">{activeLoc.name}</h3>
                  <div className="font-mono text-[11px] text-slate-300 tabular-nums mt-1">
                    {activeLoc.lat.toFixed(4)}°, {activeLoc.lng.toFixed(4)}°
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-300">Viewing Era</div>
                  <div className="font-mono text-3xl font-semibold text-[#20D9C2] tabular-nums">
                    {formatYear(year)}
                  </div>
                </div>
              </div>
            </div>

            {/* Era Scrubber Card */}
            <div className="rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Drag slider or click an era milestone to compare historical vs. modern life
                </div>
                <button
                  type="button"
                  onClick={() => fetchEra(year)}
                  disabled={loading}
                  className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs transition-colors disabled:opacity-40 whitespace-nowrap"
                >
                  {loading ? 'Loading Era...' : `Explore ${formatYear(year)}`}
                </button>
              </div>

              <input
                type="range"
                min={-500}
                max={2026}
                step={5}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="w-full accent-[#20D9C2] cursor-pointer"
                aria-label="Select historical year"
              />

              <div className="flex flex-wrap items-center gap-2">
                {PRESET_YEARS.map((p) => (
                  <button
                    key={p.year}
                    type="button"
                    onClick={() => {
                      setYear(p.year);
                      fetchEra(p.year);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-mono tabular-nums transition-colors ${
                      Math.abs(year - p.year) < 15
                        ? 'bg-[#438BFF] text-white font-semibold'
                        : 'bg-slate-100 dark:bg-[#080E1C] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                {error}
              </div>
            )}

            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 animate-pulse">
                <div className="h-52 rounded-xl bg-slate-200 dark:bg-[#101D32]" />
                <div className="h-52 rounded-xl bg-slate-200 dark:bg-[#101D32]" />
              </div>
            ) : (
              snapshot && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-3">
                      <div className="text-xs font-mono text-[#D6B875] tabular-nums">
                        {formatYear(year)} · {snapshot.eraTitle}
                      </div>
                      <h3 className="font-display text-base font-semibold">
                        Historical Context
                      </h3>
                      <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                        {snapshot.historicalSnapshot}
                      </p>
                    </div>

                    <div className="rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-3">
                      <div className="text-xs font-mono text-[#20D9C2] tabular-nums">
                        2026 CE · Present Day
                      </div>
                      <h3 className="font-display text-base font-semibold">
                        Modern Comparison
                      </h3>
                      <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                        {snapshot.modernComparison || activeLoc.description}
                      </p>
                    </div>
                  </div>

                  {snapshot.keyEventsAroundYear?.length > 0 && (
                    <div className="rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-3">
                      <h3 className="font-display text-sm font-semibold">
                        Timeline Milestones
                      </h3>
                      <div className="space-y-2.5">
                        {snapshot.keyEventsAroundYear.map((ev, i) => (
                          <div
                            key={i}
                            className="flex items-baseline gap-4 pb-2.5 border-b border-slate-100 dark:border-white/10 last:border-0 last:pb-0 text-xs"
                          >
                            <span className="font-mono tabular-nums font-semibold text-[#438BFF] shrink-0 w-24">
                              {ev.year}
                            </span>
                            <span className="text-slate-700 dark:text-slate-300">{ev.event}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl bg-slate-100 dark:bg-[#101D32]/70 border border-slate-200 dark:border-white/10 p-4 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-400">
                    <Info className="w-4 h-4 text-[#20D9C2] shrink-0 mt-0.5" />
                    <div className="space-y-2">
                      <p>{snapshot.archivalNote}</p>
                      {sources.length > 0 && (
                        <div className="flex flex-wrap gap-3 pt-1">
                          {sources.map(
                            (src, i) =>
                              isSafeHttpUrl(src.uri) && (
                                <a
                                  key={i}
                                  href={src.uri}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[#438BFF] hover:underline"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>{src.title}</span>
                                </a>
                              )
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        onAskAi(`Tell me more about ${activeLoc.name} around ${formatYear(year)}.`)
                      }
                      className="px-4 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/60 text-xs font-medium flex items-center gap-2"
                    >
                      <MapPin className="w-3.5 h-3.5 text-[#20D9C2]" />
                      <span>Ask AI Follow-up</span>
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
