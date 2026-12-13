import type { SupabaseClient } from "@supabase/supabase-js";

export type NepawatchRawReport = {
  id: string;
  type: "out" | "bck";
  location_name?: string | null;
  confirms?: number | null;
  created_at?: string | null;
  location_area?: string | null;
  location_state?: string | null;
  source?: string | null;
  ai_probability?: number | null;
};

export type LivePowerStatus = {
  status: "out" | "restored";
  label: "Outage reported" | "Power restored";
  area: string;
  location: string | null;
  confirms: number;
  reported_at: string;
  age_minutes: number;
  source: string;
  match_scope: "area" | "lagos";
  provider: "NEPAWatch";
};

export type NepawatchAreaHints = {
  lga?: string | null;
  address?: string | null;
  nearestStreet?: string | null;
  feederName?: string | null;
};

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

const NEPAWATCH_ENDPOINT =
  "https://djurokbkkqrmpafcxlez.supabase.co/functions/v1/nepawatch-api";
const FEED_CACHE_KEY = "nepawatch:lagos:latest";
const FEED_CACHE_TTL_MS = 20 * 60_000;

const STOPWORDS = new Set([
  "lagos",
  "state",
  "nigeria",
  "street",
  "str",
  "road",
  "rd",
  "way",
  "avenue",
  "ave",
  "close",
  "lane",
  "drive",
  "crescent",
  "phase",
  "estate",
  "expressway",
  "junction",
  "bus",
  "stop",
  "feeder",
  "electric",
  "disco",
  "eko",
  "ikeja",
  "axis",
  "area",
  "new",
  "old",
  "the",
  "and",
]);

function cleanEnvKey(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^["']|["']$/g, "");
  if (
    !cleaned ||
    cleaned.length < 8 ||
    /^(your[_-]|my[_-]|placeholder|changeme|test|undefined|null)/i.test(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

export function getNepawatchApiKey(): string | null {
  return cleanEnvKey(process.env.NEPAWATCH_API_KEY);
}

function tokenize(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));

  // Normalize common Lagos abbreviations so "vi" matches "Victoria Island"
  const expanded: string[] = [];
  for (const t of tokens) {
    if (t === "vi") {
      expanded.push("victoria", "island", "vi");
    } else {
      expanded.push(t);
    }
  }
  return [...new Set(expanded)];
}

export function parseNepawatchReports(raw: unknown): NepawatchRawReport[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.data)) list = obj.data;
    else if (Array.isArray(obj.reports)) list = obj.reports;
    else if (Array.isArray(obj.items)) list = obj.items;
  }

  const out: NepawatchRawReport[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const type = r.type === "out" || r.type === "bck" ? r.type : null;
    if (!type) continue;
    const area = typeof r.location_area === "string" ? r.location_area.trim() : "";
    const loc = typeof r.location_name === "string" ? r.location_name.trim() : "";
    if (!area && !loc) continue;
    out.push({
      id: typeof r.id === "string" ? r.id : `${type}:${area}:${loc}`,
      type,
      location_name: loc || null,
      location_area: area || loc || "Lagos",
      location_state:
        typeof r.location_state === "string" ? r.location_state : "Lagos",
      confirms:
        typeof r.confirms === "number" && Number.isFinite(r.confirms)
          ? Math.max(1, Math.round(r.confirms))
          : 1,
      created_at:
        typeof r.created_at === "string"
          ? r.created_at
          : new Date().toISOString(),
      source: typeof r.source === "string" ? r.source : "crowd",
      ai_probability:
        typeof r.ai_probability === "number" ? r.ai_probability : null,
    });
  }
  return out;
}

export function matchAreaPowerStatus(
  reports: NepawatchRawReport[],
  hints: NepawatchAreaHints,
  nowMs = Date.now(),
): LivePowerStatus | null {
  if (reports.length === 0) return null;

  const hintStrings = [
    hints.address,
    hints.nearestStreet,
    hints.feederName,
    hints.lga,
  ].filter((s): s is string => typeof s === "string" && s.trim().length > 0);
  const hintTokens = new Set(hintStrings.flatMap(tokenize));

  const ranked = reports
    .map((report) => {
      const areaText = report.location_area ?? "";
      const locText = report.location_name ?? "";
      const reportTokens = tokenize(`${areaText} ${locText}`);
      let overlap = 0;
      for (const rt of reportTokens) {
        if (hintTokens.has(rt)) overlap++;
      }
      // Bonus if full area name appears directly inside address/hints
      const areaNorm = areaText.toLowerCase().trim();
      const fullHint = hintStrings.join(" ").toLowerCase();
      if (areaNorm.length >= 3 && fullHint.includes(areaNorm)) {
        overlap += 2;
      }

      const ts = report.created_at ? new Date(report.created_at).getTime() : 0;
      const validTs = Number.isFinite(ts) ? ts : 0;
      return { report, overlap, ts: validTs };
    })
    .sort((a, b) => {
      if (b.overlap !== a.overlap) return b.overlap - a.overlap;
      if (b.ts !== a.ts) return b.ts - a.ts;
      return (b.report.confirms ?? 1) - (a.report.confirms ?? 1);
    });

  const best = ranked[0];
  if (!best) return null;

  const r = best.report;
  const reportedAt = r.created_at || new Date(nowMs).toISOString();
  const parsedTs = new Date(reportedAt).getTime();
  const ageMinutes = Number.isFinite(parsedTs)
    ? Math.max(0, Math.round((nowMs - parsedTs) / 60_000))
    : 0;

  return {
    status: r.type === "out" ? "out" : "restored",
    label: r.type === "out" ? "Outage reported" : "Power restored",
    area: (r.location_area ?? "Lagos").trim() || "Lagos",
    location: r.location_name ? r.location_name.trim() : null,
    confirms: r.confirms ?? 1,
    reported_at: reportedAt,
    age_minutes: ageMinutes,
    source: r.source ?? "crowd",
    match_scope: best.overlap > 0 ? "area" : "lagos",
    provider: "NEPAWatch",
  };
}

export async function fetchLagosPowerFeed(
  db: SupabaseClient,
  opts?: { fetchFn?: FetchLike; apiKey?: string | null },
): Promise<NepawatchRawReport[]> {
  // 1. Check short-lived cache in source_records
  try {
    const since = new Date(Date.now() - FEED_CACHE_TTL_MS).toISOString();
    const cached = await db
      .from("source_records")
      .select("value")
      .eq("external_id", FEED_CACHE_KEY)
      .gt("fetched_at", since)
      .maybeSingle();

    const cachedReports = (
      cached.data?.value as { reports?: NepawatchRawReport[] } | undefined
    )?.reports;
    if (Array.isArray(cachedReports) && cachedReports.length > 0) {
      return cachedReports;
    }
  } catch {
    // Lightweight test mocks may not implement source_records filtering
  }

  const fetchFn = opts?.fetchFn;
  const apiKey =
    opts?.apiKey !== undefined ? opts.apiKey : getNepawatchApiKey();
  if (!apiKey) return [];
  if (!fetchFn && process.env.NODE_TEST_CONTEXT) return [];

  const doFetch = fetchFn ?? fetch;
  try {
    const url = `${NEPAWATCH_ENDPOINT}?state=Lagos&limit=50`;
    const res = await doFetch(url, {
      headers: {
        "X-API-Key": apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];

    const json = await res.json();
    const reports = parseNepawatchReports(json);
    if (reports.length > 0) {
      try {
        await db.from("source_records").upsert(
          {
            source_id: "nepawatch",
            dimension: "electricity",
            external_id: FEED_CACHE_KEY,
            value: { reports },
            observed_at: new Date().toISOString(),
            fetched_at: new Date().toISOString(),
          },
          { onConflict: "external_id" },
        );
      } catch {
        // Ignore cache write errors on mock DBs
      }
    }
    return reports;
  } catch {
    return [];
  }
}

export async function getLivePowerStatus(
  db: SupabaseClient,
  hints: NepawatchAreaHints,
  opts?: { fetchFn?: FetchLike; apiKey?: string | null; nowMs?: number },
): Promise<LivePowerStatus | null> {
  const reports = await fetchLagosPowerFeed(db, {
    ...(opts?.fetchFn ? { fetchFn: opts.fetchFn } : {}),
    ...(opts?.apiKey !== undefined ? { apiKey: opts.apiKey } : {}),
  });
  return matchAreaPowerStatus(reports, hints, opts?.nowMs);
}

export function formatLivePowerSummary(status: LivePowerStatus): string {
  const scopePrefix =
    status.match_scope === "area"
      ? `Live NEPAWatch (${status.area})`
      : `Live NEPAWatch (Lagos feed · ${status.area})`;
  const ageText =
    status.age_minutes >= 120
      ? `reported earlier (${status.age_minutes} min ago)`
      : `${status.age_minutes} min ago`;
  return `${scopePrefix}: ${status.label} (${status.confirms} reports, ${ageText}).`;
}
