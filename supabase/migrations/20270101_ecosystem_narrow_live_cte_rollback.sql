-- Undo 20270101_ecosystem_narrow_live_cte.sql.
-- Restores the original bodies verbatim. Results are unchanged either way --
-- these were verified row for row -- so the only effect of running this is that
-- the Ecosystem View goes back to waiting about 4.5 s on the database instead
-- of about 0.9 s.

create or replace function public.get_ecosystem_categories()
returns table(category text, seekers_wanting integer, providers_offering integer, connected_seekers integer)
language sql stable security definer
set search_path to 'public'
as $function$
  with live as (
    select i.*
    from public.purple_items i
    join public.purple_users u on u.user_id = i.created_by
    where not coalesce(i.test_flag, false) and not coalesce(u.test_flag, false)
  ),
  arr as (
    -- 118 provider rows have no services_offered, and jsonb_array_elements_text
    -- errors on a non-array, so guard the type before unnesting.
    select 'seeker'::text as side, i.item_id, v as category
    from live i, lateral jsonb_array_elements_text(
      case when jsonb_typeof(i.item_state->'looking_for') = 'array'
           then i.item_state->'looking_for' else '[]'::jsonb end) v
    where i.item_domain = 'seeker'
    union all
    select 'provider', i.item_id, v
    from live i, lateral jsonb_array_elements_text(
      case when jsonb_typeof(i.item_state->'services_offered') = 'array'
           then i.item_state->'services_offered' else '[]'::jsonb end) v
    where i.item_domain = 'provider'
  ),
  connected as (
    -- Distinct SEEKERS, attributed by what the seeker wants. A seeker wanting
    -- two things counts once in each -- the same convention seekers_wanting
    -- already uses, so the two columns are directly comparable.
    select a.category, count(distinct a.item_id)::int as n
    from arr a
    join public.purple_dots_connections c on c.seeker_item_id = a.item_id
    where a.side = 'seeker'
    group by a.category
  )
  select
    a.category,
    count(*) filter (where a.side = 'seeker')::int,
    count(*) filter (where a.side = 'provider')::int,
    coalesce(max(connected.n), 0)::int
  from arr a
  left join connected on connected.category = a.category
  group by a.category
  order by count(*) filter (where a.side = 'seeker') desc, a.category;
$function$;

create or replace function public.get_ecosystem_matching()
returns table(category text, matched_seekers integer, high_seekers integer, medium_seekers integer, low_seekers integer, same_district_seekers integer, median_distance_km numeric, computed_at timestamp with time zone)
language sql stable security definer
set search_path to 'public'
as $function$
  with live as (
    select i.*
    from public.purple_items i
    join public.purple_users u on u.user_id = i.created_by
    where not coalesce(i.test_flag, false) and not coalesce(u.test_flag, false)
  ),
  seeker_cat as (
    select i.item_id, v as category
    from live i, lateral jsonb_array_elements_text(
      case when jsonb_typeof(i.item_state->'looking_for') = 'array'
           then i.item_state->'looking_for' else '[]'::jsonb end) v
    where i.item_domain = 'seeker'
  ),
  provider_cat as (
    select i.item_id, v as category
    from live i, lateral jsonb_array_elements_text(
      case when jsonb_typeof(i.item_state->'services_offered') = 'array'
           then i.item_state->'services_offered' else '[]'::jsonb end) v
    where i.item_domain = 'provider'
  ),
  universe as (
    select category from seeker_cat
    union
    select category from provider_cat
  ),
  best as (
    select distinct on (s.category, s.item_id)
      s.category,
      s.item_id        as seeker_item_id,
      m.band,
      m.location_match,
      m.distance_km
    from public.purple_matches m
    join seeker_cat   s on s.item_id = m.seeker_item_id
    join provider_cat p on p.item_id = m.provider_item_id
                       and p.category = s.category
    order by s.category, s.item_id,
             m.score desc, m.distance_km asc nulls last, m.rank asc
  ),
  agg as (
    select
      b.category,
      count(*)::int                                                   as matched_seekers,
      count(*) filter (where b.band = 'High')::int                    as high_seekers,
      count(*) filter (where b.band = 'Medium')::int                  as medium_seekers,
      count(*) filter (where b.band = 'Low')::int                     as low_seekers,
      count(*) filter (where b.location_match = 'same district')::int as same_district_seekers,
      round((percentile_cont(0.5) within group (order by b.distance_km))::numeric, 1)
                                                                      as median_distance_km
    from best b
    group by b.category
  ),
  src as (
    select max(m.computed_at) as computed_at, count(*) > 0 as loaded
    from public.purple_matches m
  )
  select
    u.category,
    case when src.loaded then coalesce(a.matched_seekers, 0)       end,
    case when src.loaded then coalesce(a.high_seekers, 0)          end,
    case when src.loaded then coalesce(a.medium_seekers, 0)        end,
    case when src.loaded then coalesce(a.low_seekers, 0)           end,
    case when src.loaded then coalesce(a.same_district_seekers, 0) end,
    case when src.loaded then a.median_distance_km                 end,
    src.computed_at
  from universe u
  cross join src
  left join agg a on a.category = u.category
  order by coalesce(a.matched_seekers, 0) desc, u.category;
$function$;
