export type NeighbourhoodSeed = {
  id: string;
  name: string;
  lga: string;
  city: string;
  bounds: [number, number, number, number]; // [south, west, north, east]
};

export type PowerBandSeed = {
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

export type FloodAreaSeed = {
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

export type WaterSeed = {
  id: string;
  osm_id: string;
  kind: string;
  name: string | null;
  lat: number;
  lng: number;
};

export type TowerSeed = {
  id: string;
  external_id: string;
  operator: "MTN" | "Airtel" | "Glo" | "9mobile";
  radio: string;
  lat: number;
  lng: number;
  fetched_at: string;
};

export type DataSourceSeed = {
  id: string;
  name: string;
  dimension: string;
  url: string | null;
  licence: string;
  attribution: string;
  max_age_days: number;
};

export const DATA_SOURCES: DataSourceSeed[] = [
  {
    id: "google_routes",
    name: "Google Maps",
    dimension: "commute_traffic",
    url: "https://maps.google.com",
    licence: "Google Maps Platform",
    attribution: "Google Maps",
    max_age_days: 30,
  },
  {
    id: "nerc_band_lists",
    name: "NERC feeder list",
    dimension: "electricity",
    url: "https://nerc.gov.ng",
    licence: "Public Regulatory Publication",
    attribution: "Nigerian Electricity Regulatory Commission (NERC)",
    max_age_days: 90,
  },
  {
    id: "resident_reports",
    name: "Verified resident report",
    dimension: "electricity",
    url: null,
    licence: "User-submitted verification",
    attribution: "VerifiRent Resident Reports",
    max_age_days: 180,
  },
  {
    id: "flood_prone_areas",
    name: "NIHSA Annual Flood Outlook",
    dimension: "flood_risk",
    url: "https://nihsa.gov.ng",
    licence: "Public Government Advisory",
    attribution: "Nigeria Hydrological Services Agency (NIHSA)",
    max_age_days: 365,
  },
  {
    id: "flood_elevation",
    name: "NASA SRTM 30m Elevation",
    dimension: "flood_risk",
    url: "https://www.opentopodata.org",
    licence: "Open Data",
    attribution: "NASA SRTM via Open Topo Data",
    max_age_days: 3650,
  },
  {
    id: "osm_water",
    name: "OpenStreetMap",
    dimension: "flood_risk",
    url: "https://www.openstreetmap.org",
    licence: "ODbL",
    attribution: "© OpenStreetMap contributors",
    max_age_days: 180,
  },
  {
    id: "opencellid",
    name: "OpenCelliD",
    dimension: "mobile_network",
    url: "https://opencellid.org",
    licence: "CC BY-SA 4.0",
    attribution: "OpenCelliD",
    max_age_days: 180,
  },
  {
    id: "nepawatch",
    name: "NEPAWatch live grid feed",
    dimension: "electricity",
    url: "https://nepawatch.app",
    licence: "Live Crowdsourced & AI Feed",
    attribution: "NEPAWatch",
    max_age_days: 1,
  },
];

export const SCORING_RULE_VERSIONS = [
  {
    version: "v1",
    min_dimensions: 2,
    active: true,
    notes: "4 parts, equal weight. Partial if any part is missing; no score below 2.",
  },
];

export const SCORING_RULES = [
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
];

// All 20 LGAs of Lagos State
export const NEIGHBOURHOODS: NeighbourhoodSeed[] = [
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

const mkBand = (
  idx: number,
  name: string,
  feeder_name: string,
  disco: "Eko DisCo" | "Ikeja Electric",
  band: "A" | "B" | "C" | "D" | "E",
  lat: number,
  lng: number,
): PowerBandSeed => {
  const hoursMap: Record<PowerBandSeed["band"], number> = {
    A: 20,
    B: 16,
    C: 12,
    D: 8,
    E: 4,
  };
  return {
    id: `20000000-0000-4000-8000-${String(idx).padStart(12, "0")}`,
    name,
    feeder_name,
    disco,
    band,
    promised_hours: hoursMap[band],
    source_type: "official_list",
    source_url: "https://nerc.gov.ng",
    effective_month: "2026-05",
    lat,
    lng,
  };
};

// Multi-corridor feeder seed across all 20 LGAs (including West & Central Admiralty Way)
export const POWER_BANDS: PowerBandSeed[] = [
  // Core corridors (preserving original 6 IDs)
  mkBand(1, "Herbert Macaulay Way, Yaba", "YABA-T1-F2", "Eko DisCo", "A", 6.5146, 3.376),
  mkBand(2, "Admiralty Way, Lekki Phase 1", "LEKKI-P1-F1", "Eko DisCo", "A", 6.4474, 3.4723),
  mkBand(3, "Otubu Street, Agege", "AGEGE-INJ-F4", "Ikeja Electric", "B", 6.6229, 3.3203),
  mkBand(4, "Allen Avenue, Ikeja", "IKEJA-ALLEN-F1", "Ikeja Electric", "A", 6.6018, 3.3515),
  mkBand(5, "Adeola Odeku Street, Victoria Island", "VI-ODEKU-F3", "Eko DisCo", "A", 6.4281, 3.4219),
  mkBand(6, "Bode Thomas Street, Surulere", "SURULERE-BT-F2", "Eko DisCo", "B", 6.4945, 3.3551),

  // Eti-Osa (Lekki Phase 1 West, Ikoyi, VI, Ikate, Chevron, Ajah)
  mkBand(7, "Admiralty Way West, Lekki Phase 1", "LEKKI-P1-F2", "Eko DisCo", "A", 6.4431, 3.4543),
  mkBand(8, "Freedom Way, Lekki Phase 1", "LEKKI-FW-F1", "Eko DisCo", "A", 6.4342, 3.475),
  mkBand(9, "Bourdillon Road, Ikoyi", "IKOYI-BR-F1", "Eko DisCo", "A", 6.4519, 3.4375),
  mkBand(10, "Awolowo Road, Ikoyi", "IKOYI-AW-F2", "Eko DisCo", "A", 6.447, 3.418),
  mkBand(11, "Ahmadu Bello Way, Victoria Island", "VI-AB-F1", "Eko DisCo", "A", 6.4242, 3.433),
  mkBand(12, "Ikate Elegushi, Lekki", "LEKKI-IK-F3", "Eko DisCo", "B", 6.4388, 3.491),
  mkBand(13, "Chevron Drive, Lekki", "LEKKI-CH-F2", "Eko DisCo", "B", 6.4418, 3.5355),
  mkBand(14, "Ajah Roundabout, Eti-Osa", "AJAH-INJ-F1", "Eko DisCo", "C", 6.4698, 3.5624),

  // Lagos Island & Lagos Mainland
  mkBand(15, "Marina / Broad Street, Lagos Island", "ISLAND-MARINA-F1", "Eko DisCo", "A", 6.452, 3.39),
  mkBand(16, "Ebute Metta / Denton, Lagos Mainland", "MAINLAND-EM-F3", "Eko DisCo", "B", 6.489, 3.382),
  mkBand(17, "Akoka / UNILAG Gate, Lagos Mainland", "YABA-AKOKA-F2", "Eko DisCo", "A", 6.5194, 3.3897),

  // Ikeja & Surulere secondary corridors
  mkBand(18, "Ikeja GRA / Joel Ogunnaike", "IKEJA-GRA-F1", "Ikeja Electric", "A", 6.578, 3.356),
  mkBand(19, "Opebi Road, Ikeja", "IKEJA-OPEBI-F2", "Ikeja Electric", "A", 6.593, 3.361),
  mkBand(20, "Adeniran Ogunsanya, Surulere", "SURULERE-AO-F1", "Eko DisCo", "B", 6.4969, 3.3563),

  // Kosofe (Ogudu, Maryland, Magodo, Ketu)
  mkBand(21, "Ogudu GRA / Ojota, Kosofe", "KOSOFE-OGUDU-F1", "Ikeja Electric", "A", 6.575, 3.391),
  mkBand(22, "Magodo Phase 2, Shangisha", "KOSOFE-MAGODO-F1", "Ikeja Electric", "A", 6.618, 3.379),
  mkBand(23, "Maryland / Mobolaji Bank Anthony", "KOSOFE-MD-F2", "Ikeja Electric", "A", 6.567, 3.368),

  // Shomolu & Mushin
  mkBand(24, "Gbagada Phase 2, Shomolu", "SHOMOLU-GBG-F1", "Ikeja Electric", "A", 6.551, 3.388),
  mkBand(25, "Onipanu / Shomolu", "SHOMOLU-ONI-F2", "Ikeja Electric", "B", 6.535, 3.369),
  mkBand(26, "Ilupeju Industrial / Town Planning", "MUSHIN-ILP-F1", "Ikeja Electric", "A", 6.549, 3.356),
  mkBand(27, "Ojuwoye / Mushin", "MUSHIN-OJW-F3", "Ikeja Electric", "C", 6.529, 3.347),

  // Oshodi-Isolo, Alimosho, Ifako-Ijaiye, Agege
  mkBand(28, "Okota / Ago Palace Way, Isolo", "ISOLO-OKOTA-F2", "Ikeja Electric", "B", 6.512, 3.318),
  mkBand(29, "Oshodi / Mafoluku", "OSHODI-MAF-F1", "Ikeja Electric", "B", 6.556, 3.342),
  mkBand(30, "Egbeda / Akowonjo, Alimosho", "ALIMOSHO-EGB-F1", "Ikeja Electric", "B", 6.597, 3.292),
  mkBand(31, "Ikotun / Idimu, Alimosho", "ALIMOSHO-IKT-F3", "Ikeja Electric", "C", 6.547, 3.268),
  mkBand(32, "Abule Egba, Alimosho", "ALIMOSHO-ABE-F2", "Ikeja Electric", "B", 6.649, 3.301),
  mkBand(33, "Ogba / Ojodu Berger, Ifako-Ijaiye", "IFAKO-OGBA-F1", "Ikeja Electric", "A", 6.632, 3.338),
  mkBand(34, "Fagba / Iju-Ishaga, Ifako-Ijaiye", "IFAKO-IJU-F2", "Ikeja Electric", "B", 6.664, 3.326),

  // Apapa, Amuwo-Odofin, Ajeromi-Ifelodun, Ojo, Badagry
  mkBand(35, "Apapa GRA / Creek Road", "APAPA-GRA-F1", "Eko DisCo", "A", 6.447, 3.364),
  mkBand(36, "Festac Town (2nd Avenue), Amuwo-Odofin", "AMUWO-FESTAC-F1", "Eko DisCo", "B", 6.467, 3.283),
  mkBand(37, "Ajegunle / Boundary, Ajeromi-Ifelodun", "AJEROMI-BND-F2", "Eko DisCo", "C", 6.453, 3.332),
  mkBand(38, "LASU / Iyana-Iba, Ojo", "OJO-IBA-F2", "Eko DisCo", "C", 6.469, 3.204),
  mkBand(39, "Badagry Town / Marina", "BADAGRY-MAR-F1", "Eko DisCo", "C", 6.416, 2.885),

  // Ikorodu, Ibeju-Lekki, Epe
  mkBand(40, "Ikorodu GRA / Benson", "IKORODU-GRA-F1", "Ikeja Electric", "B", 6.619, 3.511),
  mkBand(41, "Sangotedo / Lakowe, Ibeju-Lekki", "IBEJU-SNG-F2", "Eko DisCo", "B", 6.471, 3.666),
  mkBand(42, "Epe Town / Marina", "EPE-MARINA-F1", "Ikeja Electric", "C", 6.584, 3.983),

  // Additional high-density corridor streets (IDs 43–64) for higher spatial precision
  mkBand(43, "Fola Osibo Street, Lekki Phase 1", "LEKKI-P1-F1", "Eko DisCo", "A", 6.4436, 3.4712),
  mkBand(44, "Admiralty Road, Lekki Phase 1", "LEKKI-P1-F2", "Eko DisCo", "A", 6.4498, 3.4685),
  mkBand(45, "Akin Adesola Street, Victoria Island", "VI-ADESOLA-F1", "Eko DisCo", "A", 6.4252, 3.4184),
  mkBand(46, "Ligali Ayorinde Street, Victoria Island", "VI-LIGALI-F2", "Eko DisCo", "A", 6.4268, 3.4432),
  mkBand(47, "Alexander Avenue, Ikoyi", "IKOYI-ALEX-F1", "Eko DisCo", "A", 6.4534, 3.4452),
  mkBand(48, "Glover Road, Ikoyi", "IKOYI-GLV-F2", "Eko DisCo", "A", 6.4494, 3.4282),
  mkBand(49, "Sabo / Commercial Avenue, Yaba", "YABA-SABO-F1", "Eko DisCo", "A", 6.5078, 3.3772),
  mkBand(50, "Alagomeji, Yaba", "YABA-ALG-F2", "Eko DisCo", "B", 6.4998, 3.3779),
  mkBand(51, "Tejuosho / Ojuelegba, Surulere", "SURULERE-TEJ-F3", "Eko DisCo", "B", 6.5082, 3.3665),
  mkBand(52, "Itire / Lawanson, Surulere", "SURULERE-LAW-F4", "Eko DisCo", "C", 6.5021, 3.3442),
  mkBand(53, "Obafemi Awolowo Way / Alausa, Ikeja", "IKEJA-ALAUSA-F1", "Ikeja Electric", "A", 6.6126, 3.3578),
  mkBand(54, "Oba Akran Avenue, Ikeja", "IKEJA-AKRAN-F1", "Ikeja Electric", "A", 6.6054, 3.3389),
  mkBand(55, "Gbagada Phase 1 / Deeper Life, Shomolu", "SHOMOLU-GBG1-F2", "Ikeja Electric", "A", 6.5568, 3.3852),
  mkBand(56, "Anthony Village, Kosofe", "KOSOFE-ANT-F1", "Ikeja Electric", "A", 6.5612, 3.3688),
  mkBand(57, "Mende, Maryland", "KOSOFE-MND-F2", "Ikeja Electric", "A", 6.5718, 3.3714),
  mkBand(58, "Omole Phase 1, Ojodu", "IFAKO-OML-F1", "Ikeja Electric", "A", 6.6314, 3.3562),
  mkBand(59, "Magodo Phase 1 / Isheri", "KOSOFE-MAG1-F2", "Ikeja Electric", "B", 6.6258, 3.3661),
  mkBand(60, "Abraham Adesanya / Ajah", "AJAH-AA-F2", "Eko DisCo", "B", 6.4735, 3.5912),
  mkBand(61, "Festac 1st Avenue, Amuwo-Odofin", "AMUWO-FEST1-F2", "Eko DisCo", "B", 6.4694, 3.2902),
  mkBand(62, "Iju Road / Agege Pen Cinema", "AGEGE-PEN-F2", "Ikeja Electric", "B", 6.6275, 3.3218),
  mkBand(63, "Agric / Isawo Road, Ikorodu", "IKORODU-AGR-F2", "Ikeja Electric", "C", 6.6102, 3.4892),
  mkBand(64, "Oniru Royal Estate, Victoria Island", "LEKKI-ONIRU-F1", "Eko DisCo", "A", 6.4325, 3.4508),
];

export const FLOOD_AREAS: FloodAreaSeed[] = [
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
  {
    id: "30000000-0000-4000-8000-000000000004",
    name: "Amuwo-Odofin / Mile 2 Floodplain",
    scope: "lga",
    lga: "Amuwo-Odofin",
    warning: "NIHSA AFO 2025",
    source_url: "https://nihsa.gov.ng",
    source_date: "2025-04-01",
    lat: null,
    lng: null,
  },
  {
    id: "30000000-0000-4000-8000-000000000005",
    name: "Kosofe / Owode Onirin River Basin",
    scope: "lga",
    lga: "Kosofe",
    warning: "NIHSA AFO 2025",
    source_url: "https://nihsa.gov.ng",
    source_date: "2025-04-01",
    lat: null,
    lng: null,
  },
  {
    id: "30000000-0000-4000-8000-000000000006",
    name: "Kuramo / Bar Beach Lowland, Victoria Island",
    scope: "community",
    lga: "Eti-Osa",
    warning: "NIHSA AFO 2025",
    source_url: "https://nihsa.gov.ng",
    source_date: "2025-04-01",
    lat: 6.4235,
    lng: 3.431,
  },
];

export const WATER_FEATURES: WaterSeed[] = [
  {
    id: "40000000-0000-4000-8000-000000000001",
    osm_id: "osm:way:1001",
    kind: "lagoon",
    name: "Lagos Lagoon",
    lat: 6.453,
    lng: 3.473,
  },
  {
    id: "40000000-0000-4000-8000-000000000002",
    osm_id: "osm:way:1002",
    kind: "canal",
    name: "System 1 Drainage Canal",
    lat: 6.519,
    lng: 3.379,
  },
  {
    id: "40000000-0000-4000-8000-000000000003",
    osm_id: "osm:way:1003",
    kind: "lagoon",
    name: "Five Cowrie Creek",
    lat: 6.4408,
    lng: 3.4435,
  },
  {
    id: "40000000-0000-4000-8000-000000000004",
    osm_id: "osm:way:1004",
    kind: "river",
    name: "Ogun River Basin",
    lat: 6.612,
    lng: 3.412,
  },
];

const CORE_TOWERS: TowerSeed[] = [
  { id: "50000000-0000-4000-8000-000000000001", external_id: "ocid:621:1", operator: "MTN", radio: "LTE", lat: 6.514, lng: 3.376, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000002", external_id: "ocid:621:2", operator: "Airtel", radio: "LTE", lat: 6.515, lng: 3.377, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000003", external_id: "ocid:621:3", operator: "Glo", radio: "UMTS", lat: 6.513, lng: 3.375, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000004", external_id: "ocid:621:4", operator: "9mobile", radio: "LTE", lat: 6.516, lng: 3.374, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000005", external_id: "ocid:621:5", operator: "MTN", radio: "LTE", lat: 6.447, lng: 3.472, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000006", external_id: "ocid:621:6", operator: "Airtel", radio: "LTE", lat: 6.448, lng: 3.471, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000007", external_id: "ocid:621:7", operator: "Glo", radio: "LTE", lat: 6.446, lng: 3.474, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000008", external_id: "ocid:621:8", operator: "MTN", radio: "LTE", lat: 6.623, lng: 3.32, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000009", external_id: "ocid:621:9", operator: "Airtel", radio: "UMTS", lat: 6.621, lng: 3.322, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000010", external_id: "ocid:621:10", operator: "MTN", radio: "LTE", lat: 6.602, lng: 3.352, fetched_at: "2026-12-01T00:00:00.000Z" },
  { id: "50000000-0000-4000-8000-000000000011", external_id: "ocid:621:11", operator: "Airtel", radio: "LTE", lat: 6.428, lng: 3.422, fetched_at: "2026-12-01T00:00:00.000Z" },
];

function buildCorridorTowerClusters(): TowerSeed[] {
  const specs: Array<[number, number, Array<["MTN" | "Airtel" | "Glo" | "9mobile", string]>]> = [
    // Admiralty Way West (Lekki Phase 1)
    [6.4431, 3.4543, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"], ["9mobile", "LTE"], ["MTN", "NR"]]],
    // Freedom Way / Lekki Phase 1 South
    [6.4342, 3.475, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "UMTS"]]],
    // Ikoyi Bourdillon & Awolowo
    [6.4519, 3.4375, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"], ["9mobile", "LTE"]]],
    [6.447, 3.418, [["MTN", "LTE"], ["Airtel", "LTE"], ["9mobile", "LTE"]]],
    // Victoria Island extra clusters
    [6.4281, 3.4219, [["MTN", "NR"], ["Glo", "LTE"], ["9mobile", "LTE"]]],
    [6.4242, 3.433, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"]]],
    // Ikate, Chevron, Ajah
    [6.4388, 3.491, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "UMTS"]]],
    [6.4418, 3.5355, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"]]],
    [6.4698, 3.5624, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "UMTS"], ["9mobile", "UMTS"]]],
    // Marina / Lagos Island
    [6.452, 3.39, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"], ["9mobile", "LTE"]]],
    // Ikeja / Opebi / GRA
    [6.6018, 3.3515, [["Airtel", "LTE"], ["Glo", "LTE"], ["9mobile", "LTE"]]],
    [6.578, 3.356, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"]]],
    // Surulere
    [6.4945, 3.3551, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"], ["9mobile", "UMTS"]]],
    // Kosofe (Ogudu, Magodo, Maryland)
    [6.575, 3.391, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"]]],
    [6.618, 3.379, [["MTN", "LTE"], ["Airtel", "LTE"], ["9mobile", "LTE"]]],
    [6.567, 3.368, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"]]],
    // Shomolu & Mushin
    [6.551, 3.388, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"]]],
    [6.549, 3.356, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"], ["9mobile", "LTE"]]],
    [6.529, 3.347, [["MTN", "LTE"], ["Airtel", "UMTS"], ["Glo", "UMTS"]]],
    // Oshodi-Isolo, Alimosho, Ifako-Ijaiye, Agege
    [6.512, 3.318, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "UMTS"]]],
    [6.556, 3.342, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"]]],
    [6.597, 3.292, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "UMTS"]]],
    [6.547, 3.268, [["MTN", "LTE"], ["Airtel", "UMTS"]]],
    [6.632, 3.338, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"], ["9mobile", "LTE"]]],
    // Apapa, Amuwo-Odofin, Ajeromi, Ojo, Badagry
    [6.447, 3.364, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "LTE"]]],
    [6.467, 3.283, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "UMTS"]]],
    [6.453, 3.332, [["MTN", "LTE"], ["Airtel", "UMTS"], ["Glo", "UMTS"]]],
    [6.469, 3.204, [["MTN", "LTE"], ["Airtel", "UMTS"]]],
    [6.416, 2.885, [["MTN", "UMTS"], ["Airtel", "UMTS"]]],
    // Ikorodu, Ibeju-Lekki, Epe
    [6.619, 3.511, [["MTN", "LTE"], ["Airtel", "LTE"], ["Glo", "UMTS"]]],
    [6.471, 3.666, [["MTN", "LTE"], ["Airtel", "LTE"]]],
    [6.584, 3.983, [["MTN", "UMTS"], ["Airtel", "UMTS"]]],
  ];

  const out: TowerSeed[] = [];
  let seq = 12;
  const offsets: Array<[number, number]> = [
    [0.0011, -0.0012],
    [-0.0014, 0.0013],
    [0.0016, 0.0009],
    [-0.0009, -0.0016],
    [0.0004, 0.0018],
  ];

  for (const [baseLat, baseLng, ops] of specs) {
    ops.forEach(([operator, radio], idx) => {
      const [dLat, dLng] = offsets[idx % offsets.length]!;
      out.push({
        id: `50000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        external_id: `ocid:621:${seq}`,
        operator,
        radio,
        lat: Number((baseLat + dLat).toFixed(5)),
        lng: Number((baseLng + dLng).toFixed(5)),
        fetched_at: "2026-12-01T00:00:00.000Z",
      });
      seq++;
    });
  }
  return out;
}

export const MOBILE_TOWERS: TowerSeed[] = [
  ...CORE_TOWERS,
  ...buildCorridorTowerClusters(),
];
