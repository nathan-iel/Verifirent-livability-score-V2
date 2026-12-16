export type ConfidenceState =
  | "Verified"
  | "Limited Data"
  | "Insufficient Data"
  | "Needs input";

export type BandLabel =
  | "Excellent"
  | "Good"
  | "Fair"
  | "Caution"
  | "Insufficient Data";

export type DimensionKey =
  | "commute_traffic"
  | "electricity"
  | "flood_risk"
  | "mobile_network";

export type HonestyPart = {
  dimension: DimensionKey;
  status: "available" | "unavailable";
  score: number | null;
  explanation: string;
  inputs?: Record<string, unknown>;
  sourceName?: string | null;
  sourceUrl?: string | null;
  ruleVersion?: string | null;
  sourceIds?: string[];
  sourceRecordIds?: string[];
  lastUpdated?: string | null;
  confidence?: "high" | "medium" | "low" | null;
  confidenceState?: ConfidenceState;
  resolutionTag?: string;
};

export function getBandLabel(overall: number | null): BandLabel {
  if (overall === null || typeof overall !== "number") {
    return "Insufficient Data";
  }
  if (overall >= 80) return "Excellent";
  if (overall >= 65) return "Good";
  if (overall >= 50) return "Fair";
  return "Caution";
}

function inferResolutionTag(part: HonestyPart): string {
  if (part.resolutionTag && part.resolutionTag.trim()) {
    return part.resolutionTag.trim();
  }
  const inputs = part.inputs ?? {};
  switch (part.dimension) {
    case "commute_traffic": {
      if (inputs.needsInput) return "Destination & period required";
      if (inputs.destination) return "Point-to-destination route";
      return "H3 Cell (~0.7 km²)";
    }
    case "electricity": {
      const basis = inputs.basis;
      if (basis === "bill_verified" || basis === "inspector") {
        return "Street-level (<150 m)";
      }
      const dist = typeof inputs.distance_m === "number" ? inputs.distance_m : null;
      if (dist !== null) {
        if (dist <= 150) return "Street-level (<=150 m)";
        if (dist <= 500) return "Feeder street (<=500 m)";
        if (dist <= 1200) return "Feeder radius (<=1.2 km)";
        return "Corridor radius (>1.2 km)";
      }
      return "2.5 km search radius";
    }
    case "flood_risk":
      return "Point + 200 m–1 km radius";
    case "mobile_network":
      return "1 km tower radius";
  }
}

export function enforceHonesty<T extends HonestyPart>(
  part: T,
): T & { confidenceState: ConfidenceState; resolutionTag: string } {
  const inputs = part.inputs ?? {};
  const hasNamedSource =
    typeof part.sourceName === "string" && part.sourceName.trim().length > 0;
  const resolutionTag = inferResolutionTag(part);

  if (inputs.needsInput === true) {
    return {
      ...part,
      status: "unavailable",
      score: null,
      confidence: null,
      sourceName: null,
      confidenceState: "Needs input",
      resolutionTag,
    };
  }

  // Hard honesty rule: nothing receives a score without a named source
  if (part.status === "available" && typeof part.score === "number" && !hasNamedSource) {
    return {
      ...part,
      status: "unavailable",
      score: null,
      confidence: null,
      sourceName: null,
      confidenceState: "Insufficient Data",
      resolutionTag,
      explanation: `${part.explanation ? `${part.explanation} ` : ""}Unscored: no named data source was provided.`,
    };
  }

  if (part.status !== "available" || typeof part.score !== "number") {
    return {
      ...part,
      status: "unavailable",
      score: null,
      confidence: null,
      confidenceState: "Insufficient Data",
      resolutionTag,
    };
  }

  const confidenceState: ConfidenceState =
    part.confidence === "high" ? "Verified" : "Limited Data";

  return {
    ...part,
    confidenceState,
    resolutionTag,
  };
}
