import type { SupabaseClient } from "@supabase/supabase-js";

// Open Topo Data rule: max 1 request per second, so requests wait in a queue
let queue: Promise<unknown> = Promise.resolve();
let lastCall = 0;

function waitYourTurn<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    return task();
  });
  queue = run.catch(() => undefined);
  return run as Promise<T>;
}

// Asks Open Topo Data (NASA SRTM, 30 m) for the ground height at one point
async function fetchElevation(
  lat: number,
  lng: number,
): Promise<number | null> {
  const url = `https://api.opentopodata.org/v1/srtm30m?locations=${lat},${lng}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "VerifiRent-API/0.1" },
  });
  if (!res.ok) throw new Error(`Open Topo Data error ${res.status}`);

  const body = (await res.json()) as {
    status: string;
    error?: string;
    results?: { elevation: number | null }[];
  };
  if (body.status !== "OK")
    throw new Error(`Open Topo Data: ${body.error ?? body.status}`);
  return body.results?.[0]?.elevation ?? null;
}

export type Elevation = { metres: number; recordId: string; fetchedAt: string };

// Main function: height above sea level for a point (saved, so we only ask once)
export async function getElevation(
  db: SupabaseClient,
  lat: number,
  lng: number,
): Promise<Elevation | null> {
  // ~11 m precision is plenty for 30 m elevation data
  const externalId = `elev:${lat.toFixed(4)},${lng.toFixed(4)}`;

  const existing = await db
    .from("source_records")
    .select("id, value, fetched_at")
    .eq("source_id", "flood_elevation")
    .eq("external_id", externalId)
    .maybeSingle();
  if (existing.data) {
    const row = existing.data as {
      id: string;
      value: { metres: number };
      fetched_at: string;
    };
    return {
      metres: row.value.metres,
      recordId: row.id,
      fetchedAt: row.fetched_at,
    };
  }

  const metres = await waitYourTurn(() => fetchElevation(lat, lng));
  if (metres === null) return null;

  const saved = await db
    .from("source_records")
    .upsert(
      {
        source_id: "flood_elevation",
        dimension: "flood_risk",
        external_id: externalId,
        geom: `SRID=4326;POINT(${lng} ${lat})`,
        value: { metres, dataset: "srtm30m" },
        fetched_at: new Date().toISOString(),
      },
      { onConflict: "source_id,external_id" },
    )
    .select("id, fetched_at")
    .single();
  if (saved.error)
    throw new Error(`Could not save elevation: ${saved.error.message}`);

  return {
    metres,
    recordId: saved.data.id as string,
    fetchedAt: saved.data.fetched_at as string,
  };
}
