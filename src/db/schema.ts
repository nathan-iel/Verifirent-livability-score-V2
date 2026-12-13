import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const dataSources = pgTable("data_sources", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  dimension: text("dimension"),
  url: text("url"),
  licence: text("licence"),
  attribution: text("attribution"),
  maxAgeDays: integer("max_age_days").notNull().default(90),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const scoringRuleVersions = pgTable("scoring_rule_versions", {
  version: text("version").primaryKey(),
  minDimensions: integer("min_dimensions").notNull().default(2),
  active: boolean("active").notNull().default(false),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const scoringRules = pgTable(
  "scoring_rules",
  {
    version: text("version")
      .notNull()
      .references(() => scoringRuleVersions.version, { onDelete: "cascade" }),
    dimension: text("dimension").notNull(),
    weight: numeric("weight", { precision: 5, scale: 4 }).notNull(),
    config: jsonb("config").notNull(),
  },
  (t) => [primaryKey({ columns: [t.version, t.dimension] })],
);

export const neighbourhoods = pgTable("neighbourhoods", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  lga: text("lga"),
  city: text("city").notNull().default("Lagos"),
  south: doublePrecision("south").notNull(),
  west: doublePrecision("west").notNull(),
  north: doublePrecision("north").notNull(),
  east: doublePrecision("east").notNull(),
  sourceId: text("source_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const locations = pgTable("locations", {
  id: text("id").primaryKey(),
  addressKey: text("address_key").notNull().unique(),
  address: text("address"),
  formattedAddress: text("formatted_address"),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  cell: text("cell").notNull(),
  neighbourhoodId: text("neighbourhood_id").references(() => neighbourhoods.id, {
    onDelete: "set null",
  }),
  geocodeSource: text("geocode_source").notNull(),
  geocodeConfidence: text("geocode_confidence").notNull(),
  providerPlaceId: text("provider_place_id"),
  geocodedAt: timestamp("geocoded_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const geocodeCache = pgTable("geocode_cache", {
  queryKey: text("query_key").primaryKey(),
  provider: text("provider").notNull(),
  result: jsonb("result").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const sourceRecords = pgTable("source_records", {
  id: text("id").primaryKey(),
  sourceId: text("source_id").notNull(),
  dimension: text("dimension").notNull(),
  externalId: text("external_id").unique(),
  cell: text("cell"),
  value: jsonb("value").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
});

export const livabilityScores = pgTable("livability_scores", {
  id: text("id").primaryKey(),
  locationId: text("location_id").references(() => locations.id, {
    onDelete: "cascade",
  }),
  cell: text("cell").notNull(),
  overall: integer("overall"),
  partial: boolean("partial").notNull(),
  availableCount: integer("available_count").notNull(),
  confidence: text("confidence"),
  ruleVersion: text("rule_version").notNull(),
  computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
});

export const dimensionScores = pgTable("dimension_scores", {
  id: text("id").primaryKey(),
  livabilityScoreId: text("livability_score_id")
    .notNull()
    .references(() => livabilityScores.id, { onDelete: "cascade" }),
  dimension: text("dimension").notNull(),
  status: text("status").notNull(),
  score: integer("score"),
  explanation: text("explanation"),
  inputs: jsonb("inputs").notNull().default({}),
  sourceIds: jsonb("source_ids").notNull().default([]),
  sourceRecordIds: jsonb("source_record_ids").notNull().default([]),
  lastUpdated: text("last_updated"),
  confidence: text("confidence"),
  sourceName: text("source_name"),
  part: jsonb("part"),
  stale: boolean("stale").notNull().default(false),
});

export const powerBandAreas = pgTable("power_band_areas", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  feederLocation: text("feeder_location"),
  disco: text("disco").notNull(),
  feederName: text("feeder_name"),
  band: text("band").notNull(),
  promisedHours: integer("promised_hours"),
  effectiveMonth: text("effective_month"),
  sourceType: text("source_type").notNull().default("official_list"),
  sourceId: text("source_id").notNull().default("nerc_band_lists"),
  sourceUrl: text("source_url"),
  notes: text("notes"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  geocodeStatus: text("geocode_status").notNull().default("found"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const floodProneAreas = pgTable("flood_prone_areas", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  scope: text("scope").notNull(),
  lga: text("lga"),
  warning: text("warning").notNull(),
  sourceId: text("source_id").notNull().default("flood_prone_areas"),
  sourceUrl: text("source_url"),
  sourceDate: text("source_date"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  geocodeStatus: text("geocode_status").notNull().default("found"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const waterFeatures = pgTable("water_features", {
  id: text("id").primaryKey(),
  osmId: text("osm_id").notNull().unique(),
  kind: text("kind").notNull(),
  name: text("name"),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  sourceId: text("source_id").notNull().default("osm_water"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
});

export const waterTilesDone = pgTable("water_tiles_done", {
  box: text("box").primaryKey(),
  features: integer("features").notNull(),
  doneAt: timestamp("done_at", { withTimezone: true }).defaultNow().notNull(),
});

export const mobileTowers = pgTable("mobile_towers", {
  id: text("id").primaryKey(),
  externalId: text("external_id").notNull().unique(),
  operator: text("operator").notNull(),
  radio: text("radio").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  sourceId: text("source_id").notNull().default("opencellid"),
  fetchedAt: text("fetched_at").notNull(),
});

export const locationReports = pgTable("location_reports", {
  id: text("id").primaryKey(),
  locationId: text("location_id")
    .notNull()
    .references(() => locations.id, { onDelete: "cascade" }),
  userUid: text("user_uid"),
  category: text("category").notNull(),
  reportedBand: text("reported_band"),
  description: text("description").notNull(),
  evidenceUrl: text("evidence_url"),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
