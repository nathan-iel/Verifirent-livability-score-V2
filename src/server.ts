import "dotenv/config";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { getDatabase } from "./db/connect.js";

const { db } = await getDatabase();
const app = createApp(db);
const port = Number(process.env.PORT) || 3000;

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`VerifiRent API running on http://0.0.0.0:${port}/v1`);
});
