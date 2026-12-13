import { createClient } from "@supabase/supabase-js";
import { geocodeAny } from "../src/geocode.js";
import { isInLagosBox, isLagosState } from "../src/lagos.js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key)
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env");
const db = createClient(url, key, { auth: { persistSession: false } });

const { data, error } = await db
  .from("flood_prone_areas")
  .select("id, name, scope")
  .eq("geocode_status", "pending");
if (error) throw new Error(error.message);

const rows = data as {
  id: string;
  name: string;
  scope: "street" | "community";
}[];
console.log(`${rows.length} flood-prone areas to place on the map`);

const counts: Record<string, number> = {};

for (const row of rows) {
  let update: Record<string, unknown>;
  try {
    const res = await geocodeAny(`${row.name}, Lagos, Nigeria`);

    if (!res) {
      update = { geocode_status: "not_found" };
    } else if (!isInLagosBox(res.lat, res.lng) || !isLagosState(res.state)) {
      update = {
        geocode_status: "outside_lagos",
        formatted_address: res.formattedAddress,
      };
    } else if (row.scope === "street" && res.confidence === "low") {
      // A street must be found as a street, not just the general area
      update = {
        geocode_status: "not_found",
        formatted_address: res.formattedAddress,
        notes: "Only found the general area",
      };
    } else {
      update = {
        geocode_status: "found",
        formatted_address: res.formattedAddress,
        point: `SRID=4326;POINT(${res.lng} ${res.lat})`,
      };
    }
  } catch (err) {
    console.error(`! ${row.name}: ${(err as Error).message}`);
    continue; // stays "pending"; re-run to retry
  }

  const { error: saveError } = await db
    .from("flood_prone_areas")
    .update(update)
    .eq("id", row.id);
  if (saveError)
    console.error(`! save failed for ${row.name}: ${saveError.message}`);

  const status = update.geocode_status as string;
  counts[status] = (counts[status] ?? 0) + 1;
  console.log(
    `${status === "found" ? "✓" : "✗"} ${row.name} → ${status}${update.formatted_address ? ` (${update.formatted_address})` : ""}`,
  );
}

console.log("Finished:", counts);
