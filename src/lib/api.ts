import type {
  AppNotification,
  ChatMessage,
  GeoLocation,
  MemoryItem,
  SavedJourney,
  UserPreferences,
  UserProfile,
} from '../types/memorymap';

// Session auth maintained via HttpOnly cookie + optional in-memory token (never localStorage or URL)
let memoryAuthToken: string | null = null;
let authenticatedSessionActive = false;

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
  authenticatedSessionActive = Boolean(token);
}

export function setSessionActive(active: boolean): void {
  authenticatedSessionActive = active;
}

function isAuthedSession(): boolean {
  return Boolean(memoryAuthToken || authenticatedSessionActive);
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((json as { error?: string }).error || `Request failed (${res.status})`);
  }
  return json as T;
}

export interface AuthResponse {
  token: string;
  profile: UserProfile;
  preferences: UserPreferences;
}

export interface AtlasResponse {
  locations: GeoLocation[];
  memories: MemoryItem[];
  journeys: SavedJourney[];
  notifications: AppNotification[];
  chatMessages: ChatMessage[];
}

export async function restoreSession(): Promise<{
  profile: UserProfile;
  preferences: UserPreferences;
} | null> {
  try {
    const data = await apiFetch<{
      profile: UserProfile;
      preferences: UserPreferences;
    }>('/api/auth/me');
    authenticatedSessionActive = true;
    return data;
  } catch {
    authenticatedSessionActive = false;
    return null;
  }
}

export async function registerAccount(
  email: string,
  password: string,
  fullName: string,
  homeCity = ''
): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, fullName, homeCity }),
  });
  setAuthToken(data.token);
  return data;
}

export async function loginAccount(email: string, password: string): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setAuthToken(data.token);
  return data;
}

export async function logoutAccount(): Promise<void> {
  if (isAuthedSession()) {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  }
  setAuthToken(null);
  setSessionActive(false);
}

export async function fetchAtlas(): Promise<AtlasResponse> {
  return apiFetch<AtlasResponse>('/api/atlas');
}

export async function importGuestAtlas(payload: {
  locations: GeoLocation[];
  memories: MemoryItem[];
  journeys: SavedJourney[];
}): Promise<{ ok: boolean; importedCount: number }> {
  return apiFetch('/api/atlas/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateServerProfile(profile: Partial<UserProfile>): Promise<UserProfile> {
  const data = await apiFetch<{ profile: UserProfile }>('/api/profile', {
    method: 'PUT',
    body: JSON.stringify(profile),
  });
  return data.profile;
}

export async function updateServerPreferences(prefs: UserPreferences): Promise<UserPreferences> {
  const data = await apiFetch<{ preferences: UserPreferences }>('/api/preferences', {
    method: 'PUT',
    body: JSON.stringify(prefs),
  });
  return data.preferences;
}

export async function upsertServerLocation(loc: GeoLocation): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch('/api/locations', { method: 'POST', body: JSON.stringify(loc) });
}

export async function deleteServerLocation(id: string): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch(`/api/locations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createServerMemory(mem: MemoryItem): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch('/api/memories', { method: 'POST', body: JSON.stringify(mem) });
}

export async function updateServerMemory(mem: MemoryItem): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch(`/api/memories/${encodeURIComponent(mem.id)}`, {
    method: 'PUT',
    body: JSON.stringify(mem),
  });
}

export async function deleteServerMemory(id: string): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function upsertServerJourney(j: SavedJourney): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch('/api/journeys', { method: 'POST', body: JSON.stringify(j) });
}

export async function updateServerJourney(j: SavedJourney): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch(`/api/journeys/${encodeURIComponent(j.id)}`, {
    method: 'PUT',
    body: JSON.stringify(j),
  });
}

export async function deleteServerJourney(id: string): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch(`/api/journeys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function pushServerNotification(n: AppNotification): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch('/api/notifications', { method: 'POST', body: JSON.stringify(n) });
}

export async function markAllServerNotificationsRead(): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch('/api/notifications/read-all', { method: 'PATCH' });
}

export async function clearServerNotifications(): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch('/api/notifications', { method: 'DELETE' });
}

export async function pushServerChatMessage(msg: ChatMessage): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch('/api/chat', { method: 'POST', body: JSON.stringify(msg) });
}

export async function clearServerChatHistory(): Promise<void> {
  if (!isAuthedSession()) return;
  await apiFetch('/api/chat', { method: 'DELETE' });
}
