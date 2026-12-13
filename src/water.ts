import type { SupabaseClient } from "@supabase/supabase-js";

const RADIUS_M = 200;

export type WaterFeature = {
  name: string | null;
  type: string;
  distanceM: number;
};

export type WaterCheck = {
  nearWater: boolean;
  features: WaterFeature[];
  radiusM: number;
  recordIds: string[];
};

// Is this point within 200 m of the lagoon, sea, a river, canal, drain or wetland?
// Uses the Lagos water map stored in our own database (loaded by scripts/load-water.ts),
// so it's instant and doesn't depend on outside servers.
export async function getWaterNearby(
  db: SupabaseClient,
  lat: number,
  lng: number,
): Promise<WaterCheck> {
  const { data, error } = await db.rpc("nearby_water", {
    p_lat: lat,
    p_lng: lng,
    p_radius_m: RADIUS_M,
  });
  if (error) throw new Error(`Water lookup failed: ${error.message}`);

  const rows = (data ?? []) as {
    id: string;
    kind: string;
    name: string | null;
    distance_m: number;
  }[];

  // Same canal can be stored in several pieces: keep the closest of each name+kind
  const seen = new Set<string>();
  const features: WaterFeature[] = [];
  for (const r of rows) {
    const k = `${r.name}|${r.kind}`;
    if (seen.has(k)) continue;
    seen.add(k);
    features.push({
      name: r.name,
      type: r.kind,
      distanceM: Math.round(r.distance_m),
    });
  }

  return {
    nearWater: features.length > 0,
    features,
    radiusM: RADIUS_M,
    recordIds: rows.map((r) => r.id),
  };
}
