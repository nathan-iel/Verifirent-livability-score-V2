import type { SupabaseClient } from "@supabase/supabase-js";

export const GOOGLE_WORKSPACE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/spreadsheets.readonly",
] as const;

export const ARCHIVE_TAB_NAMES = [
  "Locations",
  "Analyses",
  "Feedback",
  "ResidentReports",
] as const;

export type ArchiveTabName = (typeof ARCHIVE_TAB_NAMES)[number];

export const ARCHIVE_HEADERS: Record<ArchiveTabName, string[]> = {
  Locations: [
    "Location ID",
    "Inputted At",
    "Address",
    "Formatted Address",
    "LGA",
    "Neighbourhood",
    "Latitude",
    "Longitude",
    "H3 Cell",
    "Geocode Source",
    "Confidence",
  ],
  Analyses: [
    "Analysis ID",
    "Computed At",
    "Location ID",
    "Address",
    "LGA",
    "Overall Score",
    "Band Label",
    "Confidence",
    "Available Dimensions",
    "Commute Score",
    "Commute Destination",
    "Travel Period",
    "Commute Summary",
    "Electricity Score",
    "NERC Band",
    "DisCo",
    "Feeder Confidence Tier",
    "Flood Score",
    "Elevation (m)",
    "Flood Summary",
    "Mobile Score",
    "Mobile Summary",
    "Summary Note",
  ],
  Feedback: [
    "Feedback ID",
    "Submitted At",
    "Location ID",
    "Area",
    "Rating (1-5)",
    "Helpful",
    "Trigger",
    "Comment",
    "User UID",
  ],
  ResidentReports: [
    "Report ID",
    "Submitted At",
    "Location ID",
    "Address",
    "LGA",
    "Category",
    "Reported Band",
    "Description",
    "Status",
    "User UID",
  ],
};

const SPREADSHEET_ID_RE = /^[a-zA-Z0-9_-]{10,120}$/;

export function isValidSpreadsheetId(id: string): boolean {
  return SPREADSHEET_ID_RE.test(id);
}

export class GoogleApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code = "GOOGLE_API_ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type FetchLike = typeof fetch;

export type SpreadsheetMeta = {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: Array<{ sheetId: number; title: string }>;
};

export type DriveSpreadsheetFile = {
  id: string;
  name: string;
  webViewLink: string;
  modifiedTime: string | null;
};

type SheetCell = string | number | boolean;

function cellValue(v: unknown): SheetCell {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? v : "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

function escapeSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

async function googleFetchJson<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {},
  fetchFn: FetchLike = fetch,
): Promise<T> {
  const res = await fetchFn(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const errObj = parsed.error as { message?: string; status?: string } | undefined;
    const msg =
      errObj?.message ||
      (res.status === 401
        ? "Google sign-in session expired. Please reconnect Google Sheets."
        : `Google API returned HTTP ${res.status}.`);
    throw new GoogleApiError(
      res.status,
      msg,
      res.status === 401 ? "GOOGLE_TOKEN_EXPIRED" : errObj?.status || "GOOGLE_API_ERROR",
    );
  }

  return parsed as T;
}

export async function listUserSpreadsheets(
  accessToken: string,
  fetchFn: FetchLike = fetch,
): Promise<DriveSpreadsheetFile[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
  );
  const fields = encodeURIComponent(
    "files(id,name,webViewLink,modifiedTime)",
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=25&orderBy=modifiedTime%20desc`;

  const data = await googleFetchJson<{
    files?: Array<{
      id?: string;
      name?: string;
      webViewLink?: string;
      modifiedTime?: string;
    }>;
  }>(url, accessToken, { method: "GET" }, fetchFn);

  return (data.files ?? [])
    .filter((f) => Boolean(f.id && f.name))
    .map((f) => ({
      id: f.id!,
      name: f.name!,
      webViewLink:
        f.webViewLink || `https://docs.google.com/spreadsheets/d/${f.id}/edit`,
      modifiedTime: f.modifiedTime ?? null,
    }));
}

export async function getSpreadsheetMeta(
  accessToken: string,
  spreadsheetId: string,
  fetchFn: FetchLike = fetch,
): Promise<SpreadsheetMeta> {
  if (!isValidSpreadsheetId(spreadsheetId)) {
    throw new GoogleApiError(400, "Invalid Google Spreadsheet ID.", "INVALID_SPREADSHEET_ID");
  }
  const fields = encodeURIComponent(
    "spreadsheetId,properties.title,spreadsheetUrl,sheets(properties(sheetId,title))",
  );
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=${fields}`;
  const data = await googleFetchJson<{
    spreadsheetId?: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>(url, accessToken, { method: "GET" }, fetchFn);

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || "Untitled Spreadsheet",
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheets: (data.sheets ?? [])
      .filter((s) => s.properties?.title !== undefined)
      .map((s) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties!.title!,
      })),
  };
}

export async function createVerifiRentSpreadsheet(
  accessToken: string,
  title = "VerifiRent Lagos Data Archive",
  fetchFn: FetchLike = fetch,
): Promise<SpreadsheetMeta> {
  const cleanTitle = title.trim().slice(0, 120) || "VerifiRent Lagos Data Archive";
  const created = await googleFetchJson<{
    spreadsheetId: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>(
    "https://sheets.googleapis.com/v4/spreadsheets",
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        properties: { title: cleanTitle },
        sheets: ARCHIVE_TAB_NAMES.map((tab, idx) => ({
          properties: {
            title: tab,
            index: idx,
            gridProperties: { frozenRowCount: 1 },
          },
        })),
      }),
    },
    fetchFn,
  );

  const meta: SpreadsheetMeta = {
    spreadsheetId: created.spreadsheetId,
    title: created.properties?.title || cleanTitle,
    spreadsheetUrl:
      created.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
    sheets: (created.sheets ?? [])
      .filter((s) => s.properties?.title !== undefined)
      .map((s) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties!.title!,
      })),
  };

  await googleFetchJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(meta.spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        valueInputOption: "USER_ENTERED",
        data: ARCHIVE_TAB_NAMES.map((tab) => ({
          range: `${escapeSheetTitle(tab)}!A1`,
          values: [ARCHIVE_HEADERS[tab]],
        })),
      }),
    },
    fetchFn,
  );

  return meta;
}

export async function ensureArchiveTabs(
  accessToken: string,
  spreadsheetId: string,
  fetchFn: FetchLike = fetch,
): Promise<SpreadsheetMeta> {
  let meta = await getSpreadsheetMeta(accessToken, spreadsheetId, fetchFn);
  const existingTitles = new Set(meta.sheets.map((s) => s.title));
  const missingTabs = ARCHIVE_TAB_NAMES.filter((tab) => !existingTitles.has(tab));

  if (missingTabs.length > 0) {
    await googleFetchJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: "POST",
        body: JSON.stringify({
          requests: missingTabs.map((tab) => ({
            addSheet: {
              properties: {
                title: tab,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          })),
        }),
      },
      fetchFn,
    );
    meta = await getSpreadsheetMeta(accessToken, spreadsheetId, fetchFn);
  }

  // Inspect row 1 across all 4 archive tabs before writing missing headers
  const rangesParam = ARCHIVE_TAB_NAMES.map(
    (tab) => `ranges=${encodeURIComponent(`${escapeSheetTitle(tab)}!A1:Z1`)}`,
  ).join("&");
  const headerCheck = await googleFetchJson<{
    valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesParam}`,
    accessToken,
    { method: "GET" },
    fetchFn,
  );

  const headerWrites: Array<{ range: string; values: SheetCell[][] }> = [];
  ARCHIVE_TAB_NAMES.forEach((tab, idx) => {
    const firstRow = headerCheck.valueRanges?.[idx]?.values?.[0];
    if (!firstRow || firstRow.length === 0) {
      headerWrites.push({
        range: `${escapeSheetTitle(tab)}!A1`,
        values: [ARCHIVE_HEADERS[tab]],
      });
    }
  });

  if (headerWrites.length > 0) {
    await googleFetchJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      accessToken,
      {
        method: "POST",
        body: JSON.stringify({
          valueInputOption: "USER_ENTERED",
          data: headerWrites,
        }),
      },
      fetchFn,
    );
  }

  return meta;
}

export async function appendSheetRows(
  accessToken: string,
  spreadsheetId: string,
  tabName: ArchiveTabName,
  rows: SheetCell[][],
  fetchFn: FetchLike = fetch,
): Promise<{ appendedRows: number }> {
  if (rows.length === 0) return { appendedRows: 0 };
  await ensureArchiveTabs(accessToken, spreadsheetId, fetchFn);
  const range = encodeURIComponent(`${escapeSheetTitle(tabName)}!A1`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  const res = await googleFetchJson<{
    updates?: { updatedRows?: number };
  }>(
    url,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({ values: rows }),
    },
    fetchFn,
  );

  return { appendedRows: res.updates?.updatedRows ?? rows.length };
}

export function locationToSheetRow(loc: {
  id: string;
  created_at?: string | null | undefined;
  geocoded_at?: string | null | undefined;
  address?: string | null | undefined;
  formatted_address?: string | null | undefined;
  lga?: string | null | undefined;
  neighbourhood_name?: string | null | undefined;
  lat: number;
  lng: number;
  cell?: string | null | undefined;
  geocode_source?: string | null | undefined;
  geocode_confidence?: string | null | undefined;
}): SheetCell[] {
  return [
    cellValue(loc.id),
    cellValue(loc.created_at || loc.geocoded_at || new Date().toISOString()),
    cellValue(loc.address),
    cellValue(loc.formatted_address),
    cellValue(loc.lga),
    cellValue(loc.neighbourhood_name),
    cellValue(loc.lat),
    cellValue(loc.lng),
    cellValue(loc.cell),
    cellValue(loc.geocode_source),
    cellValue(loc.geocode_confidence),
  ];
}

export function analysisToSheetRow(input: {
  id: string;
  computedAt?: string | null | undefined;
  locationId: string;
  address?: string | null | undefined;
  lga?: string | null | undefined;
  overall?: number | null | undefined;
  bandLabel?: string | null | undefined;
  confidence?: string | null | undefined;
  availableCount?: number | null | undefined;
  dimensions?:
    | Array<{
        dimension: string;
        score?: number | null | undefined;
        explanation?: string | null | undefined;
        inputs?: Record<string, unknown> | undefined;
      }>
    | undefined;
  summaryText?: string | null | undefined;
  destinationLabel?: string | null | undefined;
  travelPeriod?: string | null | undefined;
}): SheetCell[] {
  const byDim = new Map((input.dimensions ?? []).map((d) => [d.dimension, d]));
  const commute = byDim.get("commute_traffic");
  const elec = byDim.get("electricity");
  const flood = byDim.get("flood_risk");
  const mobile = byDim.get("mobile_network");

  const commuteInputs = (commute?.inputs ?? {}) as Record<string, unknown>;
  const elecInputs = (elec?.inputs ?? {}) as Record<string, unknown>;
  const floodInputs = (flood?.inputs ?? {}) as Record<string, unknown>;

  return [
    cellValue(input.id),
    cellValue(input.computedAt || new Date().toISOString()),
    cellValue(input.locationId),
    cellValue(input.address),
    cellValue(input.lga),
    cellValue(input.overall),
    cellValue(input.bandLabel),
    cellValue(input.confidence),
    cellValue(input.availableCount),
    cellValue(commute?.score),
    cellValue(input.destinationLabel ?? commuteInputs.destination),
    cellValue(input.travelPeriod ?? commuteInputs.travel_period),
    cellValue(commute?.explanation),
    cellValue(elec?.score),
    cellValue(elecInputs.band),
    cellValue(elecInputs.disco),
    cellValue(elecInputs.distance_tier),
    cellValue(flood?.score),
    cellValue(floodInputs.elevation_m),
    cellValue(flood?.explanation),
    cellValue(mobile?.score),
    cellValue(mobile?.explanation),
    cellValue(input.summaryText),
  ];
}

export function feedbackToSheetRow(fb: {
  id: string;
  submittedAt?: string | null | undefined;
  locationId?: string | null | undefined;
  area?: string | null | undefined;
  rating: number;
  helpful?: boolean | null | undefined;
  trigger?: string | null | undefined;
  comment?: string | null | undefined;
  userUid?: string | null | undefined;
}): SheetCell[] {
  return [
    cellValue(fb.id),
    cellValue(fb.submittedAt || new Date().toISOString()),
    cellValue(fb.locationId),
    cellValue(fb.area),
    cellValue(fb.rating),
    cellValue(fb.helpful ?? fb.rating >= 4),
    cellValue(fb.trigger || "manual"),
    cellValue(fb.comment),
    cellValue(fb.userUid),
  ];
}

export function reportToSheetRow(rep: {
  id: string;
  createdAt?: string | null | undefined;
  locationId: string;
  address?: string | null | undefined;
  lga?: string | null | undefined;
  category: string;
  reportedBand?: string | null | undefined;
  description: string;
  status?: string | null | undefined;
  userUid?: string | null | undefined;
}): SheetCell[] {
  return [
    cellValue(rep.id),
    cellValue(rep.createdAt || new Date().toISOString()),
    cellValue(rep.locationId),
    cellValue(rep.address),
    cellValue(rep.lga),
    cellValue(rep.category),
    cellValue(rep.reportedBand),
    cellValue(rep.description),
    cellValue(rep.status || "pending"),
    cellValue(rep.userUid),
  ];
}

function parseLocationFeedbackDescription(desc: string): {
  rating: number;
  helpful: boolean | null;
  trigger: string;
  area: string;
  comment: string;
} {
  const parts = desc.split("|").map((p) => p.trim());
  let rating = 0;
  let helpful: boolean | null = null;
  let trigger = "post_report";
  let area = "";
  let comment = "";

  for (const part of parts) {
    if (part.startsWith("Rating:")) {
      const m = part.match(/(\d+)/);
      if (m) rating = Number(m[1]);
    } else if (part.startsWith("Trigger:")) {
      trigger = part.slice("Trigger:".length).trim();
    } else if (part.startsWith("Area:")) {
      area = part.slice("Area:".length).trim();
    } else if (part.startsWith("Helpful:")) {
      helpful = part.slice("Helpful:".length).trim().toLowerCase() === "yes";
    } else if (part.startsWith("Comment:")) {
      comment = part.slice("Comment:".length).trim();
    }
  }

  return { rating, helpful, trigger, area, comment };
}

export type ArchiveCollection = {
  counts: Record<ArchiveTabName, number>;
  rows: Record<ArchiveTabName, SheetCell[][]>;
};

export async function collectVerifiRentArchive(
  db: SupabaseClient,
): Promise<ArchiveCollection> {
  const [locRes, scoreRes, repRes, fbRecRes] = await Promise.all([
    db
      .from("location_view")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500),
    db
      .from("livability_scores")
      .select("*, dimension_scores(*)")
      .order("computed_at", { ascending: false })
      .limit(500),
    db
      .from("location_reports")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500),
    db
      .from("source_records")
      .select("*")
      .eq("source_id", "user_feedback")
      .order("fetched_at", { ascending: false })
      .limit(500),
  ]);

  const locRowsRaw = (locRes.data ?? []) as Array<Record<string, unknown>>;
  const locById = new Map<string, Record<string, unknown>>();
  for (const loc of locRowsRaw) {
    if (typeof loc.id === "string") locById.set(loc.id, loc);
  }

  const locationRows: SheetCell[][] = locRowsRaw.map((l) =>
    locationToSheetRow({
      id: String(l.id ?? ""),
      created_at: (l.created_at as string | null) ?? null,
      geocoded_at: (l.geocoded_at as string | null) ?? null,
      address: (l.address as string | null) ?? null,
      formatted_address: (l.formatted_address as string | null) ?? null,
      lga: (l.lga as string | null) ?? null,
      neighbourhood_name: (l.neighbourhood_name as string | null) ?? null,
      lat: Number(l.lat ?? 0),
      lng: Number(l.lng ?? 0),
      cell: (l.cell as string | null) ?? null,
      geocode_source: (l.geocode_source as string | null) ?? null,
      geocode_confidence: (l.geocode_confidence as string | null) ?? null,
    }),
  );

  const scoreRowsRaw = (scoreRes.data ?? []) as Array<Record<string, unknown>>;
  const analysisRows: SheetCell[][] = scoreRowsRaw.map((s) => {
    const locId = String(s.location_id ?? "");
    const loc = locById.get(locId);
    const dims = Array.isArray(s.dimension_scores)
      ? (s.dimension_scores as Array<Record<string, unknown>>).map((d) => ({
          dimension: String(d.dimension ?? ""),
          score: typeof d.score === "number" ? d.score : null,
          explanation: (d.explanation as string | null) ?? null,
          inputs: (d.inputs as Record<string, unknown>) ?? {},
        }))
      : [];
    const overall = typeof s.overall === "number" ? s.overall : null;
    const bandLabel =
      overall === null
        ? "Insufficient Data"
        : overall >= 80
          ? "Excellent"
          : overall >= 65
            ? "Good"
            : overall >= 50
              ? "Fair"
              : "Caution";

    return analysisToSheetRow({
      id: String(s.id ?? ""),
      computedAt: (s.computed_at as string | null) ?? null,
      locationId: locId,
      address:
        (loc?.address as string | null) ??
        (loc?.formatted_address as string | null) ??
        null,
      lga: (loc?.lga as string | null) ?? null,
      overall,
      bandLabel,
      confidence: (s.confidence as string | null) ?? null,
      availableCount:
        typeof s.available_count === "number" ? s.available_count : null,
      dimensions: dims,
    });
  });

  const feedbackRows: SheetCell[][] = [];
  const residentReportRows: SheetCell[][] = [];

  for (const r of (repRes.data ?? []) as Array<Record<string, unknown>>) {
    const locId = String(r.location_id ?? "");
    const loc = locById.get(locId);
    if (r.category === "user_feedback") {
      const parsed = parseLocationFeedbackDescription(String(r.description ?? ""));
      feedbackRows.push(
        feedbackToSheetRow({
          id: String(r.id ?? ""),
          submittedAt: (r.created_at as string | null) ?? null,
          locationId: locId,
          area:
            parsed.area ||
            (loc?.lga as string | null) ||
            (loc?.address as string | null) ||
            null,
          rating: parsed.rating,
          helpful: parsed.helpful,
          trigger: parsed.trigger,
          comment: parsed.comment || null,
          userUid: (r.user_uid as string | null) ?? null,
        }),
      );
    } else {
      residentReportRows.push(
        reportToSheetRow({
          id: String(r.id ?? ""),
          createdAt: (r.created_at as string | null) ?? null,
          locationId: locId,
          address:
            (loc?.address as string | null) ??
            (loc?.formatted_address as string | null) ??
            null,
          lga: (loc?.lga as string | null) ?? null,
          category: String(r.category ?? "other"),
          reportedBand: (r.reported_band as string | null) ?? null,
          description: String(r.description ?? ""),
          status: (r.status as string | null) ?? "pending",
          userUid: (r.user_uid as string | null) ?? null,
        }),
      );
    }
  }

  for (const sr of (fbRecRes.data ?? []) as Array<Record<string, unknown>>) {
    const val = (sr.value ?? {}) as Record<string, unknown>;
    feedbackRows.push(
      feedbackToSheetRow({
        id: String(sr.id ?? ""),
        submittedAt:
          (sr.observed_at as string | null) ??
          (sr.fetched_at as string | null) ??
          null,
        locationId: null,
        area: (val.area as string | null) ?? null,
        rating: Number(val.rating ?? 0),
        helpful: typeof val.helpful === "boolean" ? val.helpful : null,
        trigger: (val.trigger as string | null) ?? "manual",
        comment: (val.comment as string | null) ?? null,
        userUid: (val.userUid as string | null) ?? null,
      }),
    );
  }

  return {
    counts: {
      Locations: locationRows.length,
      Analyses: analysisRows.length,
      Feedback: feedbackRows.length,
      ResidentReports: residentReportRows.length,
    },
    rows: {
      Locations: locationRows,
      Analyses: analysisRows,
      Feedback: feedbackRows,
      ResidentReports: residentReportRows,
    },
  };
}

export async function syncArchiveToSheet(
  accessToken: string,
  spreadsheetId: string,
  db: SupabaseClient,
  fetchFn: FetchLike = fetch,
): Promise<{
  meta: SpreadsheetMeta;
  added: Record<ArchiveTabName, number>;
  skippedExisting: Record<ArchiveTabName, number>;
  totalInDb: Record<ArchiveTabName, number>;
}> {
  const meta = await ensureArchiveTabs(accessToken, spreadsheetId, fetchFn);
  const archive = await collectVerifiRentArchive(db);

  // Read existing column A IDs in all 4 tabs so repeated syncs never duplicate rows
  const idRanges = ARCHIVE_TAB_NAMES.map(
    (tab) => `ranges=${encodeURIComponent(`${escapeSheetTitle(tab)}!A2:A`)}`,
  ).join("&");
  const existingCols = await googleFetchJson<{
    valueRanges?: Array<{ values?: unknown[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${idRanges}`,
    accessToken,
    { method: "GET" },
    fetchFn,
  );

  const added: Record<ArchiveTabName, number> = {
    Locations: 0,
    Analyses: 0,
    Feedback: 0,
    ResidentReports: 0,
  };
  const skippedExisting: Record<ArchiveTabName, number> = {
    Locations: 0,
    Analyses: 0,
    Feedback: 0,
    ResidentReports: 0,
  };

  for (let i = 0; i < ARCHIVE_TAB_NAMES.length; i++) {
    const tab = ARCHIVE_TAB_NAMES[i]!;
    const existingIds = new Set(
      (existingCols.valueRanges?.[i]?.values ?? [])
        .map((r) => String(r?.[0] ?? "").trim())
        .filter(Boolean),
    );
    const allRows = archive.rows[tab];
    const missingRows = allRows.filter((row) => {
      const id = String(row[0] ?? "").trim();
      return id && !existingIds.has(id);
    });
    skippedExisting[tab] = allRows.length - missingRows.length;

    if (missingRows.length > 0) {
      const res = await appendSheetRows(
        accessToken,
        spreadsheetId,
        tab,
        missingRows,
        fetchFn,
      );
      added[tab] = res.appendedRows;
    }
  }

  return {
    meta,
    added,
    skippedExisting,
    totalInDb: archive.counts,
  };
}

export async function previewSpreadsheetArchive(
  accessToken: string,
  spreadsheetId: string,
  fetchFn: FetchLike = fetch,
): Promise<{
  meta: SpreadsheetMeta;
  tabs: Array<{
    title: string;
    headers: string[];
    rowCount: number;
    recentRows: string[][];
  }>;
}> {
  const meta = await getSpreadsheetMeta(accessToken, spreadsheetId, fetchFn);
  const inspectedTabs = meta.sheets.slice(0, 6);
  if (inspectedTabs.length === 0) {
    return { meta, tabs: [] };
  }

  const rangesParam = inspectedTabs
    .map((s) => `ranges=${encodeURIComponent(`${escapeSheetTitle(s.title)}!A1:Z200`)}`)
    .join("&");

  const data = await googleFetchJson<{
    valueRanges?: Array<{ values?: unknown[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesParam}`,
    accessToken,
    { method: "GET" },
    fetchFn,
  );

  const tabs = inspectedTabs.map((sheet, idx) => {
    const values = (data.valueRanges?.[idx]?.values ?? []).map((row) =>
      row.map((cell) => String(cell ?? "")),
    );
    const headers = values[0] ?? [];
    const bodyRows = values.slice(1);
    const recentRows = bodyRows.slice(-8).reverse();
    return {
      title: sheet.title,
      headers,
      rowCount: bodyRows.length,
      recentRows,
    };
  });

  return { meta, tabs };
}
