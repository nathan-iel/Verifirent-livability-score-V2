import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fallbackLagosArea, normalizeAddress, toQuery } from "../src/geocode.js";
import { isInLagosBox, isLagosState, toCell } from "../src/lagos.js";
import { scoreCommute } from "../src/commute.js";
import { combine, shape, type PartScore } from "../src/score.js";

describe("geocode helpers", () => {
  it("normalizes addresses consistently for cache keys", () => {
    assert.equal(
      normalizeAddress("  Otubu street, Agege Lagos. "),
      "otubu street agege lagos",
    );
    assert.equal(
      normalizeAddress("Herbert Macaulay Way; Yaba"),
      "herbert macaulay way yaba",
    );
  });

  it("formats queries with Lagos, Nigeria without breaking street names", () => {
    assert.equal(
      toQuery("Otubu street, Agege Lagos"),
      "Otubu street, Agege, Lagos, Nigeria",
    );
    assert.equal(
      toQuery("Herbert Macaulay Way, Yaba"),
      "Herbert Macaulay Way, Yaba, Lagos, Nigeria",
    );
    assert.equal(
      toQuery("New Lagos Road, Surulere"),
      "New Lagos Road, Surulere, Lagos, Nigeria",
    );
    assert.equal(
      toQuery("Yaba, Lagos, Nigeria"),
      "Yaba, Lagos, Nigeria",
    );
  });

  it("provides area-level Lagos fallback for unmapped streets and rejects non-Lagos cities", () => {
    const agege = fallbackLagosArea("Otubu street, Agege Lagos");
    assert.ok(agege);
    assert.equal(agege.state, "Lagos");
    assert.equal(agege.confidence, "low");

    const lekki = fallbackLagosArea("Admiralty Way, Lekki Phase 1");
    assert.ok(lekki);
    assert.match(lekki.formattedAddress, /Lekki Phase 1/);

    assert.equal(fallbackLagosArea("Wuse 2, Abuja, Nigeria"), null);
    assert.equal(fallbackLagosArea("zzzzz unknown place"), null);
  });
});

describe("lagos coverage helpers", () => {
  it("validates bounding box, state name, and H3 cell", () => {
    assert.equal(isInLagosBox(6.6229, 3.3203), true); // Agege
    assert.equal(isInLagosBox(9.0765, 7.3986), false); // Abuja
    assert.equal(isLagosState("Lagos"), true);
    assert.equal(isLagosState("Lagos State"), true);
    assert.equal(isLagosState("Ogun State"), false);
    assert.equal(isLagosState(null), false);
    assert.match(toCell(6.5145914, 3.3759847), /^[0-9a-f]{15}$/);
  });
});

describe("commute scoring", () => {
  const rule = { best_minutes: 20, worst_minutes: 120, hubs: [] };

  it("clamps best/worst times and interpolates linearly", () => {
    assert.equal(scoreCommute(15, rule), 100);
    assert.equal(scoreCommute(20, rule), 100);
    assert.equal(scoreCommute(70, rule), 50);
    assert.equal(scoreCommute(120, rule), 0);
    assert.equal(scoreCommute(150, rule), 0);
  });
});

describe("score shaping and combining", () => {
  const weights = {
    commute_traffic: 0.25,
    electricity: 0.25,
    flood_risk: 0.25,
    mobile_network: 0.25,
  };

  it("normalizes missing optional fields in shape()", () => {
    const shaped = shape({
      dimension: "commute_traffic",
      status: "available",
      score: 77,
      explanation: "Ok",
    });
    assert.deepEqual(shaped.inputs, {});
    assert.deepEqual(shaped.sourceIds, []);
    assert.deepEqual(shaped.sourceRecordIds, []);
    assert.equal(shaped.sourceUrl, null);
  });

  it("computes partial weighted scores and downgrades confidence", () => {
    const parts: PartScore[] = [
      shape({
        dimension: "commute_traffic",
        status: "available",
        score: 80,
        explanation: "Good",
        sourceName: "Google Maps",
        confidence: "high",
      }),
      shape({
        dimension: "electricity",
        status: "available",
        score: 90,
        explanation: "Band A",
        sourceName: "NERC feeder list",
        confidence: "high",
      }),
      shape({
        dimension: "flood_risk",
        status: "available",
        score: 70,
        explanation: "Safe",
        sourceName: "NIHSA flood map",
        confidence: "high",
      }),
      shape({
        dimension: "mobile_network",
        status: "unavailable",
        score: null,
        explanation: "Coming soon",
      }),
    ];

    const res = combine(parts, weights, 2);
    assert.equal(res.overall, 80);
    assert.equal(res.partial, true);
    assert.equal(res.availableCount, 3);
    assert.equal(res.confidence, "medium");
    assert.match(res.note, /3 of 4 parts/);
  });

  it("returns null overall score when fewer than minDimensions are available", () => {
    const parts: PartScore[] = [
      shape({
        dimension: "commute_traffic",
        status: "available",
        score: 80,
        explanation: "Good",
        confidence: "high",
      }),
      shape({
        dimension: "electricity",
        status: "unavailable",
        score: null,
        explanation: "None",
      }),
    ];
    const res = combine(parts, weights, 2);
    assert.equal(res.overall, null);
    assert.equal(res.confidence, null);
  });
});
