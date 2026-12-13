import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;

type NeighbourhoodSeed = {
  id: string;
  name: string;
  lga: string;
  city: string;
  bounds: [number, number, number, number]; // [south, west, north, east]
};

type PowerBandSeed = {
  id: string;
  name: string;
  feeder_name: string;
  disco: string;
  band: "A" | "B" | "C" | "D" | "E";
  promised_hours: number;
  source_type: "official_list" | "bill_verified" | "inspector";
  source_url: string | null;
  effective_month: string;
  lat: number;
  lng: number;
};

type FloodAreaSeed = {
  id: string;
  name: string;
  scope: "street" | "community" | "lga";
  lga: string;
  warning: string;
  source_url: string | null;
  source_date: string;
  lat: number | null;
  lng: number | null;
};

type WaterSeed = {
  id: string;
  kind: string;
  name: string | null;
  lat: number;
  lng: number;
};

type TowerSeed = {
  id: string;
  operator: "MTN" | "Airtel" | "Glo" | "9mobile";
  radio: string;
  lat: number;
  lng: number;
  fetched_at: string;
};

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

const NEIGHBOURHOODS: NeighbourhoodSeed[] = [
  { id: "10000000-0000-4000-8000-000000000001", name: "Lagos Mainland", lga: "Lagos Mainland", city: "Lagos", bounds: [6.46, 3.35, 6.55, 3.41] },
  { id: "10000000-0000-4000-8000-000000000002", name: "Eti-Osa", lga: "Eti-Osa", city: "Lagos", bounds: [6.40, 3.40, 6.49, 3.65] },
  { id: "10000000-0000-4000-8000-000000000003", name: "Agege", lga: "Agege", city: "Lagos", bounds: [6.60, 3.29, 6.66, 3.35] },
  { id: "10000000-0000-4000-8000-000000000004", name: "Ikeja", lga: "Ikeja", city: "Lagos", bounds: [6.56, 3.32, 6.65, 3.38] },
  { id: "10000000-0000-4000-8000-000000000005", name: "Surulere", lga: "Surulere", city: "Lagos", bounds: [6.47, 3.32, 6.53, 3.37] },
  { id: "10000000-0000-4000-8000-000000000006", name: "Lagos Island", lga: "Lagos Island", city: "Lagos", bounds: [6.44, 3.37, 6.47, 3.42] },
  { id: "10000000-0000-4000-8000-000000000007", name: "Kosofe", lga: "Kosofe", city: "Lagos", bounds: [6.54, 3.36, 6.64, 3.44] },
  { id: "10000000-0000-4000-8000-000000000008", name: "Alimosho", lga: "Alimosho", city: "Lagos", bounds: [6.50, 3.22, 6.65, 3.32] },
  { id: "10000000-0000-4000-8000-000000000009", name: "Oshodi-Isolo", lga: "Oshodi-Isolo", city: "Lagos", bounds: [6.50, 3.30, 6.57, 3.36] },
  { id: "10000000-0000-4000-8000-000000000010", name: "Mushin", lga: "Mushin", city: "Lagos", bounds: [6.51, 3.33, 6.56, 3.37] },
  { id: "10000000-0000-4000-8000-000000000011", name: "Shomolu", lga: "Shomolu", city: "Lagos", bounds: [6.52, 3.36, 6.56, 3.40] },
  { id: "10000000-0000-4000-8000-000000000012", name: "Apapa", lga: "Apapa", city: "Lagos", bounds: [6.42, 3.33, 6.48, 3.39] },
  { id: "10000000-0000-4000-8000-000000000013", name: "Amuwo-Odofin", lga: "Amuwo-Odofin", city: "Lagos", bounds: [6.42, 3.25, 6.49, 3.34] },
  { id: "10000000-0000-4000-8000-000000000014", name: "Ikorodu", lga: "Ikorodu", city: "Lagos", bounds: [6.55, 3.45, 6.70, 3.68] },
  { id: "10000000-0000-4000-8000-000000000015", name: "Ibeju-Lekki", lga: "Ibeju-Lekki", city: "Lagos", bounds: [6.40, 3.65, 6.55, 4.10] },
  { id: "10000000-0000-4000-8000-000000000016", name: "Ojo", lga: "Ojo", city: "Lagos", bounds: [6.42, 3.10, 6.52, 3.26] },
  { id: "10000000-0000-4000-8000-000000000017", name: "Badagry", lga: "Badagry", city: "Lagos", bounds: [6.37, 2.70, 6.52, 3.10] },
  { id: "10000000-0000-4000-8000-000000000018", name: "Epe", lga: "Epe", city: "Lagos", bounds: [6.45, 3.85, 6.70, 4.35] },
  { id: "10000000-0000-4000-8000-000000000019", name: "Ifako-Ijaiye", lga: "Ifako-Ijaiye", city: "Lagos", bounds: [6.63, 3.30, 6.69, 3.36] },
  { id: "10000000-0000-4000-8000-000000000020", name: "Ajeromi-Ifelodun", lga: "Ajeromi-Ifelodun", city: "Lagos", bounds: [6.43, 3.31, 6.47, 3.35] },
];

const POWER_BANDS: PowerBandSeed[] = [
  {
    id: "20000000-0000-4000-8000-000000000001",
    name: "Herbert Macaulay Way, Yaba",
    feeder_name: "YABA-T1-F2",
    disco: "Eko DisCo",
    band: "A",
    promised_hours: 20,
    source_type: "official_list",
    source_url: "https://nerc.gov.ng",
    effective_month: "2026-05",
    lat: 6.5146,
    lng: 3.376,
  },
  {
    id: "20000000-0000-4000-8000-000000000002",
    name: "Admiralty Way, Lekki Phase 1",
    feeder_name: "LEKKI-P1-F1",
    disco: "Eko DisCo",
    band: "A",
    promised_hours: 20,
    source_type: "official_list",
    source_url: "https://nerc.gov.ng",
    effective_month: "2026-05",
    lat: 6.4474,
    lng: 3.4723,
  },
  {
    id: "20000000-0000-4000-8000-000000000003",
    name: "Otubu Street, Agege",
    feeder_name: "AGEGE-INJ-F4",
    disco: "Ikeja Electric",
    band: "B",
    promised_hours: 16,
    source_type: "official_list",
    source_url: "https://nerc.gov.ng",
    effective_month: "2026-05",
    lat: 6.6229,
    lng: 3.3203,
  },
  {
    id: "20000000-0000-4000-8000-000000000004",
    name: "Allen Avenue, Ikeja",
    feeder_name: "IKEJA-ALLEN-F1",
    disco: "Ikeja Electric",
    band: "A",
    promised_hours: 20,
    source_type: "official_list",
    source_url: "https://nerc.gov.ng",
    effective_month: "2026-05",
    lat: 6.6018,
    lng: 3.3515,
  },
  {
    id: "20000000-0000-4000-8000-000000000005",
    name: "Adeola Odeku Street, Victoria Island",
    feeder_name: "VI-ODEKU-F3",
    disco: "Eko DisCo",
    band: "A",
    promised_hours: 20,
    source_type: "official_list",
    source_url: "https://nerc.gov.ng",
    effective_month: "2026-05",
    lat: 6.4281,
    lng: 3.4219,
  },
  {
    id: "20000000-0000-4000-8000-000000000006",
    name: "Bode Thomas Street, Surulere",
    feeder_name: "SURULERE-BT-F2",
    disco: "Eko DisCo",
    band: "B",
    promised_hours: 16,
    source_type: "official_list",
    source_url: "https://nerc.gov.ng",
    effective_month: "2026-05",
    lat: 6.4945,
    lng: 3.3551,
  },
];

const FLOOD_AREAS: FloodAreaSeed[] = [
  {
    id: "30000000-0000-4000-8000-000000000001",
    name: "Eti-Osa LGA",
    scope: "lga",
    lga: "Eti-Osa",
    warning: "NIHSA AFO 2025",
    source_url: "https://nihsa.gov.ng",
    source_date: "2025-04-01",
    lat: null,
    lng: null,
  },
  {
    id: "30000000-0000-4000-8000-000000000002",
    name: "Lekki Phase 1",
    scope: "community",
    lga: "Eti-Osa",
    warning: "NIHSA AFO 2025",
    source_url: "https://nihsa.gov.ng",
    source_date: "2025-04-01",
    lat: 6.4474,
    lng: 3.4723,
  },
  {
    id: "30000000-0000-4000-8000-000000000003",
    name: "Ikorodu LGA",
    scope: "lga",
    lga: "Ikorodu",
    warning: "NIHSA AFO 2025",
    source_url: "https://nihsa.gov.ng",
    source_date: "2025-04-01",
    lat: null,
    lng: null,
  },
];

const WATER_FEATURES: WaterSeed[] = [
  {
    id: "40000000-0000-4000-8000-000000000001",
    kind: "lagoon",
    name: "Lagos Lagoon",
    lat: 6.453,
    lng: 3.473,
  },
  {
    id: "40000000-0000-4000-8000-000000000002",
    kind: "canal",
    name: "System 1 Drainage Canal",
    lat: 6.519,
    lng: 3.379,
  },
];

const MOBILE_TOWERS: TowerSeed[] = [
  { id: "50000000-0000-4000-8000-000000000001", operator: "MTN", radio: "LTE", lat: 6.514, lng: 3.376, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000002", operator: "Airtel", radio: "LTE", lat: 6.515, lng: 3.377, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000003", operator: "Glo", radio: "UMTS", lat: 6.513, lng: 3.375, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000004", operator: "9mobile", radio: "LTE", lat: 6.516, lng: 3.374, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000005", operator: "MTN", radio: "LTE", lat: 6.447, lng: 3.472, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000006", operator: "Airtel", radio: "LTE", lat: 6.448, lng: 3.471, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000007", operator: "Glo", radio: "LTE", lat: 6.446, lng: 3.474, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000008", operator: "MTN", radio: "LTE", lat: 6.623, lng: 3.320, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000009", operator: "Airtel", radio: "UMTS", lat: 6.621, lng: 3.322, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000010", operator: "MTN", radio: "LTE", lat: 6.602, lng: 3.352, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000011", operator: "Airtel", radio: "LTE", lat: 6.428, lng: 3.422, fetched_at: "2026-12-01T00:00:00.000Z" },
];

export function createMockDb(): SupabaseClient {
  const tables: Record<string, Row[]> = {
    scoring_rule_versions: [
      {
        version: "v1",
        min_dimensions: 2,
        active: true,
        notes: "4 parts, equal weight. Partial if any part is missing; no score below 2.",
      },
    ],
    scoring_rules: [
      {
        version: "v1",
        dimension: "electricity",
        weight: 0.25,
        config: { type: "band", bands: { A: 90, B: 75, C: 55, D: 35, E: 15 } },
      },
      {
        version: "v1",
        dimension: "flood_risk",
        weight: 0.25,
        config: {
          type: "penalty",
          start: 100,
          penalties: {
            flood_prone_area: 40,
            low_elevation: 25,
            near_water: 15,
            recent_flood_reports: 20,
          },
          near_water_m: 200,
          low_elevation_m: 5,
          area_radius_m: { street: 300, community: 1000 },
        },
      },
      {
        version: "v1",
        dimension: "commute_traffic",
        weight: 0.25,
        config: {
          type: "linear_minutes",
          best_minutes: 20,
          worst_minutes: 120,
          depart_local_time: "08:00",
          hubs: [
            { id: "ikeja", name: "Ikeja", lat: 6.6018, lng: 3.3515 },
            { id: "lagos_island", name: "Marina, Lagos Island", lat: 6.452, lng: 3.39 },
            { id: "vi", name: "Victoria Island", lat: 6.4281, lng: 3.4219 },
            { id: "lekki", name: "Lekki Phase 1", lat: 6.4474, lng: 3.4723 },
          ],
        },
      },
      {
        version: "v1",
        dimension: "mobile_network",
        weight: 0.25,
        config: {
          type: "towers",
          radius_m: 1000,
          operator_points: { MTN: 15, Airtel: 15, Glo: 15, "9mobile": 15 },
          density_max_points: 30,
          density_full_at_towers: 20,
          modern_tech_points: 10,
        },
      },
    ],
    neighbourhoods: NEIGHBOURHOODS.map(({ id, name, lga, city }) => ({ id, name, lga, city })),
    locations: [],
    geocode_cache: [],
    source_records: [],
    livability_scores: [],
    dimension_scores: [],
    power_band_areas: POWER_BANDS,
    flood_prone_areas: FLOOD_AREAS,
    water_features: WATER_FEATURES,
    water_tiles_done: [{ box: "6.35,2.68,6.72,4.38", features: WATER_FEATURES.length }],
    mobile_towers: MOBILE_TOWERS,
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
        const radius = Number(params.p_radius_m ?? 1500);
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
