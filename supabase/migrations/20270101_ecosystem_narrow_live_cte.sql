-- Ecosystem View load time.
-- Applied to the Purple database (zwpzycaeaelwubhkvmyb) on 2027-01-01.
-- Reverse with 20270101_ecosystem_narrow_live_cte_rollback.sql.
--
-- Both functions built a "live" CTE as `select i.*` over all 260,844 purple_items
-- and then referenced it twice. Postgres materialises a CTE read more than once,
-- so the whole wide table -- the item_state jsonb included -- was written to temp
-- files and read back repeatedly: 138 MB of temp traffic to produce 15 rows. The
-- provider pass then discarded 259,721 of the rows it had just read, and the
-- existing index on (item_domain, lifecycle_status) could never be used because
-- the domain filter sat above the materialisation.
--
-- Only the columns and rows that can reach the output are carried now. A seeker
-- with no looking_for array, or a provider with no services_offered array,
-- contributes nothing downstream, so excluding it cannot change a count. Both
-- functions were compared row for row against their old output before this was
-- applied: 15 rows each, zero rows differing in either direction.
--
--   get_ecosystem_categories  1,967 ms -> 427 ms   (temp blocks 17,679 -> 1,706)
--   get_ecosystem_matching    4,540 ms -> 890 ms
--
-- The page waits on the slowest of four parallel queries, so its database wait
-- goes from about 4.5 s to about 0.9 s. get_ecosystem_provider_types is already
-- narrow and get_ecosystem_totals reads its CTE once, so neither is touched.

create or replace function public.get_ecosystem_categories()
returns table(category text, seekers_wanting integer, providers_offering integer, connected_seekers integer)
language sql stable security definer
set search_path to 'public'
as $function$
  with live as (
    select i.item_id, i.item_domain, i.item_state
    from public.purple_items i
    join public.purple_users u on u.user_id = i.created_by
    where not coalesce(i.test_flag, false) and not coalesce(u.test_flag, false)
      and i.item_domain in ('seeker','provider')
      and (jsonb_typeof(i.item_state->'looking_for') = 'array'
        or jsonb_typeof(i.item_state->'services_offered') = 'array')
  ),
  arr as (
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
    select i.item_id, i.item_domain, i.item_state
    from public.purple_items i
    join public.purple_users u on u.user_id = i.created_by
    where not coalesce(i.test_flag, false) and not coalesce(u.test_flag, false)
      and i.item_domain in ('seeker','provider')
      and (jsonb_typeof(i.item_state->'looking_for') = 'array'
        or jsonb_typeof(i.item_state->'services_offered') = 'array')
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
