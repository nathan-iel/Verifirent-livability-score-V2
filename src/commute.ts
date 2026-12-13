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

// Next weekday (Mon–Fri) at 8:00am Lagos time. Lagos is always UTC+1.
function nextWeekday8am(now = new Date()): Date {
  for (let i = 0; i < 8; i++) {
    const candidate = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + i,
        7,
        0,
        0,
      ),
    );
    const day = candidate.getUTCDay(); // 0 = Sunday, 6 = Saturday
    if (day >= 1 && day <= 5 && candidate.getTime() > now.getTime() + 60_000)
      return candidate;
  }
  throw new Error("Could not work out the next weekday");
}

// Asks Google for drive times from one point to all hubs (one request)
async function fetchDriveTimes(
  lat: number,
  lng: number,
  hubs: Hub[],
  departure: Date,
): Promise<HubTime[]> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new Error("Missing GOOGLE_MAPS_API_KEY in .env");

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
  if (!res.ok)
    throw new Error(`Google Routes error ${res.status}: ${await res.text()}`);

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

// Main function: commute part-score for one area cell
export async function getCommute(db: SupabaseClient, cell: string) {
  const { version, config } = await getRule(db);

  // 1. Reuse a recent answer if we have one (saves money)
  const since = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
  const existing = await db
    .from("source_records")
    .select("id, value, fetched_at")
    .eq("source_id", "google_routes")
    .eq("external_id", cell)
    .gt("fetched_at", since)
    .maybeSingle();

  let record = existing.data as CommuteRecord | null;
  let fromCache = true;

  // 2. Otherwise ask Google, from the centre of the area cell
  if (!record) {
    fromCache = false;
    const [lat, lng] = cellToLatLng(cell);
    const departure = nextWeekday8am();
    const hubs = await fetchDriveTimes(lat, lng, config.hubs, departure);

    if (hubs.length < 2) {
      return {
        dimension: "commute_traffic",
        status: "unavailable",
        score: null,
        explanation: "Google could not find driving routes from this area.",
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
          external_id: cell,
          cell,
          value: {
            hubs,
            avg_minutes: avg,
            departure_time: departure.toISOString(),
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

  return {
    dimension: "commute_traffic",
    status: "available",
    score: scoreCommute(avg_minutes, config),
    explanation:
      `Average weekday 8am drive to ${hubs.length} business hubs: ${avg_minutes} min ` +
      `(quickest: ${fastest.name} ${fastest.minutes} min, longest: ${slowest.name} ${slowest.minutes} min).`,
    inputs: { avg_minutes, hubs },
    sourceName: "Google Maps",
    sourceIds: ["google_routes"],
    sourceRecordIds: [record!.id],
    lastUpdated: record!.fetched_at,
    confidence: hubs.length === 4 ? "high" : "medium",
    ruleVersion: version,
    fromCache,
  };
}
