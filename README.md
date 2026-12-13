# VerifiRent API

The backend for **VerifiRent**, a "check before you rent" service for Lagos.

Given any Lagos address, VerifiRent produces a **Livability Score (0–100)** built from four parts:

| Part | What it measures |
|---|---|
| **Electricity** | The power band (A–E) of the feeder serving the area |
| **Flood risk** | Official flood warnings, how low the ground is, and water nearby |
| **Mobile network** | Phone network coverage *(planned)* |
| **Commute & traffic** | Weekday 8am drive times to Lagos business hubs |

Each part counts **25%** of the overall score.

**Core rule:** every number comes from a real, traceable data record. Scores are calculated by fixed rules. AI is only used to *describe* scores in plain English, never to calculate or change them.

---

## Contents

1. [Tech stack](#1-tech-stack)
2. [Project structure](#2-project-structure)
3. [Setup](#3-setup)
4. [Database](#4-database)
5. [API endpoints](#5-api-endpoints)
6. [How address search works](#6-how-address-search-works)
7. [How scores work](#7-how-scores-work)
8. [Data sources](#8-data-sources)
9. [Data loading scripts](#9-data-loading-scripts)
10. [Status and roadmap](#10-status-and-roadmap)
11. [Known limitations](#11-known-limitations)
12. [Credits](#12-credits)

---

## 1. Tech stack

| Part | Tool |
|---|---|
| Language | TypeScript (Node.js 20+) |
| API framework | [Hono](https://hono.dev) |
| Database | [Supabase](https://supabase.com) (Postgres + PostGIS for maps) |
| Address search | Google Geocoding API, with OpenStreetMap (Nominatim) as automatic backup |
| Traffic / drive times | Google Routes API |
| Grouping nearby addresses | [H3](https://h3geo.org) grid cells (resolution 8, about 0.7 km²) |

---

## 2. Project structure

```
verifirent/
├── src/
│   ├── server.ts        # The API: all endpoints live here
│   ├── geocode.ts       # Address search: Google first, OpenStreetMap as backup
│   ├── lagos.ts         # "Is this in Lagos?" checks + area cell grouping
│   ├── commute.ts       # Commute & traffic score
│   ├── electricity.ts   # Electricity score (power bands)
│   ├── flood.ts         # Flood risk score (combines the 3 flood clues)
│   ├── elevation.ts     # Ground height lookup (used by flood.ts)
│   ├── water.ts         # "Is there water nearby?" lookup (used by flood.ts)
│   └── score.ts         # Overall Livability Score: combines the parts and saves them
├── scripts/
│   ├── load-lgas.ts          # Loads Lagos LGA boundaries into the database
│   ├── load-power-bands.ts   # Loads the power-band list and places each street on the map
│   ├── load-flood-areas.ts   # Places the flood-warning areas on the map
│   ├── load-water.ts         # Downloads the Lagos water map from OpenStreetMap
│   ├── test-elevation.ts     # Checks ground height for 5 test places
│   └── test-water.ts         # Checks nearby water for 5 test places
├── supabase/
│   └── schema.sql       # Full database setup (tables, functions, security, starting data)
├── data/                # Source data files (not committed to Git)
│   ├── lgas.geojson
│   └── power_bands_streets.csv
├── .env                 # Secret keys (never committed)
└── README.md
```

---

## 3. Setup

### Requirements
- Node.js 20 or newer
- A Supabase project
- A Google Cloud project with **Geocoding API** and **Routes API** enabled (works without billing, but with a very low daily limit; see [Known limitations](#11-known-limitations))

### Steps

**1. Install packages**
```
npm install
```

**2. Create the `.env` file** in the project root:
```
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
GOOGLE_MAPS_API_KEY=your-google-key
OSM_CONTACT_EMAIL=contact@your-domain.com
```

| Variable | Where to get it | Notes |
|---|---|---|
| `SUPABASE_URL` | Supabase → Project Settings → API | |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → `service_role` | **Secret.** Server only, never send to the frontend |
| `GOOGLE_MAPS_API_KEY` | Google Cloud → Keys & Credentials | Restrict it to Geocoding API + Routes API |
| `OSM_CONTACT_EMAIL` | Any contact email | Required by OpenStreetMap's usage policy |

**3. Set up the database:** open Supabase → **SQL Editor**, paste the contents of `supabase/schema.sql`, and run it.

**4. Load the data** (see [Data loading scripts](#9-data-loading-scripts)):
```
npx tsx --env-file=.env scripts/load-lgas.ts
npx tsx --env-file=.env scripts/load-power-bands.ts
npx tsx --env-file=.env scripts/load-flood-areas.ts
npx tsx --env-file=.env scripts/load-water.ts
```
The flood-warning areas must be added to `flood_prone_areas` first (see [Adding flood-warning areas](#adding-flood-warning-areas)).

**5. Start the API**
```
npx tsx --env-file=.env src/server.ts
```
The API runs at `http://localhost:8787/v1`. Check it at `http://localhost:8787/v1/health`.

---

## 4. Database

All tables are in the `public` schema. **Anyone can read** scores, sources and locations (that's what makes numbers traceable). **Only the API** (using the service_role key) can write.

| Table | What it holds |
|---|---|
| `data_sources` | Every data source, its licence, the credit text the app must show, and how long its data stays fresh |
| `scoring_rule_versions` | Versions of the scoring rules (currently `v1`), so old scores can always be explained |
| `scoring_rules` | The rule for each of the 4 parts: weight (25% each) and settings |
| `neighbourhoods` | Lagos LGA boundaries (20 areas) |
| `locations` | Every address searched or pin dropped, with its map point and LGA |
| `location_view` | A ready-made view of `locations` with latitude, longitude and LGA name |
| `geocode_cache` | Past address searches, so the same address isn't paid for twice |
| `source_records` | Raw facts collected from sources (e.g. drive times). Every score points back here |
| `livability_scores` | Each overall 0–100 score worked out for a location, with its confidence and rule version |
| `dimension_scores` | The 4 part-scores behind each overall score, with source, date and confidence. `part` keeps each part exactly as the API showed it |
| `power_band_areas` | Streets/areas and their power band, from official lists and verified bills |
| `flood_prone_areas` | Places named in official flood warnings (NIHSA, Lagos State), placed on the map |
| `water_features` | Lagos water map: lagoon, rivers, canals, drains, streams, wetlands (from OpenStreetMap) |
| `water_tiles_done` | Which squares of the water map have been downloaded (private, used by the loader) |

### Database functions

| Function | What it does |
|---|---|
| `find_neighbourhood(lat, lng)` | Returns the Lagos LGA a point is in (or nothing if outside Lagos) |
| `upsert_location(...)` | Saves a location, or returns the existing one for the same address |
| `upsert_neighbourhood(...)` | Loads one LGA boundary from map data |
| `nearby_power_bands(lat, lng, radius)` | Lists power-band streets near a point, closest first |
| `nearby_flood_areas(lat, lng)` | Lists flood-warning places near a point (streets within 300 m, communities within 1 km) |
| `nearby_water(lat, lng, radius)` | Lists water near a point (default 200 m), closest first |

`source_records` also stores ground heights (`source_id = 'flood_elevation'`). A height never changes, so it's looked up once per spot and kept.

---

## 5. API endpoints

Base URL: `/v1`

### `GET /health`
Checks the API and database connection.
```json
{ "status": "ok", "database": "connected" }
```

### `POST /geocode`
Finds a Lagos address **or** saves a dropped pin. Returns a saved location.

**Typed address:**
```json
{ "address": "Herbert Macaulay Way, Yaba" }
```
**Dropped pin:**
```json
{ "lat": 6.4474, "lng": 3.4723, "label": "My flat" }
```
**Response:**
```json
{
  "id": "14d4860f-2bdc-4155-8390-cf709b8701c4",
  "address": "Herbert Macaulay Way, Yaba",
  "formatted_address": "Herbert Macaulay Wy, Yaba, Lagos, Nigeria",
  "lat": 6.5145914,
  "lng": 3.3759847,
  "cell": "88589c9869fffff",
  "neighbourhood_name": "Lagos Mainland",
  "lga": "Lagos Mainland",
  "city": "Lagos",
  "geocode_source": "google",
  "geocode_confidence": "medium"
}
```
**Errors:**

| Code | Status | Meaning |
|---|---|---|
| `INVALID_BODY` | 400 | Body is neither an address nor a pin |
| `ADDRESS_NOT_FOUND` | 422 | Address couldn't be found. Suggest dropping a pin |
| `OUTSIDE_COVERAGE` | 422 | Not in Lagos |
| `GEOCODER_UNAVAILABLE` | 502 | Both Google and OpenStreetMap failed |

### `GET /locations/:id`
Returns a saved location by its id.

### `GET /locations/:id/score`
Returns the **overall Livability Score** for a location, with all 4 parts.
- A saved score is reused for **7 days**. Add `?refresh=true` to work it out again.
- If a part fails (e.g. a source is down), the other parts still count.
```json
{
  "locationId": "14d4860f-2bdc-4155-8390-cf709b8701c4",
  "scoreId": "851a2e67-41c1-4e93-8178-1cabd663d700",
  "overall": 84,
  "confidence": "medium",
  "partial": true,
  "availableCount": 3,
  "note": "Based on 3 of 4 parts. Not included: mobile network.",
  "weights": { "commute_traffic": 0.25, "electricity": 0.25, "flood_risk": 0.25, "mobile_network": 0.25 },
  "ruleVersion": "v1",
  "computedAt": "2026-11-28T09:19:27.240417+00:00",
  "fromSaved": false,
  "dimensions": [ "...the 4 parts, each in the shape shown below..." ]
}
```
`overall` is `null` when fewer than 2 parts have data.

### `GET /locations/:id/dimensions/:dimension`
Returns one part-score for a location. Built: `commute_traffic`, `electricity`, `flood_risk`.
```json
{
  "dimension": "commute_traffic",
  "status": "available",
  "score": 77,
  "explanation": "Average weekday 8am drive to 4 business hubs: 43 min (quickest: Ikeja 34 min, longest: Lekki Phase 1 55 min).",
  "sourceName": "Google Maps",
  "sourceRecordIds": ["5acf1bae-d5a3-4528-b811-3e7ddb577d8a"],
  "lastUpdated": "2026-11-15T09:02:49.959+00:00",
  "confidence": "high",
  "ruleVersion": "v1"
}
```
Every part has the same fields: `dimension`, `status` (`available` / `unavailable`), `score` (or `null`), `explanation`, `inputs` (the facts used), `sourceName`, `sourceUrl`, `sourceIds`, `sourceRecordIds`, `lastUpdated`, `confidence`, `ruleVersion`.

**Errors (both score endpoints):**

| Code | Status | Meaning |
|---|---|---|
| `NOT_FOUND` | 404 | No location with that id |
| `NOT_BUILT_YET` | 404 | That part isn't built yet |
| `SOURCE_UNAVAILABLE` | 502 | A data source failed. Try again later |

---

## 6. How address search works

1. **Cache first.** If the same address was searched recently, the saved answer is used (free).
2. **Google first.** Google is better at finding Lagos addresses.
3. **OpenStreetMap as backup.** If Google refuses (no billing, daily limit reached) or finds nothing, OpenStreetMap is used automatically. Once Google hits its limit, it's paused for an hour so time isn't wasted.
4. **Lagos only.** Three checks:
   - the point is inside a rough box around Lagos,
   - the search result says "Lagos State",
   - the point falls inside one of the 20 Lagos LGA boundaries. This also rejects Ogun border towns like Ota.
5. **Saved.** The location is stored with its map point, LGA and area cell.

**Dropped pins** skip the search entirely (free) but go through the same Lagos checks.

**Caching rules:** Google only allows its coordinates to be kept for **30 days**, so Google results expire after 30 days. OpenStreetMap results are kept for 90 days.

---

## 7. How scores work

### Overall score (rule version `v1`) ✅ built
- 4 parts, **25% each**.
- The overall score is the **weighted average of the parts that have data**.
- If any part is missing, the score is marked **partial** and the `note` says which part is left out. With fewer than 2 parts, there's no overall score.
- **Confidence** is as strong as the weakest part, then lowered to **medium** if 1 part is missing and to **low** if 2 or more are missing.
- Each score is **saved** with all its parts and reused for 7 days.
- Every part-score records its **source, date, confidence and rule version**.
- **Commute** is shared by **area cell** (about 0.7 km²), so drive times are only fetched once per area. **Electricity and flood** use the exact point, because they can change from one street to the next.

### Commute & traffic ✅ built
- Drive time at **8am on the next weekday** from the centre of the area cell to 4 hubs: **Ikeja, Marina (Lagos Island), Victoria Island, Lekki Phase 1**.
- Score from the **average drive time**:
  - 20 minutes or less = **100**
  - 120 minutes or more = **0**
  - in between = straight line
- Results are reused for **30 days** (Google's limit).

### Electricity ✅ built
- Bands come from two kinds of record:
  - **Official list:** NERC's published feeder lists (every feeder, its band and the streets it serves)
  - **Bill-verified:** a band confirmed from a resident's electricity bill. **This always wins.**
- For an address:
  1. A **bill-verified** band within ~150 m → used, high confidence
  2. Otherwise the **nearest official-list street**: within 500 m = high, 1 km = medium, 1.5 km = low confidence
  3. Nothing nearby → "Data unavailable"
- Band to score: **A = 90, B = 75, C = 55, D = 35, E = 15**
- Explanations say what the band **promises** (e.g. "Band A: promised 20+ hours a day"), not what is actually delivered.
- If nearby streets are on different bands, confidence drops one level and the explanation says so.

### Flood risk ✅ built
Starts at **100** (safest). Points are taken off for each warning sign:

| Warning sign | Points off | Source |
|---|---|---|
| Inside an area named in an official flood warning (streets: within 300 m, communities: within 1 km) | **−40** | NIHSA / Lagos State warnings |
| Ground **5 m or less** above sea level | **−25** | NASA SRTM elevation |
| Lagoon, river, canal, drain or stream within **200 m** | **−15** | OpenStreetMap water map |

- Lowest possible score is 0.
- A warning that names a whole **LGA** (e.g. "Eti-Osa") is mentioned in the explanation but **not** penalised, because it's too broad.
- If a sign can't be checked (e.g. the water map for that square isn't loaded yet), it's left out, the explanation says so, and confidence drops: all 3 checked = high, 1 missing = medium, 2 or more missing = low.

### Mobile network ⏳ next
- Plan: count phone masts (MTN, Airtel, Glo, 9mobile) within 1 km using OpenCelliD's mast list, with extra points for 4G. The rule is already stored in `scoring_rules`.
- Waiting for the OpenCelliD account. Until then the part shows "coming soon" and the overall score uses the other 3 parts.

---

## 8. Data sources

| Source | Used for | Licence / terms | Credit to show in the app |
|---|---|---|---|
| [GRID3 Nigeria](https://grid3.org) LGA boundaries | Lagos area boundaries | See GRID3 licence | "Boundaries: GRID3 Nigeria" |
| [NERC Supplementary Orders](https://nerc.gov.ng) (Appendix 5: feeder lists) | Power bands | Public regulatory data | "Source: NERC Supplementary Orders" |
| Resident bills | Verified power bands | VerifiRent | "Source: verified resident reports" |
| Google Maps Platform | Address search, drive times | Google Maps Platform Terms (30-day caching limit) | "Google Maps" |
| [OpenStreetMap](https://www.openstreetmap.org) | Backup address search, street placement | ODbL 1.0 | "© OpenStreetMap contributors" |
| [NIHSA](https://nihsa.gov.ng) Annual Flood Outlook and Lagos State Ministry of Environment warnings | Flood risk (named areas) | Public notices | "Source: NIHSA / Lagos State Ministry of Environment" |
| NASA SRTM 30 m elevation, via [Open Topo Data](https://www.opentopodata.org) | Flood risk (ground height) | Public domain | "Elevation: NASA SRTM" |
| [OpenStreetMap](https://www.openstreetmap.org) water features, via Overpass | Flood risk (water nearby) | ODbL 1.0 | "© OpenStreetMap contributors" |
| [OpenCelliD](https://opencellid.org) *(planned)* | Mobile network | CC BY-SA 4.0 | "OpenCelliD Project, CC BY-SA 4.0" |

All sources and their credit text are also stored in the `data_sources` table.

### Power-band list details
- Built from NERC's **July 2025** orders for Ikeja Electric (370 feeders) and Eko DisCo (311 feeders), plus **May 2026** updates for 48 border feeders.
- Since 2025, Lagos electricity is regulated by **LASERC** (Lagos State Electricity Regulatory Commission), so newer Lagos-wide lists come from LASERC and the DisCos.
- 684 feeders → 2,344 street/area rows → about 776 placed on the map so far.

---

## 9. Data loading scripts

All scripts are **safe to re-run**: they only do work that isn't done yet.

### `scripts/load-lgas.ts`
Loads the 20 Lagos LGA boundaries.
- Input: `data/lgas.geojson` (GRID3 "Operational LGA Boundaries", GeoJSON, all of Nigeria. The script keeps only Lagos)
- Run: `npx tsx --env-file=.env scripts/load-lgas.ts`
- Expected: "Done: loaded 20 areas."

### `scripts/load-power-bands.ts`
Loads the power-band list and places each street on the map.
- Input: `data/power_bands_streets.csv`
- Run: `npx tsx --env-file=.env scripts/load-power-bands.ts`
- Each row ends up as:
  - `found`: placed on the map
  - `not_found`: couldn't be placed, or the name is too vague (e.g. just "Ikeja")
  - `outside_lagos`: skipped
- Takes about 35–40 minutes when using OpenStreetMap (1 search per second limit).

### Adding a bill-verified band by hand
```sql
insert into public.power_band_areas
  (name, feeder_location, disco, feeder_name, band, promised_hours, effective_month,
   source_type, source_id, notes, verified_by, verified_at)
values
  ('Street Name, Area', 'District', 'Ikeja Electric', 'FEEDER-NAME', 'A', 20, '2026-11',
   'bill_verified', 'resident_reports', 'Confirmed from electricity bill', 'Name of verifier', now());
```
Then re-run `load-power-bands.ts` to place it on the map.

### `scripts/load-flood-areas.ts`
Places the flood-warning areas (rows in `flood_prone_areas` with status `pending`) on the map.
- Run: `npx tsx --env-file=.env scripts/load-flood-areas.ts`
- LGA-wide entries are set to `not_needed` (they have no single point).
- Check the results on a map afterwards. A wrong placement can be fixed by hand or set to `not_found`.

### `scripts/load-water.ts`
Downloads the Lagos water map from OpenStreetMap into `water_features`.
- Lagos is split into **72 squares**. If a square is too heavy for the free servers, it's split into 4 smaller squares, up to 2 times.
- Progress is saved in `water_tiles_done`, so it can be stopped and re-run at any time. It only does the squares that are missing.
- The free Overpass servers are often busy (errors 502 / 504 / timeouts). If some squares fail, run it again later. Night-time works best.
- Run: `npx tsx --env-file=.env scripts/load-water.ts`

### Adding flood-warning areas
Add one row per place named in a warning, then run `load-flood-areas.ts`:
```sql
insert into public.flood_prone_areas (name, scope, lga, warning, source_id, source_url, source_date)
values ('Place name, Area', 'community', 'Eti-Osa', 'NIHSA AFO 2025', 'flood_prone_areas',
        'https://link-to-the-warning', '2025-04-01');
-- scope: 'street', 'community' or 'lga'
```

### Placing a street by hand
If a street couldn't be placed automatically, copy its coordinates from Google Maps (right-click the spot → click the numbers to copy them), then:
```sql
update public.power_band_areas
set point = 'SRID=4326;POINT(LONGITUDE LATITUDE)',   -- note: longitude first
    geocode_status = 'found',
    notes = 'Placed by hand'
where name = 'Street Name';
```

---

## 10. Status and roadmap

### Done ✅
- Project setup, Supabase connection
- Database tables, functions and security
- Address search (Google + OpenStreetMap backup) and dropped pins
- Lagos-only checks using real LGA boundaries
- Commute & traffic score
- Power-band data: NERC lists extracted and loaded, streets placed on the map
- Electricity score
- Flood risk: official warning areas placed, ground heights, Lagos water map (71 of 72 squares loaded)
- Flood risk score
- Overall Livability Score, saved with all its parts

### Next 🔨
1. Mobile network data + score (waiting for the OpenCelliD account)
2. Neighbourhood Insights
3. Compare locations
4. Survival Summary (plain-English description written by AI from the computed scores)
5. Reporting & accuracy flagging (users report wrong information → admin review)
6. **Power-band updates:** a weekly backend job that checks NERC, LASERC and DisCo notices for new band lists and saves changes as "pending" for an admin to **approve or reject** on an admin page
7. Users and inspectors reporting their band from their electricity bill
8. Place long roads as **lines** instead of single points (see Known limitations)
9. Hosting

---

## 11. Known limitations

- **Google billing:** without a billing account, Google allows very few searches per day. Address search falls back to OpenStreetMap, but **drive times (commute score) have no free backup**. A billing account is needed before launch. Google gives a free monthly amount, which should cover early use.
- **OpenStreetMap coverage:** weaker than Google on small Lagos streets, so about 1,500 power-band rows couldn't be placed. Re-running those through Google (once billing is active) should place many more.
- **Power-band list age:** the main list is from July 2025, so some bands will have changed. Bill-verified bands correct this over time.
- **Bands are promises:** a band is the minimum supply a DisCo commits to, not a measurement of actual supply.
- **Long roads:** a long road (e.g. an expressway) is placed as a single point, which may be far from parts of that road.
- **Ground height includes buildings and trees:** the NASA SRTM data measures the top surface, so in built-up areas heights can read a few metres higher than the actual ground. Some low-lying spots may therefore not get the −25.
- **Flood warnings are lists of names:** placing a named area on the map can go wrong (two wrong placements were found and switched off). New warnings need checking on a map after loading.
- **Water map gaps:** OpenStreetMap doesn't map every drain in Lagos, and one small square (around Ogba / Agege) is still waiting to download.
- **No flood history yet:** the rule has room for recent flood reports (−20), but there's no source for these yet.

---

## 12. Credits

Backend built by **Adebayo Oreoluwa**.