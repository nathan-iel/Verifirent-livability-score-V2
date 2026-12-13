import type { SupabaseClient } from "@supabase/supabase-js";
import type { FetchLike } from "./nepawatch.js";

const RADIUS_M = 200;
const TILE_STEP_DEG = 0.05;

const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

type LatLon = { lat: number; lon: number };

export type OverpassElement = {
  type: "way" | "relation";
  id: number;
  tags?: Record<string, string>;
  center?: LatLon;
  geometry?: LatLon[];
  members?: { type: string; ref: number }[];
};

export type ParsedWaterFeature = {
  osm_id: string;
  kind: string;
  name: string | null;
  lat: number;
  lng: number;
  source_id: "osm_water";
  fetched_at: string;
};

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

export function tileBoxForPoint(
  lat: number,
  lng: number,
  step = TILE_STEP_DEG,
): string {
  const s = Math.floor(lat / step) * step;
  const w = Math.floor(lng / step) * step;
  const n = s + step;
  const e = w + step;
  return `${s.toFixed(4)},${w.toFixed(4)},${n.toFixed(4)},${e.toFixed(4)}`;
}

function kindOf(tags: Record<string, string> = {}): string {
  if (tags.waterway) return tags.waterway;
  if (tags.natural === "coastline") return "coastline";
  if (tags.natural === "wetland") return "wetland";
  if (tags.natural === "water") return tags.water ?? "water";
  return "water";
}

function centroidOf(pts: LatLon[]): { lat: number; lng: number } | null {
  if (!pts.length) return null;
  let sumLat = 0;
  let sumLng = 0;
  let count = 0;
  for (const p of pts) {
    if (Number.isFinite(p.lat) && Number.isFinite(p.lon)) {
      sumLat += p.lat;
      sumLng += p.lon;
      count++;
    }
  }
  if (!count) return null;
  return {
    lat: Number((sumLat / count).toFixed(6)),
    lng: Number((sumLng / count).toFixed(6)),
  };
}

export function parseOverpassWaterElements(
  elements: OverpassElement[],
  nowIso = new Date().toISOString(),
): ParsedWaterFeature[] {
  const relations = elements.filter((el) => el.type === "relation" && el.tags);
  const owner = new Map<number, Record<string, string>>();
  for (const rel of elements.filter(
    (el) => el.type === "relation" && el.members,
  )) {
    const tags = relations.find((r) => r.id === rel.id)?.tags ?? {};
    for (const m of rel.members ?? []) {
      if (m.type === "way") owner.set(m.ref, tags);
    }
  }

  const rows = new Map<string, ParsedWaterFeature>();
  for (const el of elements) {
    let center: { lat: number; lng: number } | null = null;
    if (
      el.center &&
      Number.isFinite(el.center.lat) &&
      Number.isFinite(el.center.lon)
    ) {
      center = {
        lat: Number(el.center.lat.toFixed(6)),
        lng: Number(el.center.lon.toFixed(6)),
      };
    } else if (el.geometry && el.geometry.length >= 2) {
      center = centroidOf(el.geometry);
    }
    if (!center) continue;

    const tags =
      el.tags && Object.keys(el.tags).length
        ? el.tags
        : (owner.get(el.id) ?? {});
    const prefix = el.type === "relation" ? "rel" : "way";
    const osmId = `${prefix}/${el.id}`;
    rows.set(osmId, {
      osm_id: osmId,
      kind: kindOf(tags),
      name: tags.name?.trim() || null,
      lat: center.lat,
      lng: center.lng,
      source_id: "osm_water",
      fetched_at: nowIso,
    });
  }

  return [...rows.values()];
}

export async function hydrateOverpassWaterTile(
  db: SupabaseClient,
  box: string,
  opts?: { fetchFn?: FetchLike; timeoutMs?: number },
): Promise<{ hydrated: boolean; features: number }> {
  const fetchFn = opts?.fetchFn;
  if (!fetchFn && process.env.NODE_TEST_CONTEXT) {
    return { hydrated: false, features: 0 };
  }

  const featuresTable = db.from("water_features") as unknown as {
    upsert?: (
      rows: unknown,
      opts?: { onConflict?: string },
    ) => Promise<{ error?: { message: string } | null }>;
  };
  if (typeof featuresTable?.upsert !== "function") {
    return { hydrated: false, features: 0 };
  }

  const contact = (process.env.OSM_CONTACT_EMAIL ?? "").trim();
  const userAgent = contact
    ? `VerifiRent-API/1.0 (${contact})`
    : "VerifiRent-API/1.0";

  const timeoutMs = opts?.timeoutMs ?? 4500;
  const timeoutSec = Math.max(4, Math.floor(timeoutMs / 1000));
  const query = `[out:json][timeout:${timeoutSec}];(way["waterway"~"^(river|canal|drain|stream|ditch)$"](${box});way["natural"~"^(water|coastline|wetland)$"](${box});relation["natural"~"^(water|wetland)$"](${box}););out tags center;`;

  const doFetch = fetchFn ?? fetch;
  let elements: OverpassElement[] | null = null;

  for (const server of OVERPASS_SERVERS) {
    try {
      const res = await doFetch(server, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": userAgent,
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const text = await res.text();
        if (!text.trim().startsWith("{")) continue;
        const json = JSON.parse(text) as { elements?: OverpassElement[] };
        if (Array.isArray(json.elements)) {
          elements = json.elements;
          break;
        }
      }
    } catch {
      // Try next Overpass mirror
    }
  }

  if (!elements) {
    return { hydrated: false, features: 0 };
  }

  const nowIso = new Date().toISOString();
  const list = parseOverpassWaterElements(elements, nowIso);
  for (let i = 0; i < list.length; i += 200) {
    const chunk = list.slice(i, i + 200);
    const { error } = await db
      .from("water_features")
      .upsert(chunk, { onConflict: "osm_id" });
    if (error) {
      return { hydrated: false, features: 0 };
    }
  }

  await db
    .from("water_tiles_done")
    .upsert(
      { box, features: list.length, done_at: nowIso },
      { onConflict: "box" },
    );

  return { hydrated: true, features: list.length };
}

// Is this point within 200 m of the lagoon, sea, a river, canal, drain or wetland?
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
