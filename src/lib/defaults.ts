import type {
  AppNotification,
  GeoLocation,
  MemoryItem,
  SavedJourney,
  UserPreferences,
  UserProfile,
} from '../types/memorymap';

export const INITIAL_PROFILE: UserProfile = {
  id: 'guest-local',
  email: '',
  fullName: 'Guest Explorer',
  avatarUrl: '/src/assets/images/avatar_explorer_profile_1797226880935.jpg',
  homeCity: '',
  bio: '',
  isAuthenticated: false,
};

export const INITIAL_PREFERENCES: UserPreferences = {
  theme: 'dark',
  mapStyle: 'satellite',
  voiceEnabled: true,
  autoSpeakResponses: false,
  voiceRate: 1.0,
  defaultMemoryPrivacy: 'private',
  showMemoriesOnMap: true,
};

export const INITIAL_SAVED_LOCATIONS: GeoLocation[] = [];
export const INITIAL_MEMORIES: MemoryItem[] = [];
export const INITIAL_JOURNEYS: SavedJourney[] = [];
export const INITIAL_NOTIFICATIONS: AppNotification[] = [];
