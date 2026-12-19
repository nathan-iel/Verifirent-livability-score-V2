import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createCloudSqlDb } from "../cloudsql-db.js";
import { hasCloudSqlConfig, pool } from "./index.js";
import { createMockDb } from "../mock-db.js";

export type DatabaseMode = "supabase" | "cloudsql" | "mock";

export type DatabaseConnection = {
  db: SupabaseClient;
  mode: DatabaseMode;
};

const RETRY_COOLDOWN_MS = 30_000;

let cachedPermanent: DatabaseConnection | null = null;
let cachedFallback: { conn: DatabaseConnection; expiresAt: number } | null = null;
let inFlightPromise: Promise<DatabaseConnection> | null = null;

async function resolveDatabase(): Promise<DatabaseConnection> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (url && key) {
    const client = createClient(url, key, { auth: { persistSession: false } });
    try {
      const { error } = await client
        .from("scoring_rule_versions")
        .select("version")
        .limit(1);
      if (!error) {
        const conn: DatabaseConnection = { db: client, mode: "supabase" };
        cachedPermanent = conn;
        cachedFallback = null;
        return conn;
      }
      if (hasCloudSqlConfig() && pool) {
        console.log("[VerifiRent] Using live Cloud SQL PostgreSQL + PostGIS database");
        const conn: DatabaseConnection = { db: createCloudSqlDb(pool), mode: "cloudsql" };
        cachedPermanent = conn;
        return conn;
      }
      console.warn(
        `[VerifiRent] Supabase unavailable (${error.message}) — running with in-memory mock database`,
      );
      const conn: DatabaseConnection = { db: createMockDb(), mode: "mock" };
      cachedFallback = { conn, expiresAt: Date.now() + RETRY_COOLDOWN_MS };
      return conn;
    } catch (err) {
      if (hasCloudSqlConfig() && pool) {
        console.log("[VerifiRent] Using live Cloud SQL PostgreSQL + PostGIS database");
        const conn: DatabaseConnection = { db: createCloudSqlDb(pool), mode: "cloudsql" };
        cachedPermanent = conn;
        return conn;
      }
      console.warn(
        "[VerifiRent] Supabase connection failed — running with in-memory mock database",
        err,
      );
      const conn: DatabaseConnection = { db: createMockDb(), mode: "mock" };
      cachedFallback = { conn, expiresAt: Date.now() + RETRY_COOLDOWN_MS };
      return conn;
    }
  }

  if (hasCloudSqlConfig() && pool) {
    console.log("[VerifiRent] Connected to Cloud SQL PostgreSQL + PostGIS");
    const conn: DatabaseConnection = { db: createCloudSqlDb(pool), mode: "cloudsql" };
    cachedPermanent = conn;
    return conn;
  }

  console.warn(
    "[VerifiRent] No live Postgres config set — running with in-memory mock database",
  );
  const conn: DatabaseConnection = { db: createMockDb(), mode: "mock" };
  cachedPermanent = conn;
  return conn;
}

export async function getDatabase(): Promise<DatabaseConnection> {
  if (cachedPermanent) return cachedPermanent;
  if (cachedFallback && Date.now() < cachedFallback.expiresAt) {
    return cachedFallback.conn;
  }
  if (!inFlightPromise) {
    inFlightPromise = resolveDatabase().finally(() => {
      inFlightPromise = null;
    });
  }
  return inFlightPromise;
}
