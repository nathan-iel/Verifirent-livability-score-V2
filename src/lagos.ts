import { latLngToCell } from "h3-js";

// A rough box around Lagos State. A first quick check only.
export const LAGOS_BOUNDS = {
  south: 6.35,
  north: 6.72,
  west: 2.68,
  east: 4.38,
};

export function isInLagosBox(lat: number, lng: number): boolean {
  const b = LAGOS_BOUNDS;
  return lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east;
}

// The box also touches some Ogun towns (e.g. Ota), so we check the state name too.
export function isLagosState(state: string | null): boolean {
  return !!state && /\blagos\b/i.test(state);
}

// Groups nearby addresses into one ~0.7 km² cell, so they share one score.
export function toCell(lat: number, lng: number): string {
  return latLngToCell(lat, lng, 8);
}
