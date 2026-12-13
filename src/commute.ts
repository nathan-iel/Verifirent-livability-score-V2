import { cellToLatLng } from "h3-js";
import type { SupabaseClient } from "@supabase/supabase-js";

type Hub = { id: string; name: string; lat: number; lng: number };
type CommuteRule = { best_minutes: number; worst_minutes: number; hubs: Hub[] };
type HubTime = { id: string; name: string; minutes: number; km: number };
type CommuteRecord = {
  id: string;
  value: { hubs: HubTime[]; avg_minutes: number };
  fetched_at: string;
};

export type TravelPeriod = "morning" | "evening";

export type CommuteDestination = {
  id?: string;
  label: string;
  lat: number;
  lng: number;
};

export type CommuteOptions = {
  lat?: number;
  lng?: number;
  destination?: CommuteDestination | null;
  travelPeriod?: TravelPeriod;
  requireDestination?: boolean;
  clientRoute?: { minutes: number; km: number } | null;
};

export const PRESET_HUBS: Hub[] = [
  { id: "vi", name: "Victoria Island", lat: 6.4281, lng: 3.4219 },
  { id: "lagos_island", name: "Marina, Lagos Island", lat: 6.452, lng: 3.39 },
  { id: "ikeja", name: "Ikeja", lat: 6.6018, lng: 3.3515 },
  { id: "lekki", name: "Lekki Phase 1", lat: 6.4474, lng: 3.4723 },
];

const MAX_AGE_DAYS = 30; // Google's rules: don't keep their results longer than this

// Reads the active scoring rule for commute from the database
async function getRule(
  db: SupabaseClient,
): Promise<{ version: string; config: CommuteRule }> {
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
    .eq("dimension", "commute_traffic")
    .single();
  if (rule.error)
    throw new Error(`Commute rule missing: ${rule.error.message}`);

  return {
    version: active.data.version,
    config: rule.data.config as CommuteRule,
  };
}

// Next weekday (Mon–Fri) rush hour in Lagos (UTC+1):
// morning = 8:00 AM WAT (07:00 UTC), evening = 5:30 PM WAT (16:30 UTC).
export function nextWeekdayRush(
  period: TravelPeriod = "morning",
  now = new Date(),
): Date {
  const utcHour = period === "evening" ? 16 : 7;
  const utcMinute = period === "evening" ? 30 : 0;
  for (let i = 0; i < 8; i++) {
    const candidate = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + i,
        utcHour,
        utcMinute,
        0,
      ),
    );
    const day = candidate.getUTCDay(); // 0 = Sunday, 6 = Saturday
    if (day >= 1 && day <= 5 && candidate.getTime() > now.getTime() + 60_000)
      return candidate;
  }
  throw new Error("Could not work out the next weekday");
}

function getMapsApiKey(): string | undefined {
  return process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;
}

class RouteApiError extends Error {
  readonly status: number;
  readonly isQuota: boolean;
  constructor(status: number, message: string, isQuota = false) {
    super(message);
    this.status = status;
    this.isQuota = isQuota;
  }
}

// Latch failed route keys on 429/403/400 so we never automatically retry
const haltedRequests = new Map<string, { message: string; isQuota: boolean }>();

// Asks Google for drive times from one point to destination(s) (one request)
async function fetchDriveTimes(
  cacheKey: string,
  lat: number,
  lng: number,
  hubs: Hub[],
  departure: Date,
): Promise<HubTime[]> {
  const key = getMapsApiKey();
  if (!key) {
    throw new RouteApiError(0, "Missing GOOGLE_MAPS_API_KEY");
  }

  const cachedError = haltedRequests.get(cacheKey);
  if (cachedError) {
    throw new RouteApiError(429, cachedError.message, cachedError.isQuota);
  }

  const point = (la: number, ln: number) => ({
    waypoint: { location: { latLng: { latitude: la, longitude: ln } } },
  });

  const res = await fetch(
    "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "originIndex,destinationIndex,duration,distanceMeters,condition",
        "X-Goog-Maps-Solution-ID": "gmp_mcp_codeassist_v1_aistudio",
      },
      body: JSON.stringify({
        origins: [point(lat, lng)],
        destinations: hubs.map((h) => point(h.lat, h.lng)),
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE", // uses typical traffic for that time
        departureTime: departure.toISOString(),
      }),
    },
  );
  if (!res.ok) {
    const text = await res.text();
    const isQuota =
      res.status === 429 || text.includes("RESOURCE_EXHAUSTED");
    if (res.status === 429 || res.status === 403 || res.status === 400) {
      haltedRequests.set(cacheKey, {
        message: `Google Routes error ${res.status}: ${text}`,
        isQuota,
      });
    }
    throw new RouteApiError(
      res.status,
      `Google Routes error ${res.status}: ${text}`,
      isQuota,
    );
  }

  const elements = (await res.json()) as Array<{
    destinationIndex?: number;
    duration?: string; // e.g. "2280s"
    distanceMeters?: number;
    condition?: string;
  }>;

  const times: HubTime[] = [];
  for (const e of elements) {
    if (e.condition !== "ROUTE_EXISTS" || !e.duration) continue;
    const hub = hubs[e.destinationIndex ?? 0]; // Google leaves out index 0
    if (!hub) continue;
    times.push({
      id: hub.id,
      name: hub.name,
      minutes: Math.round(parseInt(e.duration, 10) / 60),
      km: Math.round((e.distanceMeters ?? 0) / 100) / 10,
    });
  }
  return times;
}

// The rule: 20 min or less = 100, 120 min or more = 0, straight line between
export function scoreCommute(avgMinutes: number, rule: CommuteRule): number {
  const { best_minutes: best, worst_minutes: worst } = rule;
  const raw = ((worst - avgMinutes) / (worst - best)) * 100;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

// Main function: commute part-score for one area cell or confirmed origin + destination
export async function getCommute(
  db: SupabaseClient,
  cell: string,
  opts?: CommuteOptions,
) {
  const { version, config } = await getRule(db);
  const travelPeriod: TravelPeriod = opts?.travelPeriod ?? "morning";
  const destination = opts?.destination ?? null;

  if (opts?.requireDestination && !destination) {
    return {
      dimension: "commute_traffic" as const,
      status: "unavailable" as const,
      score: null,
      explanation:
        "Select a commute destination and rush period to measure commute time.",
      inputs: { needsInput: true, travel_period: travelPeriod },
      confidenceState: "Needs input" as const,
      resolutionTag: "Destination & period required",
      ruleVersion: version,
    };
  }

  const targetHubs: Hub[] = destination
    ? [
        {
          id: destination.id ?? "custom",
          name: destination.label,
          lat: destination.lat,
          lng: destination.lng,
        },
      ]
    : config.hubs;

  const externalId = destination
    ? `${cell}:${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}:${travelPeriod}`
    : travelPeriod === "morning"
      ? cell
      : `${cell}:${travelPeriod}`;

  // 1. Reuse a recent answer if we have one (saves money)
  const since = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
  const existing = await db
    .from("source_records")
    .select("id, value, fetched_at")
    .eq("source_id", "google_routes")
    .eq("external_id", externalId)
    .gt("fetched_at", since)
    .maybeSingle();

  let record = existing.data as CommuteRecord | null;
  let fromCache = true;

  const validClientRoute =
    opts?.clientRoute &&
    Number.isFinite(opts.clientRoute.minutes) &&
    opts.clientRoute.minutes >= 1 &&
    Number.isFinite(opts.clientRoute.km) &&
    opts.clientRoute.km >= 0
      ? {
          minutes: Math.round(opts.clientRoute.minutes),
          km: Math.round(opts.clientRoute.km * 10) / 10,
        }
      : null;

  const clientHubFallback = (): HubTime[] | null => {
    if (!validClientRoute) return null;
    const target = targetHubs[0];
    return [
      {
        id: target?.id ?? "custom",
        name: target?.name ?? destination?.label ?? "Lagos Hub",
        minutes: validClientRoute.minutes,
        km: validClientRoute.km,
      },
    ];
  };

  // 2. Otherwise ask Google, from the confirmed point (or cell centre fallback)
  if (!record) {
    fromCache = false;
    const [cellLat, cellLng] = cellToLatLng(cell);
    const originLat = opts?.lat ?? cellLat;
    const originLng = opts?.lng ?? cellLng;
    const departure = nextWeekdayRush(travelPeriod);

    let hubs: HubTime[] | null = null;
    if (!getMapsApiKey()) {
      hubs = clientHubFallback();
      if (!hubs) {
        return {
          dimension: "commute_traffic" as const,
          status: "unavailable" as const,
          score: null,
          explanation: "Commute & traffic data requires a Google Maps API key.",
          inputs: {
            travel_period: travelPeriod,
            ...(destination ? { destination: destination.label } : {}),
          },
          confidenceState: "Insufficient Data" as const,
          resolutionTag: destination
            ? "Point-to-destination route"
            : "H3 Cell (~0.7 km²)",
          ruleVersion: version,
        };
      }
    } else {
      try {
        hubs = await fetchDriveTimes(
          externalId,
          originLat,
          originLng,
          targetHubs,
          departure,
        );
      } catch (err) {
        if (err instanceof RouteApiError) {
          hubs = clientHubFallback();
          if (!hubs) {
            return {
              dimension: "commute_traffic" as const,
              status: "unavailable" as const,
              score: null,
              explanation: err.isQuota
                ? "Google Maps Platform quota reached for commute lookup."
                : "Drive time data is unavailable right now.",
              inputs: {
                travel_period: travelPeriod,
                ...(destination ? { destination: destination.label } : {}),
                ...(err.isQuota ? { quotaExceeded: true } : {}),
              },
              confidenceState: "Insufficient Data" as const,
              resolutionTag: destination
                ? "Point-to-destination route"
                : "H3 Cell (~0.7 km²)",
              ruleVersion: version,
            };
          }
        } else {
          throw err;
        }
      }
    }

    const minRoutes = destination || validClientRoute ? 1 : 2;
    if (hubs.length < minRoutes) {
      return {
        dimension: "commute_traffic" as const,
        status: "unavailable" as const,
        score: null,
        explanation: "Google could not find driving routes from this area.",
        inputs: {
          travel_period: travelPeriod,
          ...(destination ? { destination: destination.label } : {}),
        },
        confidenceState: "Insufficient Data" as const,
        resolutionTag: destination
          ? "Point-to-destination route"
          : "H3 Cell (~0.7 km²)",
        ruleVersion: version,
      };
    }

    const avg = Math.round(
      hubs.reduce((sum, h) => sum + h.minutes, 0) / hubs.length,
    );
    const saved = await db
      .from("source_records")
      .upsert(
        {
          source_id: "google_routes",
          dimension: "commute_traffic",
          external_id: externalId,
          cell,
          value: {
            hubs,
            avg_minutes: avg,
            departure_time: departure.toISOString(),
            travel_period: travelPeriod,
            ...(destination ? { destination: destination.label } : {}),
          },
          observed_at: new Date().toISOString(),
          fetched_at: new Date().toISOString(),
        },
        { onConflict: "source_id,external_id" },
      )
      .select("id, value, fetched_at")
      .single();
    if (saved.error)
      throw new Error(`Could not save drive times: ${saved.error.message}`);
    record = saved.data as CommuteRecord;
  }

  // 3. Turn it into a score with a plain-English explanation
  const { hubs, avg_minutes } = record!.value;
  const sorted = [...hubs].sort((a, b) => a.minutes - b.minutes);
  const fastest = sorted[0]!;
  const slowest = sorted[sorted.length - 1]!;
  const rushLabel =
    travelPeriod === "evening" ? "5:30pm evening rush" : "8am morning rush";

  const explanation = destination
    ? `Weekday ${rushLabel} drive to ${fastest.name}: ${fastest.minutes} min (${fastest.km} km).`
    : `Average weekday ${rushLabel} drive to ${hubs.length} business hubs: ${avg_minutes} min ` +
      `(quickest: ${fastest.name} ${fastest.minutes} min, longest: ${slowest.name} ${slowest.minutes} min).`;

  const isVerified = destination ? hubs.length === 1 : hubs.length === 4;

  return {
    dimension: "commute_traffic" as const,
    status: "available" as const,
    score: scoreCommute(avg_minutes, config),
    explanation,
    inputs: {
      avg_minutes,
      hubs,
      travel_period: travelPeriod,
      ...(destination ? { destination: destination.label } : {}),
    },
    sourceName: "Google Maps",
    sourceIds: ["google_routes"],
    sourceRecordIds: [record!.id],
    lastUpdated: record!.fetched_at,
    confidence: (isVerified ? "high" : "medium") as "high" | "medium",
    confidenceState: isVerified ? ("Verified" as const) : ("Limited Data" as const),
    resolutionTag: destination
      ? "Point-to-destination route"
      : "H3 Cell (~0.7 km²)",
    ruleVersion: version,
    fromCache,
  };
}
