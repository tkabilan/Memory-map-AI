import type { GeoLocation, JourneyStop, MemoryItem, SavedJourney } from '../types/memorymap';

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function totalRouteDistanceKm(points: Array<{ lat: number; lng: number }>): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineKm(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }
  return total;
}

export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportAtlasAsGeoJson(
  locations: GeoLocation[],
  memories: MemoryItem[],
  journeys: SavedJourney[]
): string {
  const features: Array<Record<string, unknown>> = [];

  for (const loc of locations) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [loc.lng, loc.lat] },
      properties: {
        kind: 'saved_location',
        name: loc.name,
        country: loc.country,
        category: loc.category,
        description: loc.description,
      },
    });
  }

  for (const mem of memories) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [mem.lng, mem.lat] },
      properties: {
        kind: 'memory',
        title: mem.title,
        date: mem.date,
        locationName: mem.locationName,
        country: mem.country,
        tags: mem.tags,
        people: mem.people,
        story: mem.story,
      },
    });
  }

  for (const j of journeys) {
    if (j.stops.length >= 2) {
      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: j.stops.map((s) => [s.lng, s.lat]),
        },
        properties: {
          kind: 'journey_route',
          title: j.title,
          destination: j.destinationName,
          startDate: j.startDate,
          days: j.durationDays,
        },
      });
    }
  }

  return JSON.stringify(
    {
      type: 'FeatureCollection',
      features,
    },
    null,
    2
  );
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function exportJourneyAsGpx(journey: SavedJourney): string {
  const waypoints = journey.stops
    .map(
      (s: JourneyStop, idx: number) =>
        `  <wpt lat="${s.lat}" lon="${s.lng}">\n    <name>${escapeXml(
          `Day ${s.day} #${idx + 1}: ${s.name}`
        )}</name>\n    <desc>${escapeXml(s.description)}</desc>\n  </wpt>`
    )
    .join('\n');

  const trackPts = journey.stops
    .map((s: JourneyStop) => `      <trkpt lat="${s.lat}" lon="${s.lng}"></trkpt>`)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="MemoryMap AI" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(journey.title)}</name>
    <desc>${escapeXml(journey.summary)}</desc>
  </metadata>
${waypoints}
  <trk>
    <name>${escapeXml(journey.title)}</name>
    <trkseg>
${trackPts}
    </trkseg>
  </trk>
</gpx>`;
}

// Exploration navigation shortcuts ONLY — never pre-saved into user's personal places or memories
export const WORLD_JUMP_DESTINATIONS: Array<{
  name: string;
  country: string;
  region: string;
  lat: number;
  lng: number;
  zoom: number;
}> = [
  { name: 'Kyoto', country: 'Japan', region: 'Kansai, Japan', lat: 35.0116, lng: 135.7681, zoom: 12 },
  { name: 'Paris', country: 'France', region: 'Île-de-France, France', lat: 48.8566, lng: 2.3522, zoom: 12 },
  { name: 'Cairo', country: 'Egypt', region: 'Cairo Governorate, Egypt', lat: 30.0444, lng: 31.2357, zoom: 12 },
  { name: 'Reykjavik', country: 'Iceland', region: 'Capital Region, Iceland', lat: 64.1466, lng: -21.9426, zoom: 12 },
  { name: 'Machu Picchu', country: 'Peru', region: 'Cusco Region, Peru', lat: -13.1631, lng: -72.545, zoom: 14 },
  { name: 'New York', country: 'United States', region: 'New York, United States', lat: 40.7128, lng: -74.006, zoom: 12 },
];
