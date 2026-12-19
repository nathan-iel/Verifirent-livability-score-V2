import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createApp, isAllowedAuthCorsOrigin, type AppDeps } from "../src/app.js";
import { getFirebaseConfig } from "../src/lib/firebase-config.js";
import { getCommute, nextWeekdayRush } from "../src/commute.js";
import { enforceHonesty, getBandLabel } from "../src/honesty.js";
import {
  buildAllowedNumberSet,
  buildNarrationPayload,
  enrichNeighborhoodLore,
  narrateReport,
  validateNarrationNumbers,
} from "../src/narration.js";
import { shape } from "../src/score.js";
import { buildSurvivalSummary } from "../src/summary.js";
import { createMockDb } from "../src/mock-db.js";
import { getElectricity } from "../src/electricity.js";
import { getFlood } from "../src/flood.js";
import { getMobileNetwork } from "../src/mobile.js";
import { lookupLagosLore } from "../src/lagos-lore.js";
import { reverseFallbackLagosArea } from "../src/geocode.js";
import {
  ARCHIVE_TAB_NAMES,
  ensureArchiveTabs,
  isValidSpreadsheetId,
  syncArchiveToSheet,
} from "../src/sheets.js";

describe("Confidence & Honesty layer", () => {
  it("strips any numeric score that lacks a named source", () => {
    const res = enforceHonesty({
      dimension: "electricity",
      status: "available",
      score: 92,
      explanation: "Estimated Band A.",
      confidence: "high",
      sourceName: null,
    });

    assert.equal(res.status, "unavailable");
    assert.equal(res.score, null);
    assert.equal(res.confidenceState, "Insufficient Data");
    assert.match(res.explanation, /no named data source/i);
  });

  it("maps confidence states and resolution tags for verified, limited, insufficient, and needs-input parts", () => {
    const verified = enforceHonesty({
      dimension: "electricity",
      status: "available",
      score: 90,
      explanation: "Band A confirmed.",
      inputs: { basis: "bill_verified" },
      sourceName: "Verified tenant bill",
      confidence: "high",
    });
    assert.equal(verified.confidenceState, "Verified");
    assert.equal(verified.resolutionTag, "Street-level (<150 m)");

    const limited = enforceHonesty({
      dimension: "mobile_network",
      status: "available",
      score: 65,
      explanation: "3 towers nearby.",
      sourceName: "OpenCelliD",
      confidence: "medium",
    });
    assert.equal(limited.confidenceState, "Limited Data");
    assert.equal(limited.resolutionTag, "1 km tower radius");

    const needsInput = enforceHonesty({
      dimension: "commute_traffic",
      status: "available",
      score: 70,
      explanation: "Missing destination.",
      inputs: { needsInput: true },
      sourceName: "Google Maps",
      confidence: "high",
    });
    assert.equal(needsInput.status, "unavailable");
    assert.equal(needsInput.score, null);
    assert.equal(needsInput.confidenceState, "Needs input");
    assert.equal(needsInput.resolutionTag, "Destination & period required");
  });

  it("assigns the four-tier band labels and Insufficient Data", () => {
    assert.equal(getBandLabel(85), "Excellent");
    assert.equal(getBandLabel(70), "Good");
    assert.equal(getBandLabel(55), "Fair");
    assert.equal(getBandLabel(42), "Caution");
    assert.equal(getBandLabel(null), "Insufficient Data");
  });
});

describe("Commute travel periods, clientRoute fallback, and Needs input", () => {
  it("computes weekday morning (8am WAT = 07:00 UTC) and evening (5:30pm WAT = 16:30 UTC) rush timestamps", () => {
    const base = new Date("2026-12-14T01:00:00.000Z"); // Monday morning early
    const morning = nextWeekdayRush("morning", base);
    const evening = nextWeekdayRush("evening", base);

    assert.equal(morning.getUTCHours(), 7);
    assert.equal(morning.getUTCMinutes(), 0);
    assert.equal(evening.getUTCHours(), 16);
    assert.equal(evening.getUTCMinutes(), 30);
  });

  it("returns Needs input when destination is required but omitted", async () => {
    const db = {
      from: (table: string) => ({
        select: () => {
          const chain = {
            eq: () => chain,
            single: async () =>
              table === "scoring_rule_versions"
                ? { data: { version: "v1" }, error: null }
                : {
                    data: { config: { best_minutes: 20, worst_minutes: 120, hubs: [] } },
                    error: null,
                  },
          };
          return chain;
        },
      }),
    } as unknown as SupabaseClient;

    const res = await getCommute(db, "88589c9869fffff", {
      lat: 6.51,
      lng: 3.37,
      destination: null,
      travelPeriod: "evening",
      requireDestination: true,
    });
    assert.equal(res.status, "unavailable");
    assert.equal(res.score, null);
    assert.equal(res.confidenceState, "Needs input");
    assert.equal(res.resolutionTag, "Destination & period required");
  });

  it("accepts browser Google Maps clientRoute fallback when server route key is absent", async () => {
    const prevServerKey = process.env.GOOGLE_MAPS_API_KEY;
    const prevViteKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.VITE_GOOGLE_MAPS_API_KEY;

    try {
      const db = createMockDb();
      const res = await getCommute(db, "88589c9869fffff", {
        lat: 6.44305,
        lng: 3.45431,
        destination: { id: "vi", label: "Victoria Island", lat: 6.4281, lng: 3.4219 },
        travelPeriod: "morning",
        clientRoute: { minutes: 34, km: 11.4 },
      });
      assert.equal(res.status, "available");
      assert.equal(res.sourceName, "Google Maps");
      assert.equal(res.confidenceState, "Verified");
      assert.equal(res.score, 86);
    } finally {
      if (prevServerKey !== undefined) process.env.GOOGLE_MAPS_API_KEY = prevServerKey;
      if (prevViteKey !== undefined) process.env.VITE_GOOGLE_MAPS_API_KEY = prevViteKey;
    }
  });

  it("scores Admiralty Way Lekki Phase 1 electricity and mobile network reliably, plus wider 2.5km mobile fallback", async () => {
    const db = createMockDb();
    const elec = await getElectricity(db, 6.44305, 3.45431);
    assert.equal(elec.status, "available");
    assert.equal(elec.score, 90);

    const mob = await getMobileNetwork(db, 6.44305, 3.45431);
    assert.equal(mob.status, "available");
    assert.ok((mob.score ?? 0) >= 60);

    // Wider 2.5 km fallback tagged low confidence (Limited Data) when 1 km is empty
    const widerDb = {
      from: (table: string) => ({
        select: () => {
          const chain = {
            eq: () => chain,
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
      }),
      rpc: async (_fn: string, params: { p_radius_m: number }) => ({
        data:
          params.p_radius_m >= 2500
            ? [{ id: "t1", operator: "MTN", radio: "LTE", distance_m: 1850, fetched_at: "2026-12-01T00:00:00Z" }]
            : [],
        error: null,
      }),
    } as unknown as SupabaseClient;

    const widerMob = await getMobileNetwork(widerDb, 6.44, 3.5);
    assert.equal(widerMob.status, "available");
    assert.equal(widerMob.confidence, "low");
    assert.match(widerMob.explanation, /wider radius/i);
  });
});

describe("Gemini narration and strict numeric validator", () => {
  const sampleScore = {
    overall: 76,
    bandLabel: "Good" as const,
    confidence: "medium" as const,
    availableCount: 3,
    note: "Based on 3 of 4 parts.",
    ruleVersion: "v1",
    dimensions: [
      enforceHonesty(
        shape({
          dimension: "commute_traffic",
          status: "available",
          score: 82,
          explanation: "Weekday 8am morning rush drive to Victoria Island: 38 min (14.2 km).",
          inputs: { avg_minutes: 38, hubs: [{ minutes: 38, km: 14.2 }] },
          sourceName: "Google Maps",
          confidence: "high",
          resolutionTag: "Point-to-destination route",
        }),
      ),
      enforceHonesty(
        shape({
          dimension: "electricity",
          status: "available",
          score: 80,
          explanation: "Band B feeder (16 hrs/day).",
          inputs: { hrs_per_day: 16, distance_m: 320 },
          sourceName: "NERC feeder map",
          confidence: "high",
        }),
      ),
      enforceHonesty(
        shape({
          dimension: "flood_risk",
          status: "available",
          score: 65,
          explanation: "Moderate elevation (6 m).",
          inputs: { elevation_m: 6 },
          sourceName: "NASA SRTM",
          confidence: "medium",
        }),
      ),
      enforceHonesty(
        shape({
          dimension: "mobile_network",
          status: "unavailable",
          score: null,
          explanation: "No towers mapped within 1000 m.",
          inputs: { radius_m: 1000 },
        }),
      ),
    ],
  };

  const sampleSummary = buildSurvivalSummary(
    { id: "loc-1", address: "Herbert Macaulay Way, Yaba", lga: "Lagos Mainland" },
    sampleScore,
  );

  it("passes only computed numeric metrics to Gemini and accepts valid grounded narration", async () => {
    let seenPayloadKeys: string[] = [];
    const result = await narrateReport(sampleScore, sampleSummary, async (payload) => {
      seenPayloadKeys = Object.keys(payload);
      return "This address scores 76 out of 100 (Good) across 3 of 4 checks, led by an 82 commute score (38 minutes) and an 80 electricity score with 16 hours supply.";
    });

    assert.ok(seenPayloadKeys.includes("overallScore"));
    assert.ok(!JSON.stringify(buildNarrationPayload(sampleScore, sampleSummary)).includes("Herbert Macaulay"));
    assert.equal(result.provider, "gemini");
    assert.equal(result.validated, true);
    assert.match(result.text, /76 out of 100/);
  });

  it("rejects narration containing any invented number and falls back to the template summary", async () => {
    const result = await narrateReport(sampleScore, sampleSummary, async () => {
      return "This address scores 76/100 (Good) and has 99% uptime with a 12 minute drive.";
    });

    assert.equal(result.provider, "template");
    assert.equal(result.validated, false);
    assert.deepEqual(result.rejectedNumbers, ["99", "12"]);
    assert.equal(result.text, sampleSummary.summary);
  });

  it("validates exact decimal tokens correctly", () => {
    const payload = buildNarrationPayload(sampleScore, sampleSummary);
    const allowed = buildAllowedNumberSet(payload);
    assert.equal(validateNarrationNumbers("Score 76 over 14.2 km", allowed).valid, true);
    assert.equal(validateNarrationNumbers("Score 76 over 14.3 km", allowed).valid, false);
  });

  it("falls back cleanly to template summary when Gemini API key is invalid", async () => {
    const result = await narrateReport(sampleScore, sampleSummary, async () => {
      throw new Error('{"error":{"code":400,"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}');
    });

    assert.equal(result.provider, "template");
    assert.equal(result.validated, true);
    assert.match(result.fallbackReason ?? "", /GEMINI_API_KEY/i);
    assert.equal(result.text, sampleSummary.summary);
  });
});

describe("Analyzer endpoints (/v1/config and /v1/analyze)", () => {
  it("exposes /v1/config and runs the confirmed-pin /v1/analyze pipeline", async () => {
    const LOC_ID = "14d4860f-2bdc-4155-8390-cf709b8701c4";
    const AREA_ID = "851a2e67-41c1-4e93-8178-1cabd663d700";
    let receivedCommute: unknown = null;

    const db = {
      rpc: async (fn: string, params: Record<string, unknown>) => {
        if (fn === "find_neighbourhood") return { data: [{ id: AREA_ID }], error: null };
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
                neighbourhood_name: "Lagos Mainland",
                lga: "Lagos Mainland",
                city: "Lagos",
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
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
      narrateReport: async (score, summary) =>
        narrateReport(score, summary, async () => null),
      enrichNeighborhoodLore: async (lore, label) =>
        enrichNeighborhoodLore(lore, label, async () => null),
      getLivability: async (_db, loc, refreshOrOpts) => {
        receivedCommute =
          typeof refreshOrOpts === "object" ? refreshOrOpts.commute : null;
        return {
          locationId: loc.id,
          scoreId: AREA_ID,
          overall: 82,
          bandLabel: "Excellent",
          confidence: "high",
          partial: false,
          availableCount: 4,
          note: "Based on all 4 parts.",
          weights: {
            commute_traffic: 0.25,
            electricity: 0.25,
            flood_risk: 0.25,
            mobile_network: 0.25,
          },
          ruleVersion: "v1",
          computedAt: "2026-12-13T00:00:00.000Z",
          fromSaved: false,
          dimensions: [
            enforceHonesty(
              shape({
                dimension: "commute_traffic",
                status: "available",
                score: 82,
                explanation: "35 min drive.",
                inputs: { avg_minutes: 35 },
                sourceName: "Google Maps",
                confidence: "high",
                resolutionTag: "Point-to-destination route",
              }),
            ),
          ],
        };
      },
    };

    const app = createApp(db, deps);

    const cfgRes = await app.request("/v1/config");
    assert.equal(cfgRes.status, 200);
    const cfgBody = await cfgRes.json();
    assert.equal(cfgBody.hubs.length, 4);

    const analyzeRes = await app.request("/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lat: 6.5146,
        lng: 3.376,
        address: "Herbert Macaulay Way, Yaba",
        destination: { id: "vi", label: "Victoria Island", lat: 6.4281, lng: 3.4219 },
        travelPeriod: "evening",
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const body = await analyzeRes.json();
    assert.equal(body.bandLabel, "Excellent");
    assert.equal(body.score.overall, 82);
    assert.equal(body.narration.validated, true);
    assert.equal((receivedCommute as { travelPeriod?: string }).travelPeriod, "evening");
    assert.equal(
      (receivedCommute as { destination?: { label?: string } }).destination?.label,
      "Victoria Island",
    );
    assert.equal(body.neighborhoodLore.key, "yaba");
    assert.ok(body.neighborhoodLore.funFact.length > 10);
  });
});

describe("Distance-weighted electricity accuracy, Lagos lore, reverse fallback, and /v1/feedback", () => {
  it("resolves curated Lagos lore and supports Gemini enrichment with curated fallback", async () => {
    const agege = lookupLagosLore({ address: "Otubu street, Agege Lagos", lga: "Agege" });
    assert.equal(agege.key, "agege");
    assert.match(agege.title, /Agege Bread/i);

    const lekki = lookupLagosLore({ address: "Admiralty Way, Lekki Phase 1", lga: "Eti-Osa" });
    assert.equal(lekki.key, "lekki");
    assert.ok(lekki.landmarks.length >= 2);

    const enriched = await enrichNeighborhoodLore(agege, "Otubu street, Agege", async () => {
      return "Agege grew around its early 1900s railway junction and Amos Shackleford's famous steam bakery.";
    });
    assert.equal(enriched.provider, "gemini");
    assert.match(enriched.narrative, /Shackleford/);

    const fallback = await enrichNeighborhoodLore(lekki, "Admiralty Way", async () => null);
    assert.equal(fallback.provider, "curated");
    assert.equal(fallback.narrative, lekki.history);
  });

  it("applies distance-weighted feeder consensus and confidence decay tiers", async () => {
    const db = {
      from: (table: string) => ({
        select: () => {
          const chain = {
            eq: () => chain,
            single: async () =>
              table === "scoring_rule_versions"
                ? { data: { version: "v1" }, error: null }
                : { data: { config: { bands: { A: 90, B: 75, C: 55, D: 35, E: 15 } } }, error: null },
          };
          return chain;
        },
      }),
      rpc: async () => ({
        data: [
          {
            id: "f1",
            name: "Street 1",
            feeder_name: "F1",
            disco: "Eko DisCo",
            band: "A",
            promised_hours: 20,
            source_type: "official_list",
            source_url: "https://nerc.gov.ng",
            effective_month: "2026-05",
            distance_m: 650,
          },
          {
            id: "f2",
            name: "Street 2",
            feeder_name: "F2",
            disco: "Eko DisCo",
            band: "B",
            promised_hours: 16,
            source_type: "official_list",
            source_url: "https://nerc.gov.ng",
            effective_month: "2026-05",
            distance_m: 720,
          },
          {
            id: "f3",
            name: "Street 3",
            feeder_name: "F2",
            disco: "Eko DisCo",
            band: "B",
            promised_hours: 16,
            source_type: "official_list",
            source_url: "https://nerc.gov.ng",
            effective_month: "2026-05",
            distance_m: 740,
          },
        ],
        error: null,
      }),
    } as unknown as SupabaseClient;

    const res = await getElectricity(db, 6.44, 3.47);
    assert.equal(res.status, "available");
    // Two nearby Band B feeders at ~720-740m outweigh single Band A feeder at 650m (>55% share)
    assert.equal(res.inputs?.band, "B");
    assert.equal(res.score, 75);
    assert.equal(res.inputs?.mixed_feeders, true);
    assert.equal(res.confidence, "low"); // medium downgraded to low due to mixed feeders
    assert.equal(enforceHonesty(res).resolutionTag, "Feeder radius (<=1.2 km)");
  });

  it("reverse-geocodes coordinates to nearest Lagos district fallback and saves feedback via POST /v1/feedback", async () => {
    const rev = reverseFallbackLagosArea(6.5146, 3.376);
    assert.match(rev.address, /Yaba/);

    const db = createMockDb();
    const app = createApp(db, {
      geocodeAny: async () => null,
      reverseGeocodeAny: async () => ({
        address: "Herbert Macaulay Way, Yaba",
        formattedAddress: "Herbert Macaulay Way, Yaba, Lagos, Nigeria",
        source: "openstreetmap",
      }),
      getCommute,
      getElectricity,
      getFlood,
      getMobileNetwork,
      getLivability: async (_db, loc) => ({
        locationId: loc.id,
        scoreId: "score-1",
        overall: 80,
        bandLabel: "Excellent",
        confidence: "high",
        partial: false,
        availableCount: 4,
        note: "Based on all 4 parts.",
        weights: { commute_traffic: 0.25, electricity: 0.25, flood_risk: 0.25, mobile_network: 0.25 },
        ruleVersion: "v1",
        computedAt: "2026-12-15T00:00:00.000Z",
        fromSaved: false,
        dimensions: [],
      }),
    });

    // GPS pin without label resolves address via reverseGeocodeAny
    const pinRes = await app.request("/v1/geocode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: 6.5146, lng: 3.376 }),
    });
    assert.equal(pinRes.status, 200);
    const pinBody = await pinRes.json();
    assert.equal(pinBody.address, "Herbert Macaulay Way, Yaba");

    // Feedback validation & persistence with locationId
    const badFeedback = await app.request("/v1/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rating: 9 }),
    });
    assert.equal(badFeedback.status, 400);

    const okFeedback = await app.request("/v1/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        locationId: pinBody.id,
        rating: 5,
        comment: "Very accurate Band A and commute timing.",
        area: "Yaba",
        trigger: "post_report",
      }),
    });
    assert.equal(okFeedback.status, 201);
    const fbBody = await okFeedback.json();
    assert.equal(fbBody.rating, 5);
    assert.match(fbBody.message, /thank you/i);
  });
});

describe("Google Sheets & Drive archive integration", () => {
  it("validates spreadsheet IDs, inspects actual tab metadata, and deduplicates rows on sync", async () => {
    assert.equal(isValidSpreadsheetId("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"), true);
    assert.equal(isValidSpreadsheetId("../bad/id"), false);

    const db = createMockDb();
    await db.rpc("upsert_location", {
      p_address_key: "herbert macaulay way yaba",
      p_address: "Herbert Macaulay Way, Yaba",
      p_formatted_address: "Herbert Macaulay Way, Yaba, Lagos",
      p_lat: 6.5146,
      p_lng: 3.376,
      p_cell: "88589c9869fffff",
      p_neighbourhood_id: "10000000-0000-4000-8000-000000000001",
      p_source: "google",
      p_confidence: "high",
      p_place_id: null,
    });
    const { data: locList } = await db.from("location_view").select("*");
    const locId = String((locList as Array<Record<string, unknown>>)[0]!.id);
    await db.from("source_records").insert({
      source_id: "user_feedback",
      dimension: "feedback",
      external_id: "feedback:test-1",
      value: { rating: 5, helpful: true, area: "Yaba", comment: "Accurate Band A", trigger: "post_report" },
      observed_at: "2026-12-16T00:00:00.000Z",
    });

    const sheetTabs = new Set<string>(["Sheet1"]);
    const appendedCalls: Array<{ url: string; rows: unknown[][] }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes(":batchUpdate") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        for (const req of body.requests ?? []) {
          if (req.addSheet?.properties?.title) sheetTabs.add(req.addSheet.properties.title);
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (url.includes("/values:batchUpdate")) {
        return new Response(JSON.stringify({ totalUpdatedRows: 4 }), { status: 200 });
      }
      if (url.includes("/values:batchGet")) {
        if (url.includes("A2%3AA")) {
          return new Response(
            JSON.stringify({
              valueRanges: ARCHIVE_TAB_NAMES.map((tab) => ({
                values: tab === "Locations" ? [[locId]] : [],
              })),
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            valueRanges: ARCHIVE_TAB_NAMES.map(() => ({ values: [["Header"]] })),
          }),
          { status: 200 },
        );
      }
      if (url.includes(":append")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        appendedCalls.push({ url, rows: body.values ?? [] });
        return new Response(
          JSON.stringify({ updates: { updatedRows: (body.values ?? []).length } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          spreadsheetId: "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
          properties: { title: "VerifiRent Archive" },
          spreadsheetUrl: "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit",
          sheets: [...sheetTabs].map((title, idx) => ({ properties: { sheetId: idx, title } })),
        }),
        { status: 200 },
      );
    };

    const meta = await ensureArchiveTabs("ya29.test_token_12345", "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms", mockFetch);
    assert.ok(meta.sheets.some((s) => s.title === "Locations"));
    assert.ok(meta.sheets.some((s) => s.title === "Feedback"));

    const syncRes = await syncArchiveToSheet(
      "ya29.test_token_12345",
      "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
      db,
      mockFetch,
    );
    assert.equal(syncRes.skippedExisting.Locations, 1);
    assert.equal(syncRes.added.Locations, 0);
    assert.equal(syncRes.added.Feedback, 1);
    assert.equal(appendedCalls.length, 1);
  });

  it("enforces bearer auth and non-wildcard CORS on /v1/sheets/* endpoints", async () => {
    const db = createMockDb();
    const recorded: Array<{ tab: string; rows: unknown[][] }> = [];
    const app = createApp(db, {
      geocodeAny: async () => null,
      getCommute,
      getElectricity,
      getFlood,
      getMobileNetwork,
      getLivability: async () => {
        throw new Error("unused");
      },
      sheetsApi: {
        listUserSpreadsheets: async () => [
          {
            id: "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
            name: "VerifiRent Lagos Data Archive",
            webViewLink: "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit",
            modifiedTime: "2026-12-16T00:00:00.000Z",
          },
        ],
        createVerifiRentSpreadsheet: async (_token, title) => ({
          spreadsheetId: "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
          title: title || "VerifiRent Lagos Data Archive",
          spreadsheetUrl: "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit",
          sheets: ARCHIVE_TAB_NAMES.map((t, i) => ({ sheetId: i, title: t })),
        }),
        ensureArchiveTabs: async (_token, id) => ({
          spreadsheetId: id,
          title: "VerifiRent Lagos Data Archive",
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`,
          sheets: ARCHIVE_TAB_NAMES.map((t, i) => ({ sheetId: i, title: t })),
        }),
        previewSpreadsheetArchive: async (_token, id) => ({
          meta: {
            spreadsheetId: id,
            title: "VerifiRent Lagos Data Archive",
            spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`,
            sheets: ARCHIVE_TAB_NAMES.map((t, i) => ({ sheetId: i, title: t })),
          },
          tabs: [{ title: "Locations", headers: ["Location ID"], rowCount: 1, recentRows: [["loc-1"]] }],
        }),
        appendSheetRows: async (_token, _id, tab, rows) => {
          recorded.push({ tab, rows });
          return { appendedRows: rows.length };
        },
        syncArchiveToSheet: async (_token, id) => ({
          meta: {
            spreadsheetId: id,
            title: "VerifiRent Lagos Data Archive",
            spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`,
            sheets: ARCHIVE_TAB_NAMES.map((t, i) => ({ sheetId: i, title: t })),
          },
          added: { Locations: 1, Analyses: 0, Feedback: 1, ResidentReports: 0 },
          skippedExisting: { Locations: 0, Analyses: 0, Feedback: 0, ResidentReports: 0 },
          totalInDb: { Locations: 1, Analyses: 0, Feedback: 1, ResidentReports: 0 },
        }),
      },
    });

    const unauth = await app.request("/v1/sheets/files", {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(unauth.status, 401);
    assert.notEqual(unauth.headers.get("access-control-allow-origin"), "*");

    const filesRes = await app.request("/v1/sheets/files", {
      headers: { Authorization: "Bearer ya29.valid_test_token" },
    });
    assert.equal(filesRes.status, 200);
    const filesBody = await filesRes.json();
    assert.equal(filesBody.files.length, 1);

    const recRes = await app.request("/v1/sheets/record", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer ya29.valid_test_token",
      },
      body: JSON.stringify({
        type: "feedback",
        spreadsheetId: "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
        feedback: {
          id: "fb-1",
          rating: 5,
          area: "Yaba",
          comment: "Stored in Google Sheets!",
          trigger: "post_report",
        },
      }),
    });
    assert.equal(recRes.status, 201);
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0]!.tab, "Feedback");

    const syncRes = await app.request("/v1/sheets/sync-all", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer ya29.valid_test_token",
      },
      body: JSON.stringify({
        spreadsheetId: "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncBody = await syncRes.json();
    assert.equal(syncBody.added.Feedback, 1);
  });
});

describe("Vercel serverless deployment readiness", () => {
  it("allows *.vercel.app preview/production origins and rejects spoofed origins", async () => {
    assert.equal(
      isAllowedAuthCorsOrigin("https://verifirent.vercel.app"),
      "https://verifirent.vercel.app",
    );
    assert.equal(
      isAllowedAuthCorsOrigin("https://verifirent-git-feat-team.vercel.app"),
      "https://verifirent-git-feat-team.vercel.app",
    );
    assert.equal(isAllowedAuthCorsOrigin("http://verifirent.vercel.app"), null);
    assert.equal(isAllowedAuthCorsOrigin("https://evil-vercel.app"), null);
    assert.equal(isAllowedAuthCorsOrigin("https://verifirent.vercel.app.evil.com"), null);

    const prevVercelUrl = process.env.VERCEL_URL;
    process.env.VERCEL_URL = "verifirent-abc123.vercel.app";
    try {
      assert.equal(
        isAllowedAuthCorsOrigin("https://verifirent-abc123.vercel.app"),
        "https://verifirent-abc123.vercel.app",
      );
    } finally {
      if (prevVercelUrl === undefined) delete process.env.VERCEL_URL;
      else process.env.VERCEL_URL = prevVercelUrl;
    }

    const app = createApp(createMockDb());
    const preflight = await app.request("/v1/sheets/files", {
      method: "OPTIONS",
      headers: {
        Origin: "https://verifirent-preview.vercel.app",
        "Access-Control-Request-Method": "GET",
      },
    });
    assert.equal(
      preflight.headers.get("access-control-allow-origin"),
      "https://verifirent-preview.vercel.app",
    );

    const blocked = await app.request("/v1/sheets/files", {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.notEqual(blocked.headers.get("access-control-allow-origin"), "https://evil.example.com");
    assert.notEqual(blocked.headers.get("access-control-allow-origin"), "*");
  });

  it("loads Firebase web config without JSON import attributes, exposes /health, and exports Vercel handler", async () => {
    const cfg = getFirebaseConfig();
    assert.ok(cfg.projectId.length > 0);
    assert.ok(cfg.apiKey.length > 0);

    const app = createApp(createMockDb());
    const health = await app.request("/health");
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.equal(body.status, "ok");

    const apiMod = await import("../api/index.js");
    assert.equal(typeof apiMod.default, "function");
  });
});


