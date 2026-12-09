create table if not exists public.episode_preview_cache (
  mal_id bigint primary key check (mal_id > 0),
  requested_at timestamptz default now(),
  checked_at timestamptz,
  previews jsonb not null default '{}'::jsonb check (jsonb_typeof(previews) = 'object'),
  claimed_until timestamptz,
  retry_after timestamptz not null default now()
);

alter table public.episode_preview_cache enable row level security;
revoke all on public.episode_preview_cache from public, anon, authenticated;
grant select, insert, update, delete on public.episode_preview_cache to service_role;

create or replace function public.queue_episode_preview(p_mal_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_mal_id is null or p_mal_id <= 0 then
    raise exception 'positive mal id is required' using errcode = '22023';
  end if;
  insert into public.episode_preview_cache(mal_id) values (p_mal_id)
  on conflict (mal_id) do update set requested_at = excluded.requested_at
  where episode_preview_cache.requested_at <= pg_catalog.now() - interval '1 day';
end;
$$;
revoke all on function public.queue_episode_preview(bigint) from public, anon, authenticated;
grant execute on function public.queue_episode_preview(bigint) to service_role;

create or replace function public.claim_episode_preview_batch()
returns table(mal_id bigint, claimed_until timestamptz)
language plpgsql security invoker set search_path = '' as $$
declare
  v_claimed_until timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(918273646);
  v_claimed_until := pg_catalog.clock_timestamp() + interval '60 minutes';
  with due as (
    select e.mal_id from public.episode_preview_cache e
    where e.retry_after <= pg_catalog.now()
      and (e.claimed_until is null or e.claimed_until <= pg_catalog.now())
    order by e.checked_at nulls first, e.requested_at asc nulls last, e.mal_id asc
    limit 250 for update skip locked
  )
    update public.episode_preview_cache e
    set claimed_until = v_claimed_until,
        retry_after = pg_catalog.now() + interval '23 hours'
    from due d where e.mal_id = d.mal_id;

  return query
  select e.mal_id, e.claimed_until
  from public.episode_preview_cache e
  where e.claimed_until = v_claimed_until
  order by e.requested_at asc nulls last, e.mal_id asc;
end;
$$;
revoke all on function public.claim_episode_preview_batch() from public, anon, authenticated;
grant execute on function public.claim_episode_preview_batch() to service_role;

