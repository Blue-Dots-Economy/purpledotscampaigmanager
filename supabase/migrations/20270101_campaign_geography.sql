-- Campaign Overview: state and district filters
-- Applied to the Purple database (zwpzycaeaelwubhkvmyb) on 2027-01-01.
-- Reverse with 20270101_campaign_geography_rollback.sql.
--
-- Why this exists
-- ---------------
-- The call rows carry no geography of their own. city_campaign is null on every
-- one of the 189,827 of them, and no call table shares a key with any table that
-- has a district or a state, so the two cannot be joined. Every Campaign Overview
-- query read region_code from city_campaign, which meant every call fell into a
-- single 'Unknown' bucket: that is why the region breakdown and the drop analysis
-- by region were one meaningless bar, and why a state filter could never narrow
-- anything.
--
-- What the calls do carry is the campaign name, and the team names every campaign
-- after the district it ran in. Reading the district out of the name covers
-- 189,753 of 189,827 calls -- 99.96% -- across 8 districts in 7 states. The
-- remaining 74 sit in 'Not known' and are still reachable from the filters.
--
-- No function signature changes and no materialized view is rebuilt. One filter
-- value carries the narrowest place chosen, because a state matches every district
-- in it and a district matches only itself.

create or replace function public.campaign_places()
returns table(district text, state text)
language sql immutable parallel safe
set search_path to ''
as $fn$
  values ('Gwalior',                     'Madhya Pradesh'),
         ('Lucknow',                     'Uttar Pradesh'),
         ('Hyderabad',                   'Telangana'),
         ('Basti',                       'Uttar Pradesh'),
         ('Khordha',                     'Odisha'),
         ('Pune',                        'Maharashtra'),
         ('Nellore',                     'Andhra Pradesh'),
         ('Bengaluru Rural & Davangere', 'Karnataka'),
         ('Not known',                   'Not known');
$fn$;

-- No SET search_path on this one on purpose. It runs once per call row inside
-- every Campaign Overview query, and that clause stops Postgres inlining the
-- body: with it, 2.39 s against 0.08 s for a plain column over the same 189,145
-- rows, which put the page over its statement timeout. Nothing here names an
-- object -- lower and strpos are built in and qualified -- so there is no
-- search_path to hijack.
create or replace function public.campaign_district(_campaign text)
returns text language sql immutable parallel safe
as $fn$
  select case
    when _campaign is null then 'Not known'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'gwalior')   > 0 then 'Gwalior'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'lucknow')   > 0 then 'Lucknow'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'lknw')      > 0 then 'Lucknow'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'hyderabad') > 0 then 'Hyderabad'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'basti')     > 0 then 'Basti'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'khordha')   > 0 then 'Khordha'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'pune')      > 0 then 'Pune'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'nellore')   > 0 then 'Nellore'
    when pg_catalog.strpos(pg_catalog.lower(_campaign), 'davangere') > 0 then 'Bengaluru Rural & Davangere'
    else 'Not known'
  end;
$fn$;

create or replace function public.campaign_state(_district text)
returns text language sql stable parallel safe
set search_path to ''
as $fn$
  select coalesce((select p.state from public.campaign_places() p
                   where p.district = _district), 'Not known');
$fn$;

-- Every district the chosen place covers. Depends only on its argument, and each
-- call site wraps it in a subquery, so it is worked out once per query.
create or replace function public.campaign_districts_in(_place text)
returns text[] language sql stable parallel safe
set search_path to ''
as $fn$
  select array(select p.district from public.campaign_places() p
               where p.district = _place or p.state = _place);
$fn$;

comment on function public.campaign_district(text) is
  'District a campaign ran in, read from its name. The call rows hold no geography of their own.';
comment on function public.campaign_state(text) is
  'State a district sits in. Paired with campaign_district so one filter value serves both levels.';

-- Rewrite the nine Campaign Overview functions in place. Each assertion fails the
-- whole migration rather than leaving a half-converted set behind.
do $mig$
declare
  r record; src text; new_def text;
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname = any (array[
      'get_program_aggregates','get_program_metric_groups','get_program_metrics_raw',
      'get_kkb_drop_analysis','get_campaign_list','get_campaign_drop_causes',
      'get_kkb_call_outcomes','get_funnel_call_ids','get_funnel_durations'])
  loop
    src := pg_get_functiondef(r.oid);
    new_def := src;

    new_def := replace(new_def,
      'COALESCE(NULLIF(btrim(city_campaign), ''''), ''Unknown'') AS region_code',
      'public.campaign_district(campaign_type) AS region_code');

    -- the regions rollup reads rows that already carry region_code
    new_def := replace(new_def,
      'COALESCE(NULLIF(btrim(city_campaign), ''''), ''Unknown'') AS region',
      'region_code AS region');

    -- the coalesce keeps this the array form of ANY, so the subquery inside it
    -- becomes an InitPlan: one evaluation per query, not one per call row
    new_def := replace(new_def,
      '_state = ''all'' OR region_code = _state',
      '_state = ''all'' OR region_code = ANY (coalesce((select public.campaign_districts_in(_state)), ''{}''::text[]))');
    new_def := replace(new_def,
      '_state=''all'' OR region_code=_state',
      '_state=''all'' OR region_code = ANY (coalesce((select public.campaign_districts_in(_state)), ''{}''::text[]))');

    if new_def = src then raise exception 'nothing replaced in %', r.proname; end if;
    if position('btrim(city_campaign)' in new_def) > 0 then
      raise exception 'city_campaign still drives a region in %', r.proname;
    end if;

    execute new_def;
  end loop;
end
$mig$;

-- 'cities' used to be built from city_campaign and so was always empty, which is
-- why the control it fed never appeared. It now carries the districts, and two new
-- keys carry the state list and the district-to-state pairing the dropdowns need,
-- so the app holds no map of its own.
create or replace function public.get_program_filter_options(_program text)
returns json
language sql
stable security definer
set search_path to 'public', 'extensions'
as $function$
  with places as (
    select distinct
      public.campaign_district(campaign_type) as district,
      public.campaign_state(public.campaign_district(campaign_type)) as state
    from public.call_rows
    where program = _program
  )
  select json_build_object(
    'cities', coalesce((select json_agg(district order by district) from places), '[]'::json),
    'states', coalesce((
      select json_agg(s order by s) from (select distinct state as s from places) x
    ), '[]'::json),
    'districts', coalesce((
      select json_agg(json_build_object('district', district, 'state', state) order by district)
      from places
    ), '[]'::json),
    'campaignTypes', coalesce((
      select json_agg(v order by v)
      from (select distinct nullif(btrim(campaign_type), '') as v
            from public.call_rows where program = _program) s
      where v is not null
    ), '[]'::json),
    'channels', coalesce((
      select json_agg(v order by v)
      from (select distinct nullif(btrim(channel), '') as v
            from public.call_rows where program = _program) s
      where v is not null
    ), '[]'::json)
  );
$function$;
