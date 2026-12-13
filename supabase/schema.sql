-- =====================================================================
-- VerifiRent — full database setup
-- Run once on a fresh Supabase project (Supabase → SQL Editor → Run).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------
create schema if not exists extensions;
create extension if not exists postgis  with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
-- The 4 score parts
create type public.dimension_key    as enum ('commute_traffic', 'electricity', 'flood_risk', 'mobile_network');
create type public.confidence_level as enum ('high', 'medium', 'low');
create type public.geocode_source   as enum ('google', 'openstreetmap', 'pin');

-- ---------------------------------------------------------------------
-- Data sources: where every number comes from
-- ---------------------------------------------------------------------
create table public.data_sources (
  id              text primary key,
  name            text not null,
  dimension       public.dimension_key,
  url             text,
  licence         text,
  attribution     text,                    -- credit text the app must show
  max_age_days    integer not null default 90 check (max_age_days > 0),
  last_success_at timestamptz,
  last_error      text,
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Scoring rules (versioned so old scores can always be explained)
-- ---------------------------------------------------------------------
create table public.scoring_rule_versions (
  version        text primary key,
  min_dimensions integer not null default 2 check (min_dimensions between 1 and 4),
  active         boolean not null default false,
  notes          text,
  created_at     timestamptz not null default now()
);
create unique index scoring_rule_versions_one_active on public.scoring_rule_versions (active) where active;

create table public.scoring_rules (
  version   text not null references public.scoring_rule_versions(version) on delete cascade,
  dimension public.dimension_key not null,
  weight    numeric(5,4) not null check (weight > 0 and weight <= 1),
  config    jsonb not null,
  primary key (version, dimension)
);

-- ---------------------------------------------------------------------
-- Lagos area boundaries (LGAs)
-- ---------------------------------------------------------------------
create table public.neighbourhoods (
  id         uuid primary key default extensions.gen_random_uuid(),
  name       text not null,
  lga        text,
  city       text not null default 'Lagos',
  boundary   extensions.geography(MultiPolygon, 4326) not null,
  source_id  text references public.data_sources(id),
  created_at timestamptz not null default now(),
  unique (name, lga)
);
create index neighbourhoods_boundary_gix on public.neighbourhoods using gist (boundary);

-- ---------------------------------------------------------------------
-- Searched addresses and dropped pins
-- ---------------------------------------------------------------------
create table public.locations (
  id                 uuid primary key default extensions.gen_random_uuid(),
  address_key        text not null unique,          -- normalised address or 'pin:lat,lng'
  address            text,
  formatted_address  text,
  point              extensions.geography(Point, 4326) not null,
  cell               text not null,                 -- H3 cell (res 8); scores are shared per cell
  neighbourhood_id   uuid references public.neighbourhoods(id) on delete set null,
  geocode_source     public.geocode_source not null,
  geocode_confidence public.confidence_level not null,
  provider_place_id  text,
  geocoded_at        timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index locations_point_gix on public.locations using gist (point);
create index locations_cell_idx  on public.locations (cell);

-- Past address searches (Google results expire after 30 days, per Google's terms)
create table public.geocode_cache (
  query_key  text primary key,
  provider   text not null,
  result     jsonb not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Raw facts and computed scores
-- ---------------------------------------------------------------------
create table public.source_records (
  id           uuid primary key default extensions.gen_random_uuid(),
  source_id    text not null references public.data_sources(id),
  dimension    public.dimension_key not null,
  external_id  text,
  geom         extensions.geography(Geometry, 4326),
  cell         text,
  value        jsonb not null,
  observed_at  timestamptz,
  fetched_at   timestamptz not null default now(),
  unique (source_id, external_id)
);
create index source_records_geom_gix on public.source_records using gist (geom);
create index source_records_cell_idx on public.source_records (cell);
create index source_records_dim_idx  on public.source_records (dimension, source_id);

create table public.livability_scores (
  id              uuid primary key default extensions.gen_random_uuid(),
  location_id     uuid references public.locations(id) on delete cascade,  -- the exact address/pin
  cell            text not null,
  overall         integer check (overall between 0 and 100),
  partial         boolean not null,
  available_count integer not null check (available_count between 0 and 4),
  confidence      public.confidence_level,                                 -- as strong as the weakest part
  rule_version    text not null references public.scoring_rule_versions(version),
  computed_at     timestamptz not null default now()
);
create index livability_scores_location_latest_idx on public.livability_scores (location_id, computed_at desc);
create index livability_scores_cell_latest_idx on public.livability_scores (cell, computed_at desc);

create table public.dimension_scores (
  id                  uuid primary key default extensions.gen_random_uuid(),
  livability_score_id uuid not null references public.livability_scores(id) on delete cascade,
  dimension           public.dimension_key not null,
  status              text not null check (status in ('available', 'unavailable')),
  score               integer check (score between 0 and 100),
  explanation         text,
  inputs              jsonb not null default '{}'::jsonb,
  source_ids          text[] not null default '{}',
  source_record_ids   uuid[] not null default '{}',
  last_updated        timestamptz,
  confidence          public.confidence_level,
  source_name         text,
  part                jsonb,          -- the part exactly as the API showed it
  stale               boolean not null default false,
  unique (livability_score_id, dimension),
  check ((status = 'available') = (score is not null))
);

-- ---------------------------------------------------------------------
-- Power bands: streets/areas and their band
-- ---------------------------------------------------------------------
create table public.power_band_areas (
  id                uuid primary key default extensions.gen_random_uuid(),
  name              text not null,
  feeder_location   text,
  disco             text not null,
  feeder_name       text,
  band              text not null check (band in ('A','B','C','D','E')),
  promised_hours    integer,
  effective_month   text,
  source_type       text not null default 'official_list'
                    check (source_type in ('official_list','bill_verified','inspector')),
  source_id         text not null references public.data_sources(id),
  source_url        text,
  notes             text,
  point             extensions.geography(Point, 4326),
  formatted_address text,
  geocode_status    text not null default 'pending'
                    check (geocode_status in ('pending','found','not_found','outside_lagos')),
  verified_by       text,
  verified_at       timestamptz,
  created_at        timestamptz not null default now(),
  unique (name, feeder_location, feeder_name, source_type)
);
create index power_band_areas_point_gix  on public.power_band_areas using gist (point);
create index power_band_areas_status_idx on public.power_band_areas (geocode_status);

-- ---------------------------------------------------------------------
-- Flood: places named in official flood warnings
-- ---------------------------------------------------------------------
create table public.flood_prone_areas (
  id                uuid primary key default extensions.gen_random_uuid(),
  name              text not null,
  scope             text not null check (scope in ('street','community','lga')),
  lga               text,
  warning           text not null,                 -- which warning named it, e.g. 'NIHSA AFO 2025'
  source_id         text not null references public.data_sources(id),
  source_url        text,
  source_date       date,
  point             extensions.geography(Point, 4326),
  formatted_address text,
  geocode_status    text not null default 'pending'
                    check (geocode_status in ('pending','found','not_found','outside_lagos','not_needed')),
  notes             text,
  created_at        timestamptz not null default now(),
  unique (name, warning)
);
create index flood_prone_areas_point_gix on public.flood_prone_areas using gist (point);

-- ---------------------------------------------------------------------
-- Flood: Lagos water map (lagoon, rivers, canals, drains) from OpenStreetMap
-- ---------------------------------------------------------------------
create table public.water_features (
  id         uuid primary key default extensions.gen_random_uuid(),
  osm_id     text not null unique,                 -- e.g. 'way/12345'
  kind       text not null,                        -- river, canal, drain, stream, lagoon, wetland...
  name       text,
  geom       extensions.geography(Geometry, 4326) not null,
  source_id  text not null default 'osm_water' references public.data_sources(id),
  fetched_at timestamptz not null default now()
);
create index water_features_geom_gix on public.water_features using gist (geom);

-- Which map squares have been downloaded (lets the loader stop and resume)
create table public.water_tiles_done (
  box      text primary key,                       -- 'south,west,north,east'
  features integer not null,
  done_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Mobile network towers (OpenCelliD)
-- ---------------------------------------------------------------------
create table public.mobile_towers (
  id          uuid primary key default extensions.gen_random_uuid(),
  external_id text not null unique,                -- e.g. '621-30-1234-56789'
  operator    text not null check (operator in ('MTN', 'Airtel', 'Glo', '9mobile')),
  radio       text not null,                       -- 'GSM', 'UMTS', 'LTE', 'NR'
  point       extensions.geography(Point, 4326) not null,
  source_id   text not null default 'opencellid' references public.data_sources(id),
  observed_at timestamptz,
  fetched_at  timestamptz not null default now()
);
create index mobile_towers_point_gix on public.mobile_towers using gist (point);

-- ---------------------------------------------------------------------
-- User accuracy flagging & resident power-band reports (admin review)
-- ---------------------------------------------------------------------
create table public.location_reports (
  id            uuid primary key default extensions.gen_random_uuid(),
  location_id   uuid not null references public.locations(id) on delete cascade,
  category      text not null check (category in ('power_band', 'flood_risk', 'commute_traffic', 'address_location', 'other')),
  reported_band text check (reported_band in ('A', 'B', 'C', 'D', 'E')),
  description   text not null,
  evidence_url  text,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at    timestamptz not null default now()
);
create index location_reports_location_idx on public.location_reports (location_id, created_at desc);

-- ---------------------------------------------------------------------
-- View + functions
-- ---------------------------------------------------------------------
create view public.location_view with (security_invoker = true) as
select
  l.id, l.address, l.formatted_address,
  extensions.st_y(l.point::extensions.geometry) as lat,
  extensions.st_x(l.point::extensions.geometry) as lng,
  l.cell, l.neighbourhood_id,
  n.name as neighbourhood_name, n.lga,
  coalesce(n.city, 'Lagos') as city,
  l.geocode_source, l.geocode_confidence, l.geocoded_at, l.created_at
from public.locations l
left join public.neighbourhoods n on n.id = l.neighbourhood_id;

-- Which Lagos LGA is this point in?
create function public.find_neighbourhood(p_lat double precision, p_lng double precision)
returns table (id uuid, name text, lga text)
language sql stable
set search_path = public, extensions
as $$
  select n.id, n.name, n.lga
  from public.neighbourhoods n
  where st_covers(n.boundary, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography)
  order by st_area(n.boundary) asc
  limit 1
$$;

-- Save a location (or return the existing one for the same address)
create function public.upsert_location(
  p_address_key text, p_address text, p_formatted_address text,
  p_lat double precision, p_lng double precision, p_cell text,
  p_neighbourhood_id uuid, p_source public.geocode_source,
  p_confidence public.confidence_level, p_place_id text default null
)
returns setof public.location_view
language plpgsql
set search_path = public, extensions
as $$
declare v_id uuid;
begin
  insert into public.locations as l (
    address_key, address, formatted_address, point, cell, neighbourhood_id,
    geocode_source, geocode_confidence, provider_place_id
  ) values (
    p_address_key, p_address, p_formatted_address,
    st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography,
    p_cell, p_neighbourhood_id, p_source, p_confidence, p_place_id
  )
  on conflict (address_key) do update set
    formatted_address = excluded.formatted_address, point = excluded.point,
    cell = excluded.cell, neighbourhood_id = excluded.neighbourhood_id,
    geocode_source = excluded.geocode_source, geocode_confidence = excluded.geocode_confidence,
    provider_place_id = excluded.provider_place_id, geocoded_at = now(), updated_at = now()
  returning l.id into v_id;
  return query select * from public.location_view v where v.id = v_id;
end;
$$;

-- Load one LGA boundary from GeoJSON
create function public.upsert_neighbourhood(p_name text, p_lga text, p_geojson jsonb, p_source_id text default null)
returns uuid
language plpgsql
set search_path = public, extensions
as $$
declare v_id uuid;
begin
  insert into public.neighbourhoods as n (name, lga, boundary, source_id)
  values (p_name, p_lga,
    st_multi(st_collectionextract(st_makevalid(st_setsrid(st_geomfromgeojson(p_geojson::text), 4326)), 3))::geography,
    p_source_id)
  on conflict (name, lga) do update set boundary = excluded.boundary, source_id = excluded.source_id
  returning n.id into v_id;
  return v_id;
end;
$$;

-- Power-band streets near a point, closest first
create function public.nearby_power_bands(p_lat double precision, p_lng double precision, p_radius_m double precision default 1500)
returns table (
  id uuid, name text, feeder_name text, disco text, band text, promised_hours integer,
  source_type text, source_url text, effective_month text, distance_m double precision
)
language sql stable
set search_path = public, extensions
as $$
  select b.id, b.name, b.feeder_name, b.disco, b.band, b.promised_hours,
         b.source_type, b.source_url, b.effective_month,
         st_distance(b.point, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography) as distance_m
  from public.power_band_areas b
  where b.point is not null
    and st_dwithin(b.point, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, p_radius_m)
  order by distance_m asc
  limit 20
$$;

-- Flood-warning places near a point (street: 300 m, community: 1 km; LGA-wide ones have no point)
create function public.nearby_flood_areas(p_lat double precision, p_lng double precision)
returns table (id uuid, name text, scope text, warning text, source_url text, source_date date, distance_m double precision)
language sql stable
set search_path = public, extensions
as $$
  select f.id, f.name, f.scope, f.warning, f.source_url, f.source_date,
         st_distance(f.point, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography) as distance_m
  from public.flood_prone_areas f
  where f.point is not null
    and st_dwithin(f.point, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography,
                   case f.scope when 'street' then 300 else 1000 end)
  order by distance_m
$$;

-- Water near a point, closest first
create function public.nearby_water(p_lat double precision, p_lng double precision, p_radius_m double precision default 200)
returns table (id uuid, kind text, name text, distance_m double precision)
language sql stable
set search_path = public, extensions
as $$
  select w.id, w.kind, w.name,
         st_distance(w.geom, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography) as distance_m
  from public.water_features w
  where st_dwithin(w.geom, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, p_radius_m)
  order by distance_m
  limit 10
$$;

-- Mobile towers near a point, closest first
create function public.nearby_mobile_towers(p_lat double precision, p_lng double precision, p_radius_m double precision default 1000)
returns table (id uuid, operator text, radio text, distance_m double precision, fetched_at timestamptz)
language sql stable
set search_path = public, extensions
as $$
  select t.id, t.operator, t.radio,
         st_distance(t.point, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography) as distance_m,
         t.fetched_at
  from public.mobile_towers t
  where st_dwithin(t.point, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, p_radius_m)
  order by distance_m asc
  limit 200
$$;

-- ---------------------------------------------------------------------
-- Security: anyone can read; only the API (service_role) can write
-- ---------------------------------------------------------------------
alter table public.data_sources          enable row level security;
alter table public.scoring_rule_versions enable row level security;
alter table public.scoring_rules         enable row level security;
alter table public.neighbourhoods        enable row level security;
alter table public.locations             enable row level security;
alter table public.geocode_cache         enable row level security;
alter table public.source_records        enable row level security;
alter table public.livability_scores     enable row level security;
alter table public.dimension_scores      enable row level security;
alter table public.power_band_areas      enable row level security;
alter table public.flood_prone_areas     enable row level security;
alter table public.water_features        enable row level security;
alter table public.water_tiles_done      enable row level security;
alter table public.mobile_towers         enable row level security;
alter table public.location_reports      enable row level security;

create policy "public read" on public.data_sources          for select using (true);
create policy "public read" on public.scoring_rule_versions for select using (true);
create policy "public read" on public.scoring_rules         for select using (true);
create policy "public read" on public.neighbourhoods        for select using (true);
create policy "public read" on public.locations             for select using (true);
create policy "public read" on public.source_records        for select using (true);
create policy "public read" on public.livability_scores     for select using (true);
create policy "public read" on public.dimension_scores      for select using (true);
create policy "public read" on public.power_band_areas      for select using (true);
create policy "public read" on public.flood_prone_areas     for select using (true);
create policy "public read" on public.water_features        for select using (true);
create policy "public read" on public.mobile_towers         for select using (true);
-- geocode_cache, water_tiles_done and location_reports have no policy, so they stay private.

revoke execute on function public.upsert_location(text, text, text, double precision, double precision, text, uuid, public.geocode_source, public.confidence_level, text) from public, anon, authenticated;
revoke execute on function public.upsert_neighbourhood(text, text, jsonb, text) from public, anon, authenticated;
grant  execute on function public.upsert_location(text, text, text, double precision, double precision, text, uuid, public.geocode_source, public.confidence_level, text) to service_role;
grant  execute on function public.upsert_neighbourhood(text, text, jsonb, text) to service_role;

-- ---------------------------------------------------------------------
-- Starting data: sources
-- ---------------------------------------------------------------------
insert into public.data_sources (id, name, dimension, licence, attribution, max_age_days) values
  ('disco_bands',       'NERC power bands by feeder (Eko & Ikeja Electric)', 'electricity',     'Public data',               'Source: NERC / Eko DisCo / Ikeja Electric', 90),
  ('nerc_band_lists',   'NERC feeder band lists (Ikeja Electric & Eko DisCo)', 'electricity',   'Public regulatory data',    'Source: NERC Supplementary Orders', 120),
  ('resident_reports',  'Bands confirmed from residents'' electricity bills', 'electricity',    'VerifiRent',                'Source: verified resident reports', 365),
  ('flood_elevation',   'Ground height (SRTM 30 m via Open Topo Data)',       'flood_risk',     'Public domain (NASA SRTM)', 'Elevation: NASA SRTM', 365),
  ('osm_water',         'Lagoon, canals and drains (OpenStreetMap)',          'flood_risk',     'ODbL 1.0',                  '© OpenStreetMap contributors', 180),
  ('flood_prone_areas', 'Official flood warnings (NIHSA & Lagos State), as reported', 'flood_risk', 'Public notices',     'Source: NIHSA / Lagos State Ministry of Environment', 365),
  ('opencellid',        'Phone mast locations (OpenCelliD)',                  'mobile_network', 'CC BY-SA 4.0',              'OpenCelliD Project, CC BY-SA 4.0', 90),
  ('google_routes',     'Weekday 8am drive times (Google Maps)',              'commute_traffic','Google Maps terms',         'Travel times: Google Maps', 30),
  ('grid3_lgas',        'Lagos LGA boundaries (GRID3 Nigeria)',               null,             'See GRID3 licence',         'Boundaries: GRID3 Nigeria', 365);

-- ---------------------------------------------------------------------
-- Starting data: v1 scoring rules (4 parts, 25% each)
-- ---------------------------------------------------------------------
insert into public.scoring_rule_versions (version, min_dimensions, active, notes)
values ('v1', 2, true, '4 parts, equal weight. Partial if any part is missing; no score below 2.');

insert into public.scoring_rules (version, dimension, weight, config) values
  ('v1', 'electricity', 0.25, '{"type":"band","bands":{"A":90,"B":75,"C":55,"D":35,"E":15}}'),
  ('v1', 'flood_risk', 0.25, '{"type":"penalty","start":100,"penalties":{"flood_prone_area":40,"low_elevation":25,"near_water":15,"recent_flood_reports":20},"near_water_m":200,"low_elevation_m":5,"area_radius_m":{"street":300,"community":1000}}'),
  ('v1', 'commute_traffic', 0.25, '{"type":"linear_minutes","best_minutes":20,"worst_minutes":120,"depart_local_time":"08:00","hubs":[{"id":"ikeja","name":"Ikeja","lat":6.6018,"lng":3.3515},{"id":"lagos_island","name":"Marina, Lagos Island","lat":6.4520,"lng":3.3900},{"id":"vi","name":"Victoria Island","lat":6.4281,"lng":3.4219},{"id":"lekki","name":"Lekki Phase 1","lat":6.4474,"lng":3.4723}]}'),
  ('v1', 'mobile_network', 0.25, '{"type":"towers","radius_m":1000,"operator_points":{"MTN":15,"Airtel":15,"Glo":15,"9mobile":15},"density_max_points":30,"density_full_at_towers":20,"modern_tech_points":10}');