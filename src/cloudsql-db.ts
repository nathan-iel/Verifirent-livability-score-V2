import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DATA_SOURCES,
  FLOOD_AREAS,
  MOBILE_TOWERS,
  NEIGHBOURHOODS,
  POWER_BANDS,
  SCORING_RULES,
  SCORING_RULE_VERSIONS,
  WATER_FEATURES,
} from "./lagos-seed.js";

type Row = Record<string, unknown>;

const VALID_IDENT = /^[a-z_][a-z0-9_]*$/;

const TABLE_COLUMNS: Record<string, Set<string>> = {
  data_sources: new Set(["id", "name", "dimension", "url", "licence", "attribution", "max_age_days", "last_success_at", "last_error", "created_at"]),
  scoring_rule_versions: new Set(["version", "min_dimensions", "active", "notes", "created_at"]),
  scoring_rules: new Set(["version", "dimension", "weight", "config"]),
  neighbourhoods: new Set(["id", "name", "lga", "city", "south", "west", "north", "east", "source_id", "created_at"]),
  locations: new Set(["id", "address_key", "address", "formatted_address", "lat", "lng", "cell", "neighbourhood_id", "geocode_source", "geocode_confidence", "provider_place_id", "geocoded_at", "created_at", "updated_at"]),
  geocode_cache: new Set(["query_key", "provider", "result", "expires_at", "created_at"]),
  source_records: new Set(["id", "source_id", "dimension", "external_id", "cell", "value", "observed_at", "fetched_at"]),
  livability_scores: new Set(["id", "location_id", "cell", "overall", "partial", "available_count", "confidence", "rule_version", "computed_at"]),
  dimension_scores: new Set(["id", "livability_score_id", "dimension", "status", "score", "explanation", "inputs", "source_ids", "source_record_ids", "last_updated", "confidence", "source_name", "part", "stale"]),
  power_band_areas: new Set(["id", "name", "feeder_location", "disco", "feeder_name", "band", "promised_hours", "effective_month", "source_type", "source_id", "source_url", "notes", "lat", "lng", "geocode_status", "created_at"]),
  flood_prone_areas: new Set(["id", "name", "scope", "lga", "warning", "source_id", "source_url", "source_date", "lat", "lng", "geocode_status", "created_at"]),
  water_features: new Set(["id", "osm_id", "kind", "name", "lat", "lng", "source_id", "fetched_at"]),
  water_tiles_done: new Set(["box", "features", "done_at"]),
  mobile_towers: new Set(["id", "external_id", "operator", "radio", "lat", "lng", "source_id", "fetched_at"]),
  location_reports: new Set(["id", "location_id", "user_uid", "category", "reported_band", "description", "evidence_url", "status", "created_at"]),
};

const JSONB_COLUMNS = new Set([
  "config",
  "result",
  "value",
  "inputs",
  "source_ids",
  "source_record_ids",
  "part",
]);

function normalizeRow(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      out[k] = v.toISOString();
    } else if (k === "distance_m" && v !== null && v !== undefined) {
      out[k] = Number(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function serializeParam(col: string, val: unknown): unknown {
  if (val === undefined) return null;
  if (JSONB_COLUMNS.has(col) && val !== null) {
    return JSON.stringify(val);
  }
  return val;
}

function assertIdent(name: string): string {
  if (!VALID_IDENT.test(name)) {
    throw new Error(`Invalid SQL identifier: ${name}`);
  }
  return name;
}

export function createCloudSqlDb(pool: Pool): SupabaseClient {
  let seedPromise: Promise<void> | null = null;

  async function ensureSeeded(): Promise<void> {
    if (!seedPromise) {
      seedPromise = (async () => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");

          for (const ds of DATA_SOURCES) {
            await client.query(
              `INSERT INTO data_sources (id, name, dimension, url, licence, attribution, max_age_days)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (id) DO NOTHING`,
              [ds.id, ds.name, ds.dimension, ds.url, ds.licence, ds.attribution, ds.max_age_days],
            );
          }

          for (const v of SCORING_RULE_VERSIONS) {
            await client.query(
              `INSERT INTO scoring_rule_versions (version, min_dimensions, active, notes)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (version) DO NOTHING`,
              [v.version, v.min_dimensions, v.active, v.notes],
            );
          }

          for (const r of SCORING_RULES) {
            await client.query(
              `INSERT INTO scoring_rules (version, dimension, weight, config)
               VALUES ($1, $2, $3, $4::jsonb)
               ON CONFLICT (version, dimension) DO NOTHING`,
              [r.version, r.dimension, r.weight, JSON.stringify(r.config)],
            );
          }

          for (const n of NEIGHBOURHOODS) {
            await client.query(
              `INSERT INTO neighbourhoods (id, name, lga, city, south, west, north, east, source_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
               ON CONFLICT (id) DO UPDATE SET
                 name = EXCLUDED.name,
                 lga = EXCLUDED.lga,
                 south = EXCLUDED.south,
                 west = EXCLUDED.west,
                 north = EXCLUDED.north,
                 east = EXCLUDED.east`,
              [n.id, n.name, n.lga, n.city, n.bounds[0], n.bounds[1], n.bounds[2], n.bounds[3], "lagos_lga_bounds"],
            );
          }

          for (const b of POWER_BANDS) {
            await client.query(
              `INSERT INTO power_band_areas
                 (id, name, disco, feeder_name, band, promised_hours, effective_month, source_type, source_id, source_url, lat, lng, geocode_status)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'nerc_band_lists', $9, $10, $11, 'found')
               ON CONFLICT (id) DO NOTHING`,
              [
                b.id,
                b.name,
                b.disco,
                b.feeder_name,
                b.band,
                b.promised_hours,
                b.effective_month,
                b.source_type,
                b.source_url,
                b.lat,
                b.lng,
              ],
            );
          }

          for (const f of FLOOD_AREAS) {
            await client.query(
              `INSERT INTO flood_prone_areas
                 (id, name, scope, lga, warning, source_id, source_url, source_date, lat, lng, geocode_status)
               VALUES ($1, $2, $3, $4, $5, 'flood_prone_areas', $6, $7, $8, $9, 'found')
               ON CONFLICT (id) DO NOTHING`,
              [f.id, f.name, f.scope, f.lga, f.warning, f.source_url, f.source_date, f.lat, f.lng],
            );
          }

          for (const w of WATER_FEATURES) {
            await client.query(
              `INSERT INTO water_features (id, osm_id, kind, name, lat, lng, source_id)
               VALUES ($1, $2, $3, $4, $5, $6, 'osm_water')
               ON CONFLICT (id) DO NOTHING`,
              [w.id, w.osm_id, w.kind, w.name, w.lat, w.lng],
            );
          }

          // Remove coarse full-Lagos placeholder tile so unseeded squares trigger live Overpass hydration,
          // while recording fine 0.02-deg tiles for our verified seeded water corridors.
          await client.query(
            `DELETE FROM water_tiles_done WHERE box = $1`,
            ["6.35,2.68,6.72,4.38"],
          );
          const seededBoxes = new Map<string, number>();
          for (const w of WATER_FEATURES) {
            const s = Math.floor(w.lat / 0.02) * 0.02;
            const west = Math.floor(w.lng / 0.02) * 0.02;
            const box = `${s.toFixed(4)},${west.toFixed(4)},${(s + 0.02).toFixed(4)},${(west + 0.02).toFixed(4)}`;
            seededBoxes.set(box, (seededBoxes.get(box) ?? 0) + 1);
          }
          for (const [box, count] of seededBoxes) {
            await client.query(
              `INSERT INTO water_tiles_done (box, features)
               VALUES ($1, $2)
               ON CONFLICT (box) DO UPDATE SET features = GREATEST(water_tiles_done.features, EXCLUDED.features)`,
              [box, count],
            );
          }

          for (const t of MOBILE_TOWERS) {
            await client.query(
              `INSERT INTO mobile_towers (id, external_id, operator, radio, lat, lng, source_id, fetched_at)
               VALUES ($1, $2, $3, $4, $5, $6, 'opencellid', $7)
               ON CONFLICT (id) DO NOTHING`,
              [t.id, t.external_id, t.operator, t.radio, t.lat, t.lng, t.fetched_at],
            );
          }

          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => undefined);
          seedPromise = null;
          throw err;
        } finally {
          client.release();
        }
      })();
    }
    return seedPromise;
  }

  function makeSelectChain(table: string, selectCols?: string) {
    type Predicate = { col: string; op: "=" | ">" | "IN"; val: unknown };
    const predicates: Predicate[] = [];
    let orderSpec: { col: string; ascending: boolean } | null = null;
    let limitCount: number | null = null;

    const execute = async (): Promise<{ data: Row[]; error: { message: string } | null }> => {
      try {
        await ensureSeeded();
        const params: unknown[] = [];
        const whereParts: string[] = [];

        for (const pred of predicates) {
          const col = assertIdent(pred.col);
          if (pred.op === "=") {
            params.push(pred.val);
            whereParts.push(`${col} = $${params.length}`);
          } else if (pred.op === ">") {
            params.push(pred.val);
            whereParts.push(`${col} > $${params.length}`);
          } else if (pred.op === "IN") {
            const arr = Array.isArray(pred.val) ? pred.val : [];
            if (arr.length === 0) {
              return { data: [], error: null };
            }
            params.push(arr);
            whereParts.push(`${col} = ANY($${params.length}::text[])`);
          }
        }

        const whereSql = whereParts.length ? `WHERE ${whereParts.join(" AND ")}` : "";
        const orderSql = orderSpec
          ? `ORDER BY ${assertIdent(orderSpec.col)} ${orderSpec.ascending ? "ASC" : "DESC"}`
          : "";
        const limitSql = limitCount !== null ? `LIMIT ${Math.max(0, Math.floor(limitCount))}` : "";

        let baseSql: string;
        if (table === "location_view") {
          baseSql = `SELECT * FROM (
            SELECT
              l.id,
              l.address,
              l.formatted_address,
              l.lat,
              l.lng,
              l.cell,
              l.neighbourhood_id,
              n.name AS neighbourhood_name,
              n.lga,
              COALESCE(n.city, 'Lagos') AS city,
              l.geocode_source,
              l.geocode_confidence,
              l.geocoded_at,
              l.created_at
            FROM locations l
            LEFT JOIN neighbourhoods n ON n.id = l.neighbourhood_id
          ) lv`;
        } else {
          baseSql = `SELECT * FROM ${assertIdent(table)}`;
        }

        const res = await pool.query(`${baseSql} ${whereSql} ${orderSql} ${limitSql}`, params);
        const rows = res.rows.map((r) => normalizeRow(r as Row));

        if (
          table === "livability_scores" &&
          selectCols?.includes("dimension_scores(*)") &&
          rows.length > 0
        ) {
          const scoreIds = rows.map((r) => String(r.id));
          const dimRes = await pool.query(
            `SELECT * FROM dimension_scores WHERE livability_score_id = ANY($1::text[])`,
            [scoreIds],
          );
          const dimRows = dimRes.rows.map((d) => normalizeRow(d as Row));
          for (const row of rows) {
            row.dimension_scores = dimRows.filter((d) => d.livability_score_id === row.id);
          }
        }

        return { data: rows, error: null };
      } catch (err) {
        return {
          data: [],
          error: { message: err instanceof Error ? err.message : String(err) },
        };
      }
    };

    const chain = {
      eq(col: string, val: unknown) {
        predicates.push({ col, op: "=", val });
        return chain;
      },
      in(col: string, vals: unknown[]) {
        predicates.push({ col, op: "IN", val: vals });
        return chain;
      },
      gt(col: string, val: unknown) {
        predicates.push({ col, op: ">", val });
        return chain;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderSpec = { col, ascending: opts?.ascending ?? true };
        return chain;
      },
      limit(n: number) {
        limitCount = n;
        return chain;
      },
      async maybeSingle() {
        const res = await execute();
        if (res.error) return { data: null, error: res.error };
        return { data: res.data[0] ?? null, error: null };
      },
      async single() {
        const res = await execute();
        if (res.error) return { data: null, error: res.error };
        if (!res.data[0]) {
          return { data: null, error: { message: `Row not found in ${table}` } };
        }
        return { data: res.data[0], error: null };
      },
      then<TResult1 = { data: Row[]; error: { message: string } | null }>(
        onfulfilled?: ((value: { data: Row[]; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
      ) {
        return execute().then(onfulfilled);
      },
    };
    return chain;
  }

  function makeMutationExecutor(
    run: () => Promise<{ data: Row[]; error: { message: string } | null }>,
  ) {
    let cachedPromise: Promise<{ data: Row[]; error: { message: string } | null }> | null = null;
    const exec = () => {
      if (!cachedPromise) cachedPromise = run();
      return cachedPromise;
    };

    return {
      select(_cols?: string) {
        return {
          async single() {
            const res = await exec();
            if (res.error) return { data: null, error: res.error };
            return res.data[0]
              ? { data: res.data[0], error: null }
              : { data: null, error: { message: "Insert failed" } };
          },
          async maybeSingle() {
            const res = await exec();
            if (res.error) return { data: null, error: res.error };
            return { data: res.data[0] ?? null, error: null };
          },
          then<TResult1 = { data: Row[]; error: { message: string } | null }>(
            onfulfilled?: ((value: { data: Row[]; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
          ) {
            return exec().then(onfulfilled);
          },
        };
      },
      then<TResult1 = { data: Row[]; error: { message: string } | null }>(
        onfulfilled?: ((value: { data: Row[]; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
      ) {
        return exec().then(onfulfilled);
      },
    };
  }

  async function runInsertOrUpsert(
    table: string,
    input: Row | Row[],
    upsertConflict?: string,
  ): Promise<{ data: Row[]; error: { message: string } | null }> {
    try {
      await ensureSeeded();
      const allowedCols = TABLE_COLUMNS[table];
      if (!allowedCols) {
        return { data: [], error: { message: `Unsupported table: ${table}` } };
      }

      const items = Array.isArray(input) ? input : [input];
      const saved: Row[] = [];

      for (const rawItem of items) {
        const item: Row = { ...rawItem };
        if (allowedCols.has("id") && !item.id) {
          item.id = randomUUID();
        }
        const cols = Object.keys(item).filter((k) => allowedCols.has(k) && item[k] !== undefined);
        const vals = cols.map((c) => serializeParam(c, item[c]));
        const placeholders = cols.map((c, idx) =>
          JSONB_COLUMNS.has(c) ? `$${idx + 1}::jsonb` : `$${idx + 1}`,
        );

        let conflictSql = "";
        if (upsertConflict !== undefined) {
          let conflictTarget: string;
          if (table === "geocode_cache") {
            conflictTarget = "query_key";
          } else if (table === "source_records") {
            conflictTarget = "external_id";
          } else if (table === "water_tiles_done") {
            conflictTarget = "box";
          } else {
            conflictTarget = upsertConflict
              .split(",")
              .map((c) => assertIdent(c.trim()))
              .join(", ");
          }
          const conflictSet = new Set(conflictTarget.split(",").map((s) => s.trim()));
          const updateCols = cols.filter((c) => c !== "id" && !conflictSet.has(c));
          conflictSql = updateCols.length
            ? `ON CONFLICT (${conflictTarget}) DO UPDATE SET ${updateCols
                .map((c) => `${c} = EXCLUDED.${c}`)
                .join(", ")}`
            : `ON CONFLICT (${conflictTarget}) DO NOTHING`;
        }

        const sql = `INSERT INTO ${assertIdent(table)} (${cols.join(", ")}) VALUES (${placeholders.join(", ")}) ${conflictSql} RETURNING *`;
        const res = await pool.query(sql, vals);
        if (res.rows[0]) {
          saved.push(normalizeRow(res.rows[0] as Row));
        }
      }

      return { data: saved, error: null };
    } catch (err) {
      return {
        data: [],
        error: { message: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  const db = {
    auth: {
      admin: {
        listUsers: async () => {
          try {
            await ensureSeeded();
            await pool.query("SELECT 1");
            return { data: { users: [] }, error: null };
          } catch (err) {
            return {
              data: { users: [] },
              error: { message: err instanceof Error ? err.message : String(err) },
            };
          }
        },
      },
    },
    async rpc(fn: string, params: Record<string, unknown> = {}) {
      try {
        await ensureSeeded();

        if (fn === "find_neighbourhood") {
          const lat = Number(params.p_lat);
          const lng = Number(params.p_lng);
          const res = await pool.query(
            `SELECT id, name, lga
             FROM neighbourhoods
             WHERE $1 BETWEEN south AND north
               AND $2 BETWEEN west AND east
             LIMIT 1`,
            [lat, lng],
          );
          return { data: res.rows.map((r) => normalizeRow(r as Row)), error: null };
        }

        if (fn === "upsert_location") {
          const id = randomUUID();
          const addressKey = String(params.p_address_key);
          const res = await pool.query(
            `WITH upserted AS (
               INSERT INTO locations (
                 id, address_key, address, formatted_address, lat, lng, cell,
                 neighbourhood_id, geocode_source, geocode_confidence, provider_place_id,
                 geocoded_at, created_at, updated_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), now(), now())
               ON CONFLICT (address_key) DO UPDATE SET
                 address = COALESCE(EXCLUDED.address, locations.address),
                 formatted_address = EXCLUDED.formatted_address,
                 lat = EXCLUDED.lat,
                 lng = EXCLUDED.lng,
                 cell = EXCLUDED.cell,
                 neighbourhood_id = EXCLUDED.neighbourhood_id,
                 geocode_source = EXCLUDED.geocode_source,
                 geocode_confidence = EXCLUDED.geocode_confidence,
                 provider_place_id = EXCLUDED.provider_place_id,
                 geocoded_at = now(),
                 updated_at = now()
               RETURNING *
             )
             SELECT
               u.id,
               u.address,
               u.formatted_address,
               u.lat,
               u.lng,
               u.cell,
               u.neighbourhood_id,
               n.name AS neighbourhood_name,
               n.lga,
               COALESCE(n.city, 'Lagos') AS city,
               u.geocode_source,
               u.geocode_confidence,
               u.geocoded_at,
               u.created_at
             FROM upserted u
             LEFT JOIN neighbourhoods n ON n.id = u.neighbourhood_id`,
            [
              id,
              addressKey,
              params.p_address ?? null,
              params.p_formatted_address ?? null,
              Number(params.p_lat),
              Number(params.p_lng),
              String(params.p_cell),
              params.p_neighbourhood_id ?? null,
              String(params.p_source ?? "pin"),
              String(params.p_confidence ?? "high"),
              params.p_place_id ?? null,
            ],
          );
          return { data: res.rows.map((r) => normalizeRow(r as Row)), error: null };
        }

        if (fn === "nearby_power_bands") {
          const lat = Number(params.p_lat);
          const lng = Number(params.p_lng);
          const radius = Number(params.p_radius_m ?? 2500);
          const res = await pool.query(
            `SELECT
               id, name, feeder_name, disco, band, promised_hours,
               source_type, source_url, effective_month,
               ST_Distance(
                 ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
                 ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
               ) AS distance_m
             FROM power_band_areas
             WHERE lat IS NOT NULL AND lng IS NOT NULL
               AND ST_DWithin(
                 ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
                 ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
                 $3
               )
             ORDER BY distance_m ASC
             LIMIT 20`,
            [lng, lat, radius],
          );
          return { data: res.rows.map((r) => normalizeRow(r as Row)), error: null };
        }

        if (fn === "nearby_flood_areas") {
          const lat = Number(params.p_lat);
          const lng = Number(params.p_lng);
          const res = await pool.query(
            `SELECT
               id, name, scope, warning, source_url, source_date,
               ST_Distance(
                 ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
                 ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
               ) AS distance_m
             FROM flood_prone_areas
             WHERE lat IS NOT NULL AND lng IS NOT NULL
               AND ST_DWithin(
                 ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
                 ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
                 CASE WHEN scope = 'street' THEN 300 ELSE 1000 END
               )
             ORDER BY distance_m ASC`,
            [lng, lat],
          );
          return { data: res.rows.map((r) => normalizeRow(r as Row)), error: null };
        }

        if (fn === "nearby_water") {
          const lat = Number(params.p_lat);
          const lng = Number(params.p_lng);
          const radius = Number(params.p_radius_m ?? 200);
          const res = await pool.query(
            `SELECT
               id, kind, name,
               ST_Distance(
                 ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
                 ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
               ) AS distance_m
             FROM water_features
             WHERE ST_DWithin(
               ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
               ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
               $3
             )
             ORDER BY distance_m ASC
             LIMIT 10`,
            [lng, lat, radius],
          );
          return { data: res.rows.map((r) => normalizeRow(r as Row)), error: null };
        }

        if (fn === "nearby_mobile_towers") {
          const lat = Number(params.p_lat);
          const lng = Number(params.p_lng);
          const radius = Number(params.p_radius_m ?? 1000);
          const res = await pool.query(
            `SELECT
               id, operator, radio, fetched_at,
               ST_Distance(
                 ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
                 ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
               ) AS distance_m
             FROM mobile_towers
             WHERE ST_DWithin(
               ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
               ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
               $3
             )
             ORDER BY distance_m ASC
             LIMIT 200`,
            [lng, lat, radius],
          );
          return { data: res.rows.map((r) => normalizeRow(r as Row)), error: null };
        }

        return { data: null, error: { message: `Unknown rpc: ${fn}` } };
      } catch (err) {
        return {
          data: null,
          error: { message: err instanceof Error ? err.message : String(err) },
        };
      }
    },
    from(table: string) {
      return {
        select(cols?: string) {
          return makeSelectChain(table, cols);
        },
        insert(input: Row | Row[]) {
          return makeMutationExecutor(() => runInsertOrUpsert(table, input));
        },
        upsert(input: Row | Row[], opts?: { onConflict?: string }) {
          return makeMutationExecutor(() =>
            runInsertOrUpsert(
              table,
              input,
              opts?.onConflict ?? (table === "geocode_cache" ? "query_key" : "id"),
            ),
          );
        },
      };
    },
  };

  return db as unknown as SupabaseClient;
}
