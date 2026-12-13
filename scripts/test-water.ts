import { createClient } from "@supabase/supabase-js";
import { getWaterNearby } from "../src/water.js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key)
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env");
const db = createClient(url, key, { auth: { persistSession: false } });

const places = [
  { name: "Oduduwa Street, Oworonshoki", lat: 6.5572823, lng: 3.3982096 },
  { name: "Herbert Macaulay Way, Yaba", lat: 6.5145914, lng: 3.3759847 },
  { name: "Lekki Phase 1", lat: 6.4474, lng: 3.4723 },
  { name: "Ikeja GRA", lat: 6.585, lng: 3.35 },
  { name: "Victoria Island", lat: 6.4281, lng: 3.4219 },
];

for (const p of places) {
  const w = await getWaterNearby(db, p.lat, p.lng);
  const list = w.features
    .map((f) => `${f.name ?? "unnamed"} (${f.type}, ${f.distanceM} m)`)
    .join(", ");
  console.log(
    `${p.name}: ${w.nearWater ? `water within ${w.radiusM} m: ${list}` : "no mapped water within 200 m"}`,
  );
}
