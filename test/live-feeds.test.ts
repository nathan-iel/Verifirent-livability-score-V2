import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createMockDb } from "../src/mock-db.js";
import { getElectricity } from "../src/electricity.js";
import { getFlood } from "../src/flood.js";
import { getMobileNetwork } from "../src/mobile.js";
import {
  getLivePowerStatus,
  matchAreaPowerStatus,
  parseNepawatchReports,
} from "../src/nepawatch.js";
import {
  hydrateOpenCelliD,
  mapNigeriaMnc,
  parseOpenCelliDResponse,
} from "../src/opencellid.js";
import {
  buildCorridorTargets,
  syncLagosCorridors,
} from "../src/sync-corridors.js";
import {
  hydrateOverpassWaterTile,
  parseOverpassWaterElements,
  tileBoxForPoint,
} from "../src/water.js";
import { buildAllowedNumberSet, buildNarrationPayload, validateNarrationNumbers } from "../src/narration.js";
import { enforceHonesty } from "../src/honesty.js";
import { shape } from "../src/score.js";
import { buildSurvivalSummary } from "../src/summary.js";

describe("NEPAWatch live power pairing", () => {
  it("parses reports, prioritizes local area match, and pairs cleanly alongside NERC Band A-E", async () => {
    const reports = parseNepawatchReports([
      {
        id: "nw-1",
        type: "out",
        location_area: "Ikorodu",
        location_name: "Benson Bus Stop",
        confirms: 4,
        created_at: "2026-12-13T14:00:00.000Z",
        source: "crowd",
      },
      {
        id: "nw-2",
        type: "bck",
        location_area: "Lekki Phase 1",
        location_name: "Admiralty Way",
        confirms: 7,
        created_at: "2026-12-13T14:15:00.000Z",
        source: "ai",
      },
    ]);
    assert.equal(reports.length, 2);

    const matched = matchAreaPowerStatus(
      reports,
      { address: "Admiralty Way, Lekki Phase 1", lga: "Eti-Osa" },
      new Date("2026-12-13T14:25:00.000Z").getTime(),
    );
    assert.ok(matched);
    assert.equal(matched.status, "restored");
    assert.equal(matched.area, "Lekki Phase 1");
    assert.equal(matched.match_scope, "area");
    assert.equal(matched.confirms, 7);
    assert.equal(matched.age_minutes, 10);

    let networkCalls = 0;
    const mockFetch = async () => {
      networkCalls++;
      return new Response(JSON.stringify(reports), { status: 200 });
    };

    const db = createMockDb();
    // First call hits mockFetch and caches in source_records; second call hits 20-min cache
    const first = await getElectricity(db, 6.44305, 3.45431, {
      lga: "Eti-Osa",
      address: "Admiralty Way, Lekki Phase 1",
      nepawatchFetch: mockFetch,
      nepawatchApiKey: "nw_test_key_valid",
    });
    const second = await getElectricity(db, 6.44305, 3.45431, {
      lga: "Eti-Osa",
      address: "Admiralty Way, Lekki Phase 1",
      nepawatchFetch: mockFetch,
      nepawatchApiKey: "nw_test_key_valid",
    });

    assert.equal(networkCalls, 1);
    assert.equal(first.status, "available");
    assert.equal(first.score, 90); // NERC Band A score remains authoritative
    assert.equal(second.score, 90);
    assert.match(first.explanation, /Live NEPAWatch \(Lekki Phase 1\): Power restored/);
    assert.ok(first.sourceIds?.includes("nepawatch"));

    // Verify all numbers in live_power_status are permitted by Gemini narration validator
    const part = enforceHonesty(shape(first as Record<string, unknown>));
    const scoreObj = {
      overall: 90,
      bandLabel: "Excellent" as const,
      availableCount: 1,
      note: "Based on 1 part.",
      ruleVersion: "v1",
      confidence: "high" as const,
      dimensions: [part],
    };
    const summary = buildSurvivalSummary({ id: "loc-1", address: "Admiralty Way", lga: "Eti-Osa" }, scoreObj);
    const allowed = buildAllowedNumberSet(buildNarrationPayload(scoreObj, summary));
    assert.equal(validateNarrationNumbers("Electricity scores 90 with 7 NEPAWatch confirmations.", allowed).valid, true);
  });

  it("falls back to city-wide Lagos report when suburb is absent from feed", async () => {
    const db = createMockDb();
    const res = await getLivePowerStatus(
      db,
      { address: "Broad Street, Marina", lga: "Lagos Island" },
      {
        apiKey: "nw_test_key",
        nowMs: new Date("2026-12-13T14:30:00.000Z").getTime(),
        fetchFn: async () =>
          new Response(
            JSON.stringify([
              {
                id: "nw-9",
                type: "out",
                location_area: "Agege",
                location_name: "Pen Cinema",
                confirms: 3,
                created_at: "2026-12-13T14:10:00.000Z",
              },
            ]),
            { status: 200 },
          ),
      },
    );
    assert.ok(res);
    assert.equal(res.match_scope, "lagos");
    assert.equal(res.status, "out");
  });
});

describe("OpenCelliD live MCC 621 mapping & on-demand mobile hydration", () => {
  it("maps Nigerian MNC codes to MTN, Airtel, Glo, 9mobile and filters out-of-Lagos cells", () => {
    assert.equal(mapNigeriaMnc(30), "MTN");
    assert.equal(mapNigeriaMnc(20), "Airtel");
    assert.equal(mapNigeriaMnc(50), "Glo");
    assert.equal(mapNigeriaMnc(60), "9mobile");
    assert.equal(mapNigeriaMnc(99), null);

    const towers = parseOpenCelliDResponse({
      cells: [
        { lat: 6.555, lon: 3.385, mcc: 621, mnc: 30, lac: 10, cellid: 1001, radio: "LTE" },
        { lat: 6.556, lon: 3.386, mcc: 621, mnc: 20, lac: 10, cellid: 1002, radio: "4G" },
        { lat: 9.076, lon: 7.398, mcc: 621, mnc: 30, lac: 10, cellid: 9999, radio: "LTE" }, // Abuja excluded
      ],
    });
    assert.equal(towers.length, 2);
    assert.equal(towers[0]!.operator, "MTN");
    assert.equal(towers[1]!.operator, "Airtel");
    assert.equal(towers[1]!.radio, "LTE");
  });

  it("hydrates empty mobile coverage via OpenCelliD and caches tile for 30 days", async () => {
    const upsertedTowers: Array<{ operator: string; radio: string; lat: number; lng: number }> = [];
    const sourceRecords: Record<string, unknown> = {};
    let httpCalls = 0;

    const db = {
      from: (table: string) => ({
        select: () => {
          let extId = "";
          const chain = {
            eq: (_col: string, val: unknown) => {
              extId = String(val);
              return chain;
            },
            gt: () => chain,
            maybeSingle: async () => ({
              data: sourceRecords[extId] ?? null,
              error: null,
            }),
            single: async () =>
              table === "scoring_rule_versions"
                ? { data: { version: "v1" }, error: null }
                : {
                    data: {
                      config: {
                        radius_m: 1000,
                        operator_points: { MTN: 15, Airtel: 15, Glo: 15, "9mobile": 15 },
                        density_max_points: 30,
                        density_full_at_towers: 20,
                        modern_tech_points: 10,
                      },
                    },
                    error: null,
                  },
          };
          return chain;
        },
        upsert: async (rows: unknown) => {
          if (table === "mobile_towers" && Array.isArray(rows)) {
            upsertedTowers.push(...(rows as typeof upsertedTowers));
          } else if (table === "source_records" && rows && typeof rows === "object") {
            const r = rows as Record<string, unknown>;
            sourceRecords[String(r.external_id)] = r;
          }
          return { data: null, error: null };
        },
      }),
      rpc: async () => ({
        data: upsertedTowers.map((t, idx) => ({
          id: `t-${idx}`,
          operator: t.operator,
          radio: t.radio,
          distance_m: 180 + idx * 50,
          fetched_at: "2026-12-13T14:00:00.000Z",
        })),
        error: null,
      }),
    } as unknown as Parameters<typeof getMobileNetwork>[0];

    const fetchFn = async () => {
      httpCalls++;
      return new Response(
        JSON.stringify({
          cells: [
            { lat: 6.605, lon: 3.312, mcc: 621, mnc: 30, lac: 11, cellid: 201, radio: "LTE" },
            { lat: 6.606, lon: 3.313, mcc: 621, mnc: 20, lac: 11, cellid: 202, radio: "LTE" },
            { lat: 6.607, lon: 3.314, mcc: 621, mnc: 50, lac: 11, cellid: 203, radio: "UMTS" },
          ],
        }),
        { status: 200 },
      );
    };

    const mob = await getMobileNetwork(db, 6.605, 3.312, {
      fetchFn,
      apiKey: "pk_test_ocid_valid",
    });
    assert.equal(httpCalls, 1);
    assert.equal(mob.status, "available");
    assert.ok((mob.score ?? 0) >= 55);

    // Calling hydrateOpenCelliD again for same 0.02-deg tile hits 30-day cache
    const second = await hydrateOpenCelliD(db, 6.6051, 3.3121, {
      fetchFn,
      apiKey: "pk_test_ocid_valid",
    });
    assert.equal(second.hydrated, false);
    assert.equal(httpCalls, 1);
  });
});

describe("Live OSM Overpass water tile caching & Lagos corridor sync", () => {
  it("parses Overpass water ways/relations and auto-hydrates missing 0.05-deg tile in getFlood", async () => {
    const parsed = parseOverpassWaterElements([
      {
        type: "way",
        id: 12345,
        tags: { waterway: "canal", name: "System 6B Canal" },
        geometry: [
          { lat: 6.44, lon: 3.47 },
          { lat: 6.4404, lon: 3.4704 },
        ],
      },
    ]);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]!.osm_id, "way/12345");
    assert.equal(parsed[0]!.kind, "canal");

    const waterFeatures: Array<{ osm_id: string; kind: string; name: string | null; lat: number; lng: number }> = [];
    const tilesDone: Array<{ box: string; features: number }> = [];

    const db = {
      from: (table: string) => ({
        select: () => {
          const chain = {
            eq: () => chain,
            maybeSingle: async () =>
              table === "source_records"
                ? { data: { id: "elev-1", value: { metres: 9 }, fetched_at: "2026-12-01T00:00:00Z" }, error: null }
                : { data: null, error: null },
            single: async () =>
              table === "scoring_rule_versions"
                ? { data: { version: "v1" }, error: null }
                : {
                    data: {
                      config: {
                        start: 100,
                        penalties: { flood_prone_area: 40, low_elevation: 25, near_water: 15 },
                        low_elevation_m: 5,
                        near_water_m: 200,
                      },
                    },
                    error: null,
                  },
            then: (resolve: (v: unknown) => void) => {
              if (table === "water_tiles_done") {
                resolve({ data: tilesDone, error: null });
                return;
              }
              resolve({ data: [], error: null });
            },
          };
          return chain;
        },
        upsert: async (rows: unknown) => {
          if (table === "water_features" && Array.isArray(rows)) {
            waterFeatures.push(...(rows as typeof waterFeatures));
          } else if (table === "water_tiles_done" && rows && typeof rows === "object") {
            tilesDone.push(rows as { box: string; features: number });
          }
          return { data: null, error: null };
        },
      }),
      rpc: async (fn: string) => {
        if (fn === "nearby_flood_areas") return { data: [], error: null };
        if (fn === "nearby_water") {
          return {
            data: waterFeatures.map((w, i) => ({
              id: `w-${i}`,
              kind: w.kind,
              name: w.name,
              distance_m: 85,
            })),
            error: null,
          };
        }
        return { data: [], error: null };
      },
    } as unknown as Parameters<typeof getFlood>[0];

    const waterFetch = async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: "way",
              id: 777,
              tags: { waterway: "canal", name: "Oke-Afa Canal" },
              geometry: [
                { lat: 6.53, lon: 3.31 },
                { lat: 6.5305, lon: 3.3105 },
              ],
            },
          ],
        }),
        { status: 200 },
      );

    const flood = await getFlood(db, 6.5302, 3.3102, "Oshodi-Isolo", { waterFetch });
    assert.equal(flood.score, 85); // 100 - 15 (near water canal)
    assert.equal(flood.confidence, "high");
    assert.match(flood.explanation, /Oke-Afa Canal is 85 m away/);
    assert.equal(tilesDone.length, 1);
    assert.equal(tilesDone[0]!.box, tileBoxForPoint(6.5302, 3.3102));
  });

  it("builds unique corridor targets across Lagos LGAs and runs corridor pre-sync", async () => {
    const targets = buildCorridorTargets();
    assert.ok(targets.length >= 15);

    const db = createMockDb();
    const res = await syncLagosCorridors(db, {
      limit: 2,
      delayMs: 0,
      opencellidApiKey: "pk_test_ocid",
      opencellidFetch: async () =>
        new Response(
          JSON.stringify({
            cells: [
              { lat: 6.45, lon: 3.39, mcc: 621, mnc: 30, lac: 1, cellid: 901, radio: "LTE" },
            ],
          }),
          { status: 200 },
        ),
      overpassFetch: async () =>
        new Response(JSON.stringify({ elements: [] }), { status: 200 }),
    });
    assert.equal(res.targets, 2);
    assert.equal(res.cellTilesHydrated, 2);
    assert.ok(await hydrateOverpassWaterTile(db, "6.5000,3.3500,6.5500,3.4000", {
      fetchFn: async () => new Response(JSON.stringify({ elements: [] }), { status: 200 }),
    }));
  });
});
