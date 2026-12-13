import "dotenv/config";
import { serve } from "@hono/node-server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createApp } from "./app.js";
import { createCloudSqlDb } from "./cloudsql-db.js";
import { hasCloudSqlConfig, pool } from "./db/index.js";
import { createMockDb } from "./mock-db.js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

let db: SupabaseClient;
if (url && key) {
  const client = createClient(url, key, { auth: { persistSession: false } });
  try {
    const { error } = await client
      .from("scoring_rule_versions")
      .select("version")
      .limit(1);
    if (error) {
      if (hasCloudSqlConfig() && pool) {
        console.log("[VerifiRent] Using live Cloud SQL PostgreSQL + PostGIS database");
        db = createCloudSqlDb(pool);
      } else {
        console.warn(
          `[AI Studio] Supabase unavailable (${error.message}) — running with in-memory mock database`,
        );
        db = createMockDb();
      }
    } else {
      db = client;
    }
  } catch (err) {
    if (hasCloudSqlConfig() && pool) {
      console.log("[VerifiRent] Using live Cloud SQL PostgreSQL + PostGIS database");
      db = createCloudSqlDb(pool);
    } else {
      console.warn(
        "[AI Studio] Supabase connection failed — running with in-memory mock database",
        err,
      );
      db = createMockDb();
    }
  }
} else if (hasCloudSqlConfig() && pool) {
  console.log("[VerifiRent] Connected to Cloud SQL PostgreSQL + PostGIS");
  db = createCloudSqlDb(pool);
} else {
  console.warn(
    "[AI Studio] No live Postgres config set — running with in-memory mock database",
  );
  db = createMockDb();
}

const app = createApp(db);
const port = Number(process.env.PORT) || 3000;

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`VerifiRent API running on http://0.0.0.0:${port}/v1`);
});
