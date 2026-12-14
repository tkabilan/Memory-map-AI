import { useEffect, useState } from 'react';
import { BookOpen, ExternalLink, Info, Search, Square, Volume2 } from 'lucide-react';
import type { GeoLocation, SourceLink } from '../types/memorymap';
import { WORLD_JUMP_DESTINATIONS, isSafeHttpUrl } from '../lib/geo';
import { apiUrl, fallbackGeocodeSearch, fallbackReverseGeocode, parseJsonResponse } from '../lib/http';

interface StoryPayload {
  headline: string;
  origin: string;
  narrative: string;
  highlights: Array<{ title: string; detail: string; classification?: string }>;
  timeline: Array<{ year: string; milestone: string }>;
  legendWarning?: string;
}

interface StorytellerWorkspaceProps {
  selectedLocation: GeoLocation | null;
  savedLocations: GeoLocation[];
  onSelectLocation: (loc: GeoLocation) => void;
  onGoToMap: () => void;
  onAskAi: (prompt: string) => void;
}

const CATEGORIES = [
  'History',
  'Culture',
  'Architecture',
  'Famous People',
  'Historical Events',
  'Mystery and Legends',
];

export function StorytellerWorkspace({
  selectedLocation,
  savedLocations,
  onSelectLocation,
  onGoToMap,
  onAskAi,
}: StorytellerWorkspaceProps) {
  const activeLoc = selectedLocation || savedLocations[0] || null;
  const [category, setCategory] = useState<string>('History');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [story, setStory] = useState<StoryPayload | null>(null);
  const [sources, setSources] = useState<SourceLink[]>([]);
  const [quickPlace, setQuickPlace] = useState('');
  const [narrating, setNarrating] = useState(false);
  const [heroImgError, setHeroImgError] = useState(false);

  const stopNarration = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setNarrating(false);
  };

  useEffect(() => {
    return () => stopNarration();
  }, []);

  useEffect(() => {
    setHeroImgError(false);
  }, [activeLoc?.id, activeLoc?.imageUrl]);

  const loadStory = async (cat: string, locOverride?: GeoLocation) => {
    const loc = locOverride || activeLoc;
    if (!loc) return;
    stopNarration();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/ai/storyteller'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location: loc, category: cat }),
      });
      const json = await parseJsonResponse<{ story: StoryPayload; sources?: SourceLink[] }>(res);
      setStory(json.story);
      setSources(json.sources || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate story.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activeLoc) {
      loadStory(category, activeLoc);
    }
  }, [activeLoc?.id, category]);

  const toggleNarrate = () => {
    if (!story || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (narrating) {
      stopNarration();
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(`${story.headline}. ${story.narrative}`);
    utterance.onend = () => setNarrating(false);
    utterance.onerror = () => setNarrating(false);
    setNarrating(true);
    window.speechSynthesis.speak(utterance);
  };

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

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-[#080E1C] text-slate-900 dark:text-slate-100 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-4 shrink-0 bg-white/60 dark:bg-[#0B1426]/60 backdrop-blur-md">
        <div>
          <h2 className="font-display text-lg font-semibold flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#20D9C2]" />
            <span>AI Storyteller</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeLoc
              ? `Stories, architecture, and heritage for ${activeLoc.name}`
              : 'Search or click any location to hear its documented history and stories'}
          </p>
        </div>

        <form onSubmit={handleQuickSearch} className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={quickPlace}
              onChange={(e) => setQuickPlace(e.target.value)}
              placeholder="Search any place..."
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
            <BookOpen className="w-10 h-10 text-[#20D9C2] mx-auto" />
            <h3 className="font-display text-base font-semibold">Pick a place to explore its story</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
              Search a city or landmark above, click any point on the Explore Map, or launch an editorial dossier below:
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
            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-[#101D32] border border-slate-200 dark:border-white/10 overflow-x-auto max-w-full">
              {CATEGORIES.map((cat) => (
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
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                {error}
              </div>
            )}

            {loading ? (
              <div className="space-y-4 animate-pulse">
                <div className="h-40 bg-slate-200 dark:bg-[#101D32] rounded-2xl" />
                <div className="h-44 bg-slate-200 dark:bg-[#101D32] rounded-xl" />
              </div>
            ) : (
              story && (
                <div className="space-y-6">
                  {/* Editorial Magazine Hero */}
                  <div className="rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 overflow-hidden">
                    {activeLoc.imageUrl && !heroImgError && (
                      <div className="h-48 relative bg-[#080E1C]">
                        <img
                          src={activeLoc.imageUrl}
                          alt={activeLoc.name}
                          referrerPolicy="no-referrer"
                          onError={() => setHeroImgError(true)}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#101D32] via-black/30 to-transparent" />
                      </div>
                    )}
                    <div className="p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[#20D9C2] font-medium">
                          {category} · {activeLoc.region}
                        </span>
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-slate-400 tabular-nums">
                            {activeLoc.lat.toFixed(3)}°, {activeLoc.lng.toFixed(3)}°
                          </span>
                          <button
                            type="button"
                            onClick={toggleNarrate}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition-colors ${
                              narrating
                                ? 'bg-[#20D9C2] text-[#080E1C] border-[#20D9C2]'
                                : 'border-slate-200 dark:border-white/15 hover:border-[#20D9C2]'
                            }`}
                          >
                            {narrating ? (
                              <>
                                <Square className="w-3 h-3 fill-current" />
                                <span>Stop Audio</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3.5 h-3.5 text-[#20D9C2]" />
                                <span>Listen to Story</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <h3 className="font-display text-2xl font-semibold text-balance">
                        {story.headline}
                      </h3>
                      {story.origin && (
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Origin: {story.origin}
                        </p>
                      )}
                      <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                        {story.narrative}
                      </p>
                    </div>
                  </div>

                  {story.legendWarning && (
                    <div className="p-4 rounded-xl bg-[#D6B875]/10 border border-[#D6B875]/35 text-xs text-[#926C1D] dark:text-[#D6B875] flex items-start gap-2.5">
                      <Info className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">Folklore & Verification Notice</div>
                        <p className="mt-0.5">{story.legendWarning}</p>
                      </div>
                    </div>
                  )}

                  {story.highlights?.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {story.highlights.map((item, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-4 space-y-2"
                        >
                          <div className="text-[11px] font-medium text-[#20D9C2]">
                            {item.classification || 'Verified Context'}
                          </div>
                          <h4 className="font-display text-sm font-semibold">{item.title}</h4>
                          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {item.detail}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {story.timeline?.length > 0 && (
                    <div className="rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-3">
                      <h4 className="font-display text-sm font-semibold">
                        Timeline of {activeLoc.name.split(',')[0]}
                      </h4>
                      <div className="space-y-2.5">
                        {story.timeline.map((t, i) => (
                          <div
                            key={i}
                            className="flex items-baseline gap-4 pb-2.5 border-b border-slate-100 dark:border-white/10 last:border-0 last:pb-0 text-xs"
                          >
                            <span className="font-mono tabular-nums font-semibold text-[#438BFF] w-24 shrink-0">
                              {t.year}
                            </span>
                            <span className="text-slate-700 dark:text-slate-300">{t.milestone}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                    <div className="flex flex-wrap gap-3 text-xs">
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
                    <button
                      type="button"
                      onClick={() =>
                        onAskAi(
                          `Share another historical detail about ${activeLoc.name} in ${category}.`
                        )
                      }
                      className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs transition-colors"
                    >
                      Ask AI About This Story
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
