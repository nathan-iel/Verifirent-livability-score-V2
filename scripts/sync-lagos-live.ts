/**
 * Pre-syncs OpenCelliD (MCC 621) mobile towers and OpenStreetMap Overpass water
 * features across major corridors in all 20 Lagos LGAs into Cloud SQL / Supabase.
 *
 *   npx tsx scripts/sync-lagos-live.ts
 */
import "dotenv/config";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createCloudSqlDb } from "../src/cloudsql-db.js";
import { hasCloudSqlConfig, pool } from "../src/db/index.js";
import { syncLagosCorridors } from "../src/sync-corridors.js";

async function main() {
  let db: SupabaseClient | null = null;
  if (hasCloudSqlConfig() && pool) {
    db = createCloudSqlDb(pool);
  } else if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    db = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false } },
    );
  }

  if (!db) {
    throw new Error(
      "Missing Cloud SQL (SQL_HOST/SQL_USER/SQL_PASSWORD/SQL_DB_NAME) or Supabase configuration.",
    );
  }

  const limitArg = Number(process.argv[2]);
  const result = await syncLagosCorridors(db, {
    ...(Number.isFinite(limitArg) && limitArg > 0 ? { limit: limitArg } : {}),
  });

  console.log("Lagos corridor live sync completed:", result);
  if (pool) await pool.end();
}

main().catch((err) => {
  console.error("Corridor sync failed:", err);
  process.exit(1);
});
