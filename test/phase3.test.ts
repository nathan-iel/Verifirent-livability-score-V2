import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createApp, type AppDeps } from "../src/app.js";
import { getMobileNetwork, scoreMobileNetwork } from "../src/mobile.js";
import { shape } from "../src/score.js";
import { buildSurvivalSummary } from "../src/summary.js";

const LOC_A = "14d4860f-2bdc-4155-8390-cf709b8701c4";
const LOC_B = "24d4860f-2bdc-4155-8390-cf709b8701c5";

const MOBILE_RULE = {
  radius_m: 1000,
  operator_points: { MTN: 15, Airtel: 15, Glo: 15, "9mobile": 15 },
  density_max_points: 30,
  density_full_at_towers: 20,
  modern_tech_points: 10,
};

describe("mobile network scoring", () => {
  it("scores operators, tower density, and 4G/5G bonus", () => {
    const towers = [
      { operator: "MTN", radio: "LTE" },
      { operator: "Airtel", radio: "UMTS" },
      { operator: "Glo", radio: "LTE" },
      { operator: "9mobile", radio: "GSM" },
      ...Array.from({ length: 16 }, () => ({ operator: "MTN", radio: "LTE" })),
    ];
    const res = scoreMobileNetwork(towers, MOBILE_RULE);
    assert.equal(res.score, 100);
    assert.equal(res.towerCount, 20);
    assert.equal(res.hasModernTech, true);
    assert.equal(res.operators.length, 4);
  });

  it("handles missing migration RPC gracefully as unavailable", async () => {
    const db = {
      from: (table: string) => ({
        select: () => {
          const chain = {
            eq: () => chain,
            single: async () =>
              table === "scoring_rule_versions"
                ? { data: { version: "v1" }, error: null }
                : { data: { config: MOBILE_RULE }, error: null },
          };
          return chain;
        },
      }),
      rpc: async () => ({
        data: null,
        error: { message: "Could not find the function public.nearby_mobile_towers" },
      }),
    } as unknown as SupabaseClient;

    const res = await getMobileNetwork(db, 6.51, 3.37);
    assert.equal(res.status, "unavailable");
    assert.equal(res.score, null);
  });

  it("computes available mobile score from nearby towers", async () => {
    const db = {
      from: (table: string) => ({
        select: () => {
          const chain = {
            eq: () => chain,
            single: async () =>
              table === "scoring_rule_versions"
                ? { data: { version: "v1" }, error: null }
                : { data: { config: MOBILE_RULE }, error: null },
          };
          return chain;
        },
      }),
      rpc: async () => ({
        data: [
          { id: "t1", operator: "MTN", radio: "LTE", distance_m: 120, fetched_at: "2026-12-01T00:00:00Z" },
          { id: "t2", operator: "Airtel", radio: "UMTS", distance_m: 340, fetched_at: "2026-12-01T00:00:00Z" },
          { id: "t3", operator: "MTN", radio: "GSM", distance_m: 500, fetched_at: "2026-12-01T00:00:00Z" },
        ],
        error: null,
      }),
    } as unknown as SupabaseClient;

    const res = await getMobileNetwork(db, 6.51, 3.37);
    assert.equal(res.status, "available");
    // 2 operators (30) + 3/20*30 (5) + LTE bonus (10) = 45
    assert.equal(res.score, 45);
    assert.equal(res.confidence, "medium");
    assert.deepEqual(res.sourceIds, ["opencellid"]);
  });
});

describe("survival summary", () => {
  it("generates traceable highlights, watchouts, and verdict", () => {
    const s = buildSurvivalSummary(
      { id: LOC_A, address: "Herbert Macaulay Way, Yaba", lga: "Lagos Mainland" },
      {
        overall: 72,
        confidence: "medium",
        note: "Based on 3 of 4 parts.",
        ruleVersion: "v1",
        dimensions: [
          shape({
            dimension: "commute_traffic",
            status: "available",
            score: 80,
            explanation: "Avg 40 min.",
            sourceName: "Google Maps",
          }),
          shape({
            dimension: "electricity",
            status: "available",
            score: 90,
            explanation: "Band A.",
            sourceName: "NERC feeder list",
          }),
          shape({
            dimension: "flood_risk",
            status: "available",
            score: 45,
            explanation: "Near canal.",
            sourceName: "OpenStreetMap",
          }),
          shape({
            dimension: "mobile_network",
            status: "unavailable",
            score: null,
            explanation: "Not loaded yet.",
          }),
        ],
      },
    );
    assert.equal(s.verdict, "mixed");
    assert.equal(s.highlights.length, 2);
    assert.equal(s.watchouts.length, 2);
    assert.match(s.headline, /72\/100/);
    assert.deepEqual(s.attributions, ["Google Maps", "NERC feeder list", "OpenStreetMap"]);
  });
});

describe("Phase 3 endpoints", () => {
  const insertedReports: Record<string, unknown>[] = [];
  const locations = new Map<string, Record<string, unknown>>([
    [
      LOC_A,
      {
        id: LOC_A,
        address: "Herbert Macaulay Way, Yaba",
        formatted_address: "Herbert Macaulay Way, Yaba, Lagos",
        lat: 6.51,
        lng: 3.37,
        cell: "88589c9869fffff",
        lga: "Lagos Mainland",
      },
    ],
    [
      LOC_B,
      {
        id: LOC_B,
        address: "Admiralty Way, Lekki Phase 1",
        formatted_address: "Admiralty Way, Lekki Phase 1, Lagos",
        lat: 6.44,
        lng: 3.47,
        cell: "88589c9861fffff",
        lga: "Eti-Osa",
      },
    ],
  ]);

  const db = {
    from: (table: string) => ({
      select: () => {
        let eqVal: string | undefined;
        let inVals: string[] = [];
        const chain = {
          eq: (_col: string, val: string) => {
            eqVal = val;
            return chain;
          },
          in: (_col: string, vals: string[]) => {
            inVals = vals;
            return chain;
          },
          order: () => chain,
          maybeSingle: async () => {
            if (table === "location_view" && eqVal) {
              return { data: locations.get(eqVal) ?? null, error: null };
            }
            return { data: null, error: null };
          },
          then: (resolve: (v: unknown) => void) => {
            if (table === "location_view") {
              if (inVals.length) {
                resolve({
                  data: inVals.map((id) => locations.get(id)).filter(Boolean),
                  error: null,
                });
                return;
              }
              if (eqVal) {
                resolve({
                  data: [...locations.values()].filter((l) => l.lga === eqVal),
                  error: null,
                });
                return;
              }
            }
            if (table === "neighbourhoods") {
              resolve({
                data: [
                  { id: "n1", name: "Eti-Osa", lga: "Eti-Osa", city: "Lagos" },
                  { id: "n2", name: "Lagos Mainland", lga: "Lagos Mainland", city: "Lagos" },
                ],
                error: null,
              });
              return;
            }
            if (table === "livability_scores") {
              resolve({
                data: [
                  { location_id: LOC_B, overall: 74, computed_at: "2026-12-03T00:00:00Z" },
                  { location_id: LOC_B, overall: 60, computed_at: "2026-11-01T00:00:00Z" },
                ],
                error: null,
              });
              return;
            }
            if (table === "flood_prone_areas") {
              resolve({
                data: [
                  {
                    name: "Lekki Phase 1",
                    scope: "community",
                    lga: "Eti Osa",
                    warning: "NIHSA AFO 2025",
                    source_date: "2025-04-01",
                  },
                ],
                error: null,
              });
              return;
            }
            resolve({ data: [], error: null });
          },
        };
        return chain;
      },
      insert: (row: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            insertedReports.push(row);
            return {
              data: {
                id: "rep-1",
                location_id: row.location_id,
                category: row.category,
                reported_band: row.reported_band,
                status: "pending",
                created_at: "2026-12-04T00:00:00Z",
              },
              error: null,
            };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;

  const deps: AppDeps = {
    geocodeAny: async () => null,
    getCommute: async () => {
      throw new Error("unused");
    },
    getElectricity: async () => {
      throw new Error("unused");
    },
    getFlood: async () => {
      throw new Error("unused");
    },
    getMobileNetwork: async () => {
      throw new Error("unused");
    },
    getLivability: async (_db, loc) => ({
      locationId: loc.id,
      scoreId: `score-${loc.id}`,
      overall: loc.id === LOC_A ? 82 : 70,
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
      computedAt: "2026-12-04T00:00:00Z",
      fromSaved: true,
      dimensions: [
        shape({
          dimension: "commute_traffic",
          status: "available",
          score: loc.id === LOC_A ? 85 : 65,
          explanation: "Drive times.",
        }),
        shape({
          dimension: "electricity",
          status: "available",
          score: loc.id === LOC_A ? 75 : 90,
          explanation: "Band.",
        }),
        shape({
          dimension: "flood_risk",
          status: "available",
          score: loc.id === LOC_A ? 85 : 55,
          explanation: "Elevation.",
        }),
        shape({
          dimension: "mobile_network",
          status: "unavailable",
          score: null,
          explanation: "Not loaded.",
        }),
      ],
    }),
  };

  it("compares locations and picks winners per dimension", async () => {
    const app = createApp(db, deps);
    const res = await app.request("/v1/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locationIds: [LOC_A, LOC_B] }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.comparison.highestOverall, LOC_A);
    assert.equal(body.comparison.bestByDimension.commute_traffic, LOC_A);
    assert.equal(body.comparison.bestByDimension.electricity, LOC_B);
    assert.equal(body.comparison.bestByDimension.flood_risk, LOC_A);
    assert.equal(body.comparison.bestByDimension.mobile_network, null);
  });

  it("returns summary, neighbourhood insights, and accepts reports", async () => {
    const app = createApp(db, deps);

    const sumRes = await app.request(`/v1/locations/${LOC_A}/summary`);
    assert.equal(sumRes.status, 200);
    assert.equal((await sumRes.json()).overall, 82);

    const listRes = await app.request("/v1/neighbourhoods");
    assert.equal(listRes.status, 200);
    assert.equal((await listRes.json()).neighbourhoods.length, 2);

    const lgaRes = await app.request("/v1/neighbourhoods/eti-osa");
    assert.equal(lgaRes.status, 200);
    const lgaBody = await lgaRes.json();
    assert.equal(lgaBody.averageOverall, 74);
    assert.equal(lgaBody.floodWarnings.length, 1);

    const badRep = await app.request(`/v1/locations/${LOC_A}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category: "power_band",
        description: "Actually Band A on our bill",
      }),
    });
    assert.equal(badRep.status, 400);

    const okRep = await app.request(`/v1/locations/${LOC_A}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category: "power_band",
        reportedBand: "A",
        description: "Confirmed Band A from November Ikeja Electric bill.",
      }),
    });
    assert.equal(okRep.status, 201);
    const repBody = await okRep.json();
    assert.equal(repBody.status, "pending");
    assert.equal(repBody.reportedBand, "A");
    assert.equal(insertedReports.length, 1);
  });
});
