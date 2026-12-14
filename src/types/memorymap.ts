export type NavSection =
  | 'explore'
  | 'memories'
  | 'time-travel'
  | 'storyteller'
  | 'hidden-gems'
  | 'journey-planner'
  | 'profile'
  | 'settings';

export type MapStyle = 'satellite' | 'street' | 'dark';

export interface GeoLocation {
  id: string;
  name: string;
  country: string;
  region: string;
  category: string;
  lat: number;
  lng: number;
  description: string;
  fullAddress?: string;
  postalCode?: string;
  historicalSummary?: string;
  landmarks?: string[];
  culturalNotes?: string;
  facts?: string[];
  imageUrl?: string;
  sourceUrl?: string;
  isCustomMarker?: boolean;
  zoomHint?: number;
}

export interface PlaceWeather {
  temperatureC: number;
  apparentC: number;
  humidity: number;
  windKmh: number;
  weatherCode: number;
  condition: string;
  elevationMeters: number | null;
  timezone: string;
  localTime: string;
  isDay: boolean;
}

export interface PlacePhoto {
  id: string;
  title: string;
  thumbUrl: string;
  fullUrl: string;
  pageUrl: string;
  source: 'Wikimedia Commons' | 'Wikipedia';
}

export interface NearbyPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  distanceMeters: number;
  category: string;
  description: string;
  imageUrl?: string;
  sourceUrl: string;
}

export interface SourceLink {
  title: string;
  uri: string;
  kind?: 'maps' | 'web' | 'wikipedia';
  snippet?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  locationName?: string;
  sources?: SourceLink[];
  isError?: boolean;
}

export interface MemoryAttachment {
  id: string;
  kind: 'photo' | 'video' | 'audio';
  dataUrl: string;
  name: string;
}

export interface MemoryItem {
  id: string;
  userId: string;
  title: string;
  story: string;
  date: string;
  locationName: string;
  country: string;
  lat: number;
  lng: number;
  tags: string[];
  people: string[];
  eventName?: string;
  journeyId?: string;
  privacy: 'private' | 'shared';
  attachments: MemoryAttachment[];
  createdAt: string;
}

export interface JourneyStop {
  day: number;
  order: number;
  name: string;
  lat: number;
  lng: number;
  estimatedDuration: string;
  travelNote: string;
  description: string;
  attachedMemoryId?: string;
}

export interface SavedJourney {
  id: string;
  userId: string;
  title: string;
  originName: string;
  destinationName: string;
  startDate: string;
  durationDays: number;
  interests: string[];
  pace: string;
  summary: string;
  stops: JourneyStop[];
  practicalNotes: string[];
  createdAt: string;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string;
  homeCity: string;
  bio: string;
  isAuthenticated: boolean;
}

export interface UserPreferences {
  theme: 'dark' | 'light';
  mapStyle: MapStyle;
  voiceEnabled: boolean;
  autoSpeakResponses: boolean;
  voiceRate: number;
  defaultMemoryPrivacy: 'private' | 'shared';
  showMemoriesOnMap: boolean;
}

export interface AppNotification {
  id: string;
  title: string;
  detail: string;
  time: string;
  read: boolean;
}

export interface MapLayerVisibility {
  saved: boolean;
  memories: boolean;
  nearby: boolean;
  route: boolean;
  grid: boolean;
}
