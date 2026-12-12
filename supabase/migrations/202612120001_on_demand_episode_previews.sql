-- Claim one title for an on-demand preview refresh. The row lock serializes
-- concurrent requests for the same MAL id while retry_after enforces cooldown.
create or replace function public.claim_episode_preview_title(p_mal_id bigint)
returns table(mal_id bigint, claimed_until timestamptz)
language plpgsql security invoker set search_path = '' as $$
declare
  v_row public.episode_preview_cache%rowtype;
  v_summary_changed_at bigint;
  v_verified public.anikoto_verified_counts%rowtype;
  v_claimed_until timestamptz;
  v_preview_count integer;
begin
  if p_mal_id is null or p_mal_id <= 0 then
    raise exception 'positive mal id is required' using errcode = '22023';
  end if;

  insert into public.episode_preview_cache(mal_id) values (p_mal_id)
  on conflict on constraint episode_preview_cache_pkey do nothing;

  select e.* into v_row
  from public.episode_preview_cache e
  where e.mal_id = p_mal_id
  for update;

  if v_row.claimed_until > pg_catalog.clock_timestamp()
     or v_row.retry_after > pg_catalog.clock_timestamp() then
    return;
  end if;

  select s.changed_at into v_summary_changed_at
  from public.anikoto_summary_snapshot s where s.mal_id = p_mal_id;
  select v.* into v_verified
  from public.anikoto_verified_counts v where v.mal_id = p_mal_id;
  select count(*)::integer into v_preview_count from pg_catalog.jsonb_each(v_row.previews);

  if v_row.checked_at is not null
     and v_preview_count > 0
     and (v_summary_changed_at is null
       or v_summary_changed_at <= (extract(epoch from v_row.checked_at) * 1000)::bigint)
     and (v_verified.mal_id is null
       or v_verified.checked_at <= (extract(epoch from v_row.checked_at) * 1000)::bigint
       or v_verified.sub_count is null and v_verified.dub_count is null
       or greatest(coalesce(v_verified.sub_count, 0), coalesce(v_verified.dub_count, 0)) <= v_preview_count) then
    return;
  end if;

  v_claimed_until := pg_catalog.clock_timestamp() + interval '60 minutes';
  update public.episode_preview_cache e
  set claimed_until = v_claimed_until,
      retry_after = pg_catalog.clock_timestamp() + interval '15 minutes'
  where e.mal_id = p_mal_id;

  return query select p_mal_id, v_claimed_until;
end;
$$;
revoke all on function public.claim_episode_preview_title(bigint) from public, anon, authenticated;
grant execute on function public.claim_episode_preview_title(bigint) to service_role;
