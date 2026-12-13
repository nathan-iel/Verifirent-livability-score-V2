-- =====================================================================
-- Phase 3 migration — mobile towers & user accuracy/bill reports
-- Safe to run on an existing VerifiRent Supabase project.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Mobile network towers (OpenCelliD)
-- ---------------------------------------------------------------------
create table if not exists public.mobile_towers (
  id          uuid primary key default extensions.gen_random_uuid(),
  external_id text not null unique,             -- e.g. '621-30-1234-56789'
  operator    text not null check (operator in ('MTN', 'Airtel', 'Glo', '9mobile')),
  radio       text not null,                    -- 'GSM', 'UMTS', 'LTE', 'NR'
  point       extensions.geography(Point, 4326) not null,
  source_id   text not null default 'opencellid' references public.data_sources(id),
  observed_at timestamptz,
  fetched_at  timestamptz not null default now()
);
create index if not exists mobile_towers_point_gix on public.mobile_towers using gist (point);

create or replace function public.nearby_mobile_towers(
  p_lat double precision,
  p_lng double precision,
  p_radius_m double precision default 1000
)
returns table (
  id uuid,
  operator text,
  radio text,
  distance_m double precision,
  fetched_at timestamptz
)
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

alter table public.mobile_towers enable row level security;
drop policy if exists "public read" on public.mobile_towers;
create policy "public read" on public.mobile_towers for select using (true);

-- ---------------------------------------------------------------------
-- User accuracy flagging & resident power-band reports (admin review)
-- ---------------------------------------------------------------------
create table if not exists public.location_reports (
  id            uuid primary key default extensions.gen_random_uuid(),
  location_id   uuid not null references public.locations(id) on delete cascade,
  category      text not null check (category in ('power_band', 'flood_risk', 'commute_traffic', 'address_location', 'other')),
  reported_band text check (reported_band in ('A', 'B', 'C', 'D', 'E')),
  description   text not null,
  evidence_url  text,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at    timestamptz not null default now()
);
create index if not exists location_reports_location_idx on public.location_reports (location_id, created_at desc);

alter table public.location_reports enable row level security;
-- Private until reviewed by an admin (service_role only).
