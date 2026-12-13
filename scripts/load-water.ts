/**
 * Downloads the Lagos water map from OpenStreetMap into the water_features table.
 * Lagos is split into squares; if a square is too heavy for the servers it is
 * automatically split into 4 smaller squares (up to 2 times).
 * Progress is remembered in water_tiles_done, so you can stop and re-run anytime.
 *
 *   npx tsx --env-file=.env scripts/load-water.ts
 */
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key)
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env");
const db = createClient(url, key, { auth: { persistSession: false } });

const SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const USER_AGENT = `VerifiRent-API/0.1 (${process.env.OSM_CONTACT_EMAIL ?? "no-contact-set"})`;
const MAX_SPLITS = 3; // 0.1° → 0.05° → 0.025° → 0.0125° squares

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type LatLon = { lat: number; lon: number };
type Element = {
  type: "way" | "relation";
  id: number;
  tags?: Record<string, string>;
  geometry?: LatLon[];
  members?: { type: string; ref: number }[];
};

// Try each server once, 60 seconds each, and say what's happening
async function askOverpass(query: string): Promise<Element[]> {
  let lastError = "";
  for (const server of SERVERS) {
    const host = new URL(server).host;
    try {
      const res = await fetch(server, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        },
        body: "data=" + encodeURIComponent(query),
        signal: AbortSignal.timeout(60_000),
      });
      if (res.ok)
        return ((await res.json()) as { elements: Element[] }).elements;
      lastError = `${host} said ${res.status}`;
    } catch (err) {
      lastError = `${host}: ${(err as Error).message}`;
    }
    console.log(`      (${lastError}, trying next server...)`);
    await sleep(3000);
  }
  throw new Error(lastError);
}

// What kind of water is this, in plain words?
function kindOf(tags: Record<string, string> = {}): string {
  if (tags.waterway) return tags.waterway; // river, canal, drain, stream, ditch
  if (tags.natural === "coastline") return "coastline";
  if (tags.natural === "wetland") return "wetland";
  if (tags.natural === "water") return tags.water ?? "water"; // lagoon, lake, pond, reservoir...
  return "water";
}

// Map points → text the database understands (longitude first)
const toLine = (pts: LatLon[]) =>
  `SRID=4326;LINESTRING(${pts.map((p) => `${p.lon} ${p.lat}`).join(", ")})`;

// Split a square into 4 smaller squares
function split(box: string): string[] {
  const [s, w, n, e] = box.split(",").map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const ms = ((s + n) / 2).toFixed(4),
    mw = ((w + e) / 2).toFixed(4);
  const S = s.toFixed(4),
    W = w.toFixed(4),
    N = n.toFixed(4),
    E = e.toFixed(4);
  return [
    `${S},${W},${ms},${mw}`,
    `${S},${mw},${ms},${E}`,
    `${ms},${W},${N},${mw}`,
    `${ms},${mw},${N},${E}`,
  ];
}

// Download and save one square. Returns how many features were saved, or null if it failed.
async function downloadSquare(box: string): Promise<number | null> {
  const query = `
    [out:json][timeout:55];
    (
      way["waterway"~"^(river|canal|drain|stream|ditch)$"](${box});
      way["natural"~"^(water|coastline|wetland)$"](${box});
    );
    out tags geom;
    relation["natural"~"^(water|wetland)$"](${box})->.big;
    .big out tags;
    way(r.big)(${box});
    out geom;
    .big out ids;`;

  let elements: Element[];
  try {
    elements = await askOverpass(query);
  } catch {
    return null;
  }

  // Work out which big water area each untagged shoreline piece belongs to
  const relations = elements.filter((el) => el.type === "relation" && el.tags);
  const owner = new Map<number, Record<string, string>>();
  for (const rel of elements.filter(
    (el) => el.type === "relation" && el.members,
  )) {
    const tags = relations.find((r) => r.id === rel.id)?.tags ?? {};
    for (const m of rel.members ?? [])
      if (m.type === "way") owner.set(m.ref, tags);
  }

  const rows = new Map<
    string,
    {
      osm_id: string;
      kind: string;
      name: string | null;
      geom: string;
      fetched_at: string;
    }
  >();
  for (const el of elements) {
    if (el.type !== "way" || !el.geometry || el.geometry.length < 2) continue;
    const tags =
      el.tags && Object.keys(el.tags).length
        ? el.tags
        : (owner.get(el.id) ?? {});
    rows.set(`way/${el.id}`, {
      osm_id: `way/${el.id}`,
      kind: kindOf(tags),
      name: tags.name ?? null,
      geom: toLine(el.geometry),
      fetched_at: new Date().toISOString(),
    });
  }

  const list = [...rows.values()];
  for (let j = 0; j < list.length; j += 200) {
    const { error } = await db
      .from("water_features")
      .upsert(list.slice(j, j + 200), { onConflict: "osm_id" });
    if (error) {
      console.error(`    ! save failed in ${box}: ${error.message}`);
      return null;
    }
  }
  await db
    .from("water_tiles_done")
    .upsert({ box, features: list.length, done_at: new Date().toISOString() });
  return list.length;
}

// Download a square; if it's too heavy, split it and do the 4 pieces instead
async function processSquare(
  box: string,
  depth: number,
  done: Set<string>,
): Promise<boolean> {
  if (done.has(box)) return true;
  const indent = "  ".repeat(depth + 1);

  const count = await downloadSquare(box);
  await sleep(2000); // be polite to the free servers
  if (count !== null) {
    console.log(`${indent}✓ ${box}: ${count} features`);
    done.add(box);
    return true;
  }

  if (depth >= MAX_SPLITS) {
    console.log(`${indent}✗ ${box}: still too busy, will retry next run`);
    return false;
  }

  console.log(`${indent}… ${box} too heavy, splitting into 4 smaller squares`);
  let allOk = true;
  for (const piece of split(box)) {
    if (!(await processSquare(piece, depth + 1, done))) allOk = false;
  }
  if (allOk) {
    // All 4 pieces are done, so the whole square counts as done
    await db
      .from("water_tiles_done")
      .upsert({ box, features: 0, done_at: new Date().toISOString() });
    done.add(box);
  }
  return allOk;
}

// ---------- Main ----------
const SOUTH = 6.35,
  WEST = 2.65,
  ROWS = 4,
  COLS = 18,
  STEP = 0.1; // 72 squares covering Lagos
const tiles: string[] = [];
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    const s = (SOUTH + r * STEP).toFixed(2),
      w = (WEST + c * STEP).toFixed(2);
    const n = (SOUTH + (r + 1) * STEP).toFixed(2),
      e = (WEST + (c + 1) * STEP).toFixed(2);
    tiles.push(`${s},${w},${n},${e}`);
  }
}

const { data: doneRows } = await db.from("water_tiles_done").select("box");
const done = new Set((doneRows ?? []).map((r) => r.box as string));
const todo = tiles.filter((t) => !done.has(t));
console.log(
  `${tiles.length - todo.length} of ${tiles.length} squares already done. Working on the remaining ${todo.length}...`,
);

let finished = 0;
for (const [i, box] of todo.entries()) {
  console.log(`Square ${i + 1}/${todo.length}: ${box}`);
  if (await processSquare(box, 0, done)) finished++;
}

const { count } = await db
  .from("water_features")
  .select("id", { count: "exact", head: true });
console.log(
  `\nFinished: ${finished} of ${todo.length} remaining squares completed. ${count} water features in the database.`,
);
if (finished < todo.length) {
  console.log(
    "Some squares are still missing because the servers were busy. Just run the same command again later.",
  );
}
