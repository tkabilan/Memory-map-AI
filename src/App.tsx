import { useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  Bell,
  BookOpen,
  Box,
  Clock,
  Compass,
  Eye,
  Globe,
  Layers,
  LocateFixed,
  Map as MapIcon,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  Radar,
  Route,
  Ruler,
  Settings,
  Sparkles,
  Sun,
  Undo2,
  User,
  X,
} from 'lucide-react';
import {
  INITIAL_JOURNEYS,
  INITIAL_MEMORIES,
  INITIAL_NOTIFICATIONS,
  INITIAL_PREFERENCES,
  INITIAL_PROFILE,
  INITIAL_SAVED_LOCATIONS,
} from './lib/defaults';
import {
  clearAllGuestStorage,
  loadChatHistory,
  loadJourneys,
  loadMemories,
  loadNotifications,
  loadPreferences,
  loadProfile,
  loadSavedLocations,
  saveChatHistory,
  saveJourneys,
  saveMemories,
  saveNotifications,
  savePreferences,
  saveProfile,
  saveSavedLocations,
} from './lib/storage';
import {
  clearServerChatHistory,
  clearServerNotifications,
  createServerMemory,
  deleteServerJourney,
  deleteServerLocation,
  deleteServerMemory,
  fetchAtlas,
  markAllServerNotificationsRead,
  pushServerChatMessage,
  pushServerNotification,
  restoreSession,
  updateServerJourney,
  updateServerMemory,
  updateServerPreferences,
  upsertServerJourney,
  upsertServerLocation,
} from './lib/api';
import { totalRouteDistanceKm, WORLD_JUMP_DESTINATIONS } from './lib/geo';
import type {
  AppNotification,
  ChatMessage,
  GeoLocation,
  JourneyStop,
  MapLayerVisibility,
  MemoryItem,
  NavSection,
  NearbyPlace,
  SavedJourney,
  UserPreferences,
  UserProfile,
} from './types/memorymap';
import { LoadingSplash } from './components/LoadingSplash';
import { WorldMapCanvas } from './components/WorldMapCanvas';
import { OrbitalGlobe } from './components/OrbitalGlobe';
import { LocationIntelligencePanel } from './components/LocationIntelligencePanel';
import { AiAssistantPanel } from './components/AiAssistantPanel';
import { VisionModal } from './components/VisionModal';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { MemoriesWorkspace } from './components/MemoriesWorkspace';
import { TimeTravelWorkspace } from './components/TimeTravelWorkspace';
import { StorytellerWorkspace } from './components/StorytellerWorkspace';
import { HiddenGemsWorkspace } from './components/HiddenGemsWorkspace';
import { JourneyPlannerWorkspace } from './components/JourneyPlannerWorkspace';
import { ProfileSettingsWorkspace } from './components/ProfileSettingsWorkspace';

import { SearchBar, type UnifiedSearchResult } from './components/SearchBar';
import {
  apiUrl,
  fallbackNearbyPlaces,
  fallbackReverseGeocode,
  parseJsonResponse,
} from './lib/http';

const BUILD_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

type BackendMode = 'checking' | 'connected' | 'static-preview';

const MAIN_NAV: Array<{ id: NavSection; label: string; shortLabel: string; icon: typeof Compass }> = [
  { id: 'explore', label: 'Explore World', shortLabel: 'Explore', icon: Compass },
  { id: 'memories', label: 'My Memories', shortLabel: 'Memories', icon: Sparkles },
  { id: 'time-travel', label: 'Time Travel', shortLabel: 'Era', icon: Clock },
  { id: 'storyteller', label: 'AI Storyteller', shortLabel: 'Stories', icon: BookOpen },
  { id: 'hidden-gems', label: 'Hidden Gems', shortLabel: 'Gems', icon: Radar },
  { id: 'journey-planner', label: 'Journey Planner', shortLabel: 'Journeys', icon: Route },
];

function AppContent({
  hasMapsProvider,
  mapsApiKey,
  aiConfigured,
  backendMode,
}: {
  hasMapsProvider: boolean;
  mapsApiKey: string;
  aiConfigured: boolean | null;
  backendMode: BackendMode;
}) {
  const [splashDone, setSplashDone] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [refererError, setRefererError] = useState(false);
  const [activeNav, setActiveNav] = useState<NavSection>('explore');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [mapViewMode, setMapViewMode] = useState<'map' | 'globe'>('map');

  // Clean user-owned state (backed by SQLite when signed in, browser cache in Guest mode)
  const [profile, setProfile] = useState<UserProfile>(() => loadProfile());
  const [preferences, setPreferences] = useState<UserPreferences>(() => loadPreferences());
  const [savedLocations, setSavedLocations] = useState<GeoLocation[]>(() => loadSavedLocations());
  const [memories, setMemories] = useState<MemoryItem[]>(() => loadMemories());
  const [journeys, setJourneys] = useState<SavedJourney[]>(() => loadJourneys());
  const [notifications, setNotifications] = useState<AppNotification[]>(() => loadNotifications());
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadChatHistory());

  // Map & exploration state
  const [selectedLocation, setSelectedLocation] = useState<GeoLocation | null>(null);
  const [locationPanelOpen, setLocationPanelOpen] = useState(false);
  const [locationLoading, setLocationLoading] = useState(false);
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyPlace[]>([]);
  const [customMarkerMode, setCustomMarkerMode] = useState(false);

  // Measure Distance tool & Map Layer Filters
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<Array<{ lat: number; lng: number }>>([]);
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [layerVisibility, setLayerVisibility] = useState<MapLayerVisibility>({
    saved: true,
    memories: true,
    nearby: true,
    route: true,
    grid: false,
  });

  // Real-time Live Location tracking
  const [liveTracking, setLiveTracking] = useState(false);
  const [locatingNow, setLocatingNow] = useState(false);
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
  } | null>(null);
  const [liveLabel, setLiveLabel] = useState<string>('');
  const [geoError, setGeoError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastLiveGeocodeRef = useRef<{ lat: number; lng: number } | null>(null);

  const [activeJourneyStops, setActiveJourneyStops] = useState<JourneyStop[]>([]);
  const [replayPosition, setReplayPosition] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(null);
  const [tilt3D, setTilt3D] = useState(false);
  const [streetViewTarget, setStreetViewTarget] = useState<{
    lat: number;
    lng: number;
    name: string;
  } | null>(null);

  const layersContainerRef = useRef<HTMLDivElement | null>(null);

  // AI, Notifications & Modals
  const [aiThinking, setAiThinking] = useState(false);
  const [visionOpen, setVisionOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [openMemoryComposerOnVisit, setOpenMemoryComposerOnVisit] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    const onQuotaExceeded = () => setQuotaExceeded(true);
    const onRefererError = () => setRefererError(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    window.addEventListener('gmp-referer-error', onRefererError);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
      window.removeEventListener('gmp-referer-error', onRefererError);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (preferences.theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [preferences.theme]);

  // Automatically restore HttpOnly cookie-backed session on page reload
  useEffect(() => {
    let cancelled = false;
    restoreSession().then(async (session) => {
      if (!session || cancelled) return;
      setProfile(session.profile);
      setPreferences(session.preferences);
      try {
        const atlas = await fetchAtlas();
        if (cancelled) return;
        setSavedLocations(atlas.locations);
        setMemories(atlas.memories);
        setJourneys(atlas.journeys);
        setNotifications(atlas.notifications);
        setMessages(atlas.chatMessages);
      } catch {
        // Keep current cached view if atlas refresh fails
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLayersMenuOpen(false);
        setNotificationsOpen(false);
        setCustomMarkerMode(false);
        setMeasureMode(false);
        setStreetViewTarget(null);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (layersContainerRef.current && !layersContainerRef.current.contains(target)) {
        setLayersMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, []);

  useEffect(() => saveProfile(profile), [profile]);
  useEffect(() => savePreferences(preferences), [preferences]);
  useEffect(() => saveSavedLocations(savedLocations), [savedLocations]);
  useEffect(() => saveMemories(memories), [memories]);
  useEffect(() => saveJourneys(journeys), [journeys]);
  useEffect(() => saveNotifications(notifications), [notifications]);
  useEffect(() => saveChatHistory(messages), [messages]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const showNotice = (msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => setStatusNotice(null), 3500);
  };

  const pushNotification = (title: string, detail: string) => {
    const item: AppNotification = {
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      detail,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      read: false,
    };
    setNotifications((prev) => [item, ...prev].slice(0, 40));
    pushServerNotification(item).catch(() => {});
  };

  const handleUpdatePreferences = (next: UserPreferences) => {
    setPreferences(next);
    if (profile.isAuthenticated) {
      updateServerPreferences(next).catch(() => {});
    }
  };

  // Handle place selection from Google Places Autocomplete or OSM fallback
  const handleSelectSearchResult = async (item: UnifiedSearchResult) => {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
    const lat = item.lat!;
    const lng = item.lng!;
    setActiveNav('explore');
    setStreetViewTarget(null);
    setLocationPanelOpen(true);
    setLocationLoading(true);
    try {
      let json: { location?: GeoLocation; nearby?: NearbyPlace[] };
      try {
        const res = await fetch(apiUrl(`/api/geocode/reverse?lat=${lat}&lng=${lng}`));
        json = await parseJsonResponse<{ location?: GeoLocation; nearby?: NearbyPlace[] }>(res);
      } catch {
        json = await fallbackReverseGeocode(lat, lng);
      }
      if (json.location) {
        setSelectedLocation({
          ...json.location,
          name: item.name || json.location.name,
          category: item.category || json.location.category,
          zoomHint: item.zoomHint || json.location.zoomHint,
        });
        setNearbyPlaces(Array.isArray(json.nearby) ? json.nearby : []);
      } else {
        setSelectedLocation({
          id: item.id,
          name: item.name,
          country: item.country || 'World',
          region: item.region,
          category: item.category,
          zoomHint: item.zoomHint || 14,
          lat,
          lng,
          description: item.displayName,
        });
      }
    } catch {
      setSelectedLocation({
        id: item.id,
        name: item.name,
        country: item.country || 'World',
        region: item.region,
        category: item.category,
        zoomHint: item.zoomHint || 14,
        lat,
        lng,
        description: item.displayName,
      });
    } finally {
      setLocationLoading(false);
    }
  };

  const handleJumpDestination = async (dest: (typeof WORLD_JUMP_DESTINATIONS)[number]) => {
    setActiveNav('explore');
    setMapViewMode('map');
    setLocationPanelOpen(true);
    setLocationLoading(true);
    try {
      let json: { location?: GeoLocation; nearby?: NearbyPlace[] };
      try {
        const res = await fetch(apiUrl(`/api/geocode/reverse?lat=${dest.lat}&lng=${dest.lng}`));
        json = await parseJsonResponse<{ location?: GeoLocation; nearby?: NearbyPlace[] }>(res);
      } catch {
        json = await fallbackReverseGeocode(dest.lat, dest.lng);
      }
      if (json.location) {
        setSelectedLocation({
          ...json.location,
          name: dest.name,
          country: dest.country,
          zoomHint: dest.zoom,
        });
        setNearbyPlaces(Array.isArray(json.nearby) ? json.nearby : []);
      } else {
        setSelectedLocation({
          id: `jump-${dest.name.toLowerCase()}`,
          name: dest.name,
          country: dest.country,
          region: dest.region,
          category: 'City',
          zoomHint: dest.zoom,
          lat: dest.lat,
          lng: dest.lng,
          description: `${dest.name}, ${dest.country}`,
        });
      }
    } catch {
      setSelectedLocation({
        id: `jump-${dest.name.toLowerCase()}`,
        name: dest.name,
        country: dest.country,
        region: dest.region,
        category: 'City',
        zoomHint: dest.zoom,
        lat: dest.lat,
        lng: dest.lng,
        description: `${dest.name}, ${dest.country}`,
      });
    } finally {
      setLocationLoading(false);
    }
  };

  // Reverse geocode any clicked coordinate OR append measurement waypoint
  const handleCoordinateClick = async (lat: number, lng: number, fromLiveGps = false) => {
    if (measureMode && !fromLiveGps) {
      setMeasurePoints((prev) => [...prev, { lat, lng }]);
      return;
    }

    if (!fromLiveGps) {
      setActiveNav('explore');
    }
    setLocationPanelOpen(true);
    setLocationLoading(true);

    try {
      let json: { location?: GeoLocation; nearby?: NearbyPlace[] };
      try {
        const res = await fetch(apiUrl(`/api/geocode/reverse?lat=${lat}&lng=${lng}`));
        json = await parseJsonResponse<{ location?: GeoLocation; nearby?: NearbyPlace[] }>(res);
      } catch {
        json = await fallbackReverseGeocode(lat, lng);
      }
      const loc: GeoLocation = json.location || {
        id: `coord-${lat.toFixed(4)}-${lng.toFixed(4)}`,
        name: `Selected Point (${lat.toFixed(3)}°, ${lng.toFixed(3)}°)`,
        country: 'World',
        region: `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`,
        category: 'Coordinate',
        lat,
        lng,
        description: 'Selected geographic point.',
      };

      if (fromLiveGps) {
        setLiveLabel(loc.region || loc.name);
      }

      if (customMarkerMode && !fromLiveGps) {
        const customLoc: GeoLocation = {
          ...loc,
          id: `custom-${Date.now()}`,
          isCustomMarker: true,
        };
        setSavedLocations((prev) => [customLoc, ...prev]);
        upsertServerLocation(customLoc).catch(() => {});
        setSelectedLocation(customLoc);
        setCustomMarkerMode(false);
        showNotice(`Pinned custom marker at ${customLoc.name}`);
        pushNotification('Custom Marker Pinned', `Anchored marker at ${customLoc.name}.`);
      } else {
        setSelectedLocation(loc);
      }

      if (Array.isArray(json.nearby)) {
        setNearbyPlaces(json.nearby);
      }
    } catch {
      if (!fromLiveGps) showNotice('Could not look up that coordinate.');
    } finally {
      setLocationLoading(false);
    }
  };

  // Toggle Real-Time Live Location tracking
  const handleToggleLiveLocation = () => {
    setGeoError(null);

    if (liveTracking) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setLiveTracking(false);
      setLocatingNow(false);
      showNotice('Live location tracking paused.');
      return;
    }

    if (!navigator.geolocation) {
      setGeoError('Your browser does not support live GPS location.');
      return;
    }

    setLocatingNow(true);
    setActiveNav('explore');
    setMapViewMode('map');

    const onPosition = (pos: GeolocationPosition) => {
      const { latitude, longitude, accuracy } = pos.coords;
      setLocatingNow(false);
      setLiveTracking(true);
      setGeoError(null);
      setUserLocation({ lat: latitude, lng: longitude, accuracy });

      const prev = lastLiveGeocodeRef.current;
      const movedEnough =
        !prev ||
        Math.abs(prev.lat - latitude) > 0.002 ||
        Math.abs(prev.lng - longitude) > 0.002;

      if (movedEnough) {
        lastLiveGeocodeRef.current = { lat: latitude, lng: longitude };
        handleCoordinateClick(latitude, longitude, true);
      }
    };

    const onError = (err: GeolocationPositionError) => {
      setLocatingNow(false);
      setLiveTracking(false);
      if (err.code === err.PERMISSION_DENIED) {
        setGeoError(
          'Location permission was blocked. Allow location access in your browser address bar, or search your city.'
        );
      } else if (err.code === err.TIMEOUT) {
        setGeoError('Location request timed out. Please try again or search your city.');
      } else {
        setGeoError('Live location is currently unavailable in this browser environment.');
      }
    };

    navigator.geolocation.getCurrentPosition(onPosition, onError, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 10000,
    });

    watchIdRef.current = navigator.geolocation.watchPosition(onPosition, onError, {
      enableHighAccuracy: true,
      maximumAge: 5000,
    });
  };

  const handleFindNearby = async () => {
    if (!selectedLocation) return;
    try {
      let places: NearbyPlace[] = [];
      try {
        const res = await fetch(
          apiUrl(`/api/places/nearby?lat=${selectedLocation.lat}&lng=${selectedLocation.lng}`)
        );
        const json = await parseJsonResponse<{ places?: NearbyPlace[] }>(res);
        places = Array.isArray(json.places) ? json.places : [];
      } catch {
        places = await fallbackNearbyPlaces(selectedLocation.lat, selectedLocation.lng);
      }
      setNearbyPlaces(places);
      showNotice(`Found ${places.length} nearby places on the map.`);
    } catch {
      showNotice('Could not load nearby places.');
    }
  };

  const handleToggleSaveLocation = (loc: GeoLocation) => {
    const exists = savedLocations.some((l) => l.id === loc.id);
    if (exists) {
      setSavedLocations((prev) => prev.filter((l) => l.id !== loc.id));
      deleteServerLocation(loc.id).catch(() => {});
      showNotice(`Removed ${loc.name} from saved places.`);
    } else {
      setSavedLocations((prev) => [loc, ...prev]);
      upsertServerLocation(loc).catch(() => {});
      showNotice(`Saved ${loc.name}`);
      pushNotification('Location Saved', `${loc.name} added to your personal atlas.`);
    }
  };

  const handleToggleSaveNearbyPlace = (place: NearbyPlace) => {
    const loc: GeoLocation = {
      id: place.id,
      name: place.name,
      country: selectedLocation?.country || 'World',
      region: place.category,
      category: place.category,
      zoomHint: 15,
      lat: place.lat,
      lng: place.lng,
      description: place.description,
      imageUrl: place.imageUrl,
      sourceUrl: place.sourceUrl,
    };
    handleToggleSaveLocation(loc);
  };

  // Send message to Contextual AI Assistant
  const handleSendAiMessage = async (text: string) => {
    setAiPanelOpen(true);
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      locationName: selectedLocation?.name,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    pushServerChatMessage(userMsg).catch(() => {});
    setAiThinking(true);

    const authorizedMemories = memories.filter(
      (m) => m.userId === profile.id || m.privacy === 'shared'
    );

    try {
      const res = await fetch(apiUrl('/api/ai/chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          location: selectedLocation,
          history: nextHistory.slice(-10).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          memories: authorizedMemories.map((m) => ({
            id: m.id,
            title: m.title,
            date: m.date,
            locationName: m.locationName,
            tags: m.tags,
            people: m.people,
            story: m.story,
          })),
        }),
      });
      const json = await parseJsonResponse<{
        reply: string;
        sources?: ChatMessage['sources'];
      }>(res);

      const aiMsg: ChatMessage = {
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        content: json.reply,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        sources: json.sources || [],
      };
      setMessages((prev) => [...prev, aiMsg]);
      pushServerChatMessage(aiMsg).catch(() => {});
    } catch (err) {
      const errMsg: ChatMessage = {
        id: `msg-${Date.now()}-err`,
        role: 'assistant',
        content:
          err instanceof Error ? err.message : 'Unable to reach MemoryMap AI server.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isError: true,
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setAiThinking(false);
    }
  };

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const measuredKm = useMemo(
    () => totalRouteDistanceKm(measurePoints),
    [measurePoints]
  );

  const countriesCount = useMemo(
    () =>
      new Set(
        [...savedLocations.map((l) => l.country), ...memories.map((m) => m.country)].filter(
          Boolean
        )
      ).size,
    [savedLocations, memories]
  );

  const isSelectedLiveLocation =
    Boolean(userLocation && selectedLocation) &&
    Math.abs((userLocation?.lat ?? 0) - (selectedLocation?.lat ?? 999)) < 0.002 &&
    Math.abs((userLocation?.lng ?? 0) - (selectedLocation?.lng ?? 999)) < 0.002;

  return (
    <div className="h-screen w-screen flex flex-col lg:flex-row bg-slate-50 dark:bg-[#080E1C] text-slate-900 dark:text-slate-100 overflow-hidden">
      {!splashDone && <LoadingSplash onComplete={() => setSplashDone(true)} />}

      {/* MOBILE TOP BAR */}
      <header className="lg:hidden h-13 shrink-0 px-3 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0B1426]/95 backdrop-blur-md flex items-center justify-between gap-2 z-30">
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#101D32]"
            aria-label="Toggle navigation"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('explore')}
            className="flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-lg bg-[#20D9C2]/15 border border-[#20D9C2]/40 flex items-center justify-center">
              <Compass className="w-3.5 h-3.5 text-[#20D9C2]" />
            </span>
            <span className="font-display text-sm font-semibold tracking-tight">
              MemoryMap <span className="text-[#20D9C2]">AI</span>
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleLiveLocation}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
              liveTracking
                ? 'bg-[#438BFF] text-white'
                : 'bg-slate-100 dark:bg-[#101D32] text-slate-700 dark:text-slate-200'
            }`}
            aria-label="Live location"
          >
            <LocateFixed className={`w-3.5 h-3.5 ${locatingNow ? 'animate-spin' : ''}`} />
            <span>{liveTracking ? 'Live' : 'GPS'}</span>
          </button>
          <button
            type="button"
            onClick={() => setNotificationsOpen(true)}
            className="relative p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#101D32]"
            aria-label="Notifications"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#20D9C2]" />
            )}
          </button>
          <button
            type="button"
            onClick={() =>
              handleUpdatePreferences({
                ...preferences,
                theme: preferences.theme === 'dark' ? 'light' : 'dark',
              })
            }
            className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#101D32]"
            aria-label="Toggle theme"
          >
            {preferences.theme === 'dark' ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setAiPanelOpen((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 ${
              aiPanelOpen
                ? 'bg-[#20D9C2] text-[#080E1C]'
                : 'bg-slate-100 dark:bg-[#101D32] text-slate-700 dark:text-slate-200'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>AI</span>
          </button>
        </div>
      </header>

      {/* SLIM COLLAPSIBLE DESKTOP SIDEBAR + MOBILE DRAWER */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <aside
        className={`${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } ${
          sidebarCollapsed ? 'lg:w-16' : 'lg:w-56'
        } fixed lg:static inset-y-0 left-0 z-40 w-60 shrink-0 bg-white dark:bg-[#0B1426] border-r border-slate-200 dark:border-slate-800/80 flex flex-col justify-between transition-all duration-200`}
      >
        <div>
          <div
            className={`h-14 px-3 border-b border-slate-200 dark:border-slate-800/80 flex items-center ${
              sidebarCollapsed ? 'lg:justify-center' : 'justify-between'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setActiveNav('explore');
                setMobileNavOpen(false);
              }}
              className="flex items-center gap-2.5 min-w-0"
              title="MemoryMap AI"
            >
              <span className="w-8 h-8 rounded-lg bg-[#20D9C2]/15 border border-[#20D9C2]/40 flex items-center justify-center shrink-0">
                <Compass className="w-4 h-4 text-[#20D9C2]" />
              </span>
              {!sidebarCollapsed && (
                <span className="font-display text-sm font-semibold tracking-tight whitespace-nowrap truncate">
                  MemoryMap <span className="text-[#20D9C2]">AI</span>
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#101D32] transition-colors"
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          </div>

          <nav className="p-2.5 space-y-1">
            {MAIN_NAV.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveNav(item.id);
                    setOpenMemoryComposerOnVisit(false);
                    setMobileNavOpen(false);
                  }}
                  title={item.label}
                  className={`w-full flex items-center ${
                    sidebarCollapsed ? 'lg:justify-center lg:px-0' : 'gap-2.5 px-3'
                  } py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#20D9C2]/12 text-[#0D9488] dark:text-[#20D9C2]'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#101D32] hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>{item.label}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom: Saved Places + Notifications + Theme + Profile + Settings */}
        <div className="p-2.5 border-t border-slate-200 dark:border-slate-800/80 space-y-1">
          {!sidebarCollapsed && savedLocations.length > 0 && (
            <div className="pb-2 mb-2 border-b border-slate-200 dark:border-slate-800/80">
              <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-400">
                Saved Places ({savedLocations.length})
              </div>
              <div className="space-y-0.5 max-h-28 overflow-y-auto">
                {savedLocations.map((loc) => (
                  <button
                    key={loc.id}
                    type="button"
                    onClick={() => {
                      setSelectedLocation({ ...loc, zoomHint: loc.zoomHint || 14 });
                      setActiveNav('explore');
                      setLocationPanelOpen(true);
                      setMobileNavOpen(false);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-md text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#101D32] truncate"
                  >
                    {loc.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setNotificationsOpen(true);
              setMobileNavOpen(false);
            }}
            title="Activity & Alerts"
            className={`hidden lg:flex w-full items-center ${
              sidebarCollapsed ? 'justify-center px-0' : 'justify-between px-3'
            } py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#101D32] transition-colors`}
          >
            <span className="flex items-center gap-2.5">
              <Bell className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span>Alerts</span>}
            </span>
            {!sidebarCollapsed && unreadCount > 0 && (
              <span className="font-mono text-[10px] font-semibold text-[#20D9C2] tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              handleUpdatePreferences({
                ...preferences,
                theme: preferences.theme === 'dark' ? 'light' : 'dark',
              })
            }
            title={preferences.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className={`hidden lg:flex w-full items-center ${
              sidebarCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
            } py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#101D32] transition-colors`}
          >
            {preferences.theme === 'dark' ? (
              <Sun className="w-4 h-4 shrink-0" />
            ) : (
              <Moon className="w-4 h-4 shrink-0" />
            )}
            {!sidebarCollapsed && (
              <span>{preferences.theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav('profile');
              setMobileNavOpen(false);
            }}
            title={profile.fullName}
            className={`w-full flex items-center ${
              sidebarCollapsed ? 'lg:justify-center lg:px-0' : 'gap-2.5 px-3'
            } py-2 rounded-lg text-xs font-medium transition-colors ${
              activeNav === 'profile'
                ? 'bg-[#20D9C2]/12 text-[#0D9488] dark:text-[#20D9C2]'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#101D32]'
            }`}
          >
            <User className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span className="truncate">{profile.fullName}</span>}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav('settings');
              setMobileNavOpen(false);
            }}
            title="Settings"
            className={`w-full flex items-center ${
              sidebarCollapsed ? 'lg:justify-center lg:px-0' : 'gap-2.5 px-3'
            } py-2 rounded-lg text-xs font-medium transition-colors ${
              activeNav === 'settings'
                ? 'bg-[#20D9C2]/12 text-[#0D9488] dark:text-[#20D9C2]'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#101D32]'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Settings</span>}
          </button>
        </div>
      </aside>

      {/* IMMERSIVE CENTER VIEWPORT */}
      <main className="flex-1 min-w-0 relative flex flex-col overflow-hidden">
        {refererError && (
          <div className="shrink-0 z-50 px-4 py-2 bg-rose-500/95 text-white text-xs font-medium flex flex-wrap items-center justify-between gap-2 border-b border-rose-600">
            <span>
              <strong>Google Maps Domain Not Authorized.</strong> Add{' '}
              <span className="font-mono">{window.location.origin}/*</span> to your Google Maps API
              key HTTP referrer restrictions in Google Cloud Console (or switch to 3D Globe).
            </span>
            <button
              type="button"
              onClick={() => setRefererError(false)}
              className="px-2 py-0.5 rounded bg-black/20 hover:bg-black/30 text-[11px]"
            >
              Dismiss
            </button>
          </div>
        )}

        {quotaExceeded && (
          <div className="shrink-0 z-50 px-4 py-2 bg-amber-500/95 text-slate-950 text-xs font-medium flex flex-wrap items-center justify-between gap-2 border-b border-amber-600">
            <span>
              <strong>Google Maps Demo Key Quota Reached.</strong> This app uses an AI Studio demo key with limited requests. See{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noreferrer"
                className="underline font-semibold"
              >
                Quota Exceeded Docs
              </a>{' '}
              or switch to the 3D Globe view.
            </span>
            <button
              type="button"
              onClick={() => setQuotaExceeded(false)}
              className="px-2 py-0.5 rounded bg-slate-950/15 hover:bg-slate-950/25 text-[11px]"
            >
              Dismiss
            </button>
          </div>
        )}

        {statusNotice && (
          <div className="absolute bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-lg bg-[#101D32]/95 text-white text-xs border border-[#20D9C2]/40 shadow-xl">
            {statusNotice}
          </div>
        )}

        {geoError && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 max-w-md w-[calc(100%-2rem)] px-4 py-3 rounded-xl bg-amber-950/95 text-amber-100 text-xs border border-amber-500/50 shadow-xl flex items-start justify-between gap-3">
            <p className="leading-relaxed">{geoError}</p>
            <button
              type="button"
              onClick={() => setGeoError(null)}
              className="text-amber-300 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeNav === 'explore' && (
          <div className="relative flex-1 w-full h-full">
            {mapViewMode === 'map' ? (
              <WorldMapCanvas
                mapStyle={preferences.mapStyle}
                selectedLocation={selectedLocation}
                savedLocations={savedLocations}
                memories={memories}
                nearbyPlaces={nearbyPlaces}
                activeJourneyStops={activeJourneyStops}
                replayPosition={replayPosition}
                userLocation={userLocation}
                customMarkerMode={customMarkerMode}
                measureMode={measureMode}
                measurePoints={measurePoints}
                layerVisibility={layerVisibility}
                showMemoriesOnMap={preferences.showMemoriesOnMap}
                tilt3D={tilt3D}
                streetViewTarget={streetViewTarget}
                onCloseStreetView={() => setStreetViewTarget(null)}
                resizeTrigger={`${aiPanelOpen}-${sidebarCollapsed}-${activeNav}`}
                onMapClick={(lat, lng) => handleCoordinateClick(lat, lng, false)}
                onSelectLocation={(loc) => {
                  setSelectedLocation({ ...loc, zoomHint: loc.zoomHint || 14 });
                  setLocationPanelOpen(true);
                }}
                onSelectMemory={(mem) => {
                  setSelectedLocation({
                    id: mem.id,
                    name: mem.locationName,
                    country: mem.country,
                    region: mem.locationName,
                    category: 'Personal Memory',
                    zoomHint: 15,
                    lat: mem.lat,
                    lng: mem.lng,
                    description: mem.story,
                    imageUrl: mem.attachments.find((a) => a.kind === 'photo')?.dataUrl,
                  });
                  setLocationPanelOpen(true);
                }}
                onSelectNearby={(place) => {
                  setSelectedLocation({
                    id: place.id,
                    name: place.name,
                    country: selectedLocation?.country || 'World',
                    region: place.category,
                    category: place.category,
                    zoomHint: 15,
                    lat: place.lat,
                    lng: place.lng,
                    description: place.description,
                    imageUrl: place.imageUrl,
                    sourceUrl: place.sourceUrl,
                  });
                  setLocationPanelOpen(true);
                }}
                mapsApiKey={mapsApiKey}
                backendMode={backendMode}
                onSwitchToGlobe={() => setMapViewMode('globe')}
              />
            ) : (
              <OrbitalGlobe
                locations={savedLocations}
                memories={memories}
                nearbyPlaces={nearbyPlaces}
                selectedLocation={selectedLocation}
                userLocation={userLocation}
                theme={preferences.theme}
                onSelectLocation={(loc) => {
                  setSelectedLocation({ ...loc, zoomHint: loc.zoomHint || 14 });
                  setLocationPanelOpen(true);
                }}
                onSelectCoordinate={(lat, lng) => handleCoordinateClick(lat, lng, false)}
              />
            )}

            {/* FLOATING SEARCH, CONTROLS & LOCATION CARD STACK */}
            {!streetViewTarget && (
              <div className="absolute top-3.5 left-3.5 right-3.5 z-20 flex flex-col gap-2.5 pointer-events-none">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SearchBar
                    hasMapsProvider={hasMapsProvider}
                    liveTracking={liveTracking}
                    locatingNow={locatingNow}
                    liveLabel={liveLabel}
                    onSelectResult={(r) => void handleSelectSearchResult(r)}
                    onOpenVision={() => setVisionOpen(true)}
                    onToggleLiveLocation={handleToggleLiveLocation}
                  />

                  {/* TOP-RIGHT MAP MODE, STYLE, 3D TILT, STREET VIEW, PIN, MEASURE & LAYERS */}
                  <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-white/95 dark:bg-[#0B1426]/95 border border-slate-200 dark:border-slate-700/70 shadow-xl">
                      <button
                        type="button"
                        onClick={() => setMapViewMode('map')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          mapViewMode === 'map'
                            ? 'bg-[#20D9C2] text-[#080E1C] font-semibold'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <MapIcon className="w-3.5 h-3.5" />
                        <span>Google Map</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStreetViewTarget(null);
                          setMapViewMode('globe');
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          mapViewMode === 'globe'
                            ? 'bg-[#20D9C2] text-[#080E1C] font-semibold'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>3D Globe</span>
                      </button>
                    </div>

                    {mapViewMode === 'map' && (
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-white/95 dark:bg-[#0B1426]/95 border border-slate-200 dark:border-slate-700/70 shadow-xl">
                        {(['satellite', 'street', 'dark'] as const).map((style) => (
                          <button
                            key={style}
                            type="button"
                            onClick={() =>
                              handleUpdatePreferences({ ...preferences, mapStyle: style })
                            }
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                              preferences.mapStyle === style
                                ? 'bg-[#438BFF] text-white font-semibold'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {style}
                          </button>
                        ))}
                        <span className="h-4 w-px bg-slate-200 dark:bg-slate-700/60 mx-0.5" />
                        <button
                          type="button"
                          onClick={() => setTilt3D((v) => !v)}
                          title="Toggle 45° 3D Buildings Perspective"
                          className={`px-2 py-1 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                            tilt3D
                              ? 'bg-[#20D9C2] text-[#080E1C] font-semibold'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <Box className="w-3.5 h-3.5" />
                          <span className="hidden md:inline">3D</span>
                        </button>
                      </div>
                    )}

                    {mapViewMode === 'map' && selectedLocation && (
                      <button
                        type="button"
                        onClick={() =>
                          setStreetViewTarget({
                            lat: selectedLocation.lat,
                            lng: selectedLocation.lng,
                            name: selectedLocation.name,
                          })
                        }
                        title="Open interactive 360° Google Street View"
                        className="px-2.5 py-1.5 rounded-xl bg-white/95 dark:bg-[#0B1426]/95 border border-slate-200 dark:border-slate-700/70 hover:border-[#438BFF]/60 text-xs font-medium flex items-center gap-1.5 shadow-xl transition-colors whitespace-nowrap shrink-0 text-[#438BFF]"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Street View</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const next = !customMarkerMode;
                        setCustomMarkerMode(next);
                        if (next) {
                          setMeasureMode(false);
                        }
                      }}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 shadow-xl transition-colors whitespace-nowrap shrink-0 ${
                        customMarkerMode
                          ? 'bg-[#20D9C2] border-[#20D9C2] text-[#080E1C] font-semibold'
                          : 'bg-white/95 dark:bg-[#0B1426]/95 border-slate-200 dark:border-slate-700/70'
                      }`}
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Pin</span>
                    </button>

                    {mapViewMode === 'map' && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = !measureMode;
                          setMeasureMode(next);
                          if (next) {
                            setCustomMarkerMode(false);
                            showNotice('Click multiple points on the map to measure geodesic distance.');
                          }
                        }}
                        title="Measure geodesic distance"
                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 shadow-xl transition-colors whitespace-nowrap shrink-0 ${
                          measureMode
                            ? 'bg-[#D6B875] border-[#D6B875] text-[#080E1C] font-semibold'
                            : 'bg-white/95 dark:bg-[#0B1426]/95 border-slate-200 dark:border-slate-700/70'
                        }`}
                      >
                        <Ruler className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Measure</span>
                      </button>
                    )}

                    {mapViewMode === 'map' && (
                      <div ref={layersContainerRef} className="relative">
                        <button
                          type="button"
                          onClick={() => setLayersMenuOpen((v) => !v)}
                          title="Map Layers & Coordinate Grid"
                          className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 shadow-xl transition-colors whitespace-nowrap shrink-0 ${
                            layersMenuOpen || layerVisibility.grid
                              ? 'bg-white dark:bg-[#162744] border-[#438BFF]/60 text-[#438BFF]'
                              : 'bg-white/95 dark:bg-[#0B1426]/95 border-slate-200 dark:border-slate-700/70'
                          }`}
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Layers</span>
                        </button>

                        {layersMenuOpen && (
                          <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white/98 dark:bg-[#0B1426]/98 border border-slate-200 dark:border-white/15 shadow-2xl p-3 space-y-2 text-xs z-50">
                            <div className="font-semibold text-slate-500 dark:text-slate-400 pb-1 border-b border-slate-100 dark:border-white/10">
                              Map Data Layers
                            </div>
                            {(
                              [
                                { key: 'saved', label: 'Saved Locations' },
                                { key: 'memories', label: 'Personal Memories' },
                                { key: 'nearby', label: 'Nearby Landmarks' },
                                { key: 'route', label: 'Journey Route' },
                                { key: 'grid', label: 'Coordinate Grid' },
                              ] as const
                            ).map((item) => (
                              <label
                                key={item.key}
                                className="flex items-center justify-between cursor-pointer py-0.5"
                              >
                                <span>{item.label}</span>
                                <input
                                  type="checkbox"
                                  checked={layerVisibility[item.key]}
                                  onChange={(e) =>
                                    setLayerVisibility((prev) => ({
                                      ...prev,
                                      [item.key]: e.target.checked,
                                    }))
                                  }
                                  className="accent-[#20D9C2] w-3.5 h-3.5"
                                />
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {!aiPanelOpen && (
                      <button
                        type="button"
                        onClick={() => setAiPanelOpen(true)}
                        className="hidden lg:flex px-3 py-1.5 rounded-xl bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs items-center gap-1.5 shadow-xl transition-colors whitespace-nowrap shrink-0"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>AI Guide</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Selected Place Intelligence Card */}
                {selectedLocation && locationPanelOpen && (
                  <div className="w-full sm:w-[388px] pointer-events-auto">
                    <LocationIntelligencePanel
                      location={selectedLocation}
                      nearbyPlaces={nearbyPlaces}
                      isSaved={savedLocations.some((l) => l.id === selectedLocation.id)}
                      isLoadingLocation={locationLoading}
                      isLiveUserLocation={isSelectedLiveLocation}
                      onClose={() => setLocationPanelOpen(false)}
                      onToggleSave={handleToggleSaveLocation}
                      onAskAi={(prompt) => {
                        setAiPanelOpen(true);
                        if (prompt) handleSendAiMessage(prompt);
                      }}
                      onOpenTimeTravel={() => setActiveNav('time-travel')}
                      onFindNearby={handleFindNearby}
                      onPlanJourney={() => setActiveNav('journey-planner')}
                      onAddMemory={() => {
                        setOpenMemoryComposerOnVisit(true);
                        setActiveNav('memories');
                      }}
                      onMeasureFromHere={(loc) => {
                        setMapViewMode('map');
                        setMeasureMode(true);
                        setCustomMarkerMode(false);
                        setMeasurePoints([{ lat: loc.lat, lng: loc.lng }]);
                        showNotice(`Measuring from ${loc.name}. Click map points to calculate distance.`);
                      }}
                      onOpenStreetView={(loc) => {
                        setMapViewMode('map');
                        setStreetViewTarget({
                          lat: loc.lat,
                          lng: loc.lng,
                          name: loc.name,
                        });
                      }}
                      onSelectNearby={(place) => {
                        setSelectedLocation({
                          id: place.id,
                          name: place.name,
                          country: selectedLocation.country,
                          region: place.category,
                          category: place.category,
                          zoomHint: 15,
                          lat: place.lat,
                          lng: place.lng,
                          description: place.description,
                          imageUrl: place.imageUrl,
                          sourceUrl: place.sourceUrl,
                        });
                      }}
                    />
                  </div>
                )}

                {selectedLocation && !locationPanelOpen && (
                  <button
                    type="button"
                    onClick={() => setLocationPanelOpen(true)}
                    className="w-fit pointer-events-auto px-3.5 py-2 rounded-xl bg-white/95 dark:bg-[#0B1426]/95 border border-slate-200 dark:border-slate-700/70 shadow-lg text-xs font-medium flex items-center gap-2"
                  >
                    <Compass className="w-3.5 h-3.5 text-[#20D9C2]" />
                    <span className="truncate max-w-[200px]">{selectedLocation.name}</span>
                  </button>
                )}
              </div>
            )}

            {/* Persistent Custom Marker Pinning HUD */}
            {customMarkerMode && (
              <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-[#101D32]/95 backdrop-blur-xl border border-[#20D9C2]/60 shadow-2xl flex items-center gap-3 text-xs whitespace-nowrap">
                <PlusCircle className="w-4 h-4 text-[#20D9C2] shrink-0" />
                <span className="text-slate-700 dark:text-slate-200">
                  Click anywhere on the map to pin a custom marker
                </span>
                <button
                  type="button"
                  onClick={() => setCustomMarkerMode(false)}
                  className="text-rose-500 font-medium hover:underline"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Distance Measurement HUD */}
            {(measureMode || measurePoints.length > 0) && (
              <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-[#101D32]/95 backdrop-blur-xl border border-[#D6B875]/60 shadow-2xl flex items-center gap-3 text-xs">
                <Ruler className="w-4 h-4 text-[#D6B875] shrink-0" />
                <div className="font-mono tabular-nums">
                  {measurePoints.length < 2 ? (
                    <span className="font-sans text-slate-600 dark:text-slate-300">
                      Click {measurePoints.length === 0 ? 'start point' : 'next point'} on map
                    </span>
                  ) : (
                    <>
                      <span className="font-semibold text-[#D6B875]">
                        {measuredKm.toFixed(2)} km
                      </span>
                      <span className="text-slate-400"> · {(measuredKm * 0.621371).toFixed(2)} mi</span>
                    </>
                  )}
                </div>
                {measurePoints.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMeasurePoints((prev) => prev.slice(0, -1))}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500"
                    title="Undo last waypoint"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMeasurePoints([]);
                    setMeasureMode(false);
                  }}
                  className="text-rose-500 font-medium hover:underline whitespace-nowrap"
                >
                  Done
                </button>
              </div>
            )}

            {/* Exploration Quick-Jump Dock (Only when no place is selected and tools are inactive) */}
            {!selectedLocation &&
              !locationLoading &&
              !measureMode &&
              measurePoints.length === 0 &&
              !customMarkerMode &&
              !streetViewTarget && (
                <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 w-[calc(100%-2rem)] max-w-2xl rounded-2xl bg-white/95 dark:bg-[#0B1426]/95 border border-slate-200 dark:border-slate-700/70 shadow-2xl px-4 py-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-semibold">Click anywhere on Earth</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {' '}
                        · or jump to explore:
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>{countriesCount} countries</span>
                      <span>·</span>
                      <span>{savedLocations.length} places</span>
                      <span>·</span>
                      <span>{memories.length} memories</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {WORLD_JUMP_DESTINATIONS.map((dest) => (
                        <button
                          key={dest.name}
                          type="button"
                          onClick={() => handleJumpDestination(dest)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#080E1C]/80 hover:bg-[#20D9C2]/15 hover:text-[#0D9488] dark:hover:text-[#20D9C2] border border-slate-200/80 dark:border-white/10 text-xs font-medium transition-colors"
                        >
                          {dest.name}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleLiveLocation}
                      className="px-3.5 py-1.5 rounded-lg bg-[#438BFF] hover:bg-[#5b9bff] text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <LocateFixed className="w-3.5 h-3.5" />
                      <span>My Location</span>
                    </button>
                  </div>
                </div>
              )}

            {activeJourneyStops.length > 0 &&
              !measureMode &&
              measurePoints.length === 0 &&
              !customMarkerMode && (
                <div className="absolute bottom-5 left-3.5 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/92 dark:bg-[#101D32]/92 border border-[#438BFF]/50 text-xs shadow-lg backdrop-blur-md">
                  <span>{activeJourneyStops.length}-stop mapped route</span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveJourneyStops([]);
                      setReplayPosition(null);
                    }}
                    className="text-[#20D9C2] font-medium hover:underline"
                  >
                    Clear
                  </button>
                </div>
              )}
          </div>
        )}

        {activeNav === 'memories' && (
          <MemoriesWorkspace
            memories={memories}
            selectedLocation={selectedLocation}
            defaultPrivacy={preferences.defaultMemoryPrivacy}
            userId={profile.id}
            initialOpenComposer={openMemoryComposerOnVisit}
            onComposerClosed={() => setOpenMemoryComposerOnVisit(false)}
            onAddMemory={(mem) => {
              setMemories((prev) => [mem, ...prev]);
              createServerMemory(mem).catch(() => {});
              setOpenMemoryComposerOnVisit(false);
              showNotice(`Saved memory "${mem.title}"`);
              pushNotification('Memory Recorded', `Saved "${mem.title}" at ${mem.locationName}.`);
            }}
            onUpdateMemory={(mem) => {
              setMemories((prev) => prev.map((m) => (m.id === mem.id ? mem : m)));
              updateServerMemory(mem).catch(() => {});
              showNotice(`Updated memory "${mem.title}"`);
            }}
            onDeleteMemory={(id) => {
              setMemories((prev) => prev.filter((m) => m.id !== id));
              deleteServerMemory(id).catch(() => {});
              showNotice('Memory deleted.');
            }}
            onLocateOnMap={(mem) => {
              setSelectedLocation({
                id: mem.id,
                name: mem.locationName,
                country: mem.country,
                region: mem.locationName,
                category: 'Personal Memory',
                zoomHint: 15,
                lat: mem.lat,
                lng: mem.lng,
                description: mem.story,
                imageUrl: mem.attachments.find((a) => a.kind === 'photo')?.dataUrl,
              });
              setActiveNav('explore');
              setMapViewMode('map');
              setLocationPanelOpen(true);
            }}
            onAskAiAboutMemory={(q) => handleSendAiMessage(q)}
          />
        )}

        {activeNav === 'time-travel' && (
          <TimeTravelWorkspace
            selectedLocation={selectedLocation}
            savedLocations={savedLocations}
            onSelectLocation={(loc) => setSelectedLocation(loc)}
            onGoToMap={() => setActiveNav('explore')}
            onAskAi={(q) => handleSendAiMessage(q)}
          />
        )}

        {activeNav === 'storyteller' && (
          <StorytellerWorkspace
            selectedLocation={selectedLocation}
            savedLocations={savedLocations}
            onSelectLocation={(loc) => setSelectedLocation(loc)}
            onGoToMap={() => setActiveNav('explore')}
            onAskAi={(q) => handleSendAiMessage(q)}
          />
        )}

        {activeNav === 'hidden-gems' && (
          <HiddenGemsWorkspace
            selectedLocation={selectedLocation}
            nearbyPlaces={nearbyPlaces}
            savedLocations={savedLocations}
            onUpdateNearbyPlaces={setNearbyPlaces}
            onToggleSavePlace={handleToggleSaveNearbyPlace}
            onShowOnMap={(place) => {
              setSelectedLocation({
                id: place.id,
                name: place.name,
                country: selectedLocation?.country || 'World',
                region: place.category,
                category: place.category,
                zoomHint: 15,
                lat: place.lat,
                lng: place.lng,
                description: place.description,
                imageUrl: place.imageUrl,
                sourceUrl: place.sourceUrl,
              });
              setActiveNav('explore');
              setMapViewMode('map');
              setLocationPanelOpen(true);
            }}
            onExploreWithAi={(place) => {
              setSelectedLocation({
                id: place.id,
                name: place.name,
                country: selectedLocation?.country || 'World',
                region: place.category,
                category: place.category,
                zoomHint: 15,
                lat: place.lat,
                lng: place.lng,
                description: place.description,
                imageUrl: place.imageUrl,
                sourceUrl: place.sourceUrl,
              });
              handleSendAiMessage(`Tell me the history and notable details of ${place.name}.`);
            }}
          />
        )}

        {activeNav === 'journey-planner' && (
          <JourneyPlannerWorkspace
            selectedLocation={selectedLocation}
            savedJourneys={journeys}
            memories={memories}
            userId={profile.id}
            onSaveJourney={(j) => {
              setJourneys((prev) => [j, ...prev]);
              upsertServerJourney(j).catch(() => {});
              showNotice(`Saved journey "${j.title}"`);
              pushNotification('Journey Planned', `Saved ${j.stops.length}-stop itinerary for ${j.destinationName}.`);
            }}
            onUpdateJourney={(j) => {
              setJourneys((prev) => prev.map((item) => (item.id === j.id ? j : item)));
              updateServerJourney(j).catch(() => {});
              showNotice(`Updated "${j.title}"`);
            }}
            onDeleteJourney={(id) => {
              setJourneys((prev) => prev.filter((j) => j.id !== id));
              deleteServerJourney(id).catch(() => {});
              showNotice('Journey deleted.');
            }}
            onPreviewRouteOnMap={(stops) => {
              setActiveJourneyStops(stops);
              setActiveNav('explore');
              setMapViewMode('map');
            }}
            onReplayStep={(pos) => {
              setReplayPosition(pos);
              if (pos) {
                setActiveNav('explore');
                setMapViewMode('map');
              }
            }}
          />
        )}

        {(activeNav === 'profile' || activeNav === 'settings') && (
          <ProfileSettingsWorkspace
            mode={activeNav}
            profile={profile}
            preferences={preferences}
            savedLocations={savedLocations}
            memories={memories}
            journeys={journeys}
            onUpdateProfile={setProfile}
            onUpdatePreferences={handleUpdatePreferences}
            onSyncServerAtlas={(atlas) => {
              setSavedLocations(atlas.locations);
              setMemories(atlas.memories);
              setJourneys(atlas.journeys);
              pushNotification(
                'Atlas Synced',
                `Synced ${atlas.locations.length} places, ${atlas.memories.length} memories, and ${atlas.journeys.length} journeys.`
              );
            }}
            onResetGuestData={() => {
              clearAllGuestStorage();
              setProfile(INITIAL_PROFILE);
              setPreferences(INITIAL_PREFERENCES);
              setSavedLocations(INITIAL_SAVED_LOCATIONS);
              setMemories(INITIAL_MEMORIES);
              setJourneys(INITIAL_JOURNEYS);
              setNotifications(INITIAL_NOTIFICATIONS);
              setMessages([]);
              showNotice('Cleared guest cache.');
            }}
            onSelectLocationOnMap={(loc) => {
              setSelectedLocation({ ...loc, zoomHint: loc.zoomHint || 14 });
              setActiveNav('explore');
              setMapViewMode('map');
              setLocationPanelOpen(true);
            }}
            onOpenMemories={() => setActiveNav('memories')}
            onOpenJourneys={() => setActiveNav('journey-planner')}
          />
        )}
      </main>

      {/* CONNECTED RIGHT CONTEXTUAL AI PANEL */}
      {aiPanelOpen && (
        <div className="fixed lg:static inset-0 lg:inset-auto z-40 w-full sm:w-[360px] xl:w-[380px] lg:ml-auto shrink-0 shadow-2xl lg:shadow-none">
          <AiAssistantPanel
            selectedLocation={selectedLocation}
            messages={messages}
            isThinking={aiThinking}
            aiConfigured={aiConfigured}
            backendMode={backendMode}
            preferences={preferences}
            memories={memories}
            onSendMessage={handleSendAiMessage}
            onClearHistory={() => {
              setMessages([]);
              clearServerChatHistory().catch(() => {});
            }}
            onOpenVision={() => setVisionOpen(true)}
            onHighlightNearby={handleFindNearby}
            onCloseMobile={() => setAiPanelOpen(false)}
          />
        </div>
      )}

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden h-14 shrink-0 border-t border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0B1426]/95 backdrop-blur-md grid grid-cols-5 z-30"
      >
        {[
          { id: 'explore' as NavSection, label: 'Explore', icon: Compass },
          { id: 'memories' as NavSection, label: 'Memories', icon: Sparkles },
          { id: 'storyteller' as NavSection, label: 'Stories', icon: BookOpen },
          { id: 'journey-planner' as NavSection, label: 'Journeys', icon: Route },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveNav(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active ? 'text-[#20D9C2]' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setAiPanelOpen((v) => !v)}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            aiPanelOpen ? 'text-[#20D9C2]' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>AI Guide</span>
        </button>
      </nav>

      <NotificationsDrawer
        open={notificationsOpen}
        notifications={notifications}
        onClose={() => setNotificationsOpen(false)}
        onMarkAllRead={() => {
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
          markAllServerNotificationsRead().catch(() => {});
        }}
        onClearAll={() => {
          setNotifications([]);
          clearServerNotifications().catch(() => {});
        }}
      />

      {visionOpen && (
        <VisionModal
          onClose={() => setVisionOpen(false)}
          onOpenOnMap={(loc) => {
            setSelectedLocation(loc);
            setActiveNav('explore');
            setMapViewMode('map');
            setLocationPanelOpen(true);
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  const [mapsApiKey, setMapsApiKey] = useState<string>(BUILD_MAPS_API_KEY);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [backendMode, setBackendMode] = useState<BackendMode>('checking');

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/api/health'))
      .then((res) =>
        parseJsonResponse<{
          ok?: boolean;
          aiConfigured?: boolean;
          mapsApiKey?: string;
        }>(res)
      )
      .then((data) => {
        if (cancelled) return;
        setBackendMode('connected');
        setAiConfigured(Boolean(data.aiConfigured));
        if (!BUILD_MAPS_API_KEY && data.mapsApiKey) {
          setMapsApiKey(data.mapsApiKey);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setBackendMode('static-preview');
        setAiConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!mapsApiKey) {
    return (
      <AppContent
        hasMapsProvider={false}
        mapsApiKey=""
        aiConfigured={aiConfigured}
        backendMode={backendMode}
      />
    );
  }
  return (
    <APIProvider
      apiKey={mapsApiKey}
      libraries={['places', 'marker', 'routes', 'streetView', 'geometry']}
      language="en"
      region="US"
    >
      <AppContent
        hasMapsProvider={true}
        mapsApiKey={mapsApiKey}
        aiConfigured={aiConfigured}
        backendMode={backendMode}
      />
    </APIProvider>
  );
}
