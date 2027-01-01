-- Undo 20270101_campaign_geography.sql.
-- Puts region_code back on city_campaign, which means every call returns to the
-- single 'Unknown' bucket and the state filter stops narrowing anything. Run this
-- only to get back to where the dashboard was before 2027-01-01.
do $rb$
declare
  r record; src text; old_def text;
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname = any (array[
      'get_program_aggregates','get_program_metric_groups','get_program_metrics_raw',
      'get_kkb_drop_analysis','get_campaign_list','get_campaign_drop_causes',
      'get_kkb_call_outcomes','get_funnel_call_ids','get_funnel_durations'])
  loop
    src := pg_get_functiondef(r.oid);
    old_def := src;

    old_def := replace(old_def,
      '_state = ''all'' OR region_code = ANY (coalesce((select public.campaign_districts_in(_state)), ''{}''::text[]))',
      '_state = ''all'' OR region_code = _state');
    old_def := replace(old_def,
      '_state=''all'' OR region_code = ANY (coalesce((select public.campaign_districts_in(_state)), ''{}''::text[]))',
      '_state=''all'' OR region_code=_state');

    -- get_program_aggregates has two lines reading "region_code AS region,". Only the
    -- one with the SELECT in front of it came from this change; the other was always
    -- there, and replacing it too would corrupt the function.
    old_def := replace(old_def,
      'SELECT region_code AS region,',
      'SELECT COALESCE(NULLIF(btrim(city_campaign), ''''), ''Unknown'') AS region,');

    old_def := replace(old_def,
      'public.campaign_district(campaign_type) AS region_code',
      'COALESCE(NULLIF(btrim(city_campaign), ''''), ''Unknown'') AS region_code');

    if old_def = src then raise exception 'nothing reverted in %', r.proname; end if;
    if position('campaign_districts_in' in old_def) > 0 then
      raise exception 'new filter left behind in %', r.proname;
    end if;

    execute old_def;
  end loop;
end
$rb$;

create or replace function public.get_program_filter_options(_program text)
returns json
language sql
stable security definer
set search_path to 'public', 'extensions'
as $function$
  select json_build_object(
    'cities', coalesce((
      select json_agg(v order by v)
      from (select distinct nullif(btrim(city_campaign), '') as v
            from public.call_rows where program = _program) s
      where v is not null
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

drop function if exists public.campaign_districts_in(text);
drop function if exists public.campaign_state(text);
drop function if exists public.campaign_district(text);
drop function if exists public.campaign_places();
