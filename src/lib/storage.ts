import {
  INITIAL_JOURNEYS,
  INITIAL_MEMORIES,
  INITIAL_NOTIFICATIONS,
  INITIAL_PREFERENCES,
  INITIAL_PROFILE,
  INITIAL_SAVED_LOCATIONS,
} from './defaults';
import type {
  AppNotification,
  ChatMessage,
  GeoLocation,
  MemoryItem,
  SavedJourney,
  UserPreferences,
  UserProfile,
} from '../types/memorymap';

const STORAGE_KEYS = {
  PROFILE: 'memorymap_profile_v2',
  PREFS: 'memorymap_prefs_v3',
  SAVED_LOCATIONS: 'memorymap_saved_locations_v2',
  MEMORIES: 'memorymap_memories_v2',
  JOURNEYS: 'memorymap_journeys_v2',
  NOTIFICATIONS: 'memorymap_notifications_v2',
  CHAT: 'memorymap_chat_v2',
};

// Clear deprecated v1/insecure local account keys
try {
  [
    'memorymap_profile_v1',
    'memorymap_prefs_v1',
    'memorymap_prefs_v2',
    'memorymap_saved_locations_v1',
    'memorymap_memories_v1',
    'memorymap_journeys_v1',
    'memorymap_chat_v1',
    'memorymap_local_accounts_v2',
  ].forEach((k) => localStorage.removeItem(k));
} catch {
  // Ignore storage restrictions
}

export const isSupabaseConfigured = (): boolean => {
  return Boolean(
    import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
  );
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('Local storage quota exceeded or unavailable:', err);
  }
}

export function loadProfile(): UserProfile {
  const loaded = readJson<UserProfile>(STORAGE_KEYS.PROFILE, INITIAL_PROFILE);
  // Guest local mode starts with isAuthenticated false until restored via HttpOnly session cookie
  return { ...loaded, isAuthenticated: false };
}

export function saveProfile(profile: UserProfile): void {
  writeJson(STORAGE_KEYS.PROFILE, { ...profile, isAuthenticated: false });
}

export function loadPreferences(): UserPreferences {
  const prefs = readJson<UserPreferences>(STORAGE_KEYS.PREFS, INITIAL_PREFERENCES);
  const rawStyle = prefs.mapStyle as string;
  if (rawStyle !== 'satellite' && rawStyle !== 'street' && rawStyle !== 'dark') {
    prefs.mapStyle = 'satellite';
  }
  return prefs;
}

export function savePreferences(prefs: UserPreferences): void {
  writeJson(STORAGE_KEYS.PREFS, prefs);
}

export function loadSavedLocations(): GeoLocation[] {
  return readJson<GeoLocation[]>(STORAGE_KEYS.SAVED_LOCATIONS, INITIAL_SAVED_LOCATIONS);
}

export function saveSavedLocations(locations: GeoLocation[]): void {
  writeJson(STORAGE_KEYS.SAVED_LOCATIONS, locations);
}

export function loadMemories(): MemoryItem[] {
  return readJson<MemoryItem[]>(STORAGE_KEYS.MEMORIES, INITIAL_MEMORIES);
}

export function saveMemories(memories: MemoryItem[]): void {
  writeJson(STORAGE_KEYS.MEMORIES, memories);
}

export function loadJourneys(): SavedJourney[] {
  return readJson<SavedJourney[]>(STORAGE_KEYS.JOURNEYS, INITIAL_JOURNEYS);
}

export function saveJourneys(journeys: SavedJourney[]): void {
  writeJson(STORAGE_KEYS.JOURNEYS, journeys);
}

export function loadNotifications(): AppNotification[] {
  return readJson<AppNotification[]>(STORAGE_KEYS.NOTIFICATIONS, INITIAL_NOTIFICATIONS);
}

export function saveNotifications(notifications: AppNotification[]): void {
  writeJson(STORAGE_KEYS.NOTIFICATIONS, notifications.slice(0, 40));
}

export function loadChatHistory(): ChatMessage[] {
  return readJson<ChatMessage[]>(STORAGE_KEYS.CHAT, []);
}

export function saveChatHistory(messages: ChatMessage[]): void {
  writeJson(STORAGE_KEYS.CHAT, messages.slice(-60));
}

export function clearAllGuestStorage(): void {
  try {
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}
