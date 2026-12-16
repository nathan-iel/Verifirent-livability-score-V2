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
  const key =
    process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;
  if (!key) throw new GoogleQuotaError("No GOOGLE_MAPS_API_KEY in .env");

  const b = LAGOS_BOUNDS;
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", toQuery(address));
  url.searchParams.set("components", "country:NG");
  url.searchParams.set("bounds", `${b.south},${b.west}|${b.north},${b.east}`);
  url.searchParams.set("region", "ng");
  url.searchParams.set("key", key);

  const res = await fetch(url);
  if (res.status === 429) {
    throw new GoogleQuotaError("Google Geocoding quota exceeded (HTTP 429)");
  }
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
  if (
    body.status === "OVER_QUERY_LIMIT" ||
    body.status === "REQUEST_DENIED" ||
    body.status === "RESOURCE_EXHAUSTED"
  ) {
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

  const inferredState =
    top.address?.state ??
    (/\blagos\b/i.test(top.display_name) ? "Lagos" : null);

  return {
    lat: Number(top.lat),
    lng: Number(top.lon),
    formattedAddress: top.display_name,
    state: inferredState,
    confidence,
    source: "openstreetmap",
  };
}

// Known Lagos neighbourhoods/LGAs for area-level fallback when exact street names are missing from OSM
const LAGOS_AREA_CENTROIDS: Array<{
  pattern: RegExp;
  label: string;
  lat: number;
  lng: number;
}> = [
  { pattern: /\blekki\s*(?:phase\s*(?:1|i)|ph\s*1)\b/i, label: "Lekki Phase 1", lat: 6.4474, lng: 3.4723 },
  { pattern: /\blekki\s*(?:phase\s*(?:2|ii)|ph\s*2)\b/i, label: "Lekki Phase 2", lat: 6.4405, lng: 3.5356 },
  { pattern: /\bvictoria\s+island\b|\bv\.?i\.?\b/i, label: "Victoria Island", lat: 6.4281, lng: 3.4219 },
  { pattern: /\blagos\s+island\b|\bmarina\b|\bcms\b/i, label: "Lagos Island", lat: 6.4549, lng: 3.3947 },
  { pattern: /\bikeja\s*gra\b/i, label: "Ikeja GRA", lat: 6.5828, lng: 3.3563 },
  { pattern: /\bikeja\b|\ballen\b|\bopebi\b|\balausa\b/i, label: "Ikeja", lat: 6.6018, lng: 3.3515 },
  { pattern: /\byaba\b|\bakoka\b|\balagomeji\b|\bsabo\b/i, label: "Yaba", lat: 6.5146, lng: 3.376 },
  { pattern: /\bagege\b|\bpen\s*cinema\b/i, label: "Agege", lat: 6.618, lng: 3.3209 },
  { pattern: /\bsurulere\b|\bbode\s*thomas\b|\badeniran\s*ogunsanya\b/i, label: "Surulere", lat: 6.4969, lng: 3.3563 },
  { pattern: /\bikoyi\b|\bbourdillon\b|\bfalomo\b/i, label: "Ikoyi", lat: 6.4541, lng: 3.4346 },
  { pattern: /\blekki\b|\bchevron\b|\badmiralty\b/i, label: "Lekki", lat: 6.4474, lng: 3.4723 },
  { pattern: /\bajah\b|\bsangotedo\b|\badura\b/i, label: "Ajah", lat: 6.4698, lng: 3.5624 },
  { pattern: /\bmaryland\b|\bonigbongbo\b/i, label: "Maryland", lat: 6.5718, lng: 3.3672 },
  { pattern: /\bgbagada\b|\banthony\b/i, label: "Gbagada", lat: 6.5568, lng: 3.3905 },
  { pattern: /\bogudu\b|\bojomu\b/i, label: "Ogudu", lat: 6.5775, lng: 3.3897 },
  { pattern: /\bmagodo\b|\bshangisha\b/i, label: "Magodo", lat: 6.6164, lng: 3.3792 },
  { pattern: /\bogba\b|\bomole\b|\bojudu\b|\bberger\b/i, label: "Ogba / Ojodu", lat: 6.6327, lng: 3.3441 },
  { pattern: /\bfestac\b|\bamuwo\b|\bmile\s*2\b/i, label: "Amuwo-Odofin", lat: 6.4664, lng: 3.2845 },
  { pattern: /\bapapa\b/i, label: "Apapa", lat: 6.4488, lng: 3.359 },
  { pattern: /\bikorodu\b/i, label: "Ikorodu", lat: 6.6194, lng: 3.5105 },
  { pattern: /\bmushin\b|\billupeju\b|\bilupeju\b/i, label: "Mushin", lat: 6.5335, lng: 3.3526 },
  { pattern: /\boshodi\b|\bisolo\b|\bmafouluku\b/i, label: "Oshodi-Isolo", lat: 6.5446, lng: 3.332 },
  { pattern: /\balimosho\b|\begbeda\b|\bikotun\b|\biyana\s*ipaja\b|\bidimu\b|\bayobo\b/i, label: "Alimosho", lat: 6.5973, lng: 3.2874 },
  { pattern: /\bifako\b|\bijaiye\b|\biyana\s*ijaiye\b/i, label: "Ifako-Ijaiye", lat: 6.6525, lng: 3.3095 },
  { pattern: /\bkosofe\b|\bketu\b|\bmile\s*12\b/i, label: "Kosofe", lat: 6.5955, lng: 3.392 },
  { pattern: /\bshomolu\b|\bsomolu\b|\bbariga\b|\bpalmgrove\b|\bonipanu\b/i, label: "Somolu", lat: 6.5396, lng: 3.3834 },
  { pattern: /\bebute[\s-]*metta\b|\bmainland\b|\boyingbo\b/i, label: "Lagos Mainland", lat: 6.4955, lng: 3.3792 },
  { pattern: /\beti[\s-]*osa\b|\boniru\b|\bikate\b|\bagungi\b|\bjakande\b/i, label: "Eti-Osa", lat: 6.4408, lng: 3.4979 },
  { pattern: /\bojo\b|\balaba\b|\bokokomaiko\b/i, label: "Ojo", lat: 6.4622, lng: 3.1924 },
  { pattern: /\bibeju\b/i, label: "Ibeju-Lekki", lat: 6.4896, lng: 3.8442 },
  { pattern: /\bbadagry\b/i, label: "Badagry", lat: 6.4316, lng: 2.8876 },
  { pattern: /\bepe\b/i, label: "Epe", lat: 6.5841, lng: 3.9834 },
];

const NON_LAGOS_CITIES = /\b(abuja|fct|port\s+harcourt|kano|ibadan|enugu|kaduna|benin\s+city|jos|abeokuta|ota|ogun\s+state|owerri|calabar|uyo|warri|ilorin|akure)\b/i;

function buildOsmCandidates(address: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (q: string) => {
    const cleaned = q
      .replace(/,\s*,+/g, ", ")
      .replace(/\s+/g, " ")
      .replace(/^,\s*|\s*,$/g, "")
      .trim();
    if (cleaned.length < 3) return;
    const formatted = toQuery(cleaned);
    const key = formatted.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(formatted);
    }
  };

  push(address);

  // Strip house/plot numbers (e.g. "15 Admiralty Way, ..." -> "Admiralty Way, ...")
  // and normalize common Lagos shorthand ("Phase 1" -> "Phase I", "GRA" -> "GRA")
  const normalized = address
    .replace(/\bphase\s*1\b/gi, "Phase I")
    .replace(/\bphase\s*2\b/gi, "Phase II")
    .replace(/\bvi\b/gi, "Victoria Island")
    .replace(/^(?:no\.?\s*|plot\s+|block\s+|flat\s+)?\d+[a-z]?(?:\/\d+[a-z]?)?\s*,?\s*/i, "");
  push(normalized);

  // If "Lekki Phase I" fails, OSM often indexes streets under "Lekki"
  if (/\blekki\s+phase\s+(?:1|2|i|ii)\b/i.test(normalized)) {
    push(normalized.replace(/\blekki\s+phase\s+(?:1|2|i|ii)\b/gi, "Lekki"));
  }

  return out;
}

export function fallbackLagosArea(address: string): GeocodeResult | null {
  if (NON_LAGOS_CITIES.test(address)) return null;
  for (const area of LAGOS_AREA_CENTROIDS) {
    if (area.pattern.test(address)) {
      return {
        lat: area.lat,
        lng: area.lng,
        formattedAddress: `${area.label}, Lagos, Nigeria (area pin — drag to exact building)`,
        state: "Lagos",
        confidence: "low",
        source: "openstreetmap",
      };
    }
  }
  return null;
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

  const candidates = buildOsmCandidates(address);
  for (const candidate of candidates) {
    try {
      const osmHit = await geocodeOSM(candidate);
      if (osmHit) return osmHit;
    } catch {
      // Fall through to next candidate or known Lagos area centroid
    }
  }

  return fallbackLagosArea(address);
}

// ===================== Reverse Geocoding (GPS / Dropped Pins) =====================

export type ReverseGeocodeResult = {
  address: string;
  formattedAddress: string;
  source: "google" | "openstreetmap" | "area";
  placeId?: string;
};

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function reverseFallbackLagosArea(
  lat: number,
  lng: number,
): ReverseGeocodeResult {
  let nearest = LAGOS_AREA_CENTROIDS[0]!;
  let minDist = Infinity;
  for (const area of LAGOS_AREA_CENTROIDS) {
    const d = haversineMeters(lat, lng, area.lat, area.lng);
    if (d < minDist) {
      minDist = d;
      nearest = area;
    }
  }
  return {
    address: `${nearest.label}, Lagos`,
    formattedAddress: `${nearest.label}, Lagos, Nigeria`,
    source: "area",
  };
}

export async function reverseGeocodeGoogle(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeResult | null> {
  const key =
    process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;
  if (!key) throw new GoogleQuotaError("No GOOGLE_MAPS_API_KEY in .env");

  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("latlng", `${lat},${lng}`);
  url.searchParams.set("result_type", "street_address|route|neighborhood|sublocality");
  url.searchParams.set("key", key);

  const res = await fetch(url);
  if (res.status === 429) {
    throw new GoogleQuotaError("Google Reverse Geocoding quota exceeded");
  }
  const body = (await res.json()) as {
    status: string;
    results?: Array<{
      formatted_address: string;
      place_id: string;
      address_components?: Array<{ long_name: string; types: string[] }>;
    }>;
  };

  if (
    body.status === "OVER_QUERY_LIMIT" ||
    body.status === "REQUEST_DENIED" ||
    body.status === "RESOURCE_EXHAUSTED"
  ) {
    throw new GoogleQuotaError(`Google ${body.status}`);
  }
  if (body.status !== "OK" || !body.results?.length) return null;

  const top = body.results[0]!;
  const route = top.address_components?.find((c) => c.types.includes("route"))?.long_name;
  const sub = top.address_components?.find(
    (c) =>
      c.types.includes("sublocality_level_1") ||
      c.types.includes("neighborhood") ||
      c.types.includes("locality"),
  )?.long_name;
  const shortAddr =
    route && sub
      ? `${route}, ${sub}`
      : route || top.formatted_address.split(",").slice(0, 2).join(", ").trim();

  return {
    address: shortAddr || top.formatted_address,
    formattedAddress: top.formatted_address,
    source: "google",
    placeId: top.place_id,
  };
}

export function reverseGeocodeOSM(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeResult | null> {
  const run = osmQueue.then(async () => {
    const wait = lastOsmCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastOsmCall = Date.now();

    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.searchParams.set("lat", String(lat));
    url.searchParams.set("lon", String(lng));
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("zoom", "17");
    if (process.env.OSM_CONTACT_EMAIL) {
      url.searchParams.set("email", process.env.OSM_CONTACT_EMAIL);
    }

    const res = await fetch(url, {
      headers: { "User-Agent": "VerifiRent-API/0.1" },
    });
    if (!res.ok) throw new Error(`OpenStreetMap reverse error ${res.status}`);

    const data = (await res.json()) as {
      display_name?: string;
      address?: {
        road?: string;
        neighbourhood?: string;
        suburb?: string;
        city_district?: string;
      };
    };
    if (!data?.display_name) return null;

    const road = data.address?.road;
    const hood =
      data.address?.suburb ||
      data.address?.neighbourhood ||
      data.address?.city_district;
    const shortAddr =
      road && hood
        ? `${road}, ${hood}`
        : road || data.display_name.split(",").slice(0, 2).join(", ").trim();

    return {
      address: shortAddr || data.display_name,
      formattedAddress: data.display_name,
      source: "openstreetmap" as const,
    };
  });
  osmQueue = run.catch(() => undefined);
  return run;
}

export async function reverseGeocodeAny(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeResult> {
  if (Date.now() >= googlePausedUntil) {
    try {
      const gHit = await reverseGeocodeGoogle(lat, lng);
      if (gHit) return gHit;
    } catch (err) {
      if (err instanceof GoogleQuotaError) {
        googlePausedUntil = Date.now() + 60 * 60 * 1000;
      }
    }
  }

  try {
    const osmHit = await reverseGeocodeOSM(lat, lng);
    if (osmHit) return osmHit;
  } catch {
    // Fall back to nearest Lagos district centroid
  }

  return reverseFallbackLagosArea(lat, lng);
}
