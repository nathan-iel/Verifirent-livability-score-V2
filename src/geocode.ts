import { LAGOS_BOUNDS } from "./lagos.js";

export type GeocodeResult = {
  lat: number;
  lng: number;
  formattedAddress: string;
  state: string | null;
  confidence: "high" | "medium" | "low";
  source: "google" | "openstreetmap";
  placeId?: string;
};

// Same address typed differently → same key. Used for the cache.
export function normalizeAddress(input: string): string {
  return input
    .toLowerCase()
    .replace(/[.,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Adds "Lagos, Nigeria" if the user didn't type it.
export function toQuery(input: string): string {
  const t = input
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/([^,])\s+(lagos(?:\s+state)?(?:\s*,?\s*nigeria)?)$/i, "$1, $2")
    .replace(/([^,])\s+(nigeria)$/i, "$1, $2");
  const hasLagos = /\blagos(?:\s+state)?(?:\s*,?\s*nigeria)?$/i.test(t);
  const hasNigeria = /\bnigeria$/i.test(t);
  if (hasLagos && hasNigeria) return t;
  if (hasLagos) return `${t}, Nigeria`;
  return `${t}, Lagos, Nigeria`;
}

// ===================== Google =====================

// Thrown when Google refuses because of limits/billing
export class GoogleQuotaError extends Error {}

const CONFIDENCE: Record<string, GeocodeResult["confidence"]> = {
  ROOFTOP: "high",
  RANGE_INTERPOLATED: "medium",
  GEOMETRIC_CENTER: "medium",
  APPROXIMATE: "low",
};

export async function geocodeGoogle(
  address: string,
): Promise<GeocodeResult | null> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new GoogleQuotaError("No GOOGLE_MAPS_API_KEY in .env");

  const b = LAGOS_BOUNDS;
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", toQuery(address));
  url.searchParams.set("components", "country:NG");
  url.searchParams.set("bounds", `${b.south},${b.west}|${b.north},${b.east}`);
  url.searchParams.set("region", "ng");
  url.searchParams.set("key", key);

  const res = await fetch(url);
  const body = (await res.json()) as {
    status: string;
    error_message?: string;
    results: Array<{
      formatted_address: string;
      place_id: string;
      partial_match?: boolean;
      address_components: Array<{ long_name: string; types: string[] }>;
      geometry: {
        location: { lat: number; lng: number };
        location_type: string;
      };
    }>;
  };

  if (body.status === "ZERO_RESULTS") return null;
  if (body.status === "OVER_QUERY_LIMIT" || body.status === "REQUEST_DENIED") {
    throw new GoogleQuotaError(
      `Google ${body.status}: ${body.error_message ?? ""}`,
    );
  }
  if (body.status !== "OK")
    throw new Error(`Google error: ${body.status} ${body.error_message ?? ""}`);

  const top = body.results[0];
  if (!top) return null;

  const state = top.address_components.find((c) =>
    c.types.includes("administrative_area_level_1"),
  );
  let confidence = CONFIDENCE[top.geometry.location_type] ?? "low";
  if (top.partial_match && confidence === "high") confidence = "medium";

  return {
    lat: top.geometry.location.lat,
    lng: top.geometry.location.lng,
    formattedAddress: top.formatted_address,
    state: state?.long_name ?? null,
    confidence,
    source: "google",
    placeId: top.place_id,
  };
}

// ===================== OpenStreetMap (free backup) =====================

// OpenStreetMap rule: max 1 search per second, so searches wait in a queue
let osmQueue: Promise<unknown> = Promise.resolve();
let lastOsmCall = 0;

export function geocodeOSM(address: string): Promise<GeocodeResult | null> {
  const run = osmQueue.then(async () => {
    const wait = lastOsmCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastOsmCall = Date.now();
    return osmRequest(address);
  });
  osmQueue = run.catch(() => undefined);
  return run;
}

async function osmRequest(address: string): Promise<GeocodeResult | null> {
  const b = LAGOS_BOUNDS;
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", toQuery(address));
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", "ng");
  url.searchParams.set("viewbox", `${b.west},${b.north},${b.east},${b.south}`);
  url.searchParams.set("bounded", "1");
  if (process.env.OSM_CONTACT_EMAIL)
    url.searchParams.set("email", process.env.OSM_CONTACT_EMAIL);

  const res = await fetch(url, {
    headers: { "User-Agent": "VerifiRent-API/0.1" },
  });
  if (!res.ok) throw new Error(`OpenStreetMap error ${res.status}`);

  const results = (await res.json()) as Array<{
    lat: string;
    lon: string;
    display_name: string;
    place_rank: number;
    address?: { state?: string };
  }>;
  const top = results[0];
  if (!top) return null;

  // place_rank: 28+ = exact building, 26–27 = street, lower = just the area
  const confidence =
    top.place_rank >= 28 ? "high" : top.place_rank >= 26 ? "medium" : "low";

  return {
    lat: Number(top.lat),
    lng: Number(top.lon),
    formattedAddress: top.display_name,
    state: top.address?.state ?? null,
    confidence,
    source: "openstreetmap",
  };
}

// ===================== Google first, OpenStreetMap as backup =====================

let googlePausedUntil = 0;

export async function geocodeAny(
  address: string,
): Promise<GeocodeResult | null> {
  if (Date.now() >= googlePausedUntil) {
    try {
      const result = await geocodeGoogle(address);
      if (result) return result;
      // Google found nothing → try OpenStreetMap as well
    } catch (err) {
      if (err instanceof GoogleQuotaError) {
        googlePausedUntil = Date.now() + 60 * 60 * 1000;
        console.warn(
          "Google limit reached, using OpenStreetMap for the next hour",
        );
      } else {
        console.warn(
          `Google failed (${(err as Error).message}), trying OpenStreetMap`,
        );
      }
    }
  }
  return geocodeOSM(address);
}
