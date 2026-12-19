import { getRequestListener } from "@hono/node-server";
import { createApp } from "../src/app.js";
import { getDatabase, type DatabaseMode } from "../src/db/connect.js";

let cachedApp: { mode: DatabaseMode; app: ReturnType<typeof createApp> } | null = null;

async function getApp() {
  const { db, mode } = await getDatabase();
  if (!cachedApp || cachedApp.mode !== mode) {
    cachedApp = { mode, app: createApp(db) };
  }
  return cachedApp.app;
}

export default getRequestListener(async (req) => {
  const app = await getApp();
  return app.fetch(req);
});
