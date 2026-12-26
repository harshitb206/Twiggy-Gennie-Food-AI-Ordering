import type { Restaurant } from './types.js';

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Rider speed 30 km/h → 2 min per km, minimum 5 min handoff/walk. Straight-line distance × 1.3 road factor. */
export const ROAD_FACTOR = 1.3;
export function travelMinutes(km: number) {
  return Math.max(5, Math.round(km * ROAD_FACTOR * 2));
}

export function cityCentroids(rs: Restaurant[]) {
  const acc = new Map<string, { lat: number; lng: number; n: number }>();
  for (const r of rs) {
    const a = acc.get(r.city.toLowerCase()) ?? { lat: 0, lng: 0, n: 0 };
    a.lat += r.lat; a.lng += r.lng; a.n++;
    acc.set(r.city.toLowerCase(), a);
  }
  return new Map([...acc].map(([c, a]) => [c, { lat: a.lat / a.n, lng: a.lng / a.n }]));
}

/** Deterministic pseudo-location for a free-text address inside a city (≈ ±4 km of the centre). */
export function addressToLatLng(address: string, centre: { lat: number; lng: number }) {
  let h = 2166136261;
  for (const ch of address.toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const u = (h & 0xffff) / 0xffff - 0.5, v = ((h >>> 16) & 0xffff) / 0xffff - 0.5;
  return { lat: centre.lat + u * 0.07, lng: centre.lng + v * 0.07 };
}
