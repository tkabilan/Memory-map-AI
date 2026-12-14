import { useEffect, useState } from 'react';
import {
  Bookmark,
  Camera,
  Database,
  Download,
  LogOut,
  MapPin,
  Moon,
  Server,
  Settings,
  Shield,
  Sun,
  Trash2,
  Upload,
  User,
  Volume2,
} from 'lucide-react';
import type {
  GeoLocation,
  MapStyle,
  MemoryItem,
  SavedJourney,
  UserPreferences,
  UserProfile,
} from '../types/memorymap';
import {
  fetchAtlas,
  importGuestAtlas,
  loginAccount,
  logoutAccount,
  registerAccount,
  updateServerPreferences,
  updateServerProfile,
} from '../lib/api';
import { downloadTextFile, exportAtlasAsGeoJson } from '../lib/geo';
import { isSupabaseConfigured } from '../lib/storage';

interface ProfileSettingsWorkspaceProps {
  mode: 'profile' | 'settings';
  profile: UserProfile;
  preferences: UserPreferences;
  savedLocations: GeoLocation[];
  memories: MemoryItem[];
  journeys: SavedJourney[];
  onUpdateProfile: (profile: UserProfile) => void;
  onUpdatePreferences: (prefs: UserPreferences) => void;
  onSyncServerAtlas: (atlas: {
    locations: GeoLocation[];
    memories: MemoryItem[];
    journeys: SavedJourney[];
  }) => void;
  onResetGuestData: () => void;
  onSelectLocationOnMap: (loc: GeoLocation) => void;
  onOpenMemories: () => void;
  onOpenJourneys: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'MM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ProfileSettingsWorkspace({
  mode,
  profile,
  preferences,
  savedLocations,
  memories,
  journeys,
  onUpdateProfile,
  onUpdatePreferences,
  onSyncServerAtlas,
  onResetGuestData,
  onSelectLocationOnMap,
  onOpenMemories,
  onOpenJourneys,
}: ProfileSettingsWorkspaceProps) {
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullNameInput, setFullNameInput] = useState('');
  const [syncGuestOnAuth, setSyncGuestOnAuth] = useState(true);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [editName, setEditName] = useState(profile.fullName);
  const [editHome, setEditHome] = useState(profile.homeCity);
  const [editBio, setEditBio] = useState(profile.bio);
  const [profileSavedMsg, setProfileSavedMsg] = useState('');
  const [importStatus, setImportStatus] = useState('');
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setEditName(profile.fullName);
    setEditHome(profile.homeCity);
    setEditBio(profile.bio);
  }, [profile.id, profile.fullName, profile.homeCity, profile.bio]);

  useEffect(() => {
    setAvatarError(false);
  }, [profile.avatarUrl]);

  const supabaseReady = isSupabaseConfigured();

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const authRes =
        authMode === 'signup'
          ? await registerAccount(email, password, fullNameInput)
          : await loginAccount(email, password);

      if (
        syncGuestOnAuth &&
        (savedLocations.length > 0 || memories.length > 0 || journeys.length > 0)
      ) {
        await importGuestAtlas({
          locations: savedLocations,
          memories,
          journeys,
        });
      }

      const atlas = await fetchAtlas();
      onUpdateProfile(authRes.profile);
      onUpdatePreferences(authRes.preferences);
      onSyncServerAtlas({
        locations: atlas.locations,
        memories: atlas.memories,
        journeys: atlas.journeys,
      });

      setEmail('');
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await logoutAccount();
    onUpdateProfile({
      id: 'explorer-guest',
      email: '',
      fullName: 'Guest Explorer',
      avatarUrl: profile.avatarUrl,
      homeCity: '',
      bio: '',
      isAuthenticated: false,
    });
  };

  const handleAvatarUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const avatarUrl = String(reader.result);
      setAvatarError(false);
      if (profile.isAuthenticated) {
        const updated = await updateServerProfile({ avatarUrl }).catch(() => null);
        if (updated) {
          onUpdateProfile(updated);
          return;
        }
      }
      onUpdateProfile({ ...profile, avatarUrl });
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      fullName: editName.trim() || profile.fullName,
      homeCity: editHome.trim(),
      bio: editBio.trim(),
    };
    if (profile.isAuthenticated) {
      try {
        const updated = await updateServerProfile(payload);
        onUpdateProfile(updated);
        setProfileSavedMsg('Synced to account.');
      } catch (err) {
        setProfileSavedMsg(err instanceof Error ? err.message : 'Update failed.');
      }
    } else {
      onUpdateProfile({ ...profile, ...payload });
      setProfileSavedMsg('Saved locally.');
    }
    setTimeout(() => setProfileSavedMsg(''), 2500);
  };

  const handleUpdatePrefs = (next: UserPreferences) => {
    onUpdatePreferences(next);
    if (profile.isAuthenticated) {
      updateServerPreferences(next).catch(() => {});
    }
  };

  const handleImportJsonFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as {
          locations?: GeoLocation[];
          memories?: MemoryItem[];
          journeys?: SavedJourney[];
        };
        const locs = Array.isArray(parsed.locations) ? parsed.locations : [];
        const mems = Array.isArray(parsed.memories) ? parsed.memories : [];
        const jnys = Array.isArray(parsed.journeys) ? parsed.journeys : [];
        if (profile.isAuthenticated) {
          await importGuestAtlas({ locations: locs, memories: mems, journeys: jnys });
          const atlas = await fetchAtlas();
          onSyncServerAtlas({
            locations: atlas.locations,
            memories: atlas.memories,
            journeys: atlas.journeys,
          });
        } else {
          onSyncServerAtlas({
            locations: [...locs, ...savedLocations],
            memories: [...mems, ...memories],
            journeys: [...jnys, ...journeys],
          });
        }
        setImportStatus(`Imported ${locs.length} places, ${mems.length} memories, ${jnys.length} journeys.`);
      } catch {
        setImportStatus('Invalid JSON backup file.');
      }
      setTimeout(() => setImportStatus(''), 4000);
    };
    reader.readAsText(file);
  };

  if (mode === 'profile') {
    const countriesCount = new Set([
      ...savedLocations.map((l) => l.country),
      ...memories.map((m) => m.country),
    ].filter(Boolean)).size;

    return (
      <div className="h-full overflow-y-auto p-6 bg-slate-50 dark:bg-[#080E1C] text-slate-900 dark:text-slate-100 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-white/10">
          <div>
            <h2 className="font-display text-lg font-semibold flex items-center gap-2">
              <User className="w-5 h-5 text-[#20D9C2]" />
              <span>Explorer Account & Profile</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {profile.isAuthenticated
                ? `Signed in with server-backed SQLite persistence (${profile.email})`
                : 'Sign in or create an account to persist your atlas to the server database'}
            </p>
          </div>
          {profile.isAuthenticated && (
            <button
              type="button"
              onClick={handleLogout}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-rose-500/50 text-xs font-medium flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 max-w-6xl">
          <div className="lg:col-span-2 space-y-6">
            {!profile.isAuthenticated ? (
              <div className="rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold">
                      Account Authentication
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Protected with salted scrypt password hashing and server sessions
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#080E1C]">
                    <button
                      type="button"
                      onClick={() => setAuthMode('login')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                        authMode === 'login'
                          ? 'bg-white dark:bg-[#101D32] shadow-sm'
                          : 'text-slate-500'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthMode('signup')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                        authMode === 'signup'
                          ? 'bg-white dark:bg-[#101D32] shadow-sm'
                          : 'text-slate-500'
                      }`}
                    >
                      Create Account
                    </button>
                  </div>
                </div>

                <form onSubmit={handleAuthSubmit} className="space-y-3 text-xs">
                  {authMode === 'signup' && (
                    <div>
                      <label className="block font-medium mb-1">Full Name</label>
                      <input
                        required
                        type="text"
                        value={fullNameInput}
                        onChange={(e) => setFullNameInput(e.target.value)}
                        placeholder="Ada Lovelace"
                        className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium mb-1">Email</label>
                      <input
                        required
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="explorer@memorymap.local"
                        className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Password (min 6 chars)</label>
                      <input
                        required
                        minLength={6}
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                      />
                    </div>
                  </div>

                  {(savedLocations.length > 0 || memories.length > 0 || journeys.length > 0) && (
                    <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={syncGuestOnAuth}
                        onChange={(e) => setSyncGuestOnAuth(e.target.checked)}
                        className="accent-[#20D9C2] w-3.5 h-3.5"
                      />
                      <span>Sync current guest places, memories, and journeys into this account</span>
                    </label>
                  )}

                  {authError && <p className="text-rose-500">{authError}</p>}

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="px-5 py-2.5 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold disabled:opacity-40"
                  >
                    {authLoading
                      ? 'Authenticating...'
                      : authMode === 'signup'
                      ? 'Create Account & Sync'
                      : 'Sign In'}
                  </button>
                </form>
              </div>
            ) : (
              <form
                onSubmit={handleSaveProfile}
                className="rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-6 space-y-5"
              >
                <div className="flex items-center gap-4">
                  <div className="relative">
                    {!avatarError && profile.avatarUrl ? (
                      <img
                        src={profile.avatarUrl}
                        alt={profile.fullName}
                        referrerPolicy="no-referrer"
                        onError={() => setAvatarError(true)}
                        className="w-20 h-20 rounded-xl object-cover border border-slate-200 dark:border-white/15"
                      />
                    ) : (
                      <div className="w-20 h-20 rounded-xl bg-[#132544] border border-[#20D9C2]/40 text-[#20D9C2] font-display text-xl font-semibold flex items-center justify-center">
                        {getInitials(profile.fullName)}
                      </div>
                    )}
                    <label
                      className="absolute -bottom-2 -right-2 w-7 h-7 rounded-lg bg-[#20D9C2] text-[#080E1C] flex items-center justify-center cursor-pointer shadow"
                      title="Change profile picture"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleAvatarUpload(e.target.files?.[0])}
                      />
                    </label>
                  </div>
                  <div>
                    <h3 className="font-display text-lg font-semibold">{profile.fullName}</h3>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{profile.email}</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-medium mb-1">Display Name</label>
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Home City</label>
                    <input
                      type="text"
                      value={editHome}
                      onChange={(e) => setEditHome(e.target.value)}
                      placeholder="Enter your home city"
                      className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                    />
                  </div>
                </div>

                <div className="text-xs">
                  <label className="block font-medium mb-1">Explorer Bio</label>
                  <textarea
                    rows={3}
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    placeholder="Write a short note about your travels..."
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#20D9C2]">{profileSavedMsg}</span>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs"
                  >
                    Save Profile
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="space-y-4">
            <div className="rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-3">
              <h4 className="font-display text-sm font-semibold">Atlas Summary</h4>
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-[#080E1C]">
                  <div className="font-mono text-lg font-semibold tabular-nums text-[#20D9C2]">
                    {savedLocations.length}
                  </div>
                  <div className="text-[11px] text-slate-500">Places</div>
                </div>
                <button
                  type="button"
                  onClick={onOpenMemories}
                  className="p-2.5 rounded-lg bg-slate-100 dark:bg-[#080E1C] hover:border hover:border-[#D6B875]/50"
                >
                  <div className="font-mono text-lg font-semibold tabular-nums text-[#D6B875]">
                    {memories.length}
                  </div>
                  <div className="text-[11px] text-slate-500">Memories</div>
                </button>
                <button
                  type="button"
                  onClick={onOpenJourneys}
                  className="p-2.5 rounded-lg bg-slate-100 dark:bg-[#080E1C] hover:border hover:border-[#438BFF]/50"
                >
                  <div className="font-mono text-lg font-semibold tabular-nums text-[#438BFF]">
                    {journeys.length}
                  </div>
                  <div className="text-[11px] text-slate-500">Journeys</div>
                </button>
                <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-[#080E1C]">
                  <div className="font-mono text-lg font-semibold tabular-nums text-emerald-400">
                    {countriesCount}
                  </div>
                  <div className="text-[11px] text-slate-500">Countries</div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-2.5">
              <h4 className="font-display text-sm font-semibold flex items-center gap-1.5">
                <Bookmark className="w-4 h-4 text-[#20D9C2]" />
                <span>Saved Locations</span>
              </h4>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {savedLocations.length === 0 ? (
                  <p className="text-xs text-slate-500">No saved places yet.</p>
                ) : (
                  savedLocations.map((loc) => (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => onSelectLocationOnMap(loc)}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#080E1C] text-xs flex items-center justify-between gap-2"
                    >
                      <span className="truncate font-medium">{loc.name}</span>
                      <MapPin className="w-3.5 h-3.5 text-[#20D9C2] shrink-0" />
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // SETTINGS VIEW
  return (
    <div className="h-full overflow-y-auto p-6 bg-slate-50 dark:bg-[#080E1C] text-slate-900 dark:text-slate-100 space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-white/10">
        <h2 className="font-display text-lg font-semibold flex items-center gap-2">
          <Settings className="w-5 h-5 text-[#20D9C2]" />
          <span>Preferences, Export & Storage</span>
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Customize theme, map layers, voice assistant behavior, GeoJSON/JSON exports, and server database persistence
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-5xl">
        <div className="rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-4 text-xs">
          <h3 className="font-display text-sm font-semibold">Appearance & Cartography</h3>

          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium">Color Theme</div>
              <div className="text-slate-500 dark:text-slate-400">
                Midnight navy dark theme or daylight mode
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#080E1C]">
              <button
                type="button"
                onClick={() => handleUpdatePrefs({ ...preferences, theme: 'dark' })}
                className={`px-3 py-1.5 rounded-md flex items-center gap-1.5 ${
                  preferences.theme === 'dark'
                    ? 'bg-[#101D32] text-white'
                    : 'text-slate-500'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Dark</span>
              </button>
              <button
                type="button"
                onClick={() => handleUpdatePrefs({ ...preferences, theme: 'light' })}
                className={`px-3 py-1.5 rounded-md flex items-center gap-1.5 ${
                  preferences.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Light</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-white/10">
            <div>
              <div className="font-medium">Map Tile Style</div>
              <div className="text-slate-500 dark:text-slate-400">Choose base cartography</div>
            </div>
            <select
              value={preferences.mapStyle}
              onChange={(e) =>
                handleUpdatePrefs({ ...preferences, mapStyle: e.target.value as MapStyle })
              }
              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
            >
              <option value="satellite">Satellite + Labels</option>
              <option value="street">Street Map</option>
              <option value="dark">Dark Atlas</option>
            </select>
          </div>

          <label className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-white/10 cursor-pointer">
            <span>Show saved memory markers on map</span>
            <input
              type="checkbox"
              checked={preferences.showMemoriesOnMap}
              onChange={(e) =>
                handleUpdatePrefs({
                  ...preferences,
                  showMemoriesOnMap: e.target.checked,
                })
              }
              className="accent-[#20D9C2] w-4 h-4"
            />
          </label>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-4 text-xs">
          <h3 className="font-display text-sm font-semibold flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-[#20D9C2]" />
            <span>Voice & Memory Privacy</span>
          </h3>

          <label className="flex items-center justify-between cursor-pointer">
            <span>Enable microphone & voice playback controls</span>
            <input
              type="checkbox"
              checked={preferences.voiceEnabled}
              onChange={(e) =>
                handleUpdatePrefs({ ...preferences, voiceEnabled: e.target.checked })
              }
              className="accent-[#20D9C2] w-4 h-4"
            />
          </label>

          <label className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-white/10 cursor-pointer">
            <span>Automatically speak AI replies aloud</span>
            <input
              type="checkbox"
              checked={preferences.autoSpeakResponses}
              onChange={(e) =>
                handleUpdatePrefs({
                  ...preferences,
                  autoSpeakResponses: e.target.checked,
                })
              }
              className="accent-[#20D9C2] w-4 h-4"
            />
          </label>

          <div className="pt-2 border-t border-slate-100 dark:border-white/10 space-y-1.5">
            <div className="flex items-center justify-between">
              <span>Voice Playback Speed</span>
              <span className="font-mono tabular-nums">{preferences.voiceRate.toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min={0.7}
              max={1.5}
              step={0.1}
              value={preferences.voiceRate}
              onChange={(e) =>
                handleUpdatePrefs({ ...preferences, voiceRate: Number(e.target.value) })
              }
              className="w-full accent-[#20D9C2]"
            />
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-white/10">
            <div className="flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-[#20D9C2]" />
              <span>Default Memory Privacy</span>
            </div>
            <select
              value={preferences.defaultMemoryPrivacy}
              onChange={(e) =>
                handleUpdatePrefs({
                  ...preferences,
                  defaultMemoryPrivacy: e.target.value as 'private' | 'shared',
                })
              }
              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-white/10"
            >
              <option value="private">Private</option>
              <option value="shared">Shared</option>
            </select>
          </div>
        </div>

        {/* Full-Stack Export / Import Backup Center */}
        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                <Database className="w-4 h-4 text-[#20D9C2]" />
                <span>Atlas Backup & Spatial Export</span>
              </h3>
              <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                Export your places, memories, and journeys as GIS GeoJSON or JSON backup
              </p>
            </div>
            {importStatus && <span className="text-[#20D9C2] font-medium">{importStatus}</span>}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  'memorymap-atlas-backup.json',
                  JSON.stringify({ locations: savedLocations, memories, journeys }, null, 2),
                  'application/json'
                )
              }
              className="px-3.5 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Atlas JSON</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  'memorymap-atlas.geojson',
                  exportAtlasAsGeoJson(savedLocations, memories, journeys),
                  'application/geo+json'
                )
              }
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#438BFF]/60 font-medium flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-[#438BFF]" />
              <span>Export GeoJSON</span>
            </button>
            <label className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:border-[#20D9C2]/60 font-medium flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#20D9C2]" />
              <span>Import JSON Backup</span>
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => handleImportJsonFile(e.target.files?.[0])}
              />
            </label>
            <button
              type="button"
              onClick={onResetGuestData}
              className="px-3.5 py-2 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 font-medium flex items-center gap-1.5 ml-auto"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Guest Cache</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 p-5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold flex items-center gap-2">
              <Server className="w-4 h-4 text-[#20D9C2]" />
              <span>Full-Stack Database Status</span>
            </h3>
            <span className="font-medium text-[#20D9C2]">
              {profile.isAuthenticated
                ? 'SQLite Account Synced'
                : supabaseReady
                ? 'Supabase Ready'
                : 'Server SQLite Ready'}
            </span>
          </div>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            {profile.isAuthenticated
              ? `Your saved places, personal memories, planned journeys, and preferences are stored on the server SQLite database under ${profile.email}.`
              : 'You are currently browsing as Guest Explorer (saved in browser storage). Sign in or create an account in Explorer Profile to persist your entire atlas on the server SQLite database.'}
          </p>
        </div>
      </div>
    </div>
  );
}
