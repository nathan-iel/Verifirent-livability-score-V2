import type { SupabaseClient } from "@supabase/supabase-js";
import type { FetchLike } from "./nepawatch.js";
import { hydrateOpenCelliD } from "./opencellid.js";

export type MobileRule = {
  radius_m: number;
  operator_points: Record<string, number>;
  density_max_points: number;
  density_full_at_towers: number;
  modern_tech_points: number;
};

export type MobileOptions = {
  fetchFn?: FetchLike;
  apiKey?: string | null;
};

export type NearbyTower = {
  id: string;
  operator: string;
  radio: string;
  distance_m: number;
  fetched_at: string;
};

type Confidence = "high" | "medium" | "low";

const MODERN_RADIOS = new Set(["LTE", "4G", "NR", "5G"]);

// Reads the active scoring rule for mobile_network from the database
async function getRule(
  db: SupabaseClient,
): Promise<{ version: string; config: MobileRule }> {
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
    .eq("dimension", "mobile_network")
    .single();
  if (rule.error)
    throw new Error(`Mobile network rule missing: ${rule.error.message}`);

  return {
    version: active.data.version,
    config: rule.data.config as MobileRule,
  };
}

export function scoreMobileNetwork(
  towers: Pick<NearbyTower, "operator" | "radio">[],
  rule: MobileRule,
) {
  const operators = new Set(towers.map((t) => t.operator));
  let operatorScore = 0;
  for (const [op, pts] of Object.entries(rule.operator_points)) {
    if (operators.has(op)) operatorScore += pts;
  }

  const densityRatio =
    rule.density_full_at_towers > 0
      ? Math.min(1, towers.length / rule.density_full_at_towers)
      : 0;
  const densityScore = Math.round(densityRatio * rule.density_max_points);

  const hasModernTech = towers.some((t) =>
    MODERN_RADIOS.has(t.radio.toUpperCase()),
  );
  const modernScore = hasModernTech ? rule.modern_tech_points : 0;

  return {
    score: Math.min(100, operatorScore + densityScore + modernScore),
    operators: [...operators],
    towerCount: towers.length,
    hasModernTech,
  };
}

// Main function: mobile network part-score for one exact point
export async function getMobileNetwork(
  db: SupabaseClient,
  lat: number,
  lng: number,
  opts?: MobileOptions,
) {
  const { version, config } = await getRule(db);

  const { data, error } = await db.rpc("nearby_mobile_towers", {
    p_lat: lat,
    p_lng: lng,
    p_radius_m: config.radius_m,
  });

  if (error) {
    // Graceful fallback if Phase 3 migration hasn't been applied yet
    if (/nearby_mobile_towers/i.test(error.message)) {
      return {
        dimension: "mobile_network" as const,
        status: "unavailable" as const,
        score: null,
        explanation: "Mobile network tower data isn't set up in the database yet.",
        ruleVersion: version,
      };
    }
    throw new Error(`Mobile tower lookup failed: ${error.message}`);
  }

  let towers = (data ?? []) as NearbyTower[];

  // Live OpenCelliD on-demand hydration when local cache has sparse towers
  if (towers.length < 3) {
    const sync = await hydrateOpenCelliD(db, lat, lng, opts);
    if (sync.hydrated && sync.count > 0) {
      const refreshed = await db.rpc("nearby_mobile_towers", {
        p_lat: lat,
        p_lng: lng,
        p_radius_m: config.radius_m,
      });
      if (!refreshed.error && Array.isArray(refreshed.data)) {
        towers = refreshed.data as NearbyTower[];
      }
    }
  }

  let effectiveRadius = config.radius_m;
  let usedWiderRadius = false;

  if (towers.length === 0 && config.radius_m < 2500) {
    const wider = await db.rpc("nearby_mobile_towers", {
      p_lat: lat,
      p_lng: lng,
      p_radius_m: 2500,
    });
    if (!wider.error && Array.isArray(wider.data) && wider.data.length > 0) {
      towers = wider.data as NearbyTower[];
      effectiveRadius = 2500;
      usedWiderRadius = true;
    }
  }

  if (towers.length === 0) {
    return {
      dimension: "mobile_network" as const,
      status: "unavailable" as const,
      score: null,
      explanation: `No mapped phone masts found within ${effectiveRadius} m yet.`,
      ruleVersion: version,
    };
  }

  const result = scoreMobileNetwork(towers, config);
  const confidence: Confidence = usedWiderRadius
    ? "low"
    : towers.length >= 5
      ? "high"
      : towers.length >= 2
        ? "medium"
        : "low";
  const latestFetched = towers
    .map((t) => t.fetched_at)
    .sort()
    .at(-1) ?? null;

  const techNote = result.hasModernTech
    ? "4G/5G coverage mapped"
    : "no 4G/5G masts mapped yet";
  const opList = result.operators.length
    ? result.operators.join(", ")
    : "unknown operators";

  return {
    dimension: "mobile_network" as const,
    status: "available" as const,
    score: result.score,
    explanation: usedWiderRadius
      ? `${result.towerCount} phone masts within ${effectiveRadius} m (wider radius) (${opList}; ${techNote}).`
      : `${result.towerCount} phone masts within ${effectiveRadius} m (${opList}; ${techNote}).`,
    inputs: {
      radius_m: effectiveRadius,
      tower_count: result.towerCount,
      operators: result.operators,
      has_4g_or_5g: result.hasModernTech,
    },
    ...(usedWiderRadius
      ? { resolutionTag: "2.5 km tower radius (wider)" }
      : {}),
    sourceName: "OpenCelliD",
    sourceIds: ["opencellid"],
    sourceRecordIds: towers.slice(0, 20).map((t) => t.id),
    lastUpdated: latestFetched,
    confidence,
    ruleVersion: version,
  };
}
