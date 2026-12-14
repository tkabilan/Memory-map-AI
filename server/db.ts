import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

interface StatementLike {
  get: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
  run: (...args: unknown[]) => unknown;
}

interface DatabaseLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => StatementLike;
}

function resolveDbPath(): string {
  if (process.env.DB_PATH) {
    const dir = path.dirname(process.env.DB_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return process.env.DB_PATH;
  }
  const preferredDir = path.resolve(process.cwd(), 'data');
  try {
    if (!fs.existsSync(preferredDir)) {
      fs.mkdirSync(preferredDir, { recursive: true });
    }
    fs.accessSync(preferredDir, fs.constants.W_OK);
    return path.join(preferredDir, 'memorymap.db');
  } catch {
    const fallbackDir = path.join(os.tmpdir(), 'memorymap-data');
    if (!fs.existsSync(fallbackDir)) {
      fs.mkdirSync(fallbackDir, { recursive: true });
    }
    return path.join(fallbackDir, 'memorymap.db');
  }
}

function createNoopDb(): DatabaseLike {
  const stmt: StatementLike = {
    get: () => undefined,
    all: () => [],
    run: () => ({ changes: 0 }),
  };
  return {
    exec: () => {},
    prepare: () => stmt,
  };
}

let sqliteEnabled = false;
let dbInstance: DatabaseLike = createNoopDb();

try {
  const req = createRequire(import.meta.url);
  const sqliteMod = req('node:sqlite') as {
    DatabaseSync?: new (path: string) => DatabaseLike;
  };
  if (sqliteMod?.DatabaseSync) {
    dbInstance = new sqliteMod.DatabaseSync(resolveDbPath());
    sqliteEnabled = true;
  }
} catch {
  sqliteEnabled = false;
  dbInstance = createNoopDb();
}

export const sqliteAvailable = sqliteEnabled;
export const db = dbInstance;

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  full_name TEXT NOT NULL,
  avatar_url TEXT NOT NULL DEFAULT '',
  home_city TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY,
  theme TEXT NOT NULL DEFAULT 'dark',
  map_style TEXT NOT NULL DEFAULT 'satellite',
  voice_enabled INTEGER NOT NULL DEFAULT 1,
  auto_speak_responses INTEGER NOT NULL DEFAULT 0,
  voice_rate REAL NOT NULL DEFAULT 1.0,
  default_memory_privacy TEXT NOT NULL DEFAULT 'private',
  show_memories_on_map INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS saved_locations (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Location',
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  full_address TEXT,
  postal_code TEXT,
  historical_summary TEXT,
  landmarks_json TEXT NOT NULL DEFAULT '[]',
  facts_json TEXT NOT NULL DEFAULT '[]',
  image_url TEXT,
  source_url TEXT,
  is_custom_marker INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  story TEXT NOT NULL,
  date TEXT NOT NULL,
  location_name TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  people_json TEXT NOT NULL DEFAULT '[]',
  event_name TEXT,
  journey_id TEXT,
  privacy TEXT NOT NULL DEFAULT 'private',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS journeys (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  origin_name TEXT NOT NULL DEFAULT '',
  destination_name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  duration_days INTEGER NOT NULL DEFAULT 3,
  interests_json TEXT NOT NULL DEFAULT '[]',
  pace TEXT NOT NULL DEFAULT 'Balanced',
  summary TEXT NOT NULL DEFAULT '',
  stops_json TEXT NOT NULL DEFAULT '[]',
  practical_notes_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  time TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  location_name TEXT,
  sources_json TEXT NOT NULL DEFAULT '[]',
  is_error INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
`);

export interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  password_salt: string;
  full_name: string;
  avatar_url: string;
  home_city: string;
  bio: string;
  created_at: string;
}

export function hashPassword(password: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function createSession(userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, now.toISOString(), expires.toISOString());
  return token;
}

export function getUserByToken(token: string | undefined | null): DbUserRow | null {
  if (!token) return null;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, nowIso) as DbUserRow | undefined;
  return row || null;
}

export function revokeSession(token: string | undefined | null): void {
  if (!token) return;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function ensureDefaultPreferences(userId: string) {
  const existing = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(userId);
  if (existing) return existing;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_preferences (user_id, theme, map_style, voice_enabled, auto_speak_responses, voice_rate, default_memory_privacy, show_memories_on_map, updated_at)
     VALUES (?, 'dark', 'satellite', 1, 0, 1.0, 'private', 1, ?)`
  ).run(userId, now);
  return db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(userId);
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function toClientProfile(row: DbUserRow) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    avatarUrl: row.avatar_url,
    homeCity: row.home_city,
    bio: row.bio,
    isAuthenticated: true,
  };
}

export function toClientPreferences(row: Record<string, unknown>) {
  return {
    theme: row.theme === 'light' ? 'light' : 'dark',
    mapStyle:
      row.map_style === 'street' || row.map_style === 'dark' ? row.map_style : 'satellite',
    voiceEnabled: Boolean(row.voice_enabled),
    autoSpeakResponses: Boolean(row.auto_speak_responses),
    voiceRate: Number(row.voice_rate || 1.0),
    defaultMemoryPrivacy: row.default_memory_privacy === 'shared' ? 'shared' : 'private',
    showMemoriesOnMap: Boolean(row.show_memories_on_map),
  };
}
