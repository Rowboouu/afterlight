-- Hosted user data and shared Anikoto cache.
-- User-owned rows contain metadata only; local media paths must stay on-device.

create table if not exists public.library_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  anime_id bigint not null,
  anime_json jsonb not null,
  status text,
  favorite boolean not null default false,
  updated_at bigint not null,
  primary key (user_id, anime_id)
);

create table if not exists public.progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  anime_id bigint not null,
  episode integer not null,
  anime_json jsonb not null,
  position double precision not null,
  duration double precision not null,
  updated_at bigint not null,
  primary key (user_id, anime_id, episode),
  check (episode >= 0),
  check (position >= 0),
  check (duration >= 0)
);

create table if not exists public.settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  value_json jsonb not null default '{}'::jsonb
);

alter table public.library_entries enable row level security;
alter table public.progress enable row level security;
alter table public.settings enable row level security;

drop policy if exists library_entries_own_rows on public.library_entries;
create policy library_entries_own_rows on public.library_entries
  for all to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists progress_own_rows on public.progress;
create policy progress_own_rows on public.progress
  for all to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists settings_own_rows on public.settings;
create policy settings_own_rows on public.settings
  for all to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.library_entries, public.progress, public.settings from public, anon;
grant select, insert, update, delete on public.library_entries, public.progress, public.settings to authenticated;

-- p_set_status=false preserves the stored status. A true status update with NULL
-- clears it; favorite NULL preserves the old value. The row is deleted when both
-- resulting status and favorite state are empty/false.
create or replace function public.update_library_entry(
  p_anime_id bigint,
  p_anime jsonb,
  p_status text,
  p_set_status boolean,
  p_favorite boolean,
  p_updated_at bigint
) returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_status text;
  v_favorite boolean;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if p_anime_id is null or p_anime is null or jsonb_typeof(p_anime) <> 'object' then
    raise exception 'anime id and anime object are required' using errcode = '22023';
  end if;
  -- Serialize competing update/delete decisions for this user's anime.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text || ':' || p_anime_id::text, 0)
  );
  select case when coalesce(p_set_status, false) then p_status else e.status end,
         coalesce(p_favorite, e.favorite, false)
    into v_status, v_favorite
    from public.library_entries e
   where e.user_id = v_user_id and e.anime_id = p_anime_id;
  if not found then
    v_status := case when coalesce(p_set_status, false) then p_status else null end;
    v_favorite := coalesce(p_favorite, false);
  end if;

  if v_status is null and not v_favorite then
    delete from public.library_entries where user_id = v_user_id and anime_id = p_anime_id;
    return;
  end if;

  insert into public.library_entries(user_id, anime_id, anime_json, status, favorite, updated_at)
  values (v_user_id, p_anime_id, p_anime, v_status, v_favorite, p_updated_at)
  on conflict (user_id, anime_id) do update set
    anime_json = excluded.anime_json,
    status = excluded.status,
    favorite = excluded.favorite,
    updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.update_library_entry(bigint, jsonb, text, boolean, boolean, bigint) from public, anon;
grant execute on function public.update_library_entry(bigint, jsonb, text, boolean, boolean, bigint) to authenticated;

-- Shared catalog cache is writable only by trusted server code using service_role.
create table if not exists public.anikoto_summary_snapshot (
  mal_id bigint primary key,
  sub_count integer,
  dub_count integer,
  changed_at bigint not null
);
create table if not exists public.anikoto_verified_counts (
  mal_id bigint primary key,
  sub_count integer,
  dub_count integer,
  checked_at bigint not null
);
create table if not exists public.anikoto_cache (
  anime_id bigint primary key,
  mal_id bigint,
  series_id text,
  episodes_json jsonb not null,
  checked_at bigint not null,
  updated_at bigint not null
);
create table if not exists public.anikoto_request_slots (
  requested_at bigint not null
);
create table if not exists public.anikoto_sync_control (
  control_key text primary key,
  updated_at bigint not null default 0
);

alter table public.anikoto_summary_snapshot enable row level security;
alter table public.anikoto_verified_counts enable row level security;
alter table public.anikoto_cache enable row level security;
alter table public.anikoto_request_slots enable row level security;
alter table public.anikoto_sync_control enable row level security;
revoke all on public.anikoto_summary_snapshot, public.anikoto_verified_counts,
  public.anikoto_cache, public.anikoto_request_slots, public.anikoto_sync_control from public, anon, authenticated;
grant select, insert, update, delete on public.anikoto_summary_snapshot,
  public.anikoto_verified_counts, public.anikoto_cache, public.anikoto_request_slots,
  public.anikoto_sync_control to service_role;

create or replace function public.take_anikoto_request_slot(p_now bigint)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(918273645);
  delete from public.anikoto_request_slots where requested_at <= p_now - 120000;
  select count(*) into v_count from public.anikoto_request_slots where requested_at > p_now - 120000;
  if v_count >= 54 then return false; end if;
  insert into public.anikoto_request_slots(requested_at) values (p_now);
  return true;
end;
$$;

create or replace function public.save_anikoto_episode_check(
  p_anime_id bigint, p_mal_id bigint, p_series_id text, p_episodes jsonb,
  p_sub_count integer, p_dub_count integer, p_checked_at bigint
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_anime_id is null or p_episodes is null or jsonb_typeof(p_episodes) <> 'array' then
    raise exception 'anime id and episode array are required' using errcode = '22023';
  end if;
  insert into public.anikoto_cache(anime_id, mal_id, series_id, episodes_json, checked_at, updated_at)
  values (p_anime_id, p_mal_id, p_series_id, p_episodes, p_checked_at, p_checked_at)
  on conflict (anime_id) do update set mal_id = excluded.mal_id, series_id = excluded.series_id,
    episodes_json = excluded.episodes_json, checked_at = excluded.checked_at,
    updated_at = excluded.updated_at
  where excluded.checked_at >= public.anikoto_cache.checked_at;
  if p_mal_id is not null then
    insert into public.anikoto_verified_counts(mal_id, sub_count, dub_count, checked_at)
    values (p_mal_id, p_sub_count, p_dub_count, p_checked_at)
    on conflict (mal_id) do update set sub_count = excluded.sub_count,
      dub_count = excluded.dub_count, checked_at = excluded.checked_at
    where excluded.checked_at >= public.anikoto_verified_counts.checked_at;
  end if;
  delete from public.anikoto_cache where anime_id in (
    select anime_id from public.anikoto_cache order by updated_at desc, anime_id desc offset 500
  );
end;
$$;
revoke all on function public.take_anikoto_request_slot(bigint) from public, anon, authenticated;
revoke all on function public.save_anikoto_episode_check(bigint, bigint, text, jsonb, integer, integer, bigint) from public, anon, authenticated;
grant execute on function public.take_anikoto_request_slot(bigint) to service_role;
grant execute on function public.save_anikoto_episode_check(bigint, bigint, text, jsonb, integer, integer, bigint) to service_role;
