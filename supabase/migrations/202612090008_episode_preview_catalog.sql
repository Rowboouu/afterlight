alter table public.episode_preview_cache alter column requested_at drop not null;
alter table public.episode_preview_cache drop column if exists image_slot;

-- Remove the obsolete Storage-era marker while retaining each episode URL and
-- any other metadata stored alongside it.
update public.episode_preview_cache e
set previews = coalesce((
  select pg_catalog.jsonb_object_agg(
    item.key,
    case when pg_catalog.jsonb_typeof(item.value) = 'object'
      then item.value - 'stored' else item.value end
  )
  from pg_catalog.jsonb_each(e.previews) as item(key, value)
), '{}'::jsonb)
where exists (
  select 1 from pg_catalog.jsonb_each(e.previews) as item(key, value)
  where pg_catalog.jsonb_typeof(item.value) = 'object' and item.value ? 'stored'
);

create or replace function public.queue_episode_preview(p_mal_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_mal_id is null or p_mal_id <= 0 then
    raise exception 'positive mal id is required' using errcode = '22023';
  end if;
  insert into public.episode_preview_cache(mal_id) values (p_mal_id)
  on conflict (mal_id) do update
    set requested_at = pg_catalog.now()
    where public.episode_preview_cache.requested_at is null
       or public.episode_preview_cache.requested_at <= pg_catalog.now() - interval '1 day';
end;
$$;
revoke all on function public.queue_episode_preview(bigint) from public, anon, authenticated;
grant execute on function public.queue_episode_preview(bigint) to service_role;

drop function if exists public.claim_episode_preview_batch();
create function public.claim_episode_preview_batch()
returns table(mal_id bigint, claimed_until timestamptz)
language plpgsql security invoker set search_path = '' as $$
declare
  v_claimed_until timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(918273646);
  v_claimed_until := pg_catalog.clock_timestamp() + interval '60 minutes';

  -- Seed the durable catalog. Null requested_at distinguishes catalog entries
  -- never requested by a visitor from titles visited through the hosted page.
  insert into public.episode_preview_cache(mal_id, requested_at)
  select s.mal_id, null
  from public.anikoto_summary_snapshot s
  where s.mal_id > 0 and (coalesce(s.sub_count, 0) > 0 or coalesce(s.dub_count, 0) > 0)
  on conflict on constraint episode_preview_cache_pkey do nothing;

  with candidates as (
    select e.mal_id, e.requested_at,
      row_number() over (
        partition by (e.requested_at >= pg_catalog.now() - interval '7 days')
        order by e.requested_at desc nulls last, e.mal_id
      ) as recent_rank
    from public.episode_preview_cache e
    left join public.anikoto_summary_snapshot s on s.mal_id = e.mal_id
    where e.retry_after <= pg_catalog.now()
      and (e.claimed_until is null or e.claimed_until <= pg_catalog.now())
      and (
        e.checked_at is null
        or (s.changed_at is not null and s.changed_at > (extract(epoch from e.checked_at) * 1000)::bigint)
        or e.checked_at <= pg_catalog.now() - interval '60 days'
      )
  ), due as (
    select e.mal_id
    from public.episode_preview_cache e
    join candidates c using (mal_id)
    left join public.anikoto_summary_snapshot s on s.mal_id = e.mal_id
    order by
      case when c.requested_at >= pg_catalog.now() - interval '7 days' and c.recent_rank <= 32 then 0 else 1 end,
      e.checked_at nulls first,
      s.changed_at desc nulls last,
      e.requested_at desc nulls last,
      e.mal_id
    limit 250 for update of e skip locked
  )
  update public.episode_preview_cache e
  set claimed_until = v_claimed_until,
      retry_after = pg_catalog.now() + interval '23 hours'
  from due d where e.mal_id = d.mal_id;

  return query
  select e.mal_id, e.claimed_until
  from public.episode_preview_cache e
  where e.claimed_until = v_claimed_until
  order by e.requested_at desc nulls last, e.mal_id;
end;
$$;
revoke all on function public.claim_episode_preview_batch() from public, anon, authenticated;
grant execute on function public.claim_episode_preview_batch() to service_role;
