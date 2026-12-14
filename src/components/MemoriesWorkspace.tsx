import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  Download,
  Edit3,
  Globe2,
  Image as ImageIcon,
  Lock,
  MapPin,
  Mic,
  Network,
  Plus,
  Search,
  Share2,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { GeoLocation, MemoryAttachment, MemoryItem } from '../types/memorymap';
import { downloadTextFile, exportAtlasAsGeoJson } from '../lib/geo';
import { apiUrl, fallbackGeocodeSearch, parseJsonResponse } from '../lib/http';

interface MemoriesWorkspaceProps {
  memories: MemoryItem[];
  selectedLocation: GeoLocation | null;
  defaultPrivacy: 'private' | 'shared';
  userId: string;
  initialOpenComposer?: boolean;
  onComposerClosed?: () => void;
  onAddMemory: (mem: MemoryItem) => void;
  onUpdateMemory: (mem: MemoryItem) => void;
  onDeleteMemory: (id: string) => void;
  onLocateOnMap: (mem: MemoryItem) => void;
  onAskAiAboutMemory: (question: string) => void;
}

type MemoryTab = 'gallery' | 'timeline' | 'constellation';
type ClusterBy = 'all' | 'location' | 'people' | 'tags' | 'year';

export function MemoriesWorkspace({
  memories,
  selectedLocation,
  defaultPrivacy,
  userId,
  initialOpenComposer = false,
  onComposerClosed,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onLocateOnMap,
  onAskAiAboutMemory,
}: MemoriesWorkspaceProps) {
  const [tab, setTab] = useState<MemoryTab>('gallery');
  const [searchQuery, setSearchQuery] = useState('');
  const [privacyFilter, setPrivacyFilter] = useState<'all' | 'private' | 'shared'>('all');
  const [activeMemory, setActiveMemory] = useState<MemoryItem | null>(null);
  const [composerOpen, setComposerOpen] = useState(initialOpenComposer);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [postcardMemory, setPostcardMemory] = useState<MemoryItem | null>(null);
  const [copiedPostcard, setCopiedPostcard] = useState(false);
  const [failedCardImgs, setFailedCardImgs] = useState<Record<string, boolean>>({});

  // Form state
  const [title, setTitle] = useState('');
  const [story, setStory] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [locationName, setLocationName] = useState(selectedLocation?.name || '');
  const [country, setCountry] = useState(selectedLocation?.country || '');
  const [lat, setLat] = useState<number>(selectedLocation?.lat ?? 48.8566);
  const [lng, setLng] = useState<number>(selectedLocation?.lng ?? 2.3522);
  const [tagsInput, setTagsInput] = useState('');
  const [peopleInput, setPeopleInput] = useState('');
  const [eventName, setEventName] = useState('');
  const [privacy, setPrivacy] = useState<'private' | 'shared'>(defaultPrivacy);
  const [attachments, setAttachments] = useState<MemoryAttachment[]>([]);
  const [geoLookingUp, setGeoLookingUp] = useState(false);
  const [geoLookupStatus, setGeoLookupStatus] = useState<string | null>(null);

  // Voice note recorder
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Constellation state
  const [clusterBy, setClusterBy] = useState<ClusterBy>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Sync when navigated via "+ Memory" action on LocationIntelligencePanel
  useEffect(() => {
    if (initialOpenComposer) {
      setEditingId(null);
      setLocationName(selectedLocation?.name || '');
      setCountry(selectedLocation?.country || '');
      setLat(selectedLocation?.lat ?? 48.8566);
      setLng(selectedLocation?.lng ?? 2.3522);
      setPrivacy(defaultPrivacy);
      setGeoLookupStatus(null);
      setComposerOpen(true);
    }
  }, [initialOpenComposer, selectedLocation?.id]);

  const closeComposer = () => {
    setComposerOpen(false);
    setGeoLookupStatus(null);
    onComposerClosed?.();
  };

  const markImgFailed = (key: string) => {
    setFailedCardImgs((prev) => ({ ...prev, [key]: true }));
  };

  const stats = useMemo(() => {
    const countries = new Set(memories.map((m) => m.country).filter(Boolean));
    const people = new Set(memories.flatMap((m) => m.people).filter(Boolean));
    const attachmentsCount = memories.reduce((sum, m) => sum + m.attachments.length, 0);
    return {
      total: memories.length,
      countries: countries.size,
      people: people.size,
      attachments: attachmentsCount,
    };
  }, [memories]);

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((m) => {
      if (privacyFilter !== 'all' && m.privacy !== privacyFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.story.toLowerCase().includes(q) ||
        m.locationName.toLowerCase().includes(q) ||
        m.country.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q)) ||
        m.people.some((p) => p.toLowerCase().includes(q)) ||
        m.date.includes(q)
      );
    });
  }, [memories, searchQuery, privacyFilter]);

  const timelineGroups = useMemo(() => {
    const sorted = [...filteredMemories].sort((a, b) => b.date.localeCompare(a.date));
    const groups: Record<string, MemoryItem[]> = {};
    for (const m of sorted) {
      const yr = m.date.slice(0, 4) || 'Undated';
      if (!groups[yr]) groups[yr] = [];
      groups[yr].push(m);
    }
    return Object.entries(groups).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filteredMemories]);

  const openNewComposer = () => {
    setEditingId(null);
    setTitle('');
    setStory('');
    setDate(new Date().toISOString().slice(0, 10));
    setLocationName(selectedLocation?.name || '');
    setCountry(selectedLocation?.country || '');
    setLat(selectedLocation?.lat ?? 48.8566);
    setLng(selectedLocation?.lng ?? 2.3522);
    setTagsInput('');
    setPeopleInput('');
    setEventName('');
    setPrivacy(defaultPrivacy);
    setAttachments([]);
    setGeoLookupStatus(null);
    setComposerOpen(true);
  };

  const openEditComposer = (mem: MemoryItem) => {
    setEditingId(mem.id);
    setTitle(mem.title);
    setStory(mem.story);
    setDate(mem.date);
    setLocationName(mem.locationName);
    setCountry(mem.country);
    setLat(mem.lat);
    setLng(mem.lng);
    setTagsInput(mem.tags.join(', '));
    setPeopleInput(mem.people.join(', '));
    setEventName(mem.eventName || '');
    setPrivacy(mem.privacy);
    setAttachments(mem.attachments);
    setGeoLookupStatus(null);
    setActiveMemory(null);
    setComposerOpen(true);
  };

  const handleLookupCoords = async () => {
    const query = locationName.trim();
    if (query.length < 2) {
      setGeoLookupStatus('Enter a city or landmark name first.');
      return;
    }
    setGeoLookingUp(true);
    setGeoLookupStatus(null);
    try {
      let first: { name: string; lat: number; lng: number; country?: string } | undefined;
      try {
        const res = await fetch(apiUrl(`/api/geocode/search?q=${encodeURIComponent(query)}`));
        const json = await parseJsonResponse<{ results?: typeof first[] }>(res);
        first = json.results?.[0];
      } catch {
        const fb = await fallbackGeocodeSearch(query);
        first = fb[0];
      }
      if (!first) {
        setGeoLookupStatus('No coordinates found for that place.');
        return;
      }
      setLat(Number(first.lat));
      setLng(Number(first.lng));
      if (first.country) setCountry(first.country);
      setGeoLookupStatus(`Matched ${first.name}${first.country ? `, ${first.country}` : ''}.`);
    } catch {
      setGeoLookupStatus('Coordinate lookup failed.');
    } finally {
      setGeoLookingUp(false);
    }
  };

  const handleFileUpload = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach((file) => {
      const kind: MemoryAttachment['kind'] = file.type.startsWith('video/')
        ? 'video'
        : file.type.startsWith('audio/')
        ? 'audio'
        : 'photo';
      const reader = new FileReader();
      reader.onload = () => {
        setAttachments((prev) => [
          ...prev,
          {
            id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            kind,
            dataUrl: String(reader.result),
            name: file.name,
          },
        ]);
      };
      reader.readAsDataURL(file);
    });
  };

  const toggleAudioNote = async () => {
    if (isRecordingAudio) {
      mediaRecorderRef.current?.stop();
      setIsRecordingAudio(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          setAttachments((prev) => [
            ...prev,
            {
              id: `voice-${Date.now()}`,
              kind: 'audio',
              dataUrl: String(reader.result),
              name: `voice-note-${new Date().toLocaleTimeString()}.webm`,
            },
          ]);
        };
        reader.readAsDataURL(blob);
        stream.getTracks().forEach((t) => t.stop());
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingAudio(true);
    } catch {
      setIsRecordingAudio(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !story.trim()) return;
    const parsedTags = tagsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedPeople = peopleInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload: MemoryItem = {
      id: editingId || `mem-${Date.now()}`,
      userId,
      title: title.trim(),
      story: story.trim(),
      date,
      locationName: locationName.trim() || 'Custom Location',
      country: country.trim() || 'World',
      lat,
      lng,
      tags: parsedTags,
      people: parsedPeople,
      eventName: eventName.trim() || undefined,
      privacy,
      attachments,
      createdAt: new Date().toISOString(),
    };

    if (editingId) {
      onUpdateMemory(payload);
    } else {
      onAddMemory(payload);
    }
    closeComposer();
  };

  const handleCopyPostcard = (mem: MemoryItem) => {
    const text = `📍 ${mem.locationName}${mem.country ? `, ${mem.country}` : ''} (${mem.lat.toFixed(
      3
    )}°, ${mem.lng.toFixed(3)}°)\n🗓 ${mem.date}\n\n${mem.title}\n${mem.story}${
      mem.tags.length ? `\n\nTags: ${mem.tags.join(' · ')}` : ''
    }`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedPostcard(true);
    setTimeout(() => setCopiedPostcard(false), 1800);
  };

  // Build Memory Constellation Graph
  const constellation = useMemo(() => {
    const w = 780;
    const h = 440;
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(w, h) * 0.34;

    const nodes = memories.map((m, idx) => {
      const angle = (idx / Math.max(memories.length, 1)) * Math.PI * 2 - Math.PI / 2;
      return {
        memory: m,
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
      };
    });

    const edges: Array<{
      from: number;
      to: number;
      reasons: string[];
    }> = [];

    for (let i = 0; i < memories.length; i++) {
      for (let j = i + 1; j < memories.length; j++) {
        const a = memories[i];
        const b = memories[j];
        const reasons: string[] = [];

        if (
          (clusterBy === 'all' || clusterBy === 'location') &&
          (a.locationName === b.locationName || a.country === b.country)
        ) {
          reasons.push(`Location: ${a.country}`);
        }
        if (clusterBy === 'all' || clusterBy === 'people') {
          const sharedPeople = a.people.filter((p) => b.people.includes(p));
          if (sharedPeople.length > 0) {
            reasons.push(`People: ${sharedPeople.join(', ')}`);
          }
        }
        if (clusterBy === 'all' || clusterBy === 'tags') {
          const sharedTags = a.tags.filter((t) => b.tags.includes(t));
          if (sharedTags.length > 0) {
            reasons.push(`Tag: ${sharedTags.join(', ')}`);
          }
        }
        if (
          (clusterBy === 'all' || clusterBy === 'year') &&
          a.date.slice(0, 4) === b.date.slice(0, 4)
        ) {
          reasons.push(`Year: ${a.date.slice(0, 4)}`);
        }
        if (a.eventName && a.eventName === b.eventName) {
          reasons.push(`Event: ${a.eventName}`);
        }
        if (a.journeyId && a.journeyId === b.journeyId) {
          reasons.push('Same Journey');
        }

        if (reasons.length > 0) {
          edges.push({ from: i, to: j, reasons });
        }
      }
    }

    return { w, h, nodes, edges };
  }, [memories, clusterBy]);

  const selectedConstellationMemory =
    memories.find((m) => m.id === selectedNodeId) || memories[0] || null;

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-[#080E1C] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Workspace Header */}
      <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-4 shrink-0 bg-white/60 dark:bg-[#0B1426]/60 backdrop-blur-md">
        <div>
          <h2 className="font-display text-lg font-semibold">
            Personal Memory Atlas
          </h2>
          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 font-mono tabular-nums mt-0.5">
            <span>{stats.total} memories</span>
            <span aria-hidden="true">·</span>
            <span>{stats.countries} countries</span>
            <span aria-hidden="true">·</span>
            <span>{stats.people} people</span>
            <span aria-hidden="true">·</span>
            <span>{stats.attachments} media</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#101D32] border border-slate-200 dark:border-white/10">
            {(
              [
                { id: 'gallery', label: 'Gallery' },
                { id: 'timeline', label: 'Timeline' },
                { id: 'constellation', label: 'Constellation' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  tab === item.id
                    ? 'bg-white dark:bg-[#080E1C] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.id === 'constellation' && <Network className="w-3.5 h-3.5 text-[#20D9C2]" />}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {memories.length > 0 && (
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  'memorymap-memories.geojson',
                  exportAtlasAsGeoJson([], memories, []),
                  'application/geo+json'
                )
              }
              title="Export Memories as GeoJSON"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#438BFF]/60 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#438BFF]" />
              <span className="hidden sm:inline">GeoJSON</span>
            </button>
          )}

          <button
            type="button"
            onClick={openNewComposer}
            className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Memory</span>
          </button>
        </div>
      </div>

      {/* GALLERY & TIMELINE SHARED SEARCH BAR */}
      {(tab === 'gallery' || tab === 'timeline') && (
        <div className="px-6 pt-5 pb-1 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by title, city, year, person, or tag..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#101D32] border border-slate-200 dark:border-white/10">
            {(['all', 'private', 'shared'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPrivacyFilter(mode)}
                className={`px-3 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                  privacyFilter === mode
                    ? 'bg-white dark:bg-[#080E1C] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* GALLERY TAB */}
      {tab === 'gallery' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {filteredMemories.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-3 border border-dashed border-slate-300 dark:border-white/15 rounded-2xl bg-white/40 dark:bg-[#101D32]/35 max-w-xl mx-auto">
              <ImageIcon className="w-9 h-9 text-[#D6B875] mx-auto" />
              <div className="text-sm font-semibold">Anchor your personal memories on the world map</div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                Save stories, photographs, videos, and voice notes to exact coordinates, then explore how they link across time and people.
              </p>
              <button
                type="button"
                onClick={openNewComposer}
                className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs transition-colors"
              >
                Create First Memory
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredMemories.map((mem) => {
                const cover = mem.attachments.find((a) => a.kind === 'photo');
                const imgKey = `gallery-${mem.id}`;
                return (
                  <article
                    key={mem.id}
                    onClick={() => setActiveMemory(mem)}
                    className="group cursor-pointer rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 hover:border-[#D6B875]/70 transition-all duration-200 overflow-hidden flex flex-col"
                  >
                    <div className="h-44 bg-[#080E1C] relative overflow-hidden">
                      {cover && !failedCardImgs[imgKey] ? (
                        <img
                          src={cover.dataUrl}
                          alt={mem.title}
                          referrerPolicy="no-referrer"
                          onError={() => markImgFailed(imgKey)}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#132544] via-[#0B1426] to-[#080E1C] text-[#D6B875]/85">
                          <MapPin className="w-7 h-7 mb-1" />
                          <span className="font-mono text-xs tabular-nums">
                            {mem.lat.toFixed(2)}°, {mem.lng.toFixed(2)}°
                          </span>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#080E1C]/92 via-transparent to-transparent" />
                      <div className="absolute bottom-3 left-3.5 right-3.5 text-white">
                        <div className="text-[11px] text-[#D6B875] flex items-center gap-1.5">
                          <span className="font-mono tabular-nums">{mem.date}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{mem.locationName}</span>
                        </div>
                      </div>
                    </div>

                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div className="space-y-1.5">
                        <h3 className="font-display text-sm font-semibold group-hover:text-[#20D9C2] transition-colors">
                          {mem.title}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                          {mem.story}
                        </p>
                      </div>

                      <div className="pt-2 border-t border-slate-100 dark:border-white/10 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="truncate">
                          {mem.tags.length > 0 ? mem.tags.join(' · ') : 'Untagged'}
                        </span>
                        <span className="inline-flex items-center gap-1 shrink-0 ml-2">
                          {mem.privacy === 'private' ? (
                            <Lock className="w-3 h-3" />
                          ) : (
                            <Globe2 className="w-3 h-3 text-[#20D9C2]" />
                          )}
                          <span className="capitalize">{mem.privacy}</span>
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TIMELINE TAB */}
      {tab === 'timeline' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {timelineGroups.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
              No memories match this filter yet.
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-8">
              {timelineGroups.map(([year, items]) => (
                <section key={year} className="space-y-3">
                  <div className="flex items-center gap-3">
                    <h3 className="font-mono text-lg font-semibold text-[#D6B875] tabular-nums">
                      {year}
                    </h3>
                    <div className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {items.length} {items.length === 1 ? 'entry' : 'entries'}
                    </span>
                  </div>
                  <div className="space-y-3">
                    {items.map((mem) => {
                      const thumb = mem.attachments.find((a) => a.kind === 'photo');
                      const imgKey = `timeline-${mem.id}`;
                      return (
                        <div
                          key={mem.id}
                          onClick={() => setActiveMemory(mem)}
                          className="cursor-pointer p-4 rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 hover:border-[#20D9C2]/50 flex flex-col sm:flex-row items-start gap-4 transition-colors"
                        >
                          {thumb && !failedCardImgs[imgKey] && (
                            <img
                              src={thumb.dataUrl}
                              alt={mem.title}
                              referrerPolicy="no-referrer"
                              onError={() => markImgFailed(imgKey)}
                              className="w-full sm:w-28 h-24 rounded-lg object-cover shrink-0 bg-[#080E1C]"
                            />
                          )}
                          <div className="flex-1 min-w-0 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-mono text-[#20D9C2] tabular-nums">{mem.date}</span>
                              <span className="text-slate-500 dark:text-slate-400 truncate">
                                {mem.locationName}{mem.country ? `, ${mem.country}` : ''}
                              </span>
                            </div>
                            <h4 className="font-display text-sm font-semibold">{mem.title}</h4>
                            <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                              {mem.story}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CONSTELLATION TAB */}
      {tab === 'constellation' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Visual network linking your memories by shared place, people, year, tags, and journeys.
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#101D32] border border-slate-200 dark:border-white/10">
              {(['all', 'location', 'people', 'tags', 'year'] as ClusterBy[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setClusterBy(mode)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                    clusterBy === mode
                      ? 'bg-white dark:bg-[#080E1C] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
            <div className="lg:col-span-2 rounded-xl bg-[#080E1C] border border-white/10 p-4 flex items-center justify-center min-h-[380px]">
              {memories.length === 0 ? (
                <p className="text-xs text-slate-400">Add memories to visualize your constellation.</p>
              ) : (
                <svg
                  viewBox={`0 0 ${constellation.w} ${constellation.h}`}
                  className="w-full h-auto max-h-[430px]"
                >
                  {constellation.edges.map((edge, idx) => {
                    const a = constellation.nodes[edge.from];
                    const b = constellation.nodes[edge.to];
                    return (
                      <g key={idx}>
                        <line
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          stroke="#20D9C2"
                          strokeOpacity={0.38}
                          strokeWidth={1.5}
                          strokeDasharray="4 4"
                        />
                        <text
                          x={(a.x + b.x) / 2}
                          y={(a.y + b.y) / 2 - 4}
                          textAnchor="middle"
                          fill="#94A3B8"
                          fontSize="10"
                        >
                          {edge.reasons[0]}
                        </text>
                      </g>
                    );
                  })}

                  {constellation.nodes.map((node) => {
                    const isSelected = selectedConstellationMemory?.id === node.memory.id;
                    return (
                      <g
                        key={node.memory.id}
                        onClick={() => setSelectedNodeId(node.memory.id)}
                        className="cursor-pointer"
                      >
                        {isSelected && (
                          <circle
                            cx={node.x}
                            cy={node.y}
                            r={22}
                            fill="none"
                            stroke="#D6B875"
                            strokeOpacity={0.65}
                            strokeWidth={1.5}
                          />
                        )}
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={12}
                          fill={isSelected ? '#D6B875' : '#438BFF'}
                          stroke="#080E1C"
                          strokeWidth={2.5}
                        />
                        <text
                          x={node.x}
                          y={node.y + 26}
                          textAnchor="middle"
                          fill="#E2E8F0"
                          fontSize="11"
                          fontWeight="600"
                        >
                          {node.memory.title.slice(0, 26)}
                        </text>
                        <text
                          x={node.x}
                          y={node.y + 40}
                          textAnchor="middle"
                          fill="#64748B"
                          fontSize="10"
                        >
                          {node.memory.locationName.split(',')[0]} · {node.memory.date.slice(0, 4)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>

            <div className="rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-4 flex flex-col justify-between space-y-4">
              {selectedConstellationMemory ? (
                <>
                  <div className="space-y-3">
                    <div className="text-xs text-[#D6B875] font-mono tabular-nums">
                      {selectedConstellationMemory.date} · {selectedConstellationMemory.locationName}
                    </div>
                    <h3 className="font-display text-base font-semibold">
                      {selectedConstellationMemory.title}
                    </h3>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {selectedConstellationMemory.story}
                    </p>
                    <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-white/10 text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">People: </span>
                        <span>{selectedConstellationMemory.people.join(', ') || 'Solo'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Tags: </span>
                        <span>{selectedConstellationMemory.tags.join(' · ') || 'None'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Connected Links: </span>
                        <span className="font-mono tabular-nums text-[#20D9C2]">
                          {
                            constellation.edges.filter(
                              (e) =>
                                constellation.nodes[e.from].memory.id ===
                                  selectedConstellationMemory.id ||
                                constellation.nodes[e.to].memory.id ===
                                  selectedConstellationMemory.id
                            ).length
                          }
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => onLocateOnMap(selectedConstellationMemory)}
                      className="w-full py-2 px-3 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs transition-colors"
                    >
                      View on World Map
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onAskAiAboutMemory(
                          `Connect my memory "${selectedConstellationMemory.title}" in ${selectedConstellationMemory.locationName} with my other saved memories.`
                        )
                      }
                      className="w-full py-2 px-3 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/50 text-xs font-medium transition-colors"
                    >
                      Ask AI to Connect Memories
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500">Select a node to inspect connections.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MEMORY DETAIL MODAL */}
      {activeMemory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#080E1C]/75 backdrop-blur-md">
          <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/15 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
              <div className="text-xs text-[#D6B875] font-mono tabular-nums">
                {activeMemory.date} · {activeMemory.locationName}
              </div>
              <button
                type="button"
                onClick={() => setActiveMemory(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <h3 className="font-display text-xl font-semibold">{activeMemory.title}</h3>
              {activeMemory.attachments.map((att) => {
                const detailKey = `detail-${att.id}`;
                return (
                  <div
                    key={att.id}
                    className="rounded-lg overflow-hidden border border-slate-200 dark:border-white/10"
                  >
                    {att.kind === 'photo' && !failedCardImgs[detailKey] && (
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        referrerPolicy="no-referrer"
                        onError={() => markImgFailed(detailKey)}
                        className="w-full max-h-72 object-cover"
                      />
                    )}
                    {att.kind === 'photo' && failedCardImgs[detailKey] && (
                      <div className="py-6 px-4 text-center text-xs text-slate-400 bg-slate-100 dark:bg-[#080E1C]">
                        Photo preview unavailable ({att.name})
                      </div>
                    )}
                    {att.kind === 'video' && (
                      <video src={att.dataUrl} controls className="w-full max-h-72" />
                    )}
                    {att.kind === 'audio' && (
                      <div className="p-3 bg-slate-100 dark:bg-[#080E1C]">
                        <div className="text-xs text-slate-500 mb-1">{att.name}</div>
                        <audio src={att.dataUrl} controls className="w-full" />
                      </div>
                    )}
                  </div>
                );
              })}
              <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                {activeMemory.story}
              </p>
              <div className="pt-3 border-t border-slate-200 dark:border-white/10 grid grid-cols-2 gap-3 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  <span>{activeMemory.people.join(', ') || 'Solo'}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>{activeMemory.eventName || 'Personal Log'}</span>
                </div>
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openEditComposer(activeMemory)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/50 text-xs flex items-center gap-1.5"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPostcardMemory(activeMemory);
                    setActiveMemory(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#438BFF]/60 text-xs flex items-center gap-1.5"
                >
                  <Share2 className="w-3.5 h-3.5 text-[#438BFF]" />
                  <span>Postcard</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMemory(activeMemory.id);
                    setActiveMemory(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-xs flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  onLocateOnMap(activeMemory);
                  setActiveMemory(null);
                }}
                className="px-4 py-1.5 rounded-lg bg-[#20D9C2] text-[#080E1C] font-semibold text-xs"
              >
                Show on Map
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SHAREABLE MEMORY POSTCARD MODAL */}
      {postcardMemory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#080E1C]/80 backdrop-blur-md">
          <div className="w-full max-w-md rounded-2xl bg-gradient-to-br from-[#13233E] via-[#0B1426] to-[#080E1C] border border-[#D6B875]/40 shadow-2xl overflow-hidden text-white">
            {postcardMemory.attachments.find((a) => a.kind === 'photo') &&
              !failedCardImgs[`postcard-${postcardMemory.id}`] && (
                <img
                  src={postcardMemory.attachments.find((a) => a.kind === 'photo')!.dataUrl}
                  alt={postcardMemory.title}
                  referrerPolicy="no-referrer"
                  onError={() => markImgFailed(`postcard-${postcardMemory.id}`)}
                  className="w-full h-44 object-cover"
                />
              )}
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between text-[11px] font-mono text-[#D6B875] tabular-nums">
                <span>
                  {postcardMemory.lat.toFixed(4)}°, {postcardMemory.lng.toFixed(4)}°
                </span>
                <span>{postcardMemory.date}</span>
              </div>
              <h3 className="font-display text-lg font-semibold">{postcardMemory.title}</h3>
              <div className="text-xs text-[#20D9C2]">
                {postcardMemory.locationName}
                {postcardMemory.country ? ` · ${postcardMemory.country}` : ''}
              </div>
              <p className="text-xs leading-relaxed text-slate-300">{postcardMemory.story}</p>
              <div className="pt-3 border-t border-white/10 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => handleCopyPostcard(postcardMemory)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#20D9C2] text-[#080E1C] font-semibold text-xs flex items-center gap-1.5"
                >
                  {copiedPostcard ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedPostcard ? 'Copied Text' : 'Copy Postcard'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPostcardMemory(null)}
                  className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-slate-300"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT MEMORY MODAL */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#080E1C]/75 backdrop-blur-md">
          <form
            onSubmit={handleSave}
            className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/15 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold">
                {editingId ? 'Edit Memory' : 'Capture New Memory'}
              </h3>
              <button
                type="button"
                onClick={closeComposer}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-medium mb-1">Title</label>
                <input
                  required
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Morning fog above the old bridge..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">Location Name</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      required
                      type="text"
                      value={locationName}
                      onChange={(e) => setLocationName(e.target.value)}
                      placeholder="City or landmark"
                      className="w-full min-w-0 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
                    />
                    <button
                      type="button"
                      onClick={handleLookupCoords}
                      disabled={geoLookingUp}
                      title="Look up coordinates from place name"
                      className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/60 text-[11px] font-medium whitespace-nowrap shrink-0 disabled:opacity-40"
                    >
                      {geoLookingUp ? '...' : 'Lookup'}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">Country</label>
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="Japan"
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Date</label>
                  <input
                    required
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
                  />
                </div>
              </div>

              {geoLookupStatus && (
                <p className="text-[11px] text-[#20D9C2]">{geoLookupStatus}</p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Latitude</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={lat}
                    onChange={(e) => setLat(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Longitude</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={lng}
                    onChange={(e) => setLng(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium mb-1">Personal Story</label>
                <textarea
                  required
                  rows={4}
                  value={story}
                  onChange={(e) => setStory(e.target.value)}
                  placeholder="Write what happened, what you noticed, or how the place felt..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">Tags (comma-separated)</label>
                  <input
                    type="text"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="architecture, dawn"
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">People Mentioned</label>
                  <input
                    type="text"
                    value={peopleInput}
                    onChange={(e) => setPeopleInput(e.target.value)}
                    placeholder="Elena, Kenji"
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Privacy</label>
                  <select
                    value={privacy}
                    onChange={(e) => setPrivacy(e.target.value as 'private' | 'shared')}
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                  >
                    <option value="private">Private</option>
                    <option value="shared">Shared</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/60 cursor-pointer flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-[#20D9C2]" />
                    <span>Attach Photo / Video</span>
                    <input
                      type="file"
                      accept="image/*,video/*"
                      multiple
                      className="hidden"
                      onChange={(e) => handleFileUpload(e.target.files)}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={toggleAudioNote}
                    className={`px-3 py-2 rounded-lg border flex items-center gap-1.5 ${
                      isRecordingAudio
                        ? 'bg-rose-500 border-rose-500 text-white'
                        : 'border-slate-200 dark:border-white/15 hover:border-[#D6B875]/60'
                    }`}
                  >
                    {isRecordingAudio ? (
                      <>
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>Stop Voice Note</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-3.5 h-3.5 text-[#D6B875]" />
                        <span>Record Voice Note</span>
                      </>
                    )}
                  </button>
                </div>

                {attachments.length > 0 && (
                  <div className="space-y-1.5">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#080E1C]"
                      >
                        <span className="truncate">{att.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                          }
                          className="text-rose-500 hover:underline ml-2"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-white/10 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeComposer}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-white/15 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs"
              >
                {editingId ? 'Save Changes' : 'Save Memory'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
