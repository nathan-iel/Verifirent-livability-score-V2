import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  geocodeAny,
  normalizeAddress,
  reverseGeocodeAny,
  type GeocodeResult,
} from "./geocode.js";
import { isInLagosBox, isLagosState, toCell } from "./lagos.js";
import { lookupLagosLore } from "./lagos-lore.js";
import { getCommute, PRESET_HUBS, type CommuteOptions } from "./commute.js";
import { getElectricity } from "./electricity.js";
import { getFlood } from "./flood.js";
import { enforceHonesty, getBandLabel, type BandLabel } from "./honesty.js";
import { getMobileNetwork } from "./mobile.js";
import { enrichNeighborhoodLore, narrateReport } from "./narration.js";
import {
  getLivability,
  shape,
  type LivabilityOptions,
  type PartScore,
} from "./score.js";
import { buildSurvivalSummary } from "./summary.js";
import { getFirebaseConfig } from "./lib/firebase-config.js";
import { verifyOptionalBearerToken } from "./lib/firebase-admin.js";
import { getOrCreateUser, getReportsForUserUid } from "./db/users.js";
import {
  analysisToSheetRow,
  appendSheetRows,
  collectVerifiRentArchive,
  createVerifiRentSpreadsheet,
  ensureArchiveTabs,
  feedbackToSheetRow,
  GOOGLE_WORKSPACE_SCOPES,
  GoogleApiError,
  isValidSpreadsheetId,
  listUserSpreadsheets,
  locationToSheetRow,
  previewSpreadsheetArchive,
  reportToSheetRow,
  syncArchiveToSheet,
} from "./sheets.js";

const outsideLagos = {
  code: "OUTSIDE_COVERAGE",
  message: "VerifiRent covers Lagos only for now.",
};

// The body can be EITHER an address OR a dropped pin
const AddressBody = z.object({ address: z.string().min(3).max(300) });
const PinBody = z.object({
  lat: z.number(),
  lng: z.number(),
  label: z.string().max(300).optional(),
});

const AnalyzeBody = z.object({
  lat: z.number(),
  lng: z.number(),
  address: z.string().max(300).optional(),
  formattedAddress: z.string().max(500).optional(),
  source: z.enum(["google", "openstreetmap", "pin"]).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  destination: z
    .object({
      id: z.string().max(100).optional(),
      label: z.string().min(1).max(300),
      lat: z.number(),
      lng: z.number(),
    })
    .nullable()
    .optional(),
  travelPeriod: z.enum(["morning", "evening"]).optional(),
  clientRoute: z
    .object({
      minutes: z.number().min(1).max(600),
      km: z.number().min(0).max(300),
    })
    .nullable()
    .optional(),
});

const CompareBody = z.object({
  locationIds: z.array(z.string().uuid()).min(2).max(5),
});
const ReportBody = z
  .object({
    category: z.enum([
      "power_band",
      "flood_risk",
      "commute_traffic",
      "address_location",
      "other",
    ]),
    reportedBand: z.enum(["A", "B", "C", "D", "E"]).optional(),
    description: z.string().min(5).max(1000),
    evidenceUrl: z.string().url().max(500).optional(),
  })
  .refine((b) => b.category !== "power_band" || b.reportedBand !== undefined, {
    message: "reportedBand (A-E) is required for power_band reports.",
  });

const FeedbackBody = z.object({
  locationId: z.string().uuid().optional().nullable(),
  rating: z.number().int().min(1).max(5),
  helpful: z.boolean().optional(),
  comment: z.string().max(1000).optional(),
  area: z.string().max(120).optional(),
  trigger: z.enum(["post_report", "exit_intent", "manual"]).optional(),
});

export type AppDeps = {
  geocodeAny: typeof geocodeAny;
  reverseGeocodeAny?: typeof reverseGeocodeAny;
  getCommute: (
    db: SupabaseClient,
    cell: string,
    opts?: CommuteOptions,
  ) => Promise<Record<string, unknown>>;
  getElectricity: typeof getElectricity;
  getFlood: typeof getFlood;
  getMobileNetwork: typeof getMobileNetwork;
  getLivability: (
    db: SupabaseClient,
    loc: {
      id: string;
      cell: string;
      lat: number;
      lng: number;
      lga: string | null;
      address?: string | null;
    },
    refreshOrOpts?: boolean | LivabilityOptions,
  ) => Promise<{
    locationId: string;
    scoreId: string;
    overall: number | null;
    bandLabel?: BandLabel;
    confidence: "high" | "medium" | "low" | null;
    partial: boolean;
    availableCount: number;
    note: string;
    weights: Record<PartScore["dimension"], number>;
    ruleVersion: string;
    computedAt: string;
    fromSaved: boolean;
    dimensions: PartScore[];
  }>;
  narrateReport?: typeof narrateReport;
  enrichNeighborhoodLore?: typeof enrichNeighborhoodLore;
  sheetsApi?: {
    listUserSpreadsheets: typeof listUserSpreadsheets;
    createVerifiRentSpreadsheet: typeof createVerifiRentSpreadsheet;
    ensureArchiveTabs: typeof ensureArchiveTabs;
    previewSpreadsheetArchive: typeof previewSpreadsheetArchive;
    appendSheetRows: typeof appendSheetRows;
    syncArchiveToSheet: typeof syncArchiveToSheet;
  };
};

const defaultDeps: AppDeps = {
  geocodeAny,
  reverseGeocodeAny,
  getCommute,
  getElectricity,
  getFlood,
  getMobileNetwork,
  getLivability,
  narrateReport,
  enrichNeighborhoodLore,
};

export function isAllowedAuthCorsOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  const appUrl = process.env.APP_URL;
  if (appUrl && origin === appUrl.replace(/\/$/, "")) return origin;

  const vercelHost = process.env.VERCEL_URL?.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (vercelHost && origin === `https://${vercelHost}`) return origin;

  const vercelProdHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.replace(
    /^https?:\/\//i,
    "",
  ).replace(/\/$/, "");
  if (vercelProdHost && origin === `https://${vercelProdHost}`) return origin;

  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return origin;
  if (/^https:\/\/[a-z0-9-]+\.run\.app$/i.test(origin)) return origin;
  if (
    /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.vercel\.app$/i.test(
      origin,
    )
  ) {
    return origin;
  }
  return null;
}

export function createApp(db: SupabaseClient, deps: AppDeps = defaultDeps) {
  const root = new Hono();
  root.use("/v1/*", async (c, next) => {
    if (c.req.path.startsWith("/v1/sheets")) {
      const handler = cors({
        origin: (origin) => isAllowedAuthCorsOrigin(origin) ?? "",
        allowMethods: ["GET", "POST", "OPTIONS"],
        allowHeaders: ["Content-Type", "Authorization"],
      });
      return handler(c, next);
    }
    return cors()(c, next);
  });
  root.get("/", async (c) => {
    try {
      const html = await readFile(
        new URL("../public/index.html", import.meta.url),
        "utf8",
      );
      return c.html(html);
    } catch {
      return c.text("Search UI not found", 404);
    }
  });

  const app = new Hono();

  // Finds the Lagos LGA a point is in. Returns null if it's outside every Lagos LGA.
  async function findArea(lat: number, lng: number): Promise<string | null> {
    const area = await db.rpc("find_neighbourhood", { p_lat: lat, p_lng: lng });
    return (area.data as { id: string }[] | null)?.[0]?.id ?? null;
  }

  const handleHealth = async (c: Context) => {
    const { error } = await db.auth.admin.listUsers({ page: 1, perPage: 1 });
    return c.json({
      status: "ok",
      database: error ? `error: ${error.message}` : "connected",
    });
  };

  root.get("/health", handleHealth);
  app.get("/health", handleHealth);

  app.get("/config", (c) => {
    const firebaseConfig = getFirebaseConfig();
    return c.json({
      mapsApiKey: process.env.VITE_GOOGLE_MAPS_API_KEY || "",
      hubs: PRESET_HUBS,
      workspaceScopes: [...GOOGLE_WORKSPACE_SCOPES],
      firebaseConfig: {
        apiKey: firebaseConfig.apiKey,
        authDomain: firebaseConfig.authDomain,
        projectId: firebaseConfig.projectId,
        storageBucket: firebaseConfig.storageBucket,
        messagingSenderId: firebaseConfig.messagingSenderId,
        appId: firebaseConfig.appId,
      },
    });
  });

  app.get("/auth/me", async (c) => {
    const decoded = await verifyOptionalBearerToken(c.req.header("authorization"));
    if (!decoded) {
      return c.json({ code: "UNAUTHORIZED", message: "Sign in required." }, 401);
    }
    const email = decoded.email ?? "";
    const user = await getOrCreateUser(decoded.uid, email).catch(() => null);
    return c.json({
      uid: decoded.uid,
      email,
      createdAt: user?.createdAt ?? null,
    });
  });

  app.get("/my-reports", async (c) => {
    const decoded = await verifyOptionalBearerToken(c.req.header("authorization"));
    if (!decoded) {
      return c.json({ code: "UNAUTHORIZED", message: "Sign in required." }, 401);
    }
    const reports = await getReportsForUserUid(decoded.uid);
    return c.json({ reports });
  });

  app.post("/geocode", async (c) => {
    const json = await c.req.json().catch(() => null);

    // ---------- Dropped pin / GPS Locate Me ----------
    const pin = PinBody.safeParse(json);
    if (pin.success) {
      const { lat, lng, label } = pin.data;

      const pinAreaId = await findArea(lat, lng);
      if (!isInLagosBox(lat, lng) || !pinAreaId)
        return c.json(outsideLagos, 422);

      let resolvedAddress = label?.trim() || null;
      let resolvedFormatted: string | null = null;
      let resolvedSource = "pin";
      let resolvedPlaceId: string | null = null;

      if (!resolvedAddress && deps.reverseGeocodeAny) {
        try {
          const revHit = await Promise.race([
            deps.reverseGeocodeAny(lat, lng),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
          ]);
          if (revHit) {
            resolvedAddress = revHit.address;
            resolvedFormatted = revHit.formattedAddress;
            resolvedSource = revHit.source === "area" ? "pin" : revHit.source;
            resolvedPlaceId = revHit.placeId ?? null;
          }
        } catch {
          // Non-fatal: continue with raw coordinates
        }
      }

      const saved = await db.rpc("upsert_location", {
        p_address_key: `pin:${lat.toFixed(5)},${lng.toFixed(5)}`,
        p_address: resolvedAddress,
        p_formatted_address: resolvedFormatted,
        p_lat: lat,
        p_lng: lng,
        p_cell: toCell(lat, lng),
        p_neighbourhood_id: pinAreaId,
        p_source: resolvedSource,
        p_confidence: "high",
        p_place_id: resolvedPlaceId,
      });
      if (saved.error)
        return c.json({ code: "INTERNAL", message: saved.error.message }, 500);
      return c.json((saved.data as unknown[])[0]);
    }

    // ---------- Typed address ----------
    const parsed = AddressBody.safeParse(json);
    if (!parsed.success) {
      return c.json(
        {
          code: "INVALID_BODY",
          message:
            'Send { "address": "..." } or { "lat": 6.45, "lng": 3.47 }',
        },
        400,
      );
    }
    const address = parsed.data.address;
    const addressKey = normalizeAddress(address);

    // One cache for both Google and OpenStreetMap results
    const cacheKey = `geo:${addressKey}`;
    const cached = await db
      .from("geocode_cache")
      .select("result")
      .eq("query_key", cacheKey)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    let result = cached.data?.result as GeocodeResult | undefined;
    if (!result) {
      let found: GeocodeResult | null;
      try {
        found = await deps.geocodeAny(address); // Google first, OpenStreetMap as backup
      } catch (err) {
        console.error(err);
        return c.json(
          {
            code: "GEOCODER_UNAVAILABLE",
            message: "Address search is down right now. Try dropping a pin.",
          },
          502,
        );
      }
      if (!found)
        return c.json(
          {
            code: "ADDRESS_NOT_FOUND",
            message:
              "We couldn't find that address. Try adding the area name, or drop a pin.",
          },
          422,
        );
      result = found;
      // Google results may only be kept 30 days; low-confidence OSM fallbacks expire sooner so Google can replace them
      const keepDays =
        result.source === "google"
          ? 30
          : result.confidence === "low"
            ? 7
            : 90;
      await db.from("geocode_cache").upsert({
        query_key: cacheKey,
        provider: result.source,
        result,
        expires_at: new Date(Date.now() + keepDays * 86_400_000).toISOString(),
      });
    }

    // Must be in Lagos: rough box + state says Lagos + inside a Lagos LGA
    const areaId = await findArea(result.lat, result.lng);
    if (
      !isInLagosBox(result.lat, result.lng) ||
      !isLagosState(result.state) ||
      !areaId
    )
      return c.json(outsideLagos, 422);

    const saved = await db.rpc("upsert_location", {
      p_address_key: addressKey,
      p_address: address.trim(),
      p_formatted_address: result.formattedAddress,
      p_lat: result.lat,
      p_lng: result.lng,
      p_cell: toCell(result.lat, result.lng),
      p_neighbourhood_id: areaId,
      p_source: result.source,
      p_confidence: result.confidence,
      p_place_id: result.placeId ?? null,
    });
    if (saved.error)
      return c.json({ code: "INTERNAL", message: saved.error.message }, 500);
    return c.json((saved.data as unknown[])[0]);
  });

  // ---------- Six-part confirmed-pin analyzer pipeline ----------
  app.post("/analyze", async (c) => {
    const json = await c.req.json().catch(() => null);
    const parsed = AnalyzeBody.safeParse(json);
    if (!parsed.success) {
      return c.json(
        {
          code: "INVALID_BODY",
          message:
            parsed.error.issues[0]?.message ??
            'Send confirmed { "lat": 6.51, "lng": 3.37, "destination": ..., "travelPeriod": "morning" | "evening" }.',
        },
        400,
      );
    }

    const { lat, lng, address, formattedAddress, destination, travelPeriod, clientRoute } =
      parsed.data;

    const areaId = await findArea(lat, lng);
    if (!isInLagosBox(lat, lng) || !areaId) {
      return c.json(outsideLagos, 422);
    }

    let resolvedAddress = address?.trim() || null;
    let resolvedFormatted = formattedAddress?.trim() || null;
    if (!resolvedAddress && !resolvedFormatted && deps.reverseGeocodeAny) {
      try {
        const revHit = await Promise.race([
          deps.reverseGeocodeAny(lat, lng),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
        ]);
        if (revHit) {
          resolvedAddress = revHit.address;
          resolvedFormatted = revHit.formattedAddress;
        }
      } catch {
        // Non-fatal fallback
      }
    }

    const saved = await db.rpc("upsert_location", {
      p_address_key: `pin:${lat.toFixed(5)},${lng.toFixed(5)}`,
      p_address: resolvedAddress,
      p_formatted_address: resolvedFormatted,
      p_lat: lat,
      p_lng: lng,
      p_cell: toCell(lat, lng),
      p_neighbourhood_id: areaId,
      p_source: "pin",
      p_confidence: "high",
      p_place_id: null,
    });
    if (saved.error)
      return c.json({ code: "INTERNAL", message: saved.error.message }, 500);

    const loc = (saved.data as Record<string, unknown>[])[0]!;

    try {
      const score = await deps.getLivability(
        db,
        {
          id: loc.id as string,
          cell: loc.cell as string,
          lat: loc.lat as number,
          lng: loc.lng as number,
          lga: (loc.lga as string | null) ?? null,
          address:
            (loc.address as string | null) ??
            (loc.formatted_address as string | null) ??
            null,
        },
        {
          refresh: true,
          commute: {
            lat: loc.lat as number,
            lng: loc.lng as number,
            destination: destination
              ? {
                  ...(destination.id ? { id: destination.id } : {}),
                  label: destination.label,
                  lat: destination.lat,
                  lng: destination.lng,
                }
              : null,
            travelPeriod: travelPeriod ?? "morning",
            requireDestination: !destination,
            clientRoute: clientRoute ?? null,
          },
        },
      );

      const bandLabel = score.bandLabel ?? getBandLabel(score.overall);
      const summary = buildSurvivalSummary(
        {
          id: loc.id as string,
          address: (loc.address as string | null) ?? null,
          formatted_address: (loc.formatted_address as string | null) ?? null,
          lga: (loc.lga as string | null) ?? null,
        },
        { ...score, bandLabel },
      );

      const baseLore = lookupLagosLore({
        address: (loc.address as string | null) ?? null,
        formattedAddress: (loc.formatted_address as string | null) ?? null,
        lga: (loc.lga as string | null) ?? null,
      });

      const narrate = deps.narrateReport ?? narrateReport;
      const enrichLore = deps.enrichNeighborhoodLore ?? enrichNeighborhoodLore;
      const [narration, neighborhoodLore] = await Promise.all([
        narrate({ ...score, bandLabel }, summary),
        enrichLore(
          baseLore,
          (loc.address as string | null) ?? (loc.formatted_address as string | null) ?? (loc.lga as string | null),
        ),
      ]);

      return c.json({
        location: loc,
        commuteInput: {
          destination: destination ?? null,
          travelPeriod: travelPeriod ?? "morning",
        },
        score: {
          ...score,
          bandLabel,
        },
        bandLabel,
        summary,
        narration,
        neighborhoodLore,
      });
    } catch (err) {
      console.error(err);
      return c.json(
        {
          code: "SOURCE_UNAVAILABLE",
          message: "Analysis is unavailable right now.",
        },
        502,
      );
    }
  });

  // ---------- Look up a saved location ----------
  app.get("/locations/:id", async (c) => {
    const id = c.req.param("id");
    if (!z.string().uuid().safeParse(id).success)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    const { data, error } = await db
      .from("location_view")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) return c.json({ code: "INTERNAL", message: error.message }, 500);
    if (!data)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);
    return c.json(data);
  });

  // ---------- One part-score for a location ----------
  app.get("/locations/:id/dimensions/:dimension", async (c) => {
    const id = c.req.param("id");
    const dimension = c.req.param("dimension");
    if (!z.string().uuid().safeParse(id).success)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    const { data: loc } = await db
      .from("location_view")
      .select("cell, lat, lng, lga, address, formatted_address")
      .eq("id", id)
      .maybeSingle();
    if (!loc)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    try {
      if (dimension === "commute_traffic")
        return c.json(
          enforceHonesty(
            shape(
              await deps.getCommute(db, loc.cell as string, {
                lat: loc.lat as number,
                lng: loc.lng as number,
              }),
            ),
          ),
        );
      if (dimension === "electricity")
        return c.json(
          enforceHonesty(
            shape(
              await deps.getElectricity(db, loc.lat as number, loc.lng as number, {
                lga: (loc.lga as string | null) ?? null,
                address:
                  (loc.address as string | null) ??
                  (loc.formatted_address as string | null) ??
                  null,
              }),
            ),
          ),
        );
      if (dimension === "flood_risk")
        return c.json(
          enforceHonesty(
            shape(
              await deps.getFlood(
                db,
                loc.lat as number,
                loc.lng as number,
                (loc.lga as string | null) ?? null,
              ),
            ),
          ),
        );
      if (dimension === "mobile_network")
        return c.json(
          enforceHonesty(
            shape(
              await deps.getMobileNetwork(
                db,
                loc.lat as number,
                loc.lng as number,
              ),
            ),
          ),
        );

      return c.json(
        {
          code: "NOT_BUILT_YET",
          message: `${dimension} is not a supported dimension.`,
        },
        404,
      );
    } catch (err) {
      console.error(err);
      return c.json(
        {
          code: "SOURCE_UNAVAILABLE",
          message: "This data is unavailable right now.",
        },
        502,
      );
    }
  });

  // ---------- The overall Livability Score for a location ----------
  // Add ?refresh=true to work it out again instead of using the saved one
  app.get("/locations/:id/score", async (c) => {
    const id = c.req.param("id");
    if (!z.string().uuid().safeParse(id).success)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    const { data: loc } = await db
      .from("location_view")
      .select("id, cell, lat, lng, lga")
      .eq("id", id)
      .maybeSingle();
    if (!loc)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    try {
      const refresh = c.req.query("refresh") === "true";
      const score = await deps.getLivability(
        db,
        {
          id: loc.id as string,
          cell: loc.cell as string,
          lat: loc.lat as number,
          lng: loc.lng as number,
          lga: (loc.lga as string | null) ?? null,
        },
        refresh,
      );
      return c.json({
        ...score,
        bandLabel: score.bandLabel ?? getBandLabel(score.overall),
      });
    } catch (err) {
      console.error(err);
      return c.json(
        {
          code: "SOURCE_UNAVAILABLE",
          message: "The score is unavailable right now.",
        },
        502,
      );
    }
  });

  // ---------- Plain-English Survival Summary + Gemini Narration ----------
  app.get("/locations/:id/summary", async (c) => {
    const id = c.req.param("id");
    if (!z.string().uuid().safeParse(id).success)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    const { data: loc } = await db
      .from("location_view")
      .select("id, address, formatted_address, cell, lat, lng, lga")
      .eq("id", id)
      .maybeSingle();
    if (!loc)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    try {
      const refresh = c.req.query("refresh") === "true";
      const score = await deps.getLivability(
        db,
        {
          id: loc.id as string,
          cell: loc.cell as string,
          lat: loc.lat as number,
          lng: loc.lng as number,
          lga: (loc.lga as string | null) ?? null,
        },
        refresh,
      );
      const bandLabel = score.bandLabel ?? getBandLabel(score.overall);
      const summary = buildSurvivalSummary(
        {
          id: loc.id as string,
          address: (loc.address as string | null) ?? null,
          formatted_address: (loc.formatted_address as string | null) ?? null,
          lga: (loc.lga as string | null) ?? null,
        },
        { ...score, bandLabel },
      );
      const narrate = deps.narrateReport ?? narrateReport;
      const narration = await narrate({ ...score, bandLabel }, summary);
      return c.json({
        ...summary,
        narration,
      });
    } catch (err) {
      console.error(err);
      return c.json(
        {
          code: "SOURCE_UNAVAILABLE",
          message: "The summary is unavailable right now.",
        },
        502,
      );
    }
  });

  // ---------- Compare 2-5 saved locations ----------
  app.post("/compare", async (c) => {
    const json = await c.req.json().catch(() => null);
    const parsed = CompareBody.safeParse(json);
    if (!parsed.success) {
      return c.json(
        {
          code: "INVALID_BODY",
          message:
            'Send { "locationIds": [uuid1, uuid2, ...] } (2 to 5 unique ids).',
        },
        400,
      );
    }

    const uniqueIds = [...new Set(parsed.data.locationIds)];
    if (uniqueIds.length < 2) {
      return c.json(
        {
          code: "INVALID_BODY",
          message: "Provide at least 2 distinct location IDs to compare.",
        },
        400,
      );
    }

    const { data: rows, error } = await db
      .from("location_view")
      .select("id, address, formatted_address, cell, lat, lng, lga")
      .in("id", uniqueIds);
    if (error) return c.json({ code: "INTERNAL", message: error.message }, 500);

    const byId = new Map(
      (rows ?? []).map((r) => [r.id as string, r as Record<string, unknown>]),
    );
    const missingId = uniqueIds.find((id) => !byId.has(id));
    if (missingId) {
      return c.json(
        { code: "NOT_FOUND", message: `Location not found: ${missingId}` },
        404,
      );
    }

    try {
      const items = await Promise.all(
        uniqueIds.map(async (id) => {
          const loc = byId.get(id)!;
          const score = await deps.getLivability(db, {
            id,
            cell: loc.cell as string,
            lat: loc.lat as number,
            lng: loc.lng as number,
            lga: (loc.lga as string | null) ?? null,
          });
          return { location: loc, score };
        }),
      );

      const bestOverall = items
        .filter((i) => typeof i.score.overall === "number")
        .sort((a, b) => (b.score.overall ?? -1) - (a.score.overall ?? -1))[0];

      const dimensions: PartScore["dimension"][] = [
        "commute_traffic",
        "electricity",
        "flood_risk",
        "mobile_network",
      ];
      const bestByDimension: Record<string, string | null> = {};
      for (const dim of dimensions) {
        const best = items
          .map((i) => ({
            id: i.location.id as string,
            part: i.score.dimensions.find((d) => d.dimension === dim),
          }))
          .filter(
            (x) =>
              x.part?.status === "available" && typeof x.part.score === "number",
          )
          .sort((a, b) => (b.part!.score ?? -1) - (a.part!.score ?? -1))[0];
        bestByDimension[dim] = best?.id ?? null;
      }

      return c.json({
        locations: items,
        comparison: {
          highestOverall:
            (bestOverall?.location.id as string | undefined) ?? null,
          bestByDimension,
        },
      });
    } catch (err) {
      console.error(err);
      return c.json(
        {
          code: "SOURCE_UNAVAILABLE",
          message: "Comparison is unavailable right now.",
        },
        502,
      );
    }
  });

  // ---------- Neighbourhood insights ----------
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  app.get("/neighbourhoods", async (c) => {
    const { data, error } = await db
      .from("neighbourhoods")
      .select("id, name, lga, city")
      .order("name", { ascending: true });
    if (error) return c.json({ code: "INTERNAL", message: error.message }, 500);
    return c.json({ neighbourhoods: data ?? [] });
  });

  app.get("/neighbourhoods/:lga", async (c) => {
    const queryLga = c.req.param("lga");
    const target = norm(queryLga);

    const { data: areas, error } = await db
      .from("neighbourhoods")
      .select("id, name, lga, city");
    if (error) return c.json({ code: "INTERNAL", message: error.message }, 500);

    const area = (areas ?? []).find(
      (a) =>
        norm((a.lga as string | null) ?? "") === target ||
        norm(a.name as string) === target,
    );
    if (!area) {
      return c.json(
        { code: "NOT_FOUND", message: `Neighbourhood not found: ${queryLga}` },
        404,
      );
    }

    const lgaName = (area.lga as string | null) ?? (area.name as string);
    const { data: locs } = await db
      .from("location_view")
      .select("id")
      .eq("lga", lgaName);
    const locIds = (locs ?? []).map((l) => l.id as string);

    let averageOverall: number | null = null;
    let scoredCount = 0;
    if (locIds.length > 0) {
      const { data: scores } = await db
        .from("livability_scores")
        .select("location_id, overall, computed_at")
        .in("location_id", locIds)
        .order("computed_at", { ascending: false });

      const latestByLoc = new Map<string, number>();
      for (const s of scores ?? []) {
        const lid = s.location_id as string;
        if (!latestByLoc.has(lid) && typeof s.overall === "number") {
          latestByLoc.set(lid, s.overall);
        }
      }
      scoredCount = latestByLoc.size;
      if (scoredCount > 0) {
        const sum = [...latestByLoc.values()].reduce((a, b) => a + b, 0);
        averageOverall = Math.round(sum / scoredCount);
      }
    }

    const { data: warnings } = await db
      .from("flood_prone_areas")
      .select("name, scope, lga, warning, source_date");
    const floodWarnings = (warnings ?? []).filter(
      (w) => typeof w.lga === "string" && norm(w.lga) === norm(lgaName),
    );

    return c.json({
      neighbourhood: area,
      locationCount: locIds.length,
      scoredCount,
      averageOverall,
      floodWarnings,
    });
  });

  // ---------- Accuracy flag / resident bill report ----------
  app.post("/locations/:id/reports", async (c) => {
    const id = c.req.param("id");
    if (!z.string().uuid().safeParse(id).success)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    const json = await c.req.json().catch(() => null);
    const parsed = ReportBody.safeParse(json);
    if (!parsed.success) {
      return c.json(
        {
          code: "INVALID_BODY",
          message:
            parsed.error.issues[0]?.message ?? "Invalid report payload.",
        },
        400,
      );
    }

    const { data: loc } = await db
      .from("location_view")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (!loc)
      return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);

    const decoded = await verifyOptionalBearerToken(c.req.header("authorization"));
    if (decoded) {
      await getOrCreateUser(decoded.uid, decoded.email ?? "").catch(() => null);
    }

    const { data, error } = await db
      .from("location_reports")
      .insert({
        location_id: id,
        ...(decoded ? { user_uid: decoded.uid } : {}),
        category: parsed.data.category,
        reported_band: parsed.data.reportedBand ?? null,
        description: parsed.data.description.trim(),
        evidence_url: parsed.data.evidenceUrl ?? null,
      })
      .select("id, location_id, category, reported_band, status, created_at")
      .single();
    if (error) return c.json({ code: "INTERNAL", message: error.message }, 500);

    return c.json(
      {
        id: data.id,
        locationId: data.location_id,
        category: data.category,
        reportedBand: data.reported_band,
        status: data.status,
        createdAt: data.created_at,
      },
      201,
    );
  });

  // ---------- User Experience & Accuracy Feedback ----------
  app.post("/feedback", async (c) => {
    const json = await c.req.json().catch(() => null);
    const parsed = FeedbackBody.safeParse(json);
    if (!parsed.success) {
      return c.json(
        {
          code: "INVALID_BODY",
          message:
            parsed.error.issues[0]?.message ??
            "Provide a valid rating (1-5) and optional feedback details.",
        },
        400,
      );
    }

    const { locationId, rating, helpful, comment, area, trigger } = parsed.data;
    const cleanComment = (comment ?? "").replace(/\s+/g, " ").trim();
    const decoded = await verifyOptionalBearerToken(c.req.header("authorization"));
    if (decoded) {
      await getOrCreateUser(decoded.uid, decoded.email ?? "").catch(() => null);
    }

    if (locationId) {
      const { data: loc } = await db
        .from("location_view")
        .select("id")
        .eq("id", locationId)
        .maybeSingle();
      if (!loc) {
        return c.json({ code: "NOT_FOUND", message: "Location not found." }, 404);
      }

      const summaryDesc = [
        `Rating: ${rating}/5`,
        trigger ? `Trigger: ${trigger}` : null,
        area ? `Area: ${area}` : null,
        helpful !== undefined ? `Helpful: ${helpful ? "yes" : "no"}` : null,
        cleanComment ? `Comment: ${cleanComment}` : null,
      ]
        .filter(Boolean)
        .join(" | ");

      const { data, error } = await db
        .from("location_reports")
        .insert({
          location_id: locationId,
          ...(decoded ? { user_uid: decoded.uid } : {}),
          category: "user_feedback",
          reported_band: null,
          description: summaryDesc.slice(0, 1000),
          evidence_url: null,
        })
        .select("id, location_id, created_at")
        .single();
      if (error) return c.json({ code: "INTERNAL", message: error.message }, 500);

      return c.json(
        {
          id: data.id,
          locationId: data.location_id,
          rating,
          savedAt: data.created_at,
          message:
            "Thank you! Your feedback improves Lagos rental accuracy for everyone.",
        },
        201,
      );
    }

    const { data, error } = await db
      .from("source_records")
      .insert({
        source_id: "user_feedback",
        dimension: "feedback",
        external_id: `feedback:${randomUUID()}`,
        cell: null,
        value: {
          rating,
          helpful: helpful ?? rating >= 4,
          comment: cleanComment || null,
          area: area ?? null,
          trigger: trigger ?? "manual",
          userUid: decoded?.uid ?? null,
        },
        observed_at: new Date().toISOString(),
      })
      .select("id, fetched_at")
      .single();

    if (error) return c.json({ code: "INTERNAL", message: error.message }, 500);

    return c.json(
      {
        id: data.id,
        locationId: null,
        rating,
        savedAt: data.fetched_at,
        message:
          "Thank you! Your feedback improves Lagos rental accuracy for everyone.",
      },
      201,
    );
  });

  // ---------- Google Sheets & Drive Archive Integration ----------
  const sheets = deps.sheetsApi ?? {
    listUserSpreadsheets,
    createVerifiRentSpreadsheet,
    ensureArchiveTabs,
    previewSpreadsheetArchive,
    appendSheetRows,
    syncArchiveToSheet,
  };

  function getGoogleBearerToken(authHeader: string | undefined): string | null {
    if (!authHeader) return null;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = match?.[1]?.trim();
    return token && token.length >= 10 ? token : null;
  }

  function handleSheetsError(c: Context, err: unknown) {
    if (err instanceof GoogleApiError) {
      const status =
        err.status === 401 || err.status === 403 || err.status === 404 || err.status === 400
          ? err.status
          : 502;
      return c.json({ code: err.code, message: err.message }, status);
    }
    console.error("[VerifiRent Sheets]", err);
    return c.json(
      { code: "SHEETS_UNAVAILABLE", message: "Could not reach Google Sheets right now." },
      502,
    );
  }

  const SheetsSetupBody = z.object({
    spreadsheetId: z
      .string()
      .refine((v) => isValidSpreadsheetId(v), "Invalid spreadsheetId.")
      .optional(),
    title: z.string().min(1).max(120).optional(),
  });

  const SheetsSyncBody = z.object({
    spreadsheetId: z
      .string()
      .refine((v) => isValidSpreadsheetId(v), "Invalid spreadsheetId."),
  });

  const SheetsRecordBody = z.discriminatedUnion("type", [
    z.object({
      type: z.literal("location"),
      spreadsheetId: z.string().refine((v) => isValidSpreadsheetId(v), "Invalid spreadsheetId."),
      location: z.object({
        id: z.string().min(1).max(120),
        created_at: z.string().optional().nullable(),
        geocoded_at: z.string().optional().nullable(),
        address: z.string().optional().nullable(),
        formatted_address: z.string().optional().nullable(),
        lga: z.string().optional().nullable(),
        neighbourhood_name: z.string().optional().nullable(),
        lat: z.number(),
        lng: z.number(),
        cell: z.string().optional().nullable(),
        geocode_source: z.string().optional().nullable(),
        geocode_confidence: z.string().optional().nullable(),
      }),
    }),
    z.object({
      type: z.literal("analysis"),
      spreadsheetId: z.string().refine((v) => isValidSpreadsheetId(v), "Invalid spreadsheetId."),
      analysis: z.object({
        id: z.string().min(1).max(120),
        computedAt: z.string().optional().nullable(),
        locationId: z.string().min(1).max(120),
        address: z.string().optional().nullable(),
        lga: z.string().optional().nullable(),
        overall: z.number().nullable().optional(),
        bandLabel: z.string().optional().nullable(),
        confidence: z.string().optional().nullable(),
        availableCount: z.number().optional().nullable(),
        destinationLabel: z.string().optional().nullable(),
        travelPeriod: z.string().optional().nullable(),
        summaryText: z.string().optional().nullable(),
        dimensions: z
          .array(
            z.object({
              dimension: z.string(),
              score: z.number().nullable().optional(),
              explanation: z.string().optional().nullable(),
              inputs: z.record(z.string(), z.unknown()).optional(),
            }),
          )
          .optional(),
      }),
    }),
    z.object({
      type: z.literal("feedback"),
      spreadsheetId: z.string().refine((v) => isValidSpreadsheetId(v), "Invalid spreadsheetId."),
      feedback: z.object({
        id: z.string().min(1).max(120),
        submittedAt: z.string().optional().nullable(),
        locationId: z.string().optional().nullable(),
        area: z.string().optional().nullable(),
        rating: z.number().int().min(1).max(5),
        helpful: z.boolean().optional().nullable(),
        trigger: z.string().optional().nullable(),
        comment: z.string().optional().nullable(),
        userUid: z.string().optional().nullable(),
      }),
    }),
    z.object({
      type: z.literal("report"),
      spreadsheetId: z.string().refine((v) => isValidSpreadsheetId(v), "Invalid spreadsheetId."),
      report: z.object({
        id: z.string().min(1).max(120),
        createdAt: z.string().optional().nullable(),
        locationId: z.string().min(1).max(120),
        address: z.string().optional().nullable(),
        lga: z.string().optional().nullable(),
        category: z.string().min(1).max(80),
        reportedBand: z.string().optional().nullable(),
        description: z.string().min(1).max(1000),
        status: z.string().optional().nullable(),
        userUid: z.string().optional().nullable(),
      }),
    }),
  ]);

  app.get("/sheets/export-status", async (c) => {
    try {
      const archive = await collectVerifiRentArchive(db);
      return c.json({ counts: archive.counts });
    } catch (err) {
      console.error(err);
      return c.json({ code: "INTERNAL", message: "Could not inspect archive counts." }, 500);
    }
  });

  app.get("/sheets/files", async (c) => {
    const token = getGoogleBearerToken(c.req.header("authorization"));
    if (!token) {
      return c.json({ code: "UNAUTHORIZED", message: "Google sign-in required." }, 401);
    }
    try {
      const files = await sheets.listUserSpreadsheets(token);
      return c.json({ files });
    } catch (err) {
      return handleSheetsError(c, err);
    }
  });

  app.post("/sheets/setup", async (c) => {
    const token = getGoogleBearerToken(c.req.header("authorization"));
    if (!token) {
      return c.json({ code: "UNAUTHORIZED", message: "Google sign-in required." }, 401);
    }
    const json = await c.req.json().catch(() => null);
    const parsed = SheetsSetupBody.safeParse(json ?? {});
    if (!parsed.success) {
      return c.json(
        { code: "INVALID_BODY", message: parsed.error.issues[0]?.message ?? "Invalid sheet setup request." },
        400,
      );
    }
    try {
      const meta = parsed.data.spreadsheetId
        ? await sheets.ensureArchiveTabs(token, parsed.data.spreadsheetId)
        : await sheets.createVerifiRentSpreadsheet(token, parsed.data.title);
      return c.json({ meta }, parsed.data.spreadsheetId ? 200 : 201);
    } catch (err) {
      return handleSheetsError(c, err);
    }
  });

  app.get("/sheets/preview", async (c) => {
    const token = getGoogleBearerToken(c.req.header("authorization"));
    if (!token) {
      return c.json({ code: "UNAUTHORIZED", message: "Google sign-in required." }, 401);
    }
    const spreadsheetId = c.req.query("spreadsheetId") ?? "";
    if (!isValidSpreadsheetId(spreadsheetId)) {
      return c.json({ code: "INVALID_BODY", message: "Valid spreadsheetId query parameter is required." }, 400);
    }
    try {
      const preview = await sheets.previewSpreadsheetArchive(token, spreadsheetId);
      return c.json(preview);
    } catch (err) {
      return handleSheetsError(c, err);
    }
  });

  app.post("/sheets/record", async (c) => {
    const token = getGoogleBearerToken(c.req.header("authorization"));
    if (!token) {
      return c.json({ code: "UNAUTHORIZED", message: "Google sign-in required." }, 401);
    }
    const json = await c.req.json().catch(() => null);
    const parsed = SheetsRecordBody.safeParse(json);
    if (!parsed.success) {
      return c.json(
        { code: "INVALID_BODY", message: parsed.error.issues[0]?.message ?? "Invalid sheet record payload." },
        400,
      );
    }
    try {
      const body = parsed.data;
      if (body.type === "location") {
        const res = await sheets.appendSheetRows(token, body.spreadsheetId, "Locations", [
          locationToSheetRow(body.location),
        ]);
        return c.json({ tab: "Locations", ...res }, 201);
      }
      if (body.type === "analysis") {
        const res = await sheets.appendSheetRows(token, body.spreadsheetId, "Analyses", [
          analysisToSheetRow(body.analysis),
        ]);
        return c.json({ tab: "Analyses", ...res }, 201);
      }
      if (body.type === "feedback") {
        const res = await sheets.appendSheetRows(token, body.spreadsheetId, "Feedback", [
          feedbackToSheetRow(body.feedback),
        ]);
        return c.json({ tab: "Feedback", ...res }, 201);
      }
      const res = await sheets.appendSheetRows(token, body.spreadsheetId, "ResidentReports", [
        reportToSheetRow(body.report),
      ]);
      return c.json({ tab: "ResidentReports", ...res }, 201);
    } catch (err) {
      return handleSheetsError(c, err);
    }
  });

  app.post("/sheets/sync-all", async (c) => {
    const token = getGoogleBearerToken(c.req.header("authorization"));
    if (!token) {
      return c.json({ code: "UNAUTHORIZED", message: "Google sign-in required." }, 401);
    }
    const json = await c.req.json().catch(() => null);
    const parsed = SheetsSyncBody.safeParse(json);
    if (!parsed.success) {
      return c.json(
        { code: "INVALID_BODY", message: parsed.error.issues[0]?.message ?? "Invalid spreadsheetId." },
        400,
      );
    }
    try {
      const syncResult = await sheets.syncArchiveToSheet(token, parsed.data.spreadsheetId, db);
      return c.json(syncResult);
    } catch (err) {
      return handleSheetsError(c, err);
    }
  });

  root.route("/v1", app);
  return root;
}
