import { getBandLabel, type BandLabel } from "./honesty.js";
import type { PartScore } from "./score.js";

export type SurvivalSummary = {
  locationId: string;
  overall: number | null;
  bandLabel: BandLabel;
  confidence: "high" | "medium" | "low" | null;
  verdict: "strong" | "mixed" | "caution" | "insufficient_data";
  headline: string;
  summary: string;
  highlights: string[];
  watchouts: string[];
  attributions: string[];
  ruleVersion: string;
};

type LocationInfo = {
  id: string;
  address?: string | null;
  formatted_address?: string | null;
  lga?: string | null;
};

type ScoreInfo = {
  overall: number | null;
  bandLabel?: BandLabel;
  confidence: "high" | "medium" | "low" | null;
  note: string;
  ruleVersion: string;
  dimensions: PartScore[];
};

const LABELS: Record<PartScore["dimension"], string> = {
  commute_traffic: "Commute & traffic",
  electricity: "Electricity",
  flood_risk: "Flood risk",
  mobile_network: "Mobile network",
};

export function buildSurvivalSummary(
  loc: LocationInfo,
  score: ScoreInfo,
): SurvivalSummary {
  const place =
    loc.address || loc.formatted_address || loc.lga || "this Lagos location";
  const bandLabel = score.bandLabel ?? getBandLabel(score.overall);

  const highlights: string[] = [];
  const watchouts: string[] = [];
  const attributions = new Set<string>();

  for (const part of score.dimensions) {
    const label = LABELS[part.dimension];
    if (part.sourceName) attributions.add(part.sourceName);

    if (part.status !== "available" || part.score === null) {
      const stateNote = part.confidenceState ? ` (${part.confidenceState})` : "";
      watchouts.push(`${label}${stateNote}: ${part.explanation}`);
      continue;
    }

    if (part.score >= 75) {
      highlights.push(`${label} (${part.score}/100): ${part.explanation}`);
    } else if (part.score < 55) {
      watchouts.push(`${label} (${part.score}/100): ${part.explanation}`);
    } else {
      highlights.push(`${label} (${part.score}/100): ${part.explanation}`);
    }
  }

  let verdict: SurvivalSummary["verdict"] = "insufficient_data";
  let headline = `Not enough verified data yet for ${place}.`;

  if (score.overall !== null) {
    if (score.overall >= 75 && watchouts.length === 0) {
      verdict = "strong";
      headline = `${place} scores ${score.overall}/100 (${bandLabel}) with solid fundamentals across available checks.`;
    } else if (score.overall >= 55) {
      verdict = "mixed";
      headline = `${place} scores ${score.overall}/100 (${bandLabel}) with a mix of strengths and trade-offs.`;
    } else {
      verdict = "caution";
      headline = `${place} scores ${score.overall}/100 (${bandLabel}) — review key risks before committing.`;
    }
  }

  const partsText = score.dimensions
    .filter((d) => d.status === "available" && d.score !== null)
    .map((d) => `${LABELS[d.dimension]} ${d.score}/100`)
    .join(", ");

  const summary =
    score.overall === null
      ? `${headline} ${score.note}`
      : `${headline} Measured scores: ${partsText}. ${score.note}`;

  return {
    locationId: loc.id,
    overall: score.overall,
    bandLabel,
    confidence: score.confidence,
    verdict,
    headline,
    summary,
    highlights,
    watchouts,
    attributions: [...attributions],
    ruleVersion: score.ruleVersion,
  };
}
