import type { SupabaseClient } from "@supabase/supabase-js";
import { isInLagosBox } from "./lagos.js";
import type { FetchLike } from "./nepawatch.js";

const OPENCELLID_ENDPOINT = "https://opencellid.org/cell/getInArea";
const TILE_STEP_DEG = 0.02;
const BBOX_HALF_DEG = 0.015;
const TILE_CACHE_TTL_MS = 30 * 86_400_000;

export type OperatorName = "MTN" | "Airtel" | "Glo" | "9mobile";

export type OpenCelliDCachedTower = {
  external_id: string;
  operator: OperatorName;
  radio: string;
  lat: number;
  lng: number;
  source_id: "opencellid";
  fetched_at: string;
};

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

export function getOpencellidApiKey(): string | null {
  return cleanEnvKey(process.env.OPENCELLID_API_KEY);
}

export function mapNigeriaMnc(mncRaw: unknown): OperatorName | null {
  const mnc = Number(mncRaw);
  if (mnc === 30) return "MTN";
  if (mnc === 20) return "Airtel";
  if (mnc === 50) return "Glo";
  if (mnc === 60 || mnc === 6) return "9mobile";
  return null;
}

export function normalizeRadio(radioRaw: unknown): string {
  const r = String(radioRaw ?? "UMTS")
    .trim()
    .toUpperCase();
  if (r === "4G") return "LTE";
  if (r === "5G") return "NR";
  if (r === "3G") return "UMTS";
  if (r === "2G") return "GSM";
  return r || "UMTS";
}

export function tileKeyForPoint(lat: number, lng: number): string {
  const sLat = (Math.floor(lat / TILE_STEP_DEG) * TILE_STEP_DEG).toFixed(2);
  const sLng = (Math.floor(lng / TILE_STEP_DEG) * TILE_STEP_DEG).toFixed(2);
  return `ocid:tile:${sLat},${sLng}`;
}

export function parseOpenCelliDResponse(
  raw: unknown,
  nowIso = new Date().toISOString(),
): OpenCelliDCachedTower[] {
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  const cells = Array.isArray(obj.cells) ? obj.cells : [];

  const deduped = new Map<string, OpenCelliDCachedTower>();
  for (const item of cells) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const operator = mapNigeriaMnc(c.mnc);
    if (!operator) continue;

    const lat = Number(c.lat);
    const lng = Number(c.lon ?? c.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (!isInLagosBox(lat, lng)) continue;

    const mnc = Number(c.mnc);
    const lac = Number(c.lac ?? 0);
    const cellid = Number(c.cellid ?? 0);
    if (!Number.isFinite(cellid) || cellid <= 0) continue;

    const external_id = `ocid:621:${mnc}:${lac}:${cellid}`;
    deduped.set(external_id, {
      external_id,
      operator,
      radio: normalizeRadio(c.radio),
      lat,
      lng,
      source_id: "opencellid",
      fetched_at: nowIso,
    });
  }
  return [...deduped.values()];
}

export async function hydrateOpenCelliD(
  db: SupabaseClient,
  lat: number,
  lng: number,
  opts?: { fetchFn?: FetchLike; apiKey?: string | null; force?: boolean },
): Promise<{ hydrated: boolean; count: number }> {
  if (!isInLagosBox(lat, lng)) {
    return { hydrated: false, count: 0 };
  }

  const fetchFn = opts?.fetchFn;
  const apiKey =
    opts?.apiKey !== undefined ? opts.apiKey : getOpencellidApiKey();
  if (!apiKey) return { hydrated: false, count: 0 };
  if (!fetchFn && process.env.NODE_TEST_CONTEXT) {
    return { hydrated: false, count: 0 };
  }

  // Ensure DB target exposes upsert before making an upstream HTTP request
  const towersTable = db.from("mobile_towers") as unknown as {
    upsert?: (
      rows: unknown,
      opts?: { onConflict?: string },
    ) => Promise<{ error?: { message: string } | null }>;
  };
  if (typeof towersTable?.upsert !== "function") {
    return { hydrated: false, count: 0 };
  }

  const tileKey = tileKeyForPoint(lat, lng);
  if (!opts?.force) {
    try {
      const since = new Date(Date.now() - TILE_CACHE_TTL_MS).toISOString();
      const cached = await db
        .from("source_records")
        .select("value")
        .eq("external_id", tileKey)
        .gt("fetched_at", since)
        .maybeSingle();
      if (cached.data) {
        return { hydrated: false, count: 0 };
      }
    } catch {
      // Ignore cache lookup failure on mock DBs
    }
  }

  const s = (lat - BBOX_HALF_DEG).toFixed(4);
  const w = (lng - BBOX_HALF_DEG).toFixed(4);
  const n = (lat + BBOX_HALF_DEG).toFixed(4);
  const e = (lng + BBOX_HALF_DEG).toFixed(4);
  const url =
    `${OPENCELLID_ENDPOINT}?key=${encodeURIComponent(apiKey)}` +
    `&BBOX=${s},${w},${n},${e}&mcc=621&format=json`;

  const doFetch = fetchFn ?? fetch;
  try {
    const res = await doFetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return { hydrated: false, count: 0 };

    const json = await res.json();
    const nowIso = new Date().toISOString();
    const rows = parseOpenCelliDResponse(json, nowIso);

    if (rows.length > 0) {
      await db
        .from("mobile_towers")
        .upsert(rows, { onConflict: "external_id" });
    }

    try {
      await db.from("source_records").upsert(
        {
          source_id: "opencellid",
          dimension: "mobile_network",
          external_id: tileKey,
          value: { bbox: `${s},${w},${n},${e}`, count: rows.length },
          observed_at: nowIso,
          fetched_at: nowIso,
        },
        { onConflict: "external_id" },
      );
    } catch {
      // Ignore tile tracking error on minimal DB mocks
    }

    return { hydrated: true, count: rows.length };
  } catch {
    return { hydrated: false, count: 0 };
  }
}
