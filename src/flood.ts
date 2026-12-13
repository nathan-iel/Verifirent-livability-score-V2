import type { SupabaseClient } from "@supabase/supabase-js";
import { getElevation } from "./elevation.js";
import type { FetchLike } from "./nepawatch.js";
import {
  getWaterNearby,
  hydrateOverpassWaterTile,
  tileBoxForPoint,
} from "./water.js";

type FloodRule = {
  start: number;
  penalties: {
    flood_prone_area: number;
    low_elevation: number;
    near_water: number;
  };
  low_elevation_m: number;
  near_water_m: number;
};

type Confidence = "high" | "medium" | "low";

// Reads the active scoring rule for flood risk from the database
async function getRule(
  db: SupabaseClient,
): Promise<{ version: string; config: FloodRule }> {
  const active = await db
    .from("scoring_rule_versions")
    .select("version")
    .eq("active", true)
    .single();
  if (active.error)
    throw new Error(`No active scoring rules: ${active.error.message}`);

  const rule = await db
    .from("scoring_rules")
    .select("config")
    .eq("version", active.data.version)
    .eq("dimension", "flood_risk")
    .single();
  if (rule.error) throw new Error(`Flood rule missing: ${rule.error.message}`);

  return {
    version: active.data.version,
    config: rule.data.config as FloodRule,
  };
}

type Box = [number, number, number, number];
const WATER_TILES_TTL_MS = 60_000;
const waterTileCache = new WeakMap<
  SupabaseClient,
  { expiresAt: number; boxes: Box[] }
>();

// Has the water map been downloaded for the square this point is in?
async function waterMapCovers(
  db: SupabaseClient,
  lat: number,
  lng: number,
): Promise<boolean> {
  const cached = waterTileCache.get(db);
  let boxes: Box[];
  if (cached && Date.now() < cached.expiresAt) {
    boxes = cached.boxes;
  } else {
    const { data, error } = await db.from("water_tiles_done").select("box");
    if (error) return false;
    boxes = (data ?? []).map(
      (r) => (r.box as string).split(",").map(Number) as Box,
    );
    waterTileCache.set(db, {
      expiresAt: Date.now() + WATER_TILES_TTL_MS,
      boxes,
    });
  }
  return boxes.some(
    ([s, w, n, e]) => lat >= s && lat <= n && lng >= w && lng <= e,
  );
}

// Main function: flood part-score for one exact point (higher = safer)
export async function getFlood(
  db: SupabaseClient,
  lat: number,
  lng: number,
  lga: string | null,
  opts?: { waterFetch?: FetchLike },
) {
  const { version, config } = await getRule(db);
  const p = config.penalties;

  let score = config.start;
  let missing = 0; // clues we couldn't check
  const reasons: string[] = [];
  const notes: string[] = [];
  const sourceIds = new Set<string>();
  const recordIds: string[] = [];
  const inputs: Record<string, unknown> = {};

  // 1. Named in an official flood warning?
  const { data: areas, error } = await db.rpc("nearby_flood_areas", {
    p_lat: lat,
    p_lng: lng,
  });
  if (error) throw new Error(`Flood warning lookup failed: ${error.message}`);
  const near = (areas ?? []) as {
    id: string;
    name: string;
    warning: string;
    distance_m: number;
  }[];

  if (near.length) {
    score -= p.flood_prone_area;
    const first = near[0]!;
    reasons.push(
      `Inside an area named in an official flood warning: ${first.name} (${first.warning}).`,
    );
    recordIds.push(...near.map((a) => a.id));
    inputs.flood_warning_areas = near.map((a) => ({
      name: a.name,
      warning: a.warning,
      distance_m: Math.round(a.distance_m),
    }));
  } else {
    reasons.push("Not in an area named in recent official flood warnings.");
    inputs.flood_warning_areas = [];
  }
  sourceIds.add("flood_prone_areas");

  // LGA-wide warnings: mentioned, not penalised
  if (lga) {
    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    const target = norm(lga);
    const { data: lgaWarnings } = await db
      .from("flood_prone_areas")
      .select("lga, warning")
      .eq("scope", "lga");
    const matched = (lgaWarnings ?? []).filter(
      (w) => typeof w.lga === "string" && norm(w.lga) === target,
    );
    if (matched.length) {
      const which = [
        ...new Set(matched.map((w) => w.warning as string)),
      ].join(" and ");
      notes.push(`${lga} LGA as a whole was mentioned in ${which}.`);
    }
  }

  // 2. How low is the ground?
  try {
    const e = await getElevation(db, lat, lng);
    if (e) {
      inputs.elevation_m = e.metres;
      recordIds.push(e.recordId);
      sourceIds.add("flood_elevation");
      if (e.metres <= config.low_elevation_m) {
        score -= p.low_elevation;
        reasons.push(`Low-lying ground (about ${e.metres} m above sea level).`);
      } else {
        reasons.push(`Ground about ${e.metres} m above sea level.`);
      }
    } else {
      missing++;
      notes.push("Ground height isn't available for this spot.");
    }
  } catch {
    missing++;
    notes.push("Ground height couldn't be checked right now.");
  }

  // 3. Water nearby? Auto-hydrate live 0.05-deg Overpass tile if not yet cached
  let covered = await waterMapCovers(db, lat, lng);
  if (!covered) {
    const hydrated = await hydrateOverpassWaterTile(
      db,
      tileBoxForPoint(lat, lng),
      opts?.waterFetch ? { fetchFn: opts.waterFetch } : undefined,
    );
    if (hydrated.hydrated) {
      waterTileCache.delete(db);
      covered = true;
    }
  }

  if (covered) {
    const w = await getWaterNearby(db, lat, lng);
    sourceIds.add("osm_water");
    inputs.water_nearby = w.features;
    if (w.nearWater) {
      score -= p.near_water;
      const f = w.features[0]!;
      reasons.push(`${f.name ?? `A ${f.type}`} is ${f.distanceM} m away.`);
      recordIds.push(...w.recordIds);
    } else {
      reasons.push(`No mapped water within ${config.near_water_m} m.`);
    }
  } else {
    // Check baseline seeded water points if live Overpass was busy
    const fallbackWater = await getWaterNearby(db, lat, lng).catch(() => null);
    if (fallbackWater && fallbackWater.nearWater) {
      sourceIds.add("osm_water");
      inputs.water_nearby = fallbackWater.features;
      score -= p.near_water;
      const f = fallbackWater.features[0]!;
      reasons.push(`${f.name ?? `A ${f.type}`} is ${f.distanceM} m away.`);
      recordIds.push(...fallbackWater.recordIds);
    } else {
      missing++;
      notes.push("The water map for this area is still being loaded.");
    }
  }

  const confidence: Confidence =
    missing === 0 ? "high" : missing === 1 ? "medium" : "low";

  return {
    dimension: "flood_risk",
    status: "available",
    score: Math.max(0, score),
    explanation: [...reasons, ...notes].join(" "),
    inputs,
    sourceName: "Official flood warnings, NASA elevation, OpenStreetMap",
    sourceIds: [...sourceIds],
    sourceRecordIds: recordIds,
    lastUpdated: new Date().toISOString().slice(0, 10),
    confidence,
    ruleVersion: version,
  };
}
