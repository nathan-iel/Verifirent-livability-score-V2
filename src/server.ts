import { serve } from "@hono/node-server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createApp } from "./app.js";
import { createMockDb } from "./mock-db.js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

let db: SupabaseClient;
if (url && key) {
  db = createClient(url, key, { auth: { persistSession: false } });
} else {
  console.warn(
    "[AI Studio] SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set — running with in-memory mock database",
  );
  db = createMockDb();
}

const app = createApp(db);
const port = Number(process.env.PORT) || 3000;

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`VerifiRent API running on http://0.0.0.0:${port}/v1`);
});
