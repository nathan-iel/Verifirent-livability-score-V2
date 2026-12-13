import type { SupabaseClient } from "@supabase/supabase-js";
import { NEIGHBOURHOODS } from "./lagos-seed.js";
import type { FetchLike } from "./nepawatch.js";
import { hydrateOpenCelliD } from "./opencellid.js";
import { hydrateOverpassWaterTile, tileBoxForPoint } from "./water.js";

export type CorridorTarget = {
  id: string;
  name: string;
  lga: string;
  lat: number;
  lng: number;
  waterTile: string;
};

export type SyncCorridorsResult = {
  targets: number;
  cellTilesHydrated: number;
  mobileTowersInserted: number;
  waterTilesHydrated: number;
  waterFeaturesInserted: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function buildCorridorTargets(): CorridorTarget[] {
  const seen = new Set<string>();
  const targets: CorridorTarget[] = [];

  for (const n of NEIGHBOURHOODS) {
    const [s, w, north, e] = n.bounds;
    const lat = Number(((s + north) / 2).toFixed(4));
    const lng = Number(((w + e) / 2).toFixed(4));
    const waterTile = tileBoxForPoint(lat, lng);
    if (seen.has(waterTile)) continue;
    seen.add(waterTile);
    targets.push({
      id: n.id,
      name: n.name,
      lga: n.lga,
      lat,
      lng,
      waterTile,
    });
  }

  return targets;
}

export async function syncLagosCorridors(
  db: SupabaseClient,
  opts?: {
    delayMs?: number;
    limit?: number;
    opencellidFetch?: FetchLike;
    overpassFetch?: FetchLike;
    opencellidApiKey?: string | null;
  },
): Promise<SyncCorridorsResult> {
  const allTargets = buildCorridorTargets();
  const targets =
    typeof opts?.limit === "number"
      ? allTargets.slice(0, Math.max(0, opts.limit))
      : allTargets;
  const delayMs = opts?.delayMs ?? 1200;

  let doneBoxes = new Set<string>();
  try {
    const { data } = await db.from("water_tiles_done").select("box");
    doneBoxes = new Set((data ?? []).map((r) => String(r.box)));
  } catch {
    // Proceed without pre-existing tile set
  }

  let cellTilesHydrated = 0;
  let mobileTowersInserted = 0;
  let waterTilesHydrated = 0;
  let waterFeaturesInserted = 0;

  for (const target of targets) {
    const cellRes = await hydrateOpenCelliD(db, target.lat, target.lng, {
      ...(opts?.opencellidFetch ? { fetchFn: opts.opencellidFetch } : {}),
      ...(opts?.opencellidApiKey !== undefined
        ? { apiKey: opts.opencellidApiKey }
        : {}),
    });
    if (cellRes.hydrated) {
      cellTilesHydrated++;
      mobileTowersInserted += cellRes.count;
    }

    if (!doneBoxes.has(target.waterTile)) {
      const waterRes = await hydrateOverpassWaterTile(db, target.waterTile, {
        ...(opts?.overpassFetch ? { fetchFn: opts.overpassFetch } : {}),
        timeoutMs: 12000,
      });
      if (waterRes.hydrated) {
        doneBoxes.add(target.waterTile);
        waterTilesHydrated++;
        waterFeaturesInserted += waterRes.features;
      }
    }

    if (delayMs > 0) {
      await sleep(delayMs);
    }
  }

  return {
    targets: targets.length,
    cellTilesHydrated,
    mobileTowersInserted,
    waterTilesHydrated,
    waterFeaturesInserted,
  };
}
