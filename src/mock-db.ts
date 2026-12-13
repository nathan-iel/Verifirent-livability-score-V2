import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FLOOD_AREAS,
  MOBILE_TOWERS,
  NEIGHBOURHOODS,
  POWER_BANDS,
  SCORING_RULES,
  SCORING_RULE_VERSIONS,
  WATER_FEATURES,
} from "./lagos-seed.js";

type Row = Record<string, unknown>;

function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function createMockDb(): SupabaseClient {
  const tables: Record<string, Row[]> = {
    scoring_rule_versions: SCORING_RULE_VERSIONS.map((r) => ({ ...r })),
    scoring_rules: SCORING_RULES.map((r) => ({ ...r })),
    neighbourhoods: NEIGHBOURHOODS.map(({ id, name, lga, city }) => ({ id, name, lga, city })),
    locations: [],
    geocode_cache: [],
    source_records: [],
    livability_scores: [],
    dimension_scores: [],
    power_band_areas: POWER_BANDS.map((r) => ({ ...r })),
    flood_prone_areas: FLOOD_AREAS.map((r) => ({ ...r })),
    water_features: WATER_FEATURES.map((r) => ({ ...r })),
    water_tiles_done: [{ box: "6.35,2.68,6.72,4.38", features: WATER_FEATURES.length }],
    mobile_towers: MOBILE_TOWERS.map((r) => ({ ...r })),
    location_reports: [],
  };

  function toLocationView(loc: Row): Row {
    const area = NEIGHBOURHOODS.find((n) => n.id === loc.neighbourhood_id);
    return {
      id: loc.id,
      address: loc.address ?? null,
      formatted_address: loc.formatted_address ?? null,
      lat: loc.lat,
      lng: loc.lng,
      cell: loc.cell,
      neighbourhood_id: loc.neighbourhood_id ?? null,
      neighbourhood_name: area?.name ?? null,
      lga: area?.lga ?? null,
      city: area?.city ?? "Lagos",
      geocode_source: loc.geocode_source,
      geocode_confidence: loc.geocode_confidence,
      geocoded_at: loc.geocoded_at,
      created_at: loc.created_at,
    };
  }

  function getRows(table: string): Row[] {
    if (table === "location_view") {
      return (tables.locations ?? []).map(toLocationView);
    }
    return tables[table] ?? [];
  }

  function applySelect(table: string, rows: Row[], selectCols?: string): Row[] {
    if (table === "livability_scores" && selectCols?.includes("dimension_scores(*)")) {
      const dimRows = tables.dimension_scores ?? [];
      return rows.map((r) => ({
        ...r,
        dimension_scores: dimRows.filter((d) => d.livability_score_id === r.id),
      }));
    }
    return rows.map((r) => ({ ...r }));
  }

  function makeSelectChain(table: string, selectCols?: string) {
    const predicates: Array<(row: Row) => boolean> = [];
    let orderSpec: { col: string; ascending: boolean } | null = null;
    let limitCount: number | null = null;

    const execute = (): Row[] => {
      let rows = getRows(table).filter((r) => predicates.every((fn) => fn(r)));
      if (orderSpec) {
        const { col, ascending } = orderSpec;
        rows = [...rows].sort((a, b) => {
          const av = String(a[col] ?? "");
          const bv = String(b[col] ?? "");
          return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (limitCount !== null) {
        rows = rows.slice(0, limitCount);
      }
      return applySelect(table, rows, selectCols);
    };

    const chain = {
      eq(col: string, val: unknown) {
        predicates.push((r) => r[col] === val);
        return chain;
      },
      in(col: string, vals: unknown[]) {
        const set = new Set(vals);
        predicates.push((r) => set.has(r[col]));
        return chain;
      },
      gt(col: string, val: unknown) {
        predicates.push((r) => String(r[col] ?? "") > String(val ?? ""));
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
        const rows = execute();
        return { data: rows[0] ?? null, error: null };
      },
      async single() {
        const rows = execute();
        if (!rows[0]) {
          return { data: null, error: { message: `Row not found in ${table}` } };
        }
        return { data: rows[0], error: null };
      },
      then<TResult1 = { data: Row[]; error: null }>(
        onfulfilled?: ((value: { data: Row[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
      ) {
        return Promise.resolve({ data: execute(), error: null as null }).then(onfulfilled);
      },
    };
    return chain;
  }

  function makeMutationChain(savedRows: Row[]) {
    return {
      select(_cols?: string) {
        return {
          async single() {
            return savedRows[0]
              ? { data: savedRows[0], error: null }
              : { data: null, error: { message: "Insert failed" } };
          },
          async maybeSingle() {
            return { data: savedRows[0] ?? null, error: null };
          },
          then<TResult1 = { data: Row[]; error: null }>(
            onfulfilled?: ((value: { data: Row[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
          ) {
            return Promise.resolve({ data: savedRows, error: null as null }).then(onfulfilled);
          },
        };
      },
      then<TResult1 = { data: Row[]; error: null }>(
        onfulfilled?: ((value: { data: Row[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
      ) {
        return Promise.resolve({ data: savedRows, error: null as null }).then(onfulfilled);
      },
    };
  }

  const db = {
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: [] }, error: null }),
      },
    },
    async rpc(fn: string, params: Record<string, unknown> = {}) {
      if (fn === "find_neighbourhood") {
        const lat = Number(params.p_lat);
        const lng = Number(params.p_lng);
        const match = NEIGHBOURHOODS.find(
          ({ bounds: [s, w, n, e] }) => lat >= s && lat <= n && lng >= w && lng <= e,
        );
        return {
          data: match ? [{ id: match.id, name: match.name, lga: match.lga }] : [],
          error: null,
        };
      }

      if (fn === "upsert_location") {
        const locations = tables.locations!;
        const addressKey = String(params.p_address_key);
        const now = new Date().toISOString();
        let existing = locations.find((l) => l.address_key === addressKey);
        if (existing) {
          existing.formatted_address = params.p_formatted_address ?? null;
          existing.lat = params.p_lat;
          existing.lng = params.p_lng;
          existing.cell = params.p_cell;
          existing.neighbourhood_id = params.p_neighbourhood_id;
          existing.geocode_source = params.p_source;
          existing.geocode_confidence = params.p_confidence;
          existing.provider_place_id = params.p_place_id ?? null;
          existing.geocoded_at = now;
          existing.updated_at = now;
        } else {
          existing = {
            id: randomUUID(),
            address_key: addressKey,
            address: params.p_address ?? null,
            formatted_address: params.p_formatted_address ?? null,
            lat: params.p_lat,
            lng: params.p_lng,
            cell: params.p_cell,
            neighbourhood_id: params.p_neighbourhood_id,
            geocode_source: params.p_source,
            geocode_confidence: params.p_confidence,
            provider_place_id: params.p_place_id ?? null,
            geocoded_at: now,
            created_at: now,
            updated_at: now,
          };
          locations.push(existing);
        }
        return { data: [toLocationView(existing)], error: null };
      }

      if (fn === "nearby_power_bands") {
        const lat = Number(params.p_lat);
        const lng = Number(params.p_lng);
        const radius = Number(params.p_radius_m ?? 2500);
        const rows = POWER_BANDS.map((b) => ({
          ...b,
          distance_m: distanceMeters(lat, lng, b.lat, b.lng),
        }))
          .filter((b) => b.distance_m <= radius)
          .sort((a, b) => a.distance_m - b.distance_m)
          .slice(0, 20);
        return { data: rows, error: null };
      }

      if (fn === "nearby_flood_areas") {
        const lat = Number(params.p_lat);
        const lng = Number(params.p_lng);
        const rows = FLOOD_AREAS.filter((f) => f.lat !== null && f.lng !== null)
          .map((f) => ({
            id: f.id,
            name: f.name,
            scope: f.scope,
            warning: f.warning,
            source_url: f.source_url,
            source_date: f.source_date,
            distance_m: distanceMeters(lat, lng, f.lat!, f.lng!),
          }))
          .filter((f) => f.distance_m <= (f.scope === "street" ? 300 : 1000))
          .sort((a, b) => a.distance_m - b.distance_m);
        return { data: rows, error: null };
      }

      if (fn === "nearby_water") {
        const lat = Number(params.p_lat);
        const lng = Number(params.p_lng);
        const radius = Number(params.p_radius_m ?? 200);
        const rows = WATER_FEATURES.map((w) => ({
          id: w.id,
          kind: w.kind,
          name: w.name,
          distance_m: distanceMeters(lat, lng, w.lat, w.lng),
        }))
          .filter((w) => w.distance_m <= radius)
          .sort((a, b) => a.distance_m - b.distance_m)
          .slice(0, 10);
        return { data: rows, error: null };
      }

      if (fn === "nearby_mobile_towers") {
        const lat = Number(params.p_lat);
        const lng = Number(params.p_lng);
        const radius = Number(params.p_radius_m ?? 1000);
        const rows = MOBILE_TOWERS.map((t) => ({
          id: t.id,
          operator: t.operator,
          radio: t.radio,
          distance_m: distanceMeters(lat, lng, t.lat, t.lng),
          fetched_at: t.fetched_at,
        }))
          .filter((t) => t.distance_m <= radius)
          .sort((a, b) => a.distance_m - b.distance_m)
          .slice(0, 200);
        return { data: rows, error: null };
      }

      return { data: null, error: { message: `Unknown rpc: ${fn}` } };
    },
    from(table: string) {
      if (!tables[table] && table !== "location_view") {
        tables[table] = [];
      }
      return {
        select(cols?: string) {
          return makeSelectChain(table, cols);
        },
        insert(input: Row | Row[]) {
          const items = Array.isArray(input) ? input : [input];
          const target = tables[table]!;
          const now = new Date().toISOString();
          const saved = items.map((item) => {
            const row: Row = {
              id: (item.id as string | undefined) ?? randomUUID(),
              created_at: (item.created_at as string | undefined) ?? now,
              ...(table === "livability_scores"
                ? { computed_at: (item.computed_at as string | undefined) ?? now }
                : {}),
              ...(table === "location_reports"
                ? { status: (item.status as string | undefined) ?? "pending" }
                : {}),
              ...item,
            };
            target.push(row);
            return row;
          });
          return makeMutationChain(saved);
        },
        upsert(input: Row | Row[], opts?: { onConflict?: string }) {
          const items = Array.isArray(input) ? input : [input];
          const target = tables[table]!;
          const conflictCols = opts?.onConflict
            ? opts.onConflict.split(",").map((s) => s.trim())
            : table === "geocode_cache"
              ? ["query_key"]
              : ["id"];
          const now = new Date().toISOString();
          const saved = items.map((item) => {
            const existingIdx = target.findIndex((r) =>
              conflictCols.every((c) => r[c] !== undefined && r[c] === item[c]),
            );
            if (existingIdx >= 0) {
              const updated: Row = { ...target[existingIdx], ...item };
              target[existingIdx] = updated;
              return updated;
            }
            const row: Row = {
              id: (item.id as string | undefined) ?? randomUUID(),
              created_at: now,
              ...item,
            };
            target.push(row);
            return row;
          });
          return makeMutationChain(saved);
        },
      };
    },
  };

  return db as unknown as SupabaseClient;
}
