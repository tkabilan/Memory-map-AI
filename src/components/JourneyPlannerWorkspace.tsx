import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkCheck,
  Calendar,
  Download,
  MapPin,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Route,
  Trash2,
} from 'lucide-react';
import type {
  GeoLocation,
  JourneyStop,
  MemoryItem,
  SavedJourney,
} from '../types/memorymap';
import { downloadTextFile, exportJourneyAsGpx, totalRouteDistanceKm } from '../lib/geo';
import { apiUrl, fallbackGeocodeSearch, parseJsonResponse } from '../lib/http';

interface JourneyPlannerWorkspaceProps {
  selectedLocation: GeoLocation | null;
  savedJourneys: SavedJourney[];
  memories: MemoryItem[];
  userId: string;
  onSaveJourney: (journey: SavedJourney) => void;
  onUpdateJourney: (journey: SavedJourney) => void;
  onDeleteJourney: (id: string) => void;
  onPreviewRouteOnMap: (stops: JourneyStop[]) => void;
  onReplayStep: (pos: { lat: number; lng: number; label: string } | null) => void;
}

const INTEREST_OPTIONS = [
  'History',
  'Architecture',
  'Local Culture',
  'Universities',
  'Nature',
  'Food & Markets',
];

export function JourneyPlannerWorkspace({
  selectedLocation,
  savedJourneys,
  memories,
  userId,
  onSaveJourney,
  onUpdateJourney,
  onDeleteJourney,
  onPreviewRouteOnMap,
  onReplayStep,
}: JourneyPlannerWorkspaceProps) {
  const [tab, setTab] = useState<'planner' | 'replay'>('planner');

  // Planner form
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState(selectedLocation?.name || '');
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [durationDays, setDurationDays] = useState(3);
  const [pace, setPace] = useState('Balanced');
  const [selectedInterests, setSelectedInterests] = useState<string[]>([
    'History',
    'Architecture',
  ]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftJourney, setDraftJourney] = useState<SavedJourney | null>(null);

  // Journey Replay state
  const [activeReplayJourney, setActiveReplayJourney] = useState<SavedJourney | null>(
    savedJourneys[0] || null
  );
  const [replayIndex, setReplayIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [attachedImgError, setAttachedImgError] = useState(false);

  // Custom stop adder inside Replay Studio
  const [customStopName, setCustomStopName] = useState('');
  const [addingStop, setAddingStop] = useState(false);

  useEffect(() => {
    if (selectedLocation) {
      setDestination(selectedLocation.name);
    }
  }, [selectedLocation?.id]);

  // Keep activeReplayJourney synced with savedJourneys updates/deletions
  useEffect(() => {
    if (!activeReplayJourney && savedJourneys.length > 0) {
      setActiveReplayJourney(savedJourneys[0]);
    } else if (activeReplayJourney) {
      const refreshed = savedJourneys.find((j) => j.id === activeReplayJourney.id) || null;
      if (!refreshed) {
        setActiveReplayJourney(savedJourneys[0] || null);
      } else if (refreshed !== activeReplayJourney) {
        setActiveReplayJourney(refreshed);
      }
    }
  }, [savedJourneys]);

  // Animated Replay Loop (also cleans up cleanly on unmount)
  useEffect(() => {
    if (!isPlaying || !activeReplayJourney || activeReplayJourney.stops.length === 0) {
      return;
    }

    const stop = activeReplayJourney.stops[replayIndex];
    if (stop) {
      onReplayStep({
        lat: stop.lat,
        lng: stop.lng,
        label: `Day ${stop.day} · ${stop.name}`,
      });
    }

    const timer = setTimeout(() => {
      if (replayIndex < activeReplayJourney.stops.length - 1) {
        setReplayIndex((i) => i + 1);
      } else {
        setIsPlaying(false);
      }
    }, 2100);

    return () => clearTimeout(timer);
  }, [isPlaying, replayIndex, activeReplayJourney]);

  useEffect(() => {
    return () => setIsPlaying(false);
  }, []);

  const toggleInterest = (interest: string) => {
    setSelectedInterests((prev) =>
      prev.includes(interest)
        ? prev.filter((item) => item !== interest)
        : [...prev, interest]
    );
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!destination.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/ai/journey'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin,
          destination,
          startDate,
          durationDays,
          interests: selectedInterests,
          pace,
        }),
      });
      const json = await parseJsonResponse<{
        journey?: {
          title?: string;
          summary?: string;
          stops?: JourneyStop[];
          practicalNotes?: string[];
        };
      }>(res);
      if (!json.journey?.stops?.length) {
        throw new Error('Could not structure itinerary stops. Try a clearer destination name.');
      }
      const created: SavedJourney = {
        id: `journey-${Date.now()}`,
        userId,
        title: json.journey.title || `${destination} Itinerary`,
        originName: origin,
        destinationName: destination,
        startDate,
        durationDays,
        interests: selectedInterests,
        pace,
        summary: json.journey.summary || '',
        stops: json.journey.stops,
        practicalNotes: json.journey.practicalNotes || [],
        createdAt: new Date().toISOString(),
      };
      setDraftJourney(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Journey generation failed.');
    } finally {
      setLoading(false);
    }
  };

  const startReplay = (journey: SavedJourney) => {
    setActiveReplayJourney(journey);
    setTab('replay');
    setReplayIndex(0);
    onPreviewRouteOnMap(journey.stops);
    if (journey.stops[0]) {
      onReplayStep({
        lat: journey.stops[0].lat,
        lng: journey.stops[0].lng,
        label: `Day ${journey.stops[0].day} · ${journey.stops[0].name}`,
      });
    }
    setIsPlaying(true);
  };

  const moveStop = (index: number, dir: -1 | 1) => {
    if (!activeReplayJourney) return;
    const target = index + dir;
    if (target < 0 || target >= activeReplayJourney.stops.length) return;
    const stops = [...activeReplayJourney.stops];
    const [moved] = stops.splice(index, 1);
    stops.splice(target, 0, moved);
    const reindexed = stops.map((s, idx) => ({ ...s, order: idx + 1 }));
    const updated = { ...activeReplayJourney, stops: reindexed };
    setActiveReplayJourney(updated);
    onUpdateJourney(updated);
  };

  const removeStop = (index: number) => {
    if (!activeReplayJourney || activeReplayJourney.stops.length <= 1) return;
    const stops = activeReplayJourney.stops
      .filter((_, idx) => idx !== index)
      .map((s, idx) => ({ ...s, order: idx + 1 }));
    const updated = { ...activeReplayJourney, stops };
    setActiveReplayJourney(updated);
    onUpdateJourney(updated);
    if (replayIndex >= stops.length) setReplayIndex(Math.max(0, stops.length - 1));
  };

  const attachMemoryToStop = (index: number, memoryId: string) => {
    if (!activeReplayJourney) return;
    const stops = activeReplayJourney.stops.map((s, idx) =>
      idx === index ? { ...s, attachedMemoryId: memoryId || undefined } : s
    );
    const updated = { ...activeReplayJourney, stops };
    setActiveReplayJourney(updated);
    onUpdateJourney(updated);
  };

  const handleAddCustomStop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReplayJourney || !customStopName.trim()) return;
    setAddingStop(true);
    setError(null);
    try {
      let first: { name: string; lat: number; lng: number; region: string; displayName: string } | undefined;
      try {
        const res = await fetch(
          apiUrl(`/api/geocode/search?q=${encodeURIComponent(customStopName.trim())}`)
        );
        const json = await parseJsonResponse<{ results?: typeof first[] }>(res);
        first = json.results?.[0];
      } catch {
        const fb = await fallbackGeocodeSearch(customStopName.trim());
        first = fb[0];
      }
      if (!first) {
        setError('Could not geocode that stop name.');
        return;
      }
      const lastDay =
        activeReplayJourney.stops[activeReplayJourney.stops.length - 1]?.day || 1;
      const newStop: JourneyStop = {
        day: lastDay,
        order: activeReplayJourney.stops.length + 1,
        name: first.name,
        lat: first.lat,
        lng: first.lng,
        estimatedDuration: '2 hours',
        travelNote: 'Custom added stop',
        description: first.region || first.displayName,
      };
      const updated = {
        ...activeReplayJourney,
        stops: [...activeReplayJourney.stops, newStop],
      };
      setActiveReplayJourney(updated);
      onUpdateJourney(updated);
      setCustomStopName('');
    } finally {
      setAddingStop(false);
    }
  };

  const currentReplayStop = activeReplayJourney?.stops[replayIndex] || null;
  const attachedMemory = currentReplayStop?.attachedMemoryId
    ? memories.find((m) => m.id === currentReplayStop.attachedMemoryId)
    : memories.find(
        (m) =>
          currentReplayStop &&
          Math.abs(m.lat - currentReplayStop.lat) < 0.05 &&
          Math.abs(m.lng - currentReplayStop.lng) < 0.05
      );

  useEffect(() => {
    setAttachedImgError(false);
  }, [attachedMemory?.id]);

  const draftDistanceKm = draftJourney ? totalRouteDistanceKm(draftJourney.stops) : 0;
  const replayDistanceKm = activeReplayJourney
    ? totalRouteDistanceKm(activeReplayJourney.stops)
    : 0;

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-[#080E1C] text-slate-900 dark:text-slate-100 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-4 shrink-0 bg-white/60 dark:bg-[#0B1426]/60 backdrop-blur-md">
        <div>
          <h2 className="font-display text-lg font-semibold flex items-center gap-2">
            <Route className="w-5 h-5 text-[#438BFF]" />
            <span>Journey Planner & Replay</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Generate day-wise mapped routes, reorder stops, export GPX, and replay with attached memories
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#101D32] border border-slate-200 dark:border-white/10">
          <button
            type="button"
            onClick={() => setTab('planner')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'planner'
                ? 'bg-white dark:bg-[#080E1C] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            AI Planner
          </button>
          <button
            type="button"
            onClick={() => setTab('replay')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'replay'
                ? 'bg-white dark:bg-[#080E1C] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Saved & Replay ({savedJourneys.length})
          </button>
        </div>
      </div>

      {tab === 'planner' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <form
            onSubmit={handleGenerate}
            className="max-w-5xl mx-auto rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-4 text-xs"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div>
                <label className="block font-medium mb-1">Starting Location</label>
                <input
                  type="text"
                  value={origin}
                  onChange={(e) => setOrigin(e.target.value)}
                  placeholder="Optional starting city"
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Destination</label>
                <input
                  required
                  type="text"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  placeholder="City or landmark..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Travel Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2] dark:[color-scheme:dark]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Days</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Pace</label>
                <select
                  value={pace}
                  onChange={(e) => setPace(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                >
                  <option value="Relaxed">Relaxed</option>
                  <option value="Balanced">Balanced</option>
                  <option value="Deep Explorer">Deep Explorer</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {INTEREST_OPTIONS.map((interest) => (
                  <button
                    key={interest}
                    type="button"
                    onClick={() => toggleInterest(interest)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                      selectedInterests.includes(interest)
                        ? 'bg-[#20D9C2]/15 border-[#20D9C2] text-[#0D9488] dark:text-[#20D9C2]'
                        : 'border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {interest}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="px-5 py-2.5 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {loading ? 'Designing Route...' : 'Generate Journey Plan'}
              </button>
            </div>
          </form>

          {error && (
            <div className="max-w-5xl mx-auto p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
              {error}
            </div>
          )}

          {draftJourney && (
            <div className="max-w-5xl mx-auto rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-semibold">{draftJourney.title}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {draftJourney.summary} ·{' '}
                    <span className="font-mono text-[#20D9C2] tabular-nums">
                      {draftDistanceKm.toFixed(1)} km total
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        `${draftJourney.title.toLowerCase().replace(/\s+/g, '-')}.gpx`,
                        exportJourneyAsGpx(draftJourney),
                        'application/gpx+xml'
                      )
                    }
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#438BFF]/60 text-xs font-medium flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#438BFF]" />
                    <span>GPX</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onPreviewRouteOnMap(draftJourney.stops)}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/60 text-xs font-medium flex items-center gap-1.5"
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#20D9C2]" />
                    <span>Show Route on Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSaveJourney(draftJourney);
                      setActiveReplayJourney(draftJourney);
                      setTab('replay');
                    }}
                    className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs flex items-center gap-1.5"
                  >
                    <BookmarkCheck className="w-3.5 h-3.5" />
                    <span>Save Journey</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {draftJourney.stops.map((stop, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-4 pb-3 border-b border-slate-100 dark:border-white/10 last:border-0"
                  >
                    <div className="w-7 h-7 rounded-full bg-[#438BFF] text-white font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                      {idx + 1}
                    </div>
                    <div className="flex-1 space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm">{stop.name}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-[#20D9C2]">Day {stop.day}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-500">{stop.estimatedDuration}</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{stop.description}</p>
                      {stop.travelNote && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Transit: {stop.travelNote}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'replay' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 max-w-6xl mx-auto">
            {/* Saved Journeys List */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Saved Journeys
              </h3>
              {savedJourneys.length === 0 ? (
                <div className="p-5 rounded-xl border border-dashed border-slate-300 dark:border-white/15 text-xs text-slate-500">
                  No saved journeys yet. Generate one in AI Planner.
                </div>
              ) : (
                savedJourneys.map((j) => (
                  <div
                    key={j.id}
                    className={`p-4 rounded-xl border transition-colors ${
                      activeReplayJourney?.id === j.id
                        ? 'bg-[#20D9C2]/10 border-[#20D9C2]/60'
                        : 'bg-white dark:bg-[#101D32] border-slate-200 dark:border-white/10'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-display text-sm font-semibold">{j.title}</h4>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                          {j.startDate} · {j.stops.length} stops ·{' '}
                          {totalRouteDistanceKm(j.stops).toFixed(1)} km
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteJourney(j.id)}
                        className="p-1 text-slate-400 hover:text-rose-500"
                        aria-label="Delete journey"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startReplay(j)}
                        className="px-3 py-1.5 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Replay</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveReplayJourney(j);
                          onPreviewRouteOnMap(j.stops);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 text-xs whitespace-nowrap"
                      >
                        Map Route
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadTextFile(
                            `${j.title.toLowerCase().replace(/\s+/g, '-')}.gpx`,
                            exportJourneyAsGpx(j),
                            'application/gpx+xml'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 text-xs flex items-center gap-1"
                        title="Export GPX route"
                      >
                        <Download className="w-3 h-3 text-[#438BFF]" />
                        <span>GPX</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Active Replay & Stop Studio */}
            <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-5">
              {activeReplayJourney ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-white/10">
                    <div>
                      <div className="text-xs text-[#D6B875] font-medium font-mono tabular-nums">
                        Journey Studio · {activeReplayJourney.stops.length} stops ·{' '}
                        {replayDistanceKm.toFixed(1)} km
                      </div>
                      <h3 className="font-display text-lg font-semibold">
                        {activeReplayJourney.title}
                      </h3>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (!isPlaying && replayIndex >= activeReplayJourney.stops.length - 1) {
                            setReplayIndex(0);
                          }
                          onPreviewRouteOnMap(activeReplayJourney.stops);
                          setIsPlaying((v) => !v);
                        }}
                        className="px-4 py-2 rounded-lg bg-[#D6B875] hover:bg-[#e1c689] text-[#080E1C] font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {isPlaying ? (
                          <>
                            <Pause className="w-3.5 h-3.5 fill-current" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>Play Replay</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setReplayIndex(0);
                          onPreviewRouteOnMap(activeReplayJourney.stops);
                          const first = activeReplayJourney.stops[0];
                          if (first) {
                            onReplayStep({
                              lat: first.lat,
                              lng: first.lng,
                              label: `Day ${first.day} · ${first.name}`,
                            });
                          }
                        }}
                        className="p-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/50"
                        aria-label="Restart replay"
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Interactive Reorderable Stop List + Memory Linker */}
                  <div className="space-y-2.5">
                    {activeReplayJourney.stops.map((stop, idx) => {
                      const active = idx === replayIndex;
                      return (
                        <div
                          key={`${stop.name}-${idx}`}
                          className={`p-3 rounded-xl border transition-colors flex flex-col gap-2 ${
                            active
                              ? 'bg-[#D6B875]/10 border-[#D6B875]/60'
                              : 'border-slate-200 dark:border-white/10'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                setIsPlaying(false);
                                setReplayIndex(idx);
                                onPreviewRouteOnMap(activeReplayJourney.stops);
                                onReplayStep({
                                  lat: stop.lat,
                                  lng: stop.lng,
                                  label: `Day ${stop.day} · ${stop.name}`,
                                });
                              }}
                              className="flex-1 text-left flex items-start gap-3 min-w-0"
                            >
                              <span
                                className={`w-6 h-6 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 tabular-nums ${
                                  active
                                    ? 'bg-[#D6B875] text-[#080E1C]'
                                    : 'bg-slate-200 dark:bg-[#080E1C] text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="font-semibold truncate">{stop.name}</span>
                                  <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                                    Day {stop.day} · {stop.estimatedDuration}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                                  {stop.description}
                                </p>
                              </div>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => moveStop(idx, -1)}
                                disabled={idx === 0}
                                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-white/10 disabled:opacity-30"
                                title="Move stop earlier"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveStop(idx, 1)}
                                disabled={idx === activeReplayJourney.stops.length - 1}
                                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-white/10 disabled:opacity-30"
                                title="Move stop later"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              {activeReplayJourney.stops.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => removeStop(idx)}
                                  className="p-1 rounded text-slate-400 hover:text-rose-500"
                                  title="Remove stop"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {memories.length > 0 && (
                            <div className="pl-9 flex items-center gap-2 text-[11px]">
                              <span className="text-slate-500 dark:text-slate-400 shrink-0">
                                Attached Memory:
                              </span>
                              <select
                                value={stop.attachedMemoryId || ''}
                                onChange={(e) => attachMemoryToStop(idx, e.target.value)}
                                className="px-2 py-1 rounded bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 text-[11px] max-w-xs"
                              >
                                <option value="">Auto-match nearby memory</option>
                                {memories.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.title} ({m.date})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick Add Custom Stop */}
                  <form onSubmit={handleAddCustomStop} className="flex items-center gap-2 pt-2">
                    <input
                      type="text"
                      value={customStopName}
                      onChange={(e) => setCustomStopName(e.target.value)}
                      placeholder="Add another city or landmark stop..."
                      className="flex-1 px-3 py-2 text-xs rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
                    />
                    <button
                      type="submit"
                      disabled={addingStop || !customStopName.trim()}
                      className="px-3.5 py-2 rounded-lg bg-[#438BFF] hover:bg-[#5b9bff] text-white font-semibold text-xs flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{addingStop ? 'Adding...' : 'Add Stop'}</span>
                    </button>
                  </form>

                  {/* Attached Memory Spotlight during Replay */}
                  {attachedMemory && (
                    <div className="p-4 rounded-xl bg-[#D6B875]/10 border border-[#D6B875]/40 flex flex-col sm:flex-row gap-4 items-start">
                      {attachedMemory.attachments[0]?.kind === 'photo' && !attachedImgError ? (
                        <img
                          src={attachedMemory.attachments[0].dataUrl}
                          alt={attachedMemory.title}
                          referrerPolicy="no-referrer"
                          onError={() => setAttachedImgError(true)}
                          className="w-28 h-20 rounded-lg object-cover shrink-0 bg-[#080E1C]"
                        />
                      ) : attachedMemory.attachments[0]?.kind === 'photo' ? (
                        <div className="w-28 h-20 rounded-lg bg-gradient-to-br from-[#132544] to-[#080E1C] border border-[#D6B875]/30 flex flex-col items-center justify-center text-[#D6B875] shrink-0">
                          <MapPin className="w-4 h-4 mb-0.5" />
                          <span className="font-mono text-[10px]">
                            {attachedMemory.lat.toFixed(1)}°, {attachedMemory.lng.toFixed(1)}°
                          </span>
                        </div>
                      ) : null}
                      <div className="space-y-1 text-xs">
                        <div className="flex items-center gap-1.5 text-[#D6B875] font-medium">
                          <Calendar className="w-3.5 h-3.5" />
                          <span>Attached Memory · {attachedMemory.date}</span>
                        </div>
                        <div className="font-display text-sm font-semibold">
                          {attachedMemory.title}
                        </div>
                        <p className="text-slate-700 dark:text-slate-300">
                          {attachedMemory.story}
                        </p>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-500">Select a journey to edit or replay.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
