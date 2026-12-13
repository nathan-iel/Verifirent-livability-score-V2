import { readFile } from "node:fs/promises";
import { parse } from "csv-parse/sync";
import { createClient } from "@supabase/supabase-js";
import { geocodeAny, type GeocodeResult } from "../src/geocode.js";
import { isInLagosBox, isLagosState } from "../src/lagos.js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key)
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env");
const db = createClient(url, key, { auth: { persistSession: false } });

// ===================== PART 1: load the CSV =====================
type CsvRow = {
  street_or_area: string;
  feeder_location: string;
  disco: string;
  feeder_name: string;
  band: string;
  promised_hours: string;
  effective_month: string;
  source_url: string;
};

const csvRows = parse(await readFile("data/power_bands_streets.csv", "utf8"), {
  columns: true,
  skip_empty_lines: true,
}) as CsvRow[];
console.log(`Read ${csvRows.length} rows from the CSV`);

// Remove exact duplicates (same street + district + feeder)
const seen = new Set<string>();
const records = csvRows
  .map((r) => ({
    name: r.street_or_area.trim(),
    feeder_location: r.feeder_location.trim(),
    disco: r.disco.trim(),
    feeder_name: r.feeder_name.trim(),
    band: r.band.trim(),
    promised_hours: Number(r.promised_hours) || null,
    effective_month: r.effective_month.trim(),
    source_type: "official_list",
    source_id: "nerc_band_lists",
    source_url: r.source_url.trim(),
  }))
  .filter((r) => {
    const k = `${r.name}|${r.feeder_location}|${r.feeder_name}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

// Insert in batches. Rows already loaded are left alone (safe to re-run).
for (let i = 0; i < records.length; i += 500) {
  const { error } = await db
    .from("power_band_areas")
    .upsert(records.slice(i, i + 500), {
      onConflict: "name,feeder_location,feeder_name,source_type",
      ignoreDuplicates: true,
    });
  if (error) throw new Error(`Insert failed: ${error.message}`);
}
console.log(`Loaded ${records.length} rows into power_band_areas`);

// ===================== PART 2: find each one on the map =====================

// Names too broad to place as one point (they'd paint a whole district one band)
const TOO_BROAD = new Set([
  "LAGOS",
  "IKEJA",
  "ISLAND",
  "LAGOS ISLAND",
  "VICTORIA ISLAND",
  "IKOYI",
  "LEKKI",
  "SURULERE",
  "YABA",
  "SHOMOLU",
  "OSHODI",
  "IKORODU",
  "AKOWONJO",
  "ABULE EGBA",
  "APAPA",
  "OJO",
  "AJAH",
  "GRA",
  "IKEJA GRA",
  "MUSHIN",
  "FESTAC",
  "ALIMOSHO",
  "AGEGE",
  "BADAGRY",
  "EPE",
]);

type Pending = {
  id: string;
  name: string;
  feeder_location: string | null;
  notes: string | null;
};

const retryNotFound = process.argv.includes("--retry-not-found");
const statuses = retryNotFound ? ["pending", "not_found"] : ["pending"];

// Read every row that hasn't been placed yet (1,000 at a time)
const pending: Pending[] = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db
    .from("power_band_areas")
    .select("id, name, feeder_location, notes")
    .in("geocode_status", statuses)
    .range(from, from + 999);
  if (error) throw new Error(error.message);
  const rows = (data as Pending[]).filter(
    (r) => !retryNotFound || r.notes !== "Too broad to place as one point",
  );
  pending.push(...rows);
  if (!data || data.length < 1000) break;
}

// Group rows that would make the same search, so we only pay once
const groups = new Map<string, Pending[]>();
for (const p of pending) {
  const query = `${p.name}, ${p.feeder_location ?? ""}, Lagos, Nigeria`.replace(
    /, ,/g,
    ",",
  );
  groups.set(query, [...(groups.get(query) ?? []), p]);
}
console.log(`${pending.length} rows to place → ${groups.size} Google searches`);

function decide(
  name: string,
  location: string | null,
  res: GeocodeResult | null,
) {
  const upper = name.toUpperCase().trim();
  if (TOO_BROAD.has(upper) || upper === (location ?? "").toUpperCase().trim()) {
    return {
      geocode_status: "not_found",
      notes: "Too broad to place as one point",
    };
  }
  if (!res) return { geocode_status: "not_found" };

  if (!isInLagosBox(res.lat, res.lng) || !isLagosState(res.state)) {
    return {
      geocode_status: "outside_lagos",
      formatted_address: res.formattedAddress,
    };
  }

  // If Google only found the general area, make sure it's actually this name
  if (res.confidence === "low") {
    const firstPart = res.formattedAddress.split(",")[0]!.toUpperCase();
    const words = upper.split(/\s+/).filter((w) => w.length > 3);
    if (!words.some((w) => firstPart.includes(w))) {
      return {
        geocode_status: "not_found",
        formatted_address: res.formattedAddress,
        notes: "Google only found the general area",
      };
    }
  }

  return {
    geocode_status: "found",
    formatted_address: res.formattedAddress,
    point: `SRID=4326;POINT(${res.lng} ${res.lat})`,
  };
}

const counts: Record<string, number> = {};
let done = 0;
const entries = [...groups.entries()];

// Run 5 searches at a time
async function worker() {
  while (entries.length) {
    const [query, rows] = entries.shift()!;
    let res: GeocodeResult | null = null;
    try {
            res = await geocodeAny(query);
    } catch (err) {
      console.error(`! ${query}: ${(err as Error).message}`);
      continue; // stays "pending"; re-run the script to retry
    }
    const update = decide(rows[0]!.name, rows[0]!.feeder_location, res);
    const { error } = await db
      .from("power_band_areas")
      .update(update)
      .in(
        "id",
        rows.map((r) => r.id),
      );
    if (error) console.error(`! save failed for ${query}: ${error.message}`);

    counts[update.geocode_status] =
      (counts[update.geocode_status] ?? 0) + rows.length;
    done++;
    if (done % 100 === 0)
      console.log(`  ...${done} of ${groups.size} searches done`);
  }
}
await Promise.all([worker(), worker(), worker(), worker(), worker()]);

console.log("Finished. Rows by result:", counts);
