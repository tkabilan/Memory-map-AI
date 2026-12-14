import type { GeoLocation, NearbyPlace } from '../types/memorymap';

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
export const API_BASE_URL = RAW_API_BASE.replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

export class ApiUnavailableError extends Error {
  constructor(message = 'Backend API server is not running in this environment.') {
    super(message);
    this.name = 'ApiUnavailableError';
  }
}

export async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  const trimmed = text.trim();

  const looksLikeHtmlOrMissingPage =
    !contentType.includes('application/json') &&
    (trimmed.startsWith('<') ||
      trimmed.startsWith('The page') ||
      trimmed.startsWith('Cannot ') ||
      res.status === 404 ||
      res.status === 405);

  if (looksLikeHtmlOrMissingPage) {
    throw new ApiUnavailableError(
      'Backend API server is unreachable here. Deploy the full-stack app (Cloud Run) with GEMINI_API_KEY and VITE_GOOGLE_MAPS_API_KEY configured to enable AI & server routes.'
    );
  }

  let parsed: unknown = {};
  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new ApiUnavailableError(
        res.ok
          ? 'Server returned an unexpected non-JSON response.'
          : `Service unavailable (${res.status}).`
      );
    }
  }

  if (!res.ok) {
    const errObj = parsed as { error?: string };
    throw new Error(errObj?.error || `Request failed (${res.status})`);
  }

  return parsed as T;
}

export interface ClientSearchResult {
  id: string;
  name: string;
  displayName: string;
  country: string;
  region: string;
  category: string;
  lat: number;
  lng: number;
  zoomHint: number;
}

async function fetchJsonDirect<T>(url: string, timeoutMs = 7000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fallbackGeocodeSearch(query: string): Promise<ClientSearchResult[]> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&q=${encodeURIComponent(
      query
    )}`;
    const rows = await fetchJsonDirect<
      Array<{
        place_id: number;
        display_name: string;
        name?: string;
        lat: string;
        lon: string;
        category?: string;
        type?: string;
        address?: {
          city?: string;
          town?: string;
          village?: string;
          state?: string;
          country?: string;
        };
      }>
    >(url);

    return (Array.isArray(rows) ? rows : []).map((r) => {
      const addr = r.address || {};
      const city = addr.city || addr.town || addr.village || '';
      const shortName = r.name || r.display_name.split(',')[0] || query;
      return {
        id: `osm-${r.place_id}`,
        name: shortName,
        displayName: r.display_name,
        country: addr.country || '',
        region: [city, addr.state, addr.country].filter(Boolean).join(', ') || r.display_name,
        category: r.category || r.type || 'Location',
        lat: Number(r.lat),
        lng: Number(r.lon),
        zoomHint: 13,
      };
    });
  } catch {
    return [];
  }
}

export async function fallbackReverseGeocode(
  lat: number,
  lng: number
): Promise<{ location: GeoLocation; nearby: NearbyPlace[] }> {
  const nomPromise = fetchJsonDirect<{
    name?: string;
    display_name?: string;
    category?: string;
    type?: string;
    address?: {
      attraction?: string;
      historic?: string;
      landmark?: string;
      tourism?: string;
      suburb?: string;
      neighbourhood?: string;
      city?: string;
      town?: string;
      village?: string;
      state?: string;
      country?: string;
      postcode?: string;
    };
  }>(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1`
  ).catch(() => null);

  const nearbyPromise = fallbackNearbyPlaces(lat, lng, 8000);
  const [nom, nearby] = await Promise.all([nomPromise, nearbyPromise]);

  const addr = nom?.address || {};
  const city = addr.city || addr.town || addr.village || '';
  const name =
    nom?.name ||
    addr.attraction ||
    addr.historic ||
    addr.landmark ||
    addr.tourism ||
    city ||
    addr.state ||
    addr.country ||
    nearby[0]?.name ||
    `Coordinate (${lat.toFixed(3)}°, ${lng.toFixed(3)}°)`;
  const region =
    [addr.suburb || addr.neighbourhood, city, addr.state, addr.country].filter(Boolean).join(', ') ||
    `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`;

  return {
    location: {
      id: `coord-${lat.toFixed(4)}-${lng.toFixed(4)}`,
      name,
      country: addr.country || 'World',
      region,
      category: nom?.category || nom?.type || 'Location',
      zoomHint: 13,
      lat,
      lng,
      fullAddress: nom?.display_name || region,
      postalCode: addr.postcode,
      description:
        nearby[0]?.description ||
        nom?.display_name ||
        `Geographic coordinate at ${lat.toFixed(4)}°, ${lng.toFixed(4)}°.`,
      landmarks: nearby.slice(0, 5).map((n) => n.name),
      imageUrl: nearby[0]?.imageUrl,
      sourceUrl: nearby[0]?.sourceUrl,
    },
    nearby,
  };
}

export async function fallbackNearbyPlaces(
  lat: number,
  lng: number,
  radius = 8000
): Promise<NearbyPlace[]> {
  try {
    const safeRadius = Math.min(Math.max(radius, 500), 10000);
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=${safeRadius}&ggslimit=16&prop=coordinates|pageimages|extracts&piprop=thumbnail&pithumbsize=520&exintro=1&explaintext=1&exsentences=2&format=json&origin=*`;
    const data = await fetchJsonDirect<{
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
    }>(url);

    return Object.values(data?.query?.pages || {})
      .filter((p) => Array.isArray(p.coordinates) && p.coordinates.length > 0)
      .map((p) => {
        const c = p.coordinates![0];
        return {
          id: `wiki-${p.pageid}`,
          name: p.title,
          lat: c.lat,
          lng: c.lon,
          distanceMeters: 0,
          category: 'Local Landmark',
          description: (p.extract || '').trim() || `Documented Wikipedia landmark: ${p.title}`,
          imageUrl: p.thumbnail?.source,
          sourceUrl: `https://en.wikipedia.org/?curid=${p.pageid}`,
        };
      });
  } catch {
    return [];
  }
}

export async function fallbackWeather(lat: number, lng: number) {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m&timezone=auto`;
    const data = await fetchJsonDirect<{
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
    }>(url);
    const cur = data?.current;
    if (!cur) return null;
    const tz = data.timezone || 'UTC';
    let localTime = '';
    try {
      localTime = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
      }).format(new Date());
    } catch {
      localTime = 'UTC';
    }
    return {
      temperatureC: Number((cur.temperature_2m ?? 0).toFixed(1)),
      apparentC: Number((cur.apparent_temperature ?? cur.temperature_2m ?? 0).toFixed(1)),
      humidity: Math.round(cur.relative_humidity_2m ?? 0),
      windKmh: Math.round(cur.wind_speed_10m ?? 0),
      weatherCode: Number(cur.weather_code ?? 0),
      condition: 'Live Observation',
      elevationMeters: Number.isFinite(data.elevation) ? Math.round(data.elevation!) : null,
      timezone: tz,
      localTime,
      isDay: cur.is_day === 1,
    };
  } catch {
    return null;
  }
}

export async function fallbackPhotos(lat: number, lng: number) {
  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=6000&ggslimit=10&prop=pageimages&piprop=thumbnail|original&pithumbsize=640&format=json&origin=*`;
    const data = await fetchJsonDirect<{
      query?: {
        pages?: Record<
          string,
          {
            pageid: number;
            title: string;
            thumbnail?: { source?: string };
            original?: { source?: string };
          }
        >;
      };
    }>(wikiUrl);

    return Object.values(data?.query?.pages || {})
      .filter((p) => Boolean(p.thumbnail?.source))
      .map((p) => ({
        id: `wiki-img-${p.pageid}`,
        title: p.title,
        thumbUrl: p.thumbnail!.source!,
        fullUrl: p.original?.source || p.thumbnail!.source!,
        pageUrl: `https://en.wikipedia.org/?curid=${p.pageid}`,
        source: 'Wikipedia' as const,
      }));
  } catch {
    return [];
  }
}
