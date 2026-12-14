import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

const envLocalPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envLocalPath)) {
  dotenv.config({ path: envLocalPath });
}
dotenv.config();

import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { fileURLToPath } from 'url';
import {
  GoogleGenAI,
  Type,
  type GenerateContentResponse,
  type Schema,
} from '@google/genai';
import {
  createSession,
  db,
  ensureDefaultPreferences,
  getUserByToken,
  hashPassword,
  revokeSession,
  safeJsonParse,
  toClientPreferences,
  toClientProfile,
  verifyPassword,
  type DbUserRow,
} from './server/db.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_AVATAR = '/src/assets/images/avatar_explorer_profile_1797226880935.jpg';
const SESSION_COOKIE_NAME = 'mm_session';
const SESSION_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

interface AuthedRequest extends Request {
  authUser?: DbUserRow;
  authToken?: string;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function extractCookieToken(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const rawVal = pair.slice(eqIdx + 1).trim();
      if (!rawVal) return null;
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

function extractToken(req: Request): string | null {
  return extractBearerToken(req) || extractCookieToken(req);
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax',
  ];
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${attrs.join('; ')}`
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${attrs.join('; ')}`);
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractToken(req);
  const user = getUserByToken(token);
  if (!user || !token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  req.authUser = user;
  req.authToken = token;
  next();
}

function getGeminiApiKey(): string {
  const raw = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  return raw && raw !== 'MY_GEMINI_API_KEY' ? raw : '';
}

function getMapsApiKey(): string {
  const raw = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
  return raw && raw !== 'MY_GOOGLE_MAPS_API_KEY' ? raw : '';
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: unknown;
    systemInstruction?: string;
    responseMimeType?: string;
    responseSchema?: Schema;
    tools?: Array<Record<string, unknown>>;
    toolConfig?: Record<string, unknown>;
  }
): Promise<GenerateContentResponse> {
  const configObj: Record<string, unknown> = {};
  if (params.systemInstruction) configObj.systemInstruction = params.systemInstruction;
  if (params.responseMimeType) configObj.responseMimeType = params.responseMimeType;
  if (params.responseSchema) configObj.responseSchema = params.responseSchema;
  if (params.tools && params.tools.length > 0) configObj.tools = params.tools;
  if (params.toolConfig) configObj.toolConfig = params.toolConfig;
  const config = Object.keys(configObj).length > 0 ? configObj : undefined;

  try {
    return await ai.models.generateContent({
      model: PRIMARY_MODEL,
      contents: params.contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
      config,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes('429') ||
      msg.includes('503') ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.includes('UNAVAILABLE') ||
      msg.includes('quota') ||
      msg.includes('high demand')
    ) {
      return await ai.models.generateContent({
        model: FALLBACK_MODEL,
        contents: params.contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
        config,
      });
    }
    throw err;
  }
}

const WHAT_HAPPENED_HERE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    periods: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          era: { type: Type.STRING },
          description: { type: Type.STRING },
        },
        required: ['era', 'description'],
      },
    },
    events: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          year: { type: Type.STRING },
          title: { type: Type.STRING },
          detail: { type: Type.STRING },
          certainty: { type: Type.STRING },
        },
        required: ['year', 'title', 'detail'],
      },
    },
    notablePeople: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          role: { type: Type.STRING },
        },
        required: ['name', 'role'],
      },
    },
    folkloreNote: { type: Type.STRING },
  },
  required: ['summary', 'periods', 'events', 'notablePeople', 'folkloreNote'],
};

const STORYTELLER_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    headline: { type: Type.STRING },
    origin: { type: Type.STRING },
    narrative: { type: Type.STRING },
    highlights: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          detail: { type: Type.STRING },
          classification: { type: Type.STRING },
        },
        required: ['title', 'detail', 'classification'],
      },
    },
    timeline: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          year: { type: Type.STRING },
          milestone: { type: Type.STRING },
        },
        required: ['year', 'milestone'],
      },
    },
    legendWarning: { type: Type.STRING },
  },
  required: ['headline', 'origin', 'narrative', 'highlights', 'timeline', 'legendWarning'],
};

const TIME_TRAVEL_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    eraTitle: { type: Type.STRING },
    historicalSnapshot: { type: Type.STRING },
    modernComparison: { type: Type.STRING },
    keyEventsAroundYear: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          year: { type: Type.STRING },
          event: { type: Type.STRING },
        },
        required: ['year', 'event'],
      },
    },
    archivalNote: { type: Type.STRING },
  },
  required: ['eraTitle', 'historicalSnapshot', 'modernComparison', 'keyEventsAroundYear', 'archivalNote'],
};

const VISION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    suggestedName: { type: Type.STRING },
    locationLabel: { type: Type.STRING },
    confidence: { type: Type.STRING },
    lat: { type: Type.NUMBER, nullable: true },
    lng: { type: Type.NUMBER, nullable: true },
    architecturalFeatures: { type: Type.STRING },
    historicalContext: { type: Type.STRING },
    uncertaintyNote: { type: Type.STRING },
  },
  required: [
    'suggestedName',
    'locationLabel',
    'confidence',
    'lat',
    'lng',
    'architecturalFeatures',
    'historicalContext',
    'uncertaintyNote',
  ],
};

const JOURNEY_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    summary: { type: Type.STRING },
    stops: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          day: { type: Type.INTEGER },
          order: { type: Type.INTEGER },
          name: { type: Type.STRING },
          lat: { type: Type.NUMBER },
          lng: { type: Type.NUMBER },
          estimatedDuration: { type: Type.STRING },
          travelNote: { type: Type.STRING },
          description: { type: Type.STRING },
        },
        required: [
          'day',
          'order',
          'name',
          'lat',
          'lng',
          'estimatedDuration',
          'travelNote',
          'description',
        ],
      },
    },
    practicalNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ['title', 'summary', 'stops', 'practicalNotes'],
};

interface SourceLink {
  title: string;
  uri: string;
  kind?: 'maps' | 'web' | 'wikipedia';
  snippet?: string;
}

function extractGroundingSources(response: GenerateContentResponse): SourceLink[] {
  const chunks = (
    response.candidates?.[0]?.groundingMetadata as
      | {
          groundingChunks?: Array<{
            web?: { uri?: string; title?: string };
            maps?: {
              uri?: string;
              title?: string;
              placeAnswerSources?: {
                reviewSnippets?: Array<{ content?: string }>;
              };
            };
          }>;
        }
      | undefined
  )?.groundingChunks;

  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const results: SourceLink[] = [];

  for (const chunk of chunks) {
    if (chunk.maps?.uri && !seen.has(chunk.maps.uri)) {
      seen.add(chunk.maps.uri);
      const snippet = chunk.maps.placeAnswerSources?.reviewSnippets?.[0]?.content;
      results.push({
        title: chunk.maps.title || 'Google Maps Place',
        uri: chunk.maps.uri,
        kind: 'maps',
        ...(snippet ? { snippet: snippet.slice(0, 140) } : {}),
      });
    } else if (chunk.web?.uri && !seen.has(chunk.web.uri)) {
      seen.add(chunk.web.uri);
      results.push({
        title: chunk.web.title || 'Web Source',
        uri: chunk.web.uri,
        kind: 'web',
      });
    }
  }
  return results;
}

function shouldUseMapsGrounding(
  message: string,
  hasLocation: boolean
): boolean {
  const lower = message.toLowerCase();
  if (lower.includes('my memor') || lower.includes('saved memor')) return false;
  if (!hasLocation) return false;
  return /\b(nearby|around here|close by|restaurant|cafe|coffee|food|eat|hotel|stay|museum|park|visit|itinerary|route|directions|open|shop|bar|landmark|things to do|places|street|walk|attraction)\b/i.test(
    lower
  );
}

function parseJsonBlock<T>(rawText: string): T | null {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'MemoryMapAI/2.0 (https://memorymap.local)',
        'Accept-Language': 'en',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function inferZoomHint(category?: string, type?: string): number {
  const c = `${category || ''} ${type || ''}`.toLowerCase();
  if (c.includes('country')) return 5;
  if (c.includes('state') || c.includes('province') || c.includes('region')) return 7;
  if (c.includes('city') || c.includes('administrative') || c.includes('town')) return 12;
  if (c.includes('suburb') || c.includes('village') || c.includes('neighbourhood')) return 13;
  return 15;
}

function wmoWeatherLabel(code: number): string {
  if (code === 0) return 'Clear sky';
  if (code === 1) return 'Mainly clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain showers';
  if (code >= 85 && code <= 86) return 'Snow showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Variable sky';
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchWikipediaSummary(title: string): Promise<{
  title: string;
  extract: string;
  url: string;
  thumbnail?: string;
} | null> {
  try {
    const encoded = encodeURIComponent(title.replace(/\s+/g, '_'));
    const data = (await fetchJsonWithTimeout(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
      5000
    )) as {
      title?: string;
      extract?: string;
      content_urls?: { desktop?: { page?: string } };
      thumbnail?: { source?: string };
    };
    if (!data?.extract) return null;
    return {
      title: data.title || title,
      extract: data.extract,
      url: data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encoded}`,
      thumbnail: data.thumbnail?.source,
    };
  } catch {
    return null;
  }
}

async function fetchWikipediaSources(query: string, limit = 3): Promise<{
  sources: SourceLink[];
  snippets: string;
}> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=${limit}&format=json&origin=*`;
    const data = (await fetchJsonWithTimeout(url, 5000)) as {
      query?: {
        search?: Array<{ pageid: number; title: string; snippet: string }>;
      };
    };
    const items = data?.query?.search || [];
    const sources: SourceLink[] = items.map((item) => ({
      title: `Wikipedia: ${item.title}`,
      uri: `https://en.wikipedia.org/?curid=${item.pageid}`,
    }));
    const snippets = items
      .map((i) => `${i.title}: ${i.snippet.replace(/<[^>]+>/g, '')}`)
      .join('\n');
    return { sources, snippets };
  } catch {
    return { sources: [], snippets: '' };
  }
}

function classifyPlaceCategory(title: string, text: string): string {
  const combined = `${title} ${text}`.toLowerCase();
  if (
    combined.includes('university') ||
    combined.includes('college') ||
    combined.includes('institute of technology') ||
    combined.includes('academy')
  ) {
    return 'College & University';
  }
  if (
    combined.includes('museum') ||
    combined.includes('gallery') ||
    combined.includes('theatre') ||
    combined.includes('opera') ||
    combined.includes('library') ||
    combined.includes('cultural')
  ) {
    return 'Cultural Destination';
  }
  if (
    combined.includes('temple') ||
    combined.includes('shrine') ||
    combined.includes('castle') ||
    combined.includes('palace') ||
    combined.includes('monument') ||
    combined.includes('ruins') ||
    combined.includes('unesco') ||
    combined.includes('historic')
  ) {
    return 'Hidden Historical Place';
  }
  if (
    combined.includes('park') ||
    combined.includes('garden') ||
    combined.includes('mountain') ||
    combined.includes('river') ||
    combined.includes('lake') ||
    combined.includes('fjord') ||
    combined.includes('forest') ||
    combined.includes('island') ||
    combined.includes('beach')
  ) {
    return 'Natural Location';
  }
  if (
    combined.includes('tower') ||
    combined.includes('bridge') ||
    combined.includes('cathedral') ||
    combined.includes('basilica') ||
    combined.includes('architecture') ||
    combined.includes('skyscraper')
  ) {
    return 'Notable Architecture';
  }
  return 'Local Landmark';
}

function isNonPhysicalArticle(title: string): boolean {
  const lower = title.toLowerCase();
  return (
    lower.startsWith('timeline of ') ||
    lower.startsWith('list of ') ||
    lower.startsWith('history of ') ||
    lower.includes('famine') ||
    lower.includes('rebellion') ||
    lower.includes('earthquake') ||
    lower.includes('epidemic') ||
    lower.includes('election') ||
    lower.includes('siege of ') ||
    lower.includes('battle of ')
  );
}

async function fetchWikipediaRichNearby(
  lat: number,
  lng: number,
  radius = 8000,
  limit = 18
) {
  try {
    const safeRadius = Math.min(Math.max(radius, 500), 10000);
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=${safeRadius}&ggslimit=${limit}&prop=coordinates|pageimages|extracts&piprop=thumbnail&pithumbsize=520&exintro=1&explaintext=1&exsentences=2&format=json&origin=*`;
    const data = (await fetchJsonWithTimeout(url, 7000)) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid: number;
            title: string;
            extract?: string;
            thumbnail?: { source?: string };
            coordinates?: Array<{ lat: number; lon: number }>;
          }
        >;
      };
    };

    const pages = Object.values(data?.query?.pages || {});
    const enriched = pages
      .filter((p) => Array.isArray(p.coordinates) && p.coordinates.length > 0)
      .map((p) => {
        const coord = p.coordinates![0];
        const dist = haversineMeters(lat, lng, coord.lat, coord.lon);
        const extract = (p.extract || '').trim();
        return {
          id: `wiki-${p.pageid}`,
          name: p.title,
          lat: coord.lat,
          lng: coord.lon,
          distanceMeters: Math.round(dist),
          category: classifyPlaceCategory(p.title, extract),
          description:
            extract || `Documented landmark ${(dist / 1000).toFixed(2)} km from selected point.`,
          imageUrl: p.thumbnail?.source,
          sourceUrl: `https://en.wikipedia.org/?curid=${p.pageid}`,
          nonPhysical: isNonPhysicalArticle(p.title),
        };
      })
      .sort((a, b) => {
        if (a.nonPhysical !== b.nonPhysical) return a.nonPhysical ? 1 : -1;
        if (Boolean(a.imageUrl) !== Boolean(b.imageUrl)) return a.imageUrl ? -1 : 1;
        return a.distanceMeters - b.distanceMeters;
      });

    return enriched.map(({ nonPhysical: _ignore, ...rest }) => rest);
  } catch {
    return [];
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = new Set(
    (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    try {
      allowedOrigins.add(new URL(process.env.APP_URL).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin) {
      const isPermitted =
        allowedOrigins.size === 0 ||
        allowedOrigins.has('*') ||
        allowedOrigins.has(origin);
      if (isPermitted) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
      }
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const aiConfigured = Boolean(getGeminiApiKey());
    const mapsApiKey = getMapsApiKey();
    const supabaseConfigured = Boolean(
      process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_ANON_KEY
    );
    res.json({
      ok: true,
      aiConfigured,
      mapsConfigured: Boolean(mapsApiKey),
      mapsApiKey: mapsApiKey || undefined,
      supabaseConfigured,
      sqlitePersistence: true,
      model: PRIMARY_MODEL,
    });
  });

  // ============ AUTHENTICATION & ACCOUNT ROUTES ============
  app.post('/api/auth/register', (req: Request, res: Response) => {
    const { email, password, fullName, homeCity } = req.body as {
      email?: string;
      password?: string;
      fullName?: string;
      homeCity?: string;
    };
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');
    const cleanName = String(fullName || '').trim() || 'Explorer';

    if (!cleanEmail || !cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const userId = `usr_${crypto.randomUUID()}`;
    const { hash, salt } = hashPassword(cleanPassword);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO users (id, email, password_hash, password_salt, full_name, avatar_url, home_city, bio, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)`
    ).run(
      userId,
      cleanEmail,
      hash,
      salt,
      cleanName,
      DEFAULT_AVATAR,
      String(homeCity || '').trim(),
      now
    );

    const prefsRow = ensureDefaultPreferences(userId) as Record<string, unknown>;
    const token = createSession(userId);
    setSessionCookie(req, res, token);

    const createdUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as unknown as DbUserRow;

    res.status(201).json({
      token,
      profile: toClientProfile(createdUser),
      preferences: toClientPreferences(prefsRow),
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const { email, password } = req.body as { email?: string; password?: string };
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');
    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as
      | DbUserRow
      | undefined;
    if (!user || !verifyPassword(cleanPassword, user.password_hash, user.password_salt)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const prefsRow = ensureDefaultPreferences(user.id) as Record<string, unknown>;
    const token = createSession(user.id);
    setSessionCookie(req, res, token);

    res.json({
      token,
      profile: toClientProfile(user),
      preferences: toClientPreferences(prefsRow),
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractToken(req);
    revokeSession(token);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.authUser!;
    const prefsRow = ensureDefaultPreferences(user.id) as Record<string, unknown>;
    res.json({
      profile: toClientProfile(user),
      preferences: toClientPreferences(prefsRow),
    });
  });

  app.put('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.authUser!;
    const { fullName, homeCity, bio, avatarUrl } = req.body as {
      fullName?: string;
      homeCity?: string;
      bio?: string;
      avatarUrl?: string;
    };
    const nextName = String(fullName ?? user.full_name).trim() || user.full_name;
    const nextHome = String(homeCity ?? user.home_city).trim();
    const nextBio = String(bio ?? user.bio).trim();
    const nextAvatar =
      typeof avatarUrl === 'string' &&
      (avatarUrl.startsWith('/') ||
        avatarUrl.startsWith('data:image/') ||
        avatarUrl.startsWith('https://'))
        ? avatarUrl
        : user.avatar_url;

    db.prepare(
      'UPDATE users SET full_name = ?, home_city = ?, bio = ?, avatar_url = ? WHERE id = ?'
    ).run(nextName, nextHome, nextBio, nextAvatar, user.id);

    const updated = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(user.id) as unknown as DbUserRow;
    res.json({ profile: toClientProfile(updated) });
  });

  app.put('/api/preferences', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.authUser!;
    ensureDefaultPreferences(user.id);
    const body = req.body as Record<string, unknown>;
    const theme = body.theme === 'light' ? 'light' : 'dark';
    const mapStyle =
      body.mapStyle === 'street' || body.mapStyle === 'dark' ? body.mapStyle : 'satellite';
    const voiceEnabled = body.voiceEnabled === false ? 0 : 1;
    const autoSpeak = body.autoSpeakResponses === true ? 1 : 0;
    const voiceRate = Math.min(2.0, Math.max(0.5, Number(body.voiceRate || 1.0)));
    const defaultPrivacy = body.defaultMemoryPrivacy === 'shared' ? 'shared' : 'private';
    const showMemories = body.showMemoriesOnMap === false ? 0 : 1;

    db.prepare(
      `UPDATE user_preferences
       SET theme = ?, map_style = ?, voice_enabled = ?, auto_speak_responses = ?, voice_rate = ?, default_memory_privacy = ?, show_memories_on_map = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(
      theme,
      mapStyle,
      voiceEnabled,
      autoSpeak,
      voiceRate,
      defaultPrivacy,
      showMemories,
      new Date().toISOString(),
      user.id
    );

    const row = db
      .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
      .get(user.id) as Record<string, unknown>;
    res.json({ preferences: toClientPreferences(row) });
  });

  // ============ FULL-STACK USER DATA CRUD ROUTES ============
  app.get('/api/atlas', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const locationRows = db
      .prepare('SELECT * FROM saved_locations WHERE user_id = ? ORDER BY created_at DESC')
      .all(uid) as Array<Record<string, unknown>>;
    const locations = locationRows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      country: String(r.country),
      region: String(r.region),
      category: String(r.category),
      lat: Number(r.lat),
      lng: Number(r.lng),
      description: String(r.description),
      fullAddress: r.full_address ? String(r.full_address) : undefined,
      postalCode: r.postal_code ? String(r.postal_code) : undefined,
      historicalSummary: r.historical_summary ? String(r.historical_summary) : undefined,
      landmarks: safeJsonParse<string[]>(r.landmarks_json, []),
      facts: safeJsonParse<string[]>(r.facts_json, []),
      imageUrl: r.image_url ? String(r.image_url) : undefined,
      sourceUrl: r.source_url ? String(r.source_url) : undefined,
      isCustomMarker: Boolean(r.is_custom_marker),
    }));

    const memoryRows = db
      .prepare('SELECT * FROM memories WHERE user_id = ? ORDER BY date DESC, created_at DESC')
      .all(uid) as Array<Record<string, unknown>>;
    const memories = memoryRows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      title: String(r.title),
      story: String(r.story),
      date: String(r.date),
      locationName: String(r.location_name),
      country: String(r.country),
      lat: Number(r.lat),
      lng: Number(r.lng),
      tags: safeJsonParse<string[]>(r.tags_json, []),
      people: safeJsonParse<string[]>(r.people_json, []),
      eventName: r.event_name ? String(r.event_name) : undefined,
      journeyId: r.journey_id ? String(r.journey_id) : undefined,
      privacy: r.privacy === 'shared' ? 'shared' : 'private',
      attachments: safeJsonParse(r.attachments_json, []),
      createdAt: String(r.created_at),
    }));

    const journeyRows = db
      .prepare('SELECT * FROM journeys WHERE user_id = ? ORDER BY created_at DESC')
      .all(uid) as Array<Record<string, unknown>>;
    const journeys = journeyRows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      title: String(r.title),
      originName: String(r.origin_name),
      destinationName: String(r.destination_name),
      startDate: String(r.start_date),
      durationDays: Number(r.duration_days),
      interests: safeJsonParse<string[]>(r.interests_json, []),
      pace: String(r.pace),
      summary: String(r.summary),
      stops: safeJsonParse(r.stops_json, []),
      practicalNotes: safeJsonParse<string[]>(r.practical_notes_json, []),
      createdAt: String(r.created_at),
    }));

    const notificationRows = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(uid) as Array<Record<string, unknown>>;
    const notifications = notificationRows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      detail: String(r.detail),
      time: String(r.time),
      read: Boolean(r.read),
    }));

    const chatRows = db
      .prepare('SELECT * FROM chat_messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 60')
      .all(uid) as Array<Record<string, unknown>>;
    const chatMessages = chatRows.map((r) => ({
      id: String(r.id),
      role: r.role === 'user' ? 'user' : 'assistant',
      content: String(r.content),
      timestamp: String(r.timestamp),
      locationName: r.location_name ? String(r.location_name) : undefined,
      sources: safeJsonParse(r.sources_json, []),
      isError: Boolean(r.is_error),
    }));

    res.json({ locations, memories, journeys, notifications, chatMessages });
  });

  app.post('/api/atlas/import', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const { locations, memories, journeys } = req.body as {
      locations?: Array<Record<string, unknown>>;
      memories?: Array<Record<string, unknown>>;
      journeys?: Array<Record<string, unknown>>;
    };
    const now = new Date().toISOString();
    let importedCount = 0;

    if (Array.isArray(locations)) {
      const stmt = db.prepare(
        `INSERT OR IGNORE INTO saved_locations
         (id, user_id, name, country, region, category, lat, lng, description, full_address, postal_code, historical_summary, landmarks_json, facts_json, image_url, source_url, is_custom_marker, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const loc of locations.slice(0, 200)) {
        if (!loc?.id || !loc?.name || !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng))) {
          continue;
        }
        stmt.run(
          String(loc.id),
          uid,
          String(loc.name),
          String(loc.country || ''),
          String(loc.region || ''),
          String(loc.category || 'Location'),
          Number(loc.lat),
          Number(loc.lng),
          String(loc.description || ''),
          loc.fullAddress ? String(loc.fullAddress) : null,
          loc.postalCode ? String(loc.postalCode) : null,
          loc.historicalSummary ? String(loc.historicalSummary) : null,
          JSON.stringify(Array.isArray(loc.landmarks) ? loc.landmarks : []),
          JSON.stringify(Array.isArray(loc.facts) ? loc.facts : []),
          loc.imageUrl ? String(loc.imageUrl) : null,
          loc.sourceUrl ? String(loc.sourceUrl) : null,
          loc.isCustomMarker ? 1 : 0,
          now
        );
        importedCount++;
      }
    }

    if (Array.isArray(memories)) {
      const stmt = db.prepare(
        `INSERT OR IGNORE INTO memories
         (id, user_id, title, story, date, location_name, country, lat, lng, tags_json, people_json, event_name, journey_id, privacy, attachments_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const mem of memories.slice(0, 200)) {
        if (!mem?.id || !mem?.title || !mem?.story) continue;
        stmt.run(
          String(mem.id),
          uid,
          String(mem.title),
          String(mem.story),
          String(mem.date || now.slice(0, 10)),
          String(mem.locationName || 'Location'),
          String(mem.country || 'World'),
          Number(mem.lat || 0),
          Number(mem.lng || 0),
          JSON.stringify(Array.isArray(mem.tags) ? mem.tags : []),
          JSON.stringify(Array.isArray(mem.people) ? mem.people : []),
          mem.eventName ? String(mem.eventName) : null,
          mem.journeyId ? String(mem.journeyId) : null,
          mem.privacy === 'shared' ? 'shared' : 'private',
          JSON.stringify(Array.isArray(mem.attachments) ? mem.attachments : []),
          String(mem.createdAt || now)
        );
        importedCount++;
      }
    }

    if (Array.isArray(journeys)) {
      const stmt = db.prepare(
        `INSERT OR IGNORE INTO journeys
         (id, user_id, title, origin_name, destination_name, start_date, duration_days, interests_json, pace, summary, stops_json, practical_notes_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const j of journeys.slice(0, 100)) {
        if (!j?.id || !j?.title) continue;
        stmt.run(
          String(j.id),
          uid,
          String(j.title),
          String(j.originName || ''),
          String(j.destinationName || j.title),
          String(j.startDate || now.slice(0, 10)),
          Number(j.durationDays || 3),
          JSON.stringify(Array.isArray(j.interests) ? j.interests : []),
          String(j.pace || 'Balanced'),
          String(j.summary || ''),
          JSON.stringify(Array.isArray(j.stops) ? j.stops : []),
          JSON.stringify(Array.isArray(j.practicalNotes) ? j.practicalNotes : []),
          String(j.createdAt || now)
        );
        importedCount++;
      }
    }

    res.json({ ok: true, importedCount });
  });

  app.post('/api/locations', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const loc = req.body as Record<string, unknown>;
    if (!loc?.id || !loc?.name || !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng))) {
      res.status(400).json({ error: 'Invalid location payload.' });
      return;
    }
    db.prepare(
      `INSERT OR REPLACE INTO saved_locations
       (id, user_id, name, country, region, category, lat, lng, description, full_address, postal_code, historical_summary, landmarks_json, facts_json, image_url, source_url, is_custom_marker, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(loc.id),
      uid,
      String(loc.name),
      String(loc.country || ''),
      String(loc.region || ''),
      String(loc.category || 'Location'),
      Number(loc.lat),
      Number(loc.lng),
      String(loc.description || ''),
      loc.fullAddress ? String(loc.fullAddress) : null,
      loc.postalCode ? String(loc.postalCode) : null,
      loc.historicalSummary ? String(loc.historicalSummary) : null,
      JSON.stringify(Array.isArray(loc.landmarks) ? loc.landmarks : []),
      JSON.stringify(Array.isArray(loc.facts) ? loc.facts : []),
      loc.imageUrl ? String(loc.imageUrl) : null,
      loc.sourceUrl ? String(loc.sourceUrl) : null,
      loc.isCustomMarker ? 1 : 0,
      new Date().toISOString()
    );
    res.status(201).json({ ok: true });
  });

  app.delete('/api/locations/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    db.prepare('DELETE FROM saved_locations WHERE id = ? AND user_id = ?').run(
      String(req.params.id),
      uid
    );
    res.json({ ok: true });
  });

  app.post('/api/memories', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const mem = req.body as Record<string, unknown>;
    if (!mem?.id || !mem?.title || !mem?.story) {
      res.status(400).json({ error: 'Memory title and story are required.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR REPLACE INTO memories
       (id, user_id, title, story, date, location_name, country, lat, lng, tags_json, people_json, event_name, journey_id, privacy, attachments_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(mem.id),
      uid,
      String(mem.title),
      String(mem.story),
      String(mem.date || now.slice(0, 10)),
      String(mem.locationName || 'Location'),
      String(mem.country || 'World'),
      Number(mem.lat || 0),
      Number(mem.lng || 0),
      JSON.stringify(Array.isArray(mem.tags) ? mem.tags : []),
      JSON.stringify(Array.isArray(mem.people) ? mem.people : []),
      mem.eventName ? String(mem.eventName) : null,
      mem.journeyId ? String(mem.journeyId) : null,
      mem.privacy === 'shared' ? 'shared' : 'private',
      JSON.stringify(Array.isArray(mem.attachments) ? mem.attachments : []),
      String(mem.createdAt || now)
    );
    res.status(201).json({ ok: true });
  });

  app.put('/api/memories/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const mem = req.body as Record<string, unknown>;
    const memId = String(req.params.id);
    const existing = db
      .prepare('SELECT id FROM memories WHERE id = ? AND user_id = ?')
      .get(memId, uid);
    if (!existing) {
      res.status(404).json({ error: 'Memory not found.' });
      return;
    }
    db.prepare(
      `UPDATE memories
       SET title = ?, story = ?, date = ?, location_name = ?, country = ?, lat = ?, lng = ?, tags_json = ?, people_json = ?, event_name = ?, journey_id = ?, privacy = ?, attachments_json = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      String(mem.title || ''),
      String(mem.story || ''),
      String(mem.date || ''),
      String(mem.locationName || ''),
      String(mem.country || 'World'),
      Number(mem.lat || 0),
      Number(mem.lng || 0),
      JSON.stringify(Array.isArray(mem.tags) ? mem.tags : []),
      JSON.stringify(Array.isArray(mem.people) ? mem.people : []),
      mem.eventName ? String(mem.eventName) : null,
      mem.journeyId ? String(mem.journeyId) : null,
      mem.privacy === 'shared' ? 'shared' : 'private',
      JSON.stringify(Array.isArray(mem.attachments) ? mem.attachments : []),
      memId,
      uid
    );
    res.json({ ok: true });
  });

  app.delete('/api/memories/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    db.prepare('DELETE FROM memories WHERE id = ? AND user_id = ?').run(
      String(req.params.id),
      uid
    );
    res.json({ ok: true });
  });

  app.post('/api/journeys', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const j = req.body as Record<string, unknown>;
    if (!j?.id || !j?.title) {
      res.status(400).json({ error: 'Journey title and id are required.' });
      return;
    }
    db.prepare(
      `INSERT OR REPLACE INTO journeys
       (id, user_id, title, origin_name, destination_name, start_date, duration_days, interests_json, pace, summary, stops_json, practical_notes_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(j.id),
      uid,
      String(j.title),
      String(j.originName || ''),
      String(j.destinationName || j.title),
      String(j.startDate || new Date().toISOString().slice(0, 10)),
      Number(j.durationDays || 3),
      JSON.stringify(Array.isArray(j.interests) ? j.interests : []),
      String(j.pace || 'Balanced'),
      String(j.summary || ''),
      JSON.stringify(Array.isArray(j.stops) ? j.stops : []),
      JSON.stringify(Array.isArray(j.practicalNotes) ? j.practicalNotes : []),
      String(j.createdAt || new Date().toISOString())
    );
    res.status(201).json({ ok: true });
  });

  app.put('/api/journeys/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const j = req.body as Record<string, unknown>;
    const jId = String(req.params.id);
    const existing = db
      .prepare('SELECT id FROM journeys WHERE id = ? AND user_id = ?')
      .get(jId, uid);
    if (!existing) {
      res.status(404).json({ error: 'Journey not found.' });
      return;
    }
    db.prepare(
      `UPDATE journeys
       SET title = ?, origin_name = ?, destination_name = ?, start_date = ?, duration_days = ?, interests_json = ?, pace = ?, summary = ?, stops_json = ?, practical_notes_json = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      String(j.title || ''),
      String(j.originName || ''),
      String(j.destinationName || ''),
      String(j.startDate || ''),
      Number(j.durationDays || 3),
      JSON.stringify(Array.isArray(j.interests) ? j.interests : []),
      String(j.pace || 'Balanced'),
      String(j.summary || ''),
      JSON.stringify(Array.isArray(j.stops) ? j.stops : []),
      JSON.stringify(Array.isArray(j.practicalNotes) ? j.practicalNotes : []),
      jId,
      uid
    );
    res.json({ ok: true });
  });

  app.delete('/api/journeys/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    db.prepare('DELETE FROM journeys WHERE id = ? AND user_id = ?').run(
      String(req.params.id),
      uid
    );
    res.json({ ok: true });
  });

  app.post('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const n = req.body as Record<string, unknown>;
    if (!n?.id || !n?.title) {
      res.status(400).json({ error: 'Notification title is required.' });
      return;
    }
    db.prepare(
      `INSERT OR REPLACE INTO notifications (id, user_id, title, detail, time, read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(n.id),
      uid,
      String(n.title),
      String(n.detail || ''),
      String(n.time || ''),
      n.read ? 1 : 0,
      new Date().toISOString()
    );
    res.status(201).json({ ok: true });
  });

  app.patch('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res: Response) => {
    db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.authUser!.id);
    res.json({ ok: true });
  });

  app.delete('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(req.authUser!.id);
    res.json({ ok: true });
  });

  app.post('/api/chat', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.id;
    const m = req.body as Record<string, unknown>;
    if (!m?.id || !m?.content) {
      res.status(400).json({ error: 'Invalid chat message.' });
      return;
    }
    db.prepare(
      `INSERT OR REPLACE INTO chat_messages (id, user_id, role, content, timestamp, location_name, sources_json, is_error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(m.id),
      uid,
      m.role === 'user' ? 'user' : 'assistant',
      String(m.content),
      String(m.timestamp || ''),
      m.locationName ? String(m.locationName) : null,
      JSON.stringify(Array.isArray(m.sources) ? m.sources : []),
      m.isError ? 1 : 0,
      new Date().toISOString()
    );
    res.status(201).json({ ok: true });
  });

  app.delete('/api/chat', requireAuth, (req: AuthedRequest, res: Response) => {
    db.prepare('DELETE FROM chat_messages WHERE user_id = ?').run(req.authUser!.id);
    res.json({ ok: true });
  });

  // ============ GEOCODING, WEATHER, PHOTOS & NEARBY APIS ============
  app.get('/api/geocode/search', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      res.json({ results: [] });
      return;
    }
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&extratags=1&limit=8&q=${encodeURIComponent(
        q
      )}`;
      const data = (await fetchJsonWithTimeout(url, 7000)) as Array<{
        place_id: number;
        display_name: string;
        name?: string;
        lat: string;
        lon: string;
        type?: string;
        category?: string;
        address?: Record<string, string>;
      }>;
      const results = (data || []).map((item) => {
        const addr = item.address || {};
        const primaryName =
          item.name ||
          addr.tourism ||
          addr.historic ||
          addr.university ||
          addr.college ||
          addr.building ||
          addr.city ||
          addr.town ||
          addr.village ||
          addr.country ||
          item.display_name.split(',')[0];
        const region = [addr.city || addr.town || addr.village || addr.state, addr.country]
          .filter(Boolean)
          .join(', ');
        return {
          id: `nom-${item.place_id}`,
          name: primaryName,
          displayName: item.display_name,
          country: addr.country || '',
          region: region || item.display_name,
          category: item.category || item.type || 'place',
          zoomHint: inferZoomHint(item.category, item.type),
          lat: Number(item.lat),
          lng: Number(item.lon),
        };
      });
      res.json({ results });
    } catch (err) {
      res.status(502).json({
        results: [],
        error: err instanceof Error ? err.message : 'Geocoding lookup failed',
      });
    }
  });

  app.get('/api/geocode/reverse', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng are required' });
      return;
    }

    try {
      const [nomResult, wikiNearby] = await Promise.all([
        fetchJsonWithTimeout(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=17&addressdetails=1&extratags=1`,
          7000
        ).catch(() => null),
        fetchWikipediaRichNearby(lat, lng, 8000, 14),
      ]);

      const nom = nomResult as {
        display_name?: string;
        name?: string;
        category?: string;
        type?: string;
        address?: Record<string, string>;
        extratags?: Record<string, string>;
      } | null;

      const addr = nom?.address || {};
      const nearestWiki = wikiNearby[0];

      const name =
        nom?.name ||
        addr.tourism ||
        addr.historic ||
        addr.university ||
        addr.amenity ||
        addr.road ||
        addr.neighbourhood ||
        addr.suburb ||
        addr.city ||
        addr.town ||
        addr.village ||
        addr.county ||
        addr.state ||
        addr.country ||
        nearestWiki?.name ||
        'Selected Coordinate';

      const country = addr.country || 'World';
      const cityOrTown = addr.city || addr.town || addr.village || addr.municipality || '';
      const region =
        [
          addr.suburb || addr.neighbourhood,
          cityOrTown,
          addr.state || addr.county,
          addr.country,
        ]
          .filter(Boolean)
          .join(', ') || `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`;

      const wikiTargets = Array.from(
        new Set(
          [
            nom?.name,
            nearestWiki?.name,
            cityOrTown,
            addr.state,
            addr.country,
          ].filter(Boolean) as string[]
        )
      ).slice(0, 3);

      const summaries = await Promise.all(wikiTargets.map((t) => fetchWikipediaSummary(t)));
      const primarySummary = summaries.find((s) => s !== null) || null;
      const secondarySummary =
        summaries.find((s) => s !== null && s.title !== primarySummary?.title) || null;

      const facts: string[] = [];
      if (addr.country_code) facts.push(`Country code: ${addr.country_code.toUpperCase()}`);
      if (addr.postcode) facts.push(`Postal code: ${addr.postcode}`);
      if (nom?.extratags?.population) {
        facts.push(`Recorded population: ${Number(nom.extratags.population).toLocaleString()}`);
      }
      if (nom?.extratags?.elevation) {
        facts.push(`Elevation: ${nom.extratags.elevation} m`);
      }

      res.json({
        location: {
          id: `coord-${lat.toFixed(4)}-${lng.toFixed(4)}`,
          name,
          country,
          region,
          category: nom?.category || nom?.type || 'Location',
          zoomHint: inferZoomHint(nom?.category, nom?.type),
          lat,
          lng,
          fullAddress: nom?.display_name || region,
          postalCode: addr.postcode,
          description:
            primarySummary?.extract ||
            nom?.display_name ||
            `Geographic coordinate at ${lat.toFixed(4)}°, ${lng.toFixed(4)}°.`,
          historicalSummary: secondarySummary?.extract || undefined,
          landmarks: wikiNearby.slice(0, 5).map((w) => w.name),
          facts,
          sourceUrl: primarySummary?.url || nearestWiki?.sourceUrl,
          imageUrl: primarySummary?.thumbnail || secondarySummary?.thumbnail,
        },
        nearby: wikiNearby,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Reverse geocode failed',
      });
    }
  });

  // Real-time weather, elevation & local timezone at any coordinate via Open-Meteo (no API key required)
  app.get('/api/place/weather', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng are required' });
      return;
    }
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m&timezone=auto`;
      const data = (await fetchJsonWithTimeout(url, 6000)) as {
        elevation?: number;
        timezone?: string;
        current?: {
          temperature_2m?: number;
          apparent_temperature?: number;
          relative_humidity_2m?: number;
          wind_speed_10m?: number;
          weather_code?: number;
          is_day?: number;
        };
      };

      const cur = data?.current;
      const tz = data?.timezone || 'UTC';
      let localTime = '';
      try {
        localTime = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          hour: '2-digit',
          minute: '2-digit',
          weekday: 'short',
        }).format(new Date());
      } catch {
        localTime = new Date().toUTCString().slice(17, 22) + ' UTC';
      }

      if (!cur) {
        res.status(502).json({ error: 'Weather reading unavailable at this coordinate.' });
        return;
      }

      const code = Number(cur.weather_code ?? 0);
      res.json({
        weather: {
          temperatureC: Number((cur.temperature_2m ?? 0).toFixed(1)),
          apparentC: Number((cur.apparent_temperature ?? cur.temperature_2m ?? 0).toFixed(1)),
          humidity: Math.round(cur.relative_humidity_2m ?? 0),
          windKmh: Math.round(cur.wind_speed_10m ?? 0),
          weatherCode: code,
          condition: wmoWeatherLabel(code),
          elevationMeters: Number.isFinite(data.elevation) ? Math.round(data.elevation!) : null,
          timezone: tz,
          localTime,
          isDay: cur.is_day === 1,
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Weather lookup failed',
      });
    }
  });

  // Real Wikimedia Commons GeoSearch + Wikipedia page photos near any coordinate
  app.get('/api/place/photos', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng are required' });
      return;
    }

    try {
      const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=6000&ggsnamespace=6&ggslimit=12&prop=imageinfo&iiprop=url&iiurlwidth=640&format=json&origin=*`;
      const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=6000&ggslimit=8&prop=pageimages&piprop=thumbnail|original&pithumbsize=640&format=json&origin=*`;

      const [commonsRes, wikiRes] = await Promise.all([
        fetchJsonWithTimeout(commonsUrl, 6000).catch(() => null),
        fetchJsonWithTimeout(wikiUrl, 6000).catch(() => null),
      ]);

      const photos: Array<{
        id: string;
        title: string;
        thumbUrl: string;
        fullUrl: string;
        pageUrl: string;
        source: 'Wikimedia Commons' | 'Wikipedia';
      }> = [];
      const seen = new Set<string>();

      const commonsPages = Object.values(
        ((commonsRes as { query?: { pages?: Record<string, unknown> } })?.query?.pages || {})
      ) as Array<{
        pageid: number;
        title: string;
        imageinfo?: Array<{ thumburl?: string; url?: string; descriptionurl?: string }>;
      }>;

      for (const p of commonsPages) {
        const info = p.imageinfo?.[0];
        const thumb = info?.thumburl || info?.url;
        if (!thumb || seen.has(thumb) || /\.(svg|pdf|ogg|webm|tif)$/i.test(thumb)) continue;
        seen.add(thumb);
        photos.push({
          id: `commons-${p.pageid}`,
          title: p.title.replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' '),
          thumbUrl: thumb,
          fullUrl: info?.url || thumb,
          pageUrl: info?.descriptionurl || `https://commons.wikimedia.org/?curid=${p.pageid}`,
          source: 'Wikimedia Commons',
        });
      }

      const wikiPages = Object.values(
        ((wikiRes as { query?: { pages?: Record<string, unknown> } })?.query?.pages || {})
      ) as Array<{
        pageid: number;
        title: string;
        thumbnail?: { source?: string };
        original?: { source?: string };
      }>;

      for (const p of wikiPages) {
        const thumb = p.thumbnail?.source;
        if (!thumb || seen.has(thumb)) continue;
        seen.add(thumb);
        photos.push({
          id: `wiki-img-${p.pageid}`,
          title: p.title,
          thumbUrl: thumb,
          fullUrl: p.original?.source || thumb,
          pageUrl: `https://en.wikipedia.org/?curid=${p.pageid}`,
          source: 'Wikipedia',
        });
      }

      res.json({ photos: photos.slice(0, 12) });
    } catch (err) {
      res.status(502).json({
        photos: [],
        error: err instanceof Error ? err.message : 'Photo lookup failed',
      });
    }
  });

  // Nearby landmarks & hidden gems
  app.get('/api/places/nearby', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const category = String(req.query.category || 'all');
    const radius = Number(req.query.radius || 8000);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng are required' });
      return;
    }

    try {
      const enriched = await fetchWikipediaRichNearby(lat, lng, radius, 20);
      const filtered =
        category === 'all'
          ? enriched
          : enriched.filter((p) => p.category.toLowerCase().includes(category.toLowerCase()));

      res.json({
        places: filtered.length > 0 ? filtered : enriched,
      });
    } catch (err) {
      res.status(500).json({
        places: [],
        error: err instanceof Error ? err.message : 'Nearby place lookup failed',
      });
    }
  });

  // ============ CONTEXTUAL GEMINI AI ROUTES ============
  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        aiConfigured: false,
        error: 'GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets.',
      });
      return;
    }

    const { message, location, history, memories } = req.body as {
      message?: string;
      location?: {
        name: string;
        country?: string;
        region?: string;
        lat: number;
        lng: number;
        description?: string;
      };
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
      memories?: Array<{
        id: string;
        title: string;
        date: string;
        locationName: string;
        tags: string[];
        people: string[];
        story: string;
      }>;
    };

    if (!message?.trim()) {
      res.status(400).json({ error: 'Message is required' });
      return;
    }

    const wikiContext = location
      ? await fetchWikipediaSources(`${location.name} ${location.country || ''}`, 3)
      : { sources: [], snippets: '' };

    const locationContext = location
      ? `CURRENTLY SELECTED MAP LOCATION:
- Name: ${location.name}
- Region/Country: ${location.region || location.country || 'Unknown'}
- Coordinates: ${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}
- Known overview: ${location.description || 'None provided'}
${wikiContext.snippets ? `- Reference excerpts:\n${wikiContext.snippets}` : ''}`
      : 'No specific map location is currently selected.';

    const memoryContext =
      Array.isArray(memories) && memories.length > 0
        ? `AUTHORIZED USER MEMORIES:
${memories
  .slice(0, 30)
  .map(
    (m, i) =>
      `${i + 1}. "${m.title}" | Date: ${m.date} | Place: ${m.locationName} | Tags: ${
        m.tags.join(', ') || 'none'
      } | People: ${m.people.join(', ') || 'none'} | Story: ${m.story.slice(0, 200)}`
  )
  .join('\n')}`
        : 'The user has not saved any personal memories yet.';

    const systemInstruction = `You are MemoryMap AI, an expert spatial intelligence and world-exploration guide inside an interactive Google Maps + 3D Earth app.

RULES:
1. Automatically ground answers in the CURRENTLY SELECTED MAP LOCATION when one is active.
2. Never invent historical facts, dates, ratings, or fake archival claims. If something is folklore or uncertain, label it clearly.
3. Structure answers cleanly for fast reading: concise summary, clear bullet points starting with "- ", bold key place names (**Name**), and practical spatial/historical context.
4. When the user asks about their saved memories, answer using ONLY the AUTHORIZED USER MEMORIES below.`;

    const recentHistory = (history || []).slice(-8).map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.content }],
    }));

    const fullInstruction = `${systemInstruction}

${locationContext}

${memoryContext}`;

    const useMaps = shouldUseMapsGrounding(message, Boolean(location));
    const isPersonalMemoryOnly = /\b(my memor|saved memor|my journal)\b/i.test(message);

    try {
      let response: GenerateContentResponse;
      try {
        response = await generateWithFallback(ai, {
          systemInstruction: fullInstruction,
          contents: [...recentHistory, { role: 'user', parts: [{ text: message }] }],
          ...(useMaps && location
            ? {
                tools: [{ googleMaps: {} }],
                toolConfig: {
                  retrievalConfig: {
                    latLng: {
                      latitude: location.lat,
                      longitude: location.lng,
                    },
                  },
                },
              }
            : !isPersonalMemoryOnly
            ? {
                tools: [{ googleSearch: {} }],
              }
            : {}),
        });
      } catch {
        // Resilient ungrounded fallback if grounding tool is unavailable in a region/context
        response = await generateWithFallback(ai, {
          systemInstruction: fullInstruction,
          contents: [...recentHistory, { role: 'user', parts: [{ text: message }] }],
        });
      }

      const groundedSources = extractGroundingSources(response);
      const wikiTagged: SourceLink[] = wikiContext.sources.map((s) => ({
        ...s,
        kind: 'wikipedia',
      }));

      const seenUris = new Set(groundedSources.map((s) => s.uri));
      const mergedSources: SourceLink[] = [
        ...groundedSources,
        ...wikiTagged.filter((w) => !seenUris.has(w.uri)),
      ].slice(0, 8);

      res.json({
        reply: response.text || 'No response generated.',
        sources: mergedSources,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gemini request failed',
      });
    }
  });

  app.post('/api/ai/what-happened-here', async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ aiConfigured: false, error: 'GEMINI_API_KEY is not configured.' });
      return;
    }

    const { location } = req.body as {
      location?: { name: string; country?: string; region?: string; lat: number; lng: number };
    };
    if (!location?.name) {
      res.status(400).json({ error: 'Location is required' });
      return;
    }

    try {
      const wiki = await fetchWikipediaSources(
        `${location.name} ${location.region || location.country || ''} history`,
        3
      );

      const response = await generateWithFallback(ai, {
        responseMimeType: 'application/json',
        responseSchema: WHAT_HAPPENED_HERE_SCHEMA,
        contents: `Provide a factual historical briefing for "${location.name}" (${
          location.region || location.country || ''
        }, coordinates ${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}).
${wiki.snippets ? `Reference context:\n${wiki.snippets}\n` : ''}
Return summary, chronological periods, verified historical events (certainty = "verified" or "folklore"), notablePeople connected to the place, and folkloreNote (empty string if none). Do not fabricate events.`,
      });

      const parsed = parseJsonBlock<{
        summary?: string;
        periods?: Array<{ era: string; description: string }>;
        events?: Array<{ year: string; title: string; detail: string; certainty?: string }>;
        notablePeople?: Array<{ name: string; role: string }>;
        folkloreNote?: string;
      }>(response.text || '');

      res.json({
        data: parsed || {
          summary: response.text || 'Historical briefing retrieved.',
          periods: [],
          events: [],
          notablePeople: [],
          folkloreNote: '',
        },
        sources: wiki.sources,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Historical lookup failed',
      });
    }
  });

  app.post('/api/ai/storyteller', async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ aiConfigured: false, error: 'GEMINI_API_KEY is not configured.' });
      return;
    }

    const { location, category } = req.body as {
      location?: { name: string; region?: string; country?: string; lat: number; lng: number };
      category?: string;
    };
    if (!location?.name) {
      res.status(400).json({ error: 'Location is required' });
      return;
    }

    try {
      const wiki = await fetchWikipediaSources(
        `${location.name} ${location.country || ''} ${category || ''}`,
        3
      );

      const response = await generateWithFallback(ai, {
        responseMimeType: 'application/json',
        responseSchema: STORYTELLER_SCHEMA,
        contents: `Act as a historical storyteller for "${location.name}" (${
          location.region || location.country || ''
        }). Focus on category: "${category || 'History'}".
${wiki.snippets ? `Reference context:\n${wiki.snippets}\n` : ''}
Provide a compelling factual headline, origin context, engaging 2-3 paragraph narrative, highlights (each with title, detail, classification such as "Verified Fact" or "Folklore"), timeline milestones, and legendWarning (empty string unless local folklore is involved). Never invent facts.`,
      });

      const parsed = parseJsonBlock<Record<string, unknown>>(response.text || '');
      res.json({
        story: parsed || {
          headline: `${location.name} — ${category || 'History'}`,
          origin: '',
          narrative: response.text || '',
          highlights: [],
          timeline: [],
          legendWarning: '',
        },
        sources: wiki.sources,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Storyteller failed' });
    }
  });

  app.post('/api/ai/time-travel', async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ aiConfigured: false, error: 'GEMINI_API_KEY is not configured.' });
      return;
    }

    const { location, year } = req.body as {
      location?: { name: string; region?: string; country?: string };
      year?: number;
    };

    if (!location?.name || year === undefined) {
      res.status(400).json({ error: 'Location and year are required' });
      return;
    }

    try {
      const wiki = await fetchWikipediaSources(
        `${location.name} ${location.country || ''} history`,
        3
      );

      const response = await generateWithFallback(ai, {
        responseMimeType: 'application/json',
        responseSchema: TIME_TRAVEL_SCHEMA,
        contents: `Describe what "${location.name}" (${
          location.region || location.country || ''
        }) was like around the year ${year}, and compare it to today.
${wiki.snippets ? `Reference context:\n${wiki.snippets}\n` : ''}
Provide eraTitle, historicalSnapshot (daily life, governance, landscape, architecture around ${year}), modernComparison, keyEventsAroundYear, and archivalNote (state honestly whether public archival references exist and note that no fabricated archival photos are generated).`,
      });

      const parsed = parseJsonBlock<Record<string, unknown>>(response.text || '');
      res.json({
        snapshot: parsed || {
          eraTitle: `Around ${year}`,
          historicalSnapshot: response.text || '',
          modernComparison: '',
          keyEventsAroundYear: [],
          archivalNote: 'No archival photograph is bundled for this coordinate.',
        },
        sources: wiki.sources,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Time travel lookup failed' });
    }
  });

  app.post('/api/ai/vision', async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ aiConfigured: false, error: 'GEMINI_API_KEY is not configured.' });
      return;
    }

    const { imageBase64, mimeType, hint } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      hint?: string;
    };
    if (!imageBase64 || !mimeType) {
      res.status(400).json({ error: 'Image data and mimeType are required' });
      return;
    }

    try {
      const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      const response = await generateWithFallback(ai, {
        responseMimeType: 'application/json',
        responseSchema: VISION_SCHEMA,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: `Analyze this photograph of a landmark, building, or place.${
                hint ? ` User hint: "${hint}".` : ''
              }
Identify suggestedName (or 'Unidentified Landmark' if ambiguous), locationLabel ('City, Country'), confidence ('High', 'Moderate', or 'Uncertain'), lat and lng (null if uncertain), architecturalFeatures, historicalContext, and uncertaintyNote.`,
            },
          ],
        },
      });

      const parsed = parseJsonBlock<Record<string, unknown>>(response.text || '');
      res.json({
        analysis: parsed || {
          suggestedName: 'Visual Analysis Complete',
          locationLabel: '',
          confidence: 'Uncertain',
          lat: null,
          lng: null,
          architecturalFeatures: response.text || '',
          historicalContext: '',
          uncertaintyNote: 'Please confirm or adjust the place name before opening on the map.',
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Vision analysis failed' });
    }
  });

  app.post('/api/ai/journey', async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ aiConfigured: false, error: 'GEMINI_API_KEY is not configured.' });
      return;
    }

    const { origin, destination, startDate, durationDays, interests, pace } = req.body as {
      origin?: string;
      destination?: string;
      startDate?: string;
      durationDays?: number;
      interests?: string[];
      pace?: string;
    };

    if (!destination?.trim()) {
      res.status(400).json({ error: 'Destination is required' });
      return;
    }

    try {
      const days = Math.min(Math.max(Number(durationDays || 3), 1), 10);
      const wiki = await fetchWikipediaSources(`${destination} landmarks`, 3);

      const response = await generateWithFallback(ai, {
        responseMimeType: 'application/json',
        responseSchema: JOURNEY_SCHEMA,
        contents: `Plan a ${days}-day travel journey from "${origin || destination}" to "${destination}" starting on ${
          startDate || 'upcoming date'
        }.
Interests: ${(interests || ['History', 'Architecture', 'Local Culture']).join(', ')}.
Pace: ${pace || 'Balanced'}.
${wiki.snippets ? `Reference landmarks:\n${wiki.snippets}\n` : ''}
Ensure every stop has accurate real-world latitude and longitude coordinates, realistic estimatedDuration, travelNote from the previous stop, and concise description.`,
      });

      const parsed = parseJsonBlock<Record<string, unknown>>(response.text || '');
      res.json({
        journey: parsed,
        rawText: response.text,
        sources: wiki.sources,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Journey planning failed' });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const localDist = path.resolve(__dirname, 'dist');
    const cwdDist = path.resolve(process.cwd(), 'dist');
    const distPath = fs.existsSync(localDist) ? localDist : cwdDist;
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MemoryMap AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
