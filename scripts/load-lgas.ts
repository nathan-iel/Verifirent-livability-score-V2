import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key)
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env");
const db = createClient(url, key, { auth: { persistSession: false } });

type Feature = {
  properties: { lganame?: string; statename?: string };
  geometry: { type: string } | null;
};

const geo = JSON.parse(await readFile("data/lgas.geojson", "utf8")) as {
  features: Feature[];
};

// Keep only Lagos LGAs
const lagos = geo.features.filter(
  (f) => f.properties.statename?.trim().toLowerCase() === "lagos",
);
console.log(
  `Found ${lagos.length} Lagos LGAs (out of ${geo.features.length} in Nigeria)`,
);

let loaded = 0;
for (const f of lagos) {
  const name = f.properties.lganame?.trim();
  if (!name || !f.geometry) continue;

  const { error } = await db.rpc("upsert_neighbourhood", {
    p_name: name,
    p_lga: name,
    p_geojson: f.geometry,
    p_source_id: "grid3_lgas",
  });

  if (error) console.error(`✗ ${name}: ${error.message}`);
  else {
    loaded++;
    console.log(`✓ ${name}`);
  }
}

console.log(`Done: loaded ${loaded} areas.`);
