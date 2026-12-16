import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { BandLabel, ConfidenceState } from "./honesty.js";
import type { NeighborhoodLore } from "./lagos-lore.js";
import type { PartScore } from "./score.js";
import type { SurvivalSummary } from "./summary.js";

export type NarrationResult = {
  text: string;
  provider: "gemini" | "template";
  validated: boolean;
  fallbackReason?: string;
  rejectedNumbers?: string[];
};

export type NarrationComputedPayload = {
  overallScore: number | null;
  scoreScaleMax: number;
  bandLabel: BandLabel;
  availableCount: number;
  totalDimensions: number;
  dimensions: Array<{
    dimension: string;
    score: number | null;
    confidenceState: ConfidenceState;
    resolutionTag: string;
    sourceName: string | null;
    numericMetrics: Record<string, number>;
  }>;
  watchoutsCount: number;
};

const NUMBER_TOKEN_RE = /\b\d+(?:\.\d+)?\b/g;

export function extractNumberTokens(text: string): string[] {
  return text.match(NUMBER_TOKEN_RE) ?? [];
}

function collectNumericMetrics(
  obj: Record<string, unknown>,
  prefix = "",
  out: Record<string, number> = {},
): Record<string, number> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}_${k}` : k;
    if (typeof v === "number" && Number.isFinite(v)) {
      out[key] = v;
    } else if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (typeof item === "number" && Number.isFinite(item)) {
          out[`${key}_${idx}`] = item;
        } else if (item && typeof item === "object") {
          collectNumericMetrics(
            item as Record<string, unknown>,
            `${key}_${idx}`,
            out,
          );
        }
      });
    } else if (v && typeof v === "object") {
      collectNumericMetrics(v as Record<string, unknown>, key, out);
    }
  }
  return out;
}

export function buildNarrationPayload(
  score: {
    overall: number | null;
    bandLabel: BandLabel;
    availableCount: number;
    dimensions: PartScore[];
  },
  summary: SurvivalSummary,
): NarrationComputedPayload {
  return {
    overallScore: score.overall,
    scoreScaleMax: 100,
    bandLabel: score.bandLabel,
    availableCount: score.availableCount,
    totalDimensions: 4,
    dimensions: score.dimensions.map((d) => ({
      dimension: d.dimension,
      score: d.score,
      confidenceState: d.confidenceState ?? "Insufficient Data",
      resolutionTag: d.resolutionTag ?? "Unknown",
      sourceName: d.sourceName ?? null,
      numericMetrics: collectNumericMetrics(d.inputs ?? {}),
    })),
    watchoutsCount: summary.watchouts.length,
  };
}

export function buildAllowedNumberSet(
  payload: NarrationComputedPayload,
): Set<number> {
  const serialized = JSON.stringify(payload);
  const tokens = extractNumberTokens(serialized);
  const allowed = new Set<number>();
  for (const t of tokens) {
    const n = Number(t);
    if (Number.isFinite(n)) allowed.add(n);
  }
  return allowed;
}

export function validateNarrationNumbers(
  text: string,
  allowedNumbers: Set<number>,
): { valid: boolean; rejectedNumbers: string[] } {
  const tokens = extractNumberTokens(text);
  const rejectedNumbers: string[] = [];
  for (const t of tokens) {
    const n = Number(t);
    if (!Number.isFinite(n) || !allowedNumbers.has(n)) {
      if (!rejectedNumbers.includes(t)) rejectedNumbers.push(t);
    }
  }
  return {
    valid: rejectedNumbers.length === 0,
    rejectedNumbers,
  };
}

export type NarrationGenerator = (
  payload: NarrationComputedPayload,
) => Promise<string | null>;

const haltedKeys = new Map<string, string>();

function getGeminiApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY;
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^["']|["']$/g, "");
  if (
    !cleaned ||
    cleaned.length < 10 ||
    /^(your[_-]|my[_-]|placeholder|changeme|test|undefined|null)/i.test(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

function classifyGeminiError(err: unknown): {
  reason: string;
  haltKey: boolean;
} {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes("API_KEY_INVALID") ||
    msg.includes("API key not valid") ||
    msg.includes("PERMISSION_DENIED")
  ) {
    return {
      reason: "Invalid GEMINI_API_KEY — check Settings > Secrets",
      haltKey: true,
    };
  }
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) {
    return {
      reason: "Gemini quota exceeded — using template summary",
      haltKey: false,
    };
  }
  return {
    reason: "Gemini unavailable — using template summary",
    haltKey: false,
  };
}

async function withAbortTimeout<T>(
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Gemini request timed out after ${ms}ms`));
        }, ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function defaultGeminiGenerator(
  payload: NarrationComputedPayload,
): Promise<string | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 4500,
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const response = await withAbortTimeout(4500, (signal) =>
    ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: JSON.stringify(payload),
      config: {
        systemInstruction:
          "You summarize Lagos rental livability reports in 2 to 3 concise plain-English sentences for a prospective renter. " +
          "Use ONLY the exact numbers present in the provided JSON input. Never invent, estimate, round, or introduce any new number, hour, minute, distance, or percentage. " +
          "Mention the overall score (if non-null), band label, strongest/weakest dimensions, and any data confidence caveats.",
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        abortSignal: signal,
      },
    }),
  );

  return response.text?.trim() || null;
}

export async function narrateReport(
  score: {
    overall: number | null;
    bandLabel: BandLabel;
    availableCount: number;
    dimensions: PartScore[];
  },
  templateSummary: SurvivalSummary,
  generator: NarrationGenerator = defaultGeminiGenerator,
): Promise<NarrationResult> {
  const payload = buildNarrationPayload(score, templateSummary);
  const allowedNumbers = buildAllowedNumberSet(payload);

  const apiKey = generator === defaultGeminiGenerator ? getGeminiApiKey() : null;
  if (generator === defaultGeminiGenerator) {
    if (!apiKey) {
      return {
        text: templateSummary.summary,
        provider: "template",
        validated: true,
        fallbackReason: "GEMINI_API_KEY not configured",
      };
    }
    const cachedHalt = haltedKeys.get(apiKey);
    if (cachedHalt) {
      return {
        text: templateSummary.summary,
        provider: "template",
        validated: true,
        fallbackReason: cachedHalt,
      };
    }
  }

  let candidate: string | null = null;
  try {
    candidate = await generator(payload);
  } catch (err) {
    const classified = classifyGeminiError(err);
    if (classified.haltKey && apiKey) {
      haltedKeys.set(apiKey, classified.reason);
    }
    return {
      text: templateSummary.summary,
      provider: "template",
      validated: true,
      fallbackReason: classified.reason,
    };
  }

  if (!candidate || !candidate.trim()) {
    return {
      text: templateSummary.summary,
      provider: "template",
      validated: true,
      fallbackReason: "Empty narration output",
    };
  }

  const check = validateNarrationNumbers(candidate, allowedNumbers);
  if (!check.valid) {
    return {
      text: templateSummary.summary,
      provider: "template",
      validated: false,
      fallbackReason: "Validator rejected ungrounded number(s)",
      rejectedNumbers: check.rejectedNumbers,
    };
  }

  return {
    text: candidate.trim(),
    provider: "gemini",
    validated: true,
  };
}

export type EnrichedNeighborhoodLore = NeighborhoodLore & {
  narrative: string;
  provider: "gemini" | "curated";
};

const loreCache = new Map<string, { narrative: string; provider: "gemini" | "curated" }>();

export type LoreEnricher = (
  lore: NeighborhoodLore,
  addressLabel?: string | null,
) => Promise<string | null>;

async function defaultLoreEnricher(
  lore: NeighborhoodLore,
  addressLabel?: string | null,
): Promise<string | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey || haltedKeys.has(apiKey)) return null;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 4500,
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const interaction = await withAbortTimeout(4500, (signal) =>
    ai.interactions.create(
      {
        model: "gemini-4-hydrogen",
        input: JSON.stringify({
          area: lore.area,
          era: lore.era,
          title: lore.title,
          history: lore.history,
          funFact: lore.funFact,
          landmarks: lore.landmarks,
          streetHint: addressLabel ?? lore.area,
        }),
        system_instruction:
          "Write 2 warm, engaging plain-English sentences about this Lagos neighbourhood's history and character for someone considering renting there. " +
          "Ground every historical detail, year, and landmark strictly in the provided JSON facts without inventing new dates or statistics.",
        generation_config: { thinking_level: "low" },
        store: false,
      },
      { timeout: 4500, signal },
    ),
  );

  return interaction.output_text?.trim() || null;
}

export async function enrichNeighborhoodLore(
  lore: NeighborhoodLore,
  addressLabel?: string | null,
  enricher: LoreEnricher = defaultLoreEnricher,
): Promise<EnrichedNeighborhoodLore> {
  const cacheKey = `${lore.key}::${(addressLabel ?? "").trim().toLowerCase()}`;
  const cached = loreCache.get(cacheKey);
  if (cached) {
    return {
      ...lore,
      narrative: cached.narrative,
      provider: cached.provider,
    };
  }

  const fallbackText = lore.history;
  const apiKey = enricher === defaultLoreEnricher ? getGeminiApiKey() : "custom";
  if (!apiKey) {
    return {
      ...lore,
      narrative: fallbackText,
      provider: "curated",
    };
  }

  try {
    const out = await enricher(lore, addressLabel);
    if (out && out.trim()) {
      const cleaned = out.trim();
      if (enricher === defaultLoreEnricher) {
        loreCache.set(cacheKey, { narrative: cleaned, provider: "gemini" });
      }
      return {
        ...lore,
        narrative: cleaned,
        provider: "gemini",
      };
    }
  } catch (err) {
    const classified = classifyGeminiError(err);
    if (classified.haltKey && apiKey !== "custom") {
      haltedKeys.set(apiKey, classified.reason);
    }
  }

  return {
    ...lore,
    narrative: fallbackText,
    provider: "curated",
  };
}
