import type { SupabaseClient } from "@supabase/supabase-js";
import { getCommute } from "./commute.js";
import { getElectricity } from "./electricity.js";
import { getFlood } from "./flood.js";
import { getMobileNetwork } from "./mobile.js";

type Confidence = "high" | "medium" | "low";
const DIMENSIONS = [
  "commute_traffic",
  "electricity",
  "flood_risk",
  "mobile_network",
] as const;
type Dimension = (typeof DIMENSIONS)[number];

// The shape every part-score shares
export type PartScore = {
  dimension: Dimension;
  status: "available" | "unavailable";
  score: number | null;
  explanation: string;
  inputs?: Record<string, unknown>;
  sourceName?: string;
  sourceUrl?: string | null;
  ruleVersion?: string | null;
  sourceIds?: string[];
  sourceRecordIds?: string[];
  lastUpdated?: string | null;
  confidence?: Confidence | null;
};

type Location = {
  id: string;
  cell: string;
  lat: number;
  lng: number;
  lga: string | null;
};

const KEEP_SAVED_DAYS = 7; // reuse a saved score for a week, then work it out again
const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const isUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

// "2025-07" or "July 2025" or "2026-11-28" → a date the database accepts (or null)
function toDate(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const v = /^\d{4}-\d{2}$/.test(value) ? `${value}-01` : value;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Every part goes out in exactly this shape, whether fresh or saved
const FIELDS = [
  "dimension",
  "status",
  "score",
  "explanation",
  "inputs",
  "sourceName",
  "sourceUrl",
  "sourceIds",
  "sourceRecordIds",
  "lastUpdated",
  "confidence",
  "ruleVersion",
] as const;
export function shape(p: Record<string, unknown>): PartScore {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS) out[f] = p[f] ?? null;
  out.inputs = p.inputs ?? {};
  out.sourceIds = p.sourceIds ?? [];
  out.sourceRecordIds = p.sourceRecordIds ?? [];
  return out as PartScore;
}

const unavailable = (dimension: Dimension, explanation: string): PartScore => ({
  dimension,
  status: "unavailable",
  score: null,
  explanation,
  confidence: null,
});

// Active scoring rules: version, weights and the minimum number of parts needed
async function getRules(db: SupabaseClient) {
  const v = await db
    .from("scoring_rule_versions")
    .select("version, min_dimensions")
    .eq("active", true)
    .single();
  if (v.error) throw new Error(`No active scoring rules: ${v.error.message}`);
  const w = await db
    .from("scoring_rules")
    .select("dimension, weight")
    .eq("version", v.data.version);
  if (w.error) throw new Error(`Scoring weights missing: ${w.error.message}`);
  const weights = Object.fromEntries(
    w.data.map((r) => [r.dimension, Number(r.weight)]),
  ) as Record<Dimension, number>;
  return {
    version: v.data.version as string,
    minDimensions: v.data.min_dimensions as number,
    weights,
  };
}

// Work out all 4 parts. If one part fails, the others still count.
async function computeParts(
  db: SupabaseClient,
  loc: Location,
): Promise<PartScore[]> {
  const jobs: Record<Dimension, () => Promise<unknown>> = {
    commute_traffic: () => getCommute(db, loc.cell),
    electricity: () => getElectricity(db, loc.lat, loc.lng),
    flood_risk: () => getFlood(db, loc.lat, loc.lng, loc.lga),
    mobile_network: () => getMobileNetwork(db, loc.lat, loc.lng),
  };

  const names = Object.keys(jobs) as Dimension[];
  const results = await Promise.allSettled(names.map((n) => jobs[n]()));

  const parts = results.map((r, i): PartScore => {
    const dimension = names[i]!;
    if (r.status === "rejected") {
      console.error(`${dimension} failed:`, r.reason);
      return unavailable(dimension, "This data couldn't be checked right now.");
    }
    return shape(r.value as Record<string, unknown>);
  });

  return parts.map((p) => shape(p));
}

// Combine the parts into one score out of 100
export function combine(
  parts: PartScore[],
  weights: Record<Dimension, number>,
  minDimensions: number,
) {
  const ok = parts.filter(
    (p) => p.status === "available" && typeof p.score === "number",
  );
  const missing = parts.filter((p) => !ok.includes(p));

  let overall: number | null = null;
  if (ok.length >= minDimensions) {
    const totalWeight = ok.reduce((sum, p) => sum + weights[p.dimension], 0);
    overall = Math.round(
      ok.reduce(
        (sum, p) => sum + weights[p.dimension] * (p.score as number),
        0,
      ) / totalWeight,
    );
  }

  // Overall confidence = the weakest part, and lower still if parts are missing
  let confidence: Confidence | null = null;
  if (overall !== null) {
    let rank = Math.min(...ok.map((p) => RANK[p.confidence ?? "low"]));
    if (missing.length === 1) rank = Math.min(rank, RANK.medium);
    if (missing.length >= 2) rank = RANK.low;
    confidence = (Object.keys(RANK) as Confidence[]).find(
      (k) => RANK[k] === rank,
    )!;
  }

  const label = (d: Dimension) =>
    d.replace("_traffic", "").replace("_risk", "").replace("_", " ");
  let note: string;
  if (overall === null) {
    note = `Not enough information for an overall score yet (need at least ${minDimensions} of 4 parts).`;
  } else if (missing.length) {
    note = `Based on ${ok.length} of 4 parts. Not included: ${missing.map((p) => label(p.dimension)).join(", ")}.`;
  } else {
    note = "Based on all 4 parts.";
  }

  return {
    overall,
    confidence,
    partial: missing.length > 0,
    availableCount: ok.length,
    note,
  };
}

// Save the score and its parts so it can be shown again and explained later
async function save(
  db: SupabaseClient,
  loc: Location,
  version: string,
  result: ReturnType<typeof combine>,
  parts: PartScore[],
) {
  const head = await db
    .from("livability_scores")
    .insert({
      location_id: loc.id,
      cell: loc.cell,
      overall: result.overall,
      partial: result.partial,
      available_count: result.availableCount,
      confidence: result.confidence,
      rule_version: version,
    })
    .select("id, computed_at")
    .single();
  if (head.error) throw new Error(`Saving score failed: ${head.error.message}`);

  const rows = parts.map((p) => ({
    livability_score_id: head.data.id,
    dimension: p.dimension,
    status: p.status,
    score: p.status === "available" ? p.score : null,
    explanation: p.explanation,
    inputs: p.inputs ?? {},
    source_name: p.sourceName ?? null,
    source_ids: p.sourceIds ?? [],
    source_record_ids: (p.sourceRecordIds ?? []).filter(isUuid),
    last_updated: toDate(p.lastUpdated),
    confidence: p.confidence ?? null,
    part: p, // the exact part as it was shown, so a saved score looks identical
  }));
  const saved = await db.from("dimension_scores").insert(rows);
  if (saved.error)
    throw new Error(`Saving parts failed: ${saved.error.message}`);

  return {
    id: head.data.id as string,
    computedAt: head.data.computed_at as string,
  };
}

// The most recent saved score for a location, if it's recent and uses today's rules
async function latestSaved(
  db: SupabaseClient,
  locationId: string,
  version: string,
) {
  const since = new Date(
    Date.now() - KEEP_SAVED_DAYS * 86_400_000,
  ).toISOString();
  const { data } = await db
    .from("livability_scores")
    .select(
      "id, overall, partial, available_count, confidence, rule_version, computed_at, dimension_scores(*)",
    )
    .eq("location_id", locationId)
    .eq("rule_version", version)
    .gt("computed_at", since)
    .order("computed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

// Main function: the Livability Score for one saved location
export async function getLivability(
  db: SupabaseClient,
  loc: Location,
  refresh = false,
) {
  const { version, minDimensions, weights } = await getRules(db);

  if (!refresh) {
    const s = await latestSaved(db, loc.id, version);
    if (s) {
      const parts = (s.dimension_scores as Record<string, unknown>[])
        .sort(
          (a, b) =>
            DIMENSIONS.indexOf(a.dimension as Dimension) -
            DIMENSIONS.indexOf(b.dimension as Dimension),
        )
        .map((d) =>
          shape(
            (d.part as Record<string, unknown> | null) ?? {
              // older saved rows (before the "part" column existed)
              dimension: d.dimension,
              status: d.status,
              score: d.score,
              explanation: d.explanation,
              inputs: d.inputs,
              sourceName: d.source_name,
              sourceIds: d.source_ids,
              sourceRecordIds: d.source_record_ids,
              lastUpdated: d.last_updated,
              confidence: d.confidence,
            },
          ),
        );
      return {
        locationId: loc.id,
        scoreId: s.id,
        overall: s.overall,
        confidence: s.confidence,
        partial: s.partial,
        availableCount: s.available_count,
        note: combine(parts, weights, minDimensions).note,
        weights,
        ruleVersion: s.rule_version,
        computedAt: s.computed_at,
        fromSaved: true,
        dimensions: parts,
      };
    }
  }

  const parts = await computeParts(db, loc);
  const result = combine(parts, weights, minDimensions);
  const saved = await save(db, loc, version, result, parts);

  return {
    locationId: loc.id,
    scoreId: saved.id,
    overall: result.overall,
    confidence: result.confidence,
    partial: result.partial,
    availableCount: result.availableCount,
    note: result.note,
    weights,
    ruleVersion: version,
    computedAt: saved.computedAt,
    fromSaved: false,
    dimensions: parts,
  };
}
