import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatLivePowerSummary,
  getLivePowerStatus,
  type FetchLike,
} from "./nepawatch.js";

type BandRule = { bands: Record<string, number> };

export type ElectricityOptions = {
  lga?: string | null;
  address?: string | null;
  nepawatchFetch?: FetchLike;
  nepawatchApiKey?: string | null;
};

type NearbyBand = {
  id: string;
  name: string;
  feeder_name: string | null;
  disco: string;
  band: string;
  promised_hours: number | null;
  source_type: "official_list" | "bill_verified" | "inspector";
  source_url: string | null;
  effective_month: string | null;
  distance_m: number;
};

const PROMISED_HOURS: Record<string, number> = {
  A: 20,
  B: 16,
  C: 12,
  D: 8,
  E: 4,
};
const VERIFIED_RADIUS_M = 150; // a bill/inspector report this close counts for this address
const SEARCH_RADIUS_M = 2500; // furthest official-list street we will use (low confidence > 1000m)

type Confidence = "high" | "medium" | "low";

function lower(c: Confidence): Confidence {
  return c === "high" ? "medium" : "low";
}

// Reads the active scoring rule for electricity from the database
async function getRule(
  db: SupabaseClient,
): Promise<{ version: string; config: BandRule }> {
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
    .eq("dimension", "electricity")
    .single();
  if (rule.error)
    throw new Error(`Electricity rule missing: ${rule.error.message}`);

  return { version: active.data.version, config: rule.data.config as BandRule };
}

export type ElectricityResult = {
  dimension: "electricity";
  status: "available" | "unavailable";
  score: number | null;
  explanation: string;
  inputs?: Record<string, unknown>;
  sourceName?: string | null;
  sourceUrl?: string | null;
  sourceIds?: string[];
  sourceRecordIds?: string[];
  lastUpdated?: string | null;
  confidence?: Confidence;
  ruleVersion: string;
};

// Main function: electricity part-score for one exact point
export async function getElectricity(
  db: SupabaseClient,
  lat: number,
  lng: number,
  opts?: ElectricityOptions,
): Promise<ElectricityResult> {
  const { version, config } = await getRule(db);

  const { data, error } = await db.rpc("nearby_power_bands", {
    p_lat: lat,
    p_lng: lng,
    p_radius_m: SEARCH_RADIUS_M,
  });
  if (error) throw new Error(`Power band lookup failed: ${error.message}`);
  const nearby = (data ?? []) as NearbyBand[];

  const fetchLive = (nearestStreet?: string | null, feederName?: string | null) =>
    getLivePowerStatus(
      db,
      {
        lga: opts?.lga ?? null,
        address: opts?.address ?? null,
        nearestStreet: nearestStreet ?? null,
        feederName: feederName ?? null,
      },
      {
        ...(opts?.nepawatchFetch ? { fetchFn: opts.nepawatchFetch } : {}),
        ...(opts?.nepawatchApiKey !== undefined
          ? { apiKey: opts.nepawatchApiKey }
          : {}),
      },
    ).catch(() => null);

  // 1. A verified band (from a bill or an inspector) right here always wins
  const verified = nearby.find(
    (b) =>
      b.source_type !== "official_list" && b.distance_m <= VERIFIED_RADIUS_M,
  );
  if (verified) {
    const liveStatus = await fetchLive(verified.name, verified.feeder_name);
    const hours = verified.promised_hours ?? PROMISED_HOURS[verified.band];
    const how =
      verified.source_type === "bill_verified"
        ? "a resident's electricity bill"
        : "a VerifiRent inspector";
    const baseSource =
      verified.source_type === "bill_verified"
        ? "Verified resident report"
        : "VerifiRent inspection";
    return {
      dimension: "electricity",
      status: "available",
      score: config.bands[verified.band] ?? null,
      explanation:
        `Band ${verified.band}: promised ${hours}+ hours of supply a day. Confirmed from ${how} on this street.` +
        (liveStatus ? ` ${formatLivePowerSummary(liveStatus)}` : ""),
      inputs: {
        band: verified.band,
        distance_m: Math.round(verified.distance_m),
        basis: verified.source_type,
        ...(liveStatus ? { live_power_status: liveStatus } : {}),
      },
      sourceName: liveStatus ? `${baseSource} · NEPAWatch live` : baseSource,
      sourceIds: [
        verified.source_type === "bill_verified"
          ? "resident_reports"
          : "nerc_band_lists",
        ...(liveStatus ? ["nepawatch"] : []),
      ],
      sourceRecordIds: [verified.id],
      lastUpdated: verified.effective_month,
      confidence: "high" as Confidence,
      ruleVersion: version,
    };
  }

  // 2. Otherwise use the nearest street from the official list
  const official = nearby.filter((b) => b.source_type === "official_list");
  const nearest = official[0];
  if (!nearest) {
    const liveStatus = await fetchLive(null, null);
    return {
      dimension: "electricity",
      status: "unavailable",
      score: null,
      explanation: liveStatus
        ? `We don't have official NERC band mapping for this area yet. ${formatLivePowerSummary(liveStatus)}`
        : "We don't have power band information for this area yet.",
      ...(liveStatus ? { inputs: { live_power_status: liveStatus } } : {}),
      ruleVersion: version,
    };
  }

  const liveStatus = await fetchLive(nearest.name, nearest.feeder_name);

  let confidence: Confidence =
    nearest.distance_m <= 500
      ? "high"
      : nearest.distance_m <= 1000
        ? "medium"
        : "low";

  // If other listed streets almost as close have a different band, say so
  const close = official.filter(
    (b) => b.distance_m <= nearest.distance_m + 200,
  );
  const bandsNearby = [...new Set(close.map((b) => b.band))].sort();
  const mixed = bandsNearby.length > 1;
  if (mixed) confidence = lower(confidence);

  const hours = nearest.promised_hours ?? PROMISED_HOURS[nearest.band];
  const metres = Math.round(nearest.distance_m);
  const listDate = nearest.effective_month
    ? ` (list from ${nearest.effective_month})`
    : "";

  let explanation =
    `Band ${nearest.band}: promised ${hours}+ hours of supply a day. ` +
    `Based on ${nearest.name}, ${metres} m away, on ${nearest.disco}'s official feeder list${listDate}.`;
  if (mixed)
    explanation += ` Nearby streets are on different bands (${bandsNearby.join(", ")}), so this may vary by street.`;
  if (liveStatus) explanation += ` ${formatLivePowerSummary(liveStatus)}`;

  return {
    dimension: "electricity",
    status: "available",
    score: config.bands[nearest.band] ?? null,
    explanation,
    inputs: {
      band: nearest.band,
      nearest_street: nearest.name,
      feeder: nearest.feeder_name,
      distance_m: metres,
      bands_nearby: bandsNearby,
      ...(liveStatus ? { live_power_status: liveStatus } : {}),
    },
    sourceName: liveStatus
      ? "NERC feeder list · NEPAWatch live"
      : "NERC feeder list",
    sourceUrl: nearest.source_url,
    sourceIds: ["nerc_band_lists", ...(liveStatus ? ["nepawatch"] : [])],
    sourceRecordIds: close.map((b) => b.id),
    lastUpdated: nearest.effective_month,
    confidence,
    ruleVersion: version,
  };
}
