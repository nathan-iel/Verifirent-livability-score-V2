import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createApp, type AppDeps } from "../src/app.js";
import type { GeocodeResult } from "../src/geocode.js";
import { getFlood } from "../src/flood.js";

const LOC_ID = "14d4860f-2bdc-4155-8390-cf709b8701c4";
const AREA_ID = "851a2e67-41c1-4e93-8178-1cabd663d700";

function makeMockDb(opts?: {
  cachedGeocode?: GeocodeResult;
  neighbourhoodFound?: boolean;
  locationRow?: Record<string, unknown> | null;
  waterTileQueries?: { count: number };
}) {
  const upserts: Array<{ table: string; row: Record<string, unknown> }> = [];
  const neighbourhoodFound = opts?.neighbourhoodFound ?? true;
  const locationRow =
    opts?.locationRow === undefined
      ? {
          id: LOC_ID,
          address: "Otubu street, Agege Lagos",
          formatted_address: "Otubu Street, Agege, Lagos, Nigeria",
          lat: 6.6229,
          lng: 3.3203,
          cell: "88589c9869fffff",
          neighbourhood_name: "Agege",
          lga: "Agege",
          city: "Lagos",
          geocode_source: "google",
          geocode_confidence: "high",
        }
      : opts.locationRow;

  const db = {
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: [] }, error: null }),
      },
    },
    rpc: async (fn: string, params: Record<string, unknown>) => {
      if (fn === "find_neighbourhood") {
        return {
          data: neighbourhoodFound ? [{ id: AREA_ID }] : [],
          error: null,
        };
      }
      if (fn === "upsert_location") {
        return {
          data: [
            {
              id: LOC_ID,
              address: params.p_address,
              formatted_address: params.p_formatted_address,
              lat: params.p_lat,
              lng: params.p_lng,
              cell: params.p_cell,
              neighbourhood_name: "Agege",
              lga: "Agege",
              city: "Lagos",
              geocode_source: params.p_source,
              geocode_confidence: params.p_confidence,
            },
          ],
          error: null,
        };
      }
      if (fn === "nearby_flood_areas") {
        return { data: [], error: null };
      }
      if (fn === "nearby_water") {
        return { data: [], error: null };
      }
      return { data: null, error: { message: `Unknown rpc: ${fn}` } };
    },
    from: (table: string) => ({
      select: () => {
        const filters: Record<string, unknown> = {};
        const chain = {
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return chain;
          },
          gt: () => chain,
          maybeSingle: async () => {
            if (table === "geocode_cache") {
              return {
                data: opts?.cachedGeocode ? { result: opts.cachedGeocode } : null,
                error: null,
              };
            }
            if (table === "location_view") {
              return { data: locationRow, error: null };
            }
            if (table === "source_records") {
              return {
                data: {
                  id: "5acf1bae-d5a3-4528-b811-3e7ddb577d8a",
                  value: { metres: 12 },
                  fetched_at: "2026-12-01T00:00:00.000Z",
                },
                error: null,
              };
            }
            return { data: null, error: null };
          },
          single: async () => {
            if (table === "scoring_rule_versions") {
              return { data: { version: "v1", min_dimensions: 2 }, error: null };
            }
            if (table === "scoring_rules") {
              return {
                data: {
                  config: {
                    start: 100,
                    penalties: {
                      flood_prone_area: 40,
                      low_elevation: 25,
                      near_water: 15,
                    },
                    low_elevation_m: 5,
                    near_water_m: 200,
                  },
                },
                error: null,
              };
            }
            return { data: null, error: null };
          },
          then: (resolve: (val: unknown) => void) => {
            if (table === "flood_prone_areas") {
              resolve({
                data: [{ lga: "Eti Osa", warning: "NIHSA AFO 2025" }],
                error: null,
              });
              return;
            }
            if (table === "water_tiles_done") {
              if (opts?.waterTileQueries) opts.waterTileQueries.count++;
              resolve({
                data: [{ box: "6.35,3.25,6.65,3.55" }],
                error: null,
              });
              return;
            }
            resolve({ data: [], error: null });
          },
        };
        return chain;
      },
      upsert: async (row: Record<string, unknown>) => {
        upserts.push({ table, row });
        return { data: null, error: null };
      },
    }),
  } as unknown as SupabaseClient;

  return { db, upserts };
}

function makeDeps(overrides?: Partial<AppDeps>): AppDeps {
  return {
    geocodeAny: async () => null,
    getCommute: async () => ({
      dimension: "commute_traffic",
      status: "available",
      score: 77,
      explanation: "Ok",
      inputs: { avg_minutes: 43, hubs: [] },
      sourceName: "Google Maps",
      sourceIds: ["google_routes"],
      sourceRecordIds: ["5acf1bae-d5a3-4528-b811-3e7ddb577d8a"],
      lastUpdated: "2026-12-01T00:00:00.000Z",
      confidence: "high",
      ruleVersion: "v1",
      fromCache: true,
    }),
    getElectricity: async () => ({
      dimension: "electricity",
      status: "unavailable",
      score: null,
      explanation: "No data",
      ruleVersion: "v1",
    }),
    getFlood: async () => ({
      dimension: "flood_risk",
      status: "available",
      score: 100,
      explanation: "Safe",
      inputs: {},
      sourceName: "Official flood warnings",
      sourceIds: ["flood_prone_areas"],
      sourceRecordIds: [],
      lastUpdated: "2026-12-01",
      confidence: "high",
      ruleVersion: "v1",
    }),
    getMobileNetwork: async () => ({
      dimension: "mobile_network",
      status: "unavailable",
      score: null,
      explanation: "No mapped phone masts found within 1000 m yet.",
      ruleVersion: "v1",
    }),
    getLivability: async (_db, loc, refresh) => ({
      locationId: loc.id,
      scoreId: AREA_ID,
      overall: 88,
      confidence: "medium",
      partial: true,
      availableCount: 3,
      note: "Based on 3 of 4 parts.",
      weights: {
        commute_traffic: 0.25,
        electricity: 0.25,
        flood_risk: 0.25,
        mobile_network: 0.25,
      },
      ruleVersion: "v1",
      computedAt: "2026-12-01T00:00:00.000Z",
      fromSaved: !refresh,
      dimensions: [],
    }),
    ...overrides,
  };
}

describe("HTTP API routes", () => {
  it("serves the search UI on / and sets CORS headers on /v1", async () => {
    const { db } = makeMockDb();
    const app = createApp(db, makeDeps());

    const home = await app.request("/");
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await home.text(), /VerifiRent/);

    const corsRes = await app.request("/v1/health", {
      headers: { Origin: "http://localhost:3000" },
    });
    assert.equal(corsRes.headers.get("access-control-allow-origin"), "*");
  });

  it("returns health status", async () => {
    const { db } = makeMockDb();
    const app = createApp(db, makeDeps());
    const res = await app.request("/v1/health");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "ok", database: "connected" });
  });

  it("rejects invalid body and outside-Lagos coordinates", async () => {
    const { db } = makeMockDb({ neighbourhoodFound: false });
    const app = createApp(db, makeDeps());

    const bad = await app.request("/v1/geocode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: "ab" }),
    });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, "INVALID_BODY");

    const outside = await app.request("/v1/geocode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: 9.0765, lng: 7.3986 }),
    });
    assert.equal(outside.status, 422);
    assert.equal((await outside.json()).code, "OUTSIDE_COVERAGE");
  });

  it("returns 422 ADDRESS_NOT_FOUND when geocoder finds nothing", async () => {
    const { db } = makeMockDb();
    const app = createApp(db, makeDeps({ geocodeAny: async () => null }));

    const res = await app.request("/v1/geocode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: "Otubu street, Agege Lagos" }),
    });
    assert.equal(res.status, 422);
    assert.equal((await res.json()).code, "ADDRESS_NOT_FOUND");
  });

  it("caches low-confidence OSM results for 7 days instead of 90", async () => {
    const { db, upserts } = makeMockDb();
    const app = createApp(
      db,
      makeDeps({
        geocodeAny: async () => ({
          lat: 6.6229,
          lng: 3.3203,
          formattedAddress: "Agege, Lagos, Nigeria",
          state: "Lagos",
          confidence: "low",
          source: "openstreetmap",
        }),
      }),
    );

    const before = Date.now();
    const res = await app.request("/v1/geocode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: "Agege, Lagos" }),
    });
    assert.equal(res.status, 200);
    assert.equal(upserts.length, 1);
    const expiresMs = new Date(upserts[0]!.row.expires_at as string).getTime();
    const days = (expiresMs - before) / 86_400_000;
    assert.ok(days > 6.9 && days < 7.1, `expected ~7 days, got ${days}`);
  });

  it("shapes /dimensions/:dimension consistently and rejects unknown dimensions", async () => {
    const { db } = makeMockDb();
    const app = createApp(db, makeDeps());

    const commuteRes = await app.request(`/v1/locations/${LOC_ID}/dimensions/commute_traffic`);
    assert.equal(commuteRes.status, 200);
    const body = await commuteRes.json();
    assert.equal(body.sourceUrl, null);
    assert.deepEqual(body.sourceIds, ["google_routes"]);
    assert.equal("fromCache" in body, false);

    const mobileRes = await app.request(`/v1/locations/${LOC_ID}/dimensions/mobile_network`);
    assert.equal(mobileRes.status, 200);
    assert.equal((await mobileRes.json()).dimension, "mobile_network");

    const unknownRes = await app.request(`/v1/locations/${LOC_ID}/dimensions/noise`);
    assert.equal(unknownRes.status, 404);
    assert.equal((await unknownRes.json()).code, "NOT_BUILT_YET");
  });

  it("forwards refresh=true on /score", async () => {
    const { db } = makeMockDb();
    const app = createApp(db, makeDeps());

    const cached = await app.request(`/v1/locations/${LOC_ID}/score`);
    assert.equal(cached.status, 200);
    assert.equal((await cached.json()).fromSaved, true);

    const refreshed = await app.request(`/v1/locations/${LOC_ID}/score?refresh=true`);
    assert.equal(refreshed.status, 200);
    assert.equal((await refreshed.json()).fromSaved, false);
  });
});

describe("flood LGA matching and water tile cache", () => {
  it("matches LGA names regardless of hyphenation and caches water tiles per client", async () => {
    const waterTileQueries = { count: 0 };
    const { db } = makeMockDb({ waterTileQueries });

    const first = await getFlood(db, 6.4474, 3.4723, "Eti-Osa");
    const second = await getFlood(db, 6.4474, 3.4723, "Eti-Osa");

    assert.match(first.explanation, /Eti-Osa LGA as a whole was mentioned in NIHSA AFO 2025/);
    assert.equal(first.confidence, "high");
    assert.equal(second.confidence, "high");
    assert.equal(waterTileQueries.count, 1);
  });
});
