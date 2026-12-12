-- Storage-side reads for Home's bounded recent strip and independently paged
-- Library tabs. The functions run as the caller and remain protected by RLS.
create index if not exists progress_user_recent_idx
  on public.progress (user_id, updated_at desc, anime_id, episode);
create index if not exists library_entries_user_recent_idx
  on public.library_entries (user_id, updated_at desc, anime_id);
create index if not exists library_entries_user_status_recent_idx
  on public.library_entries (user_id, status, updated_at desc, anime_id);
create index if not exists library_entries_user_favorite_recent_idx
  on public.library_entries (user_id, favorite, updated_at desc, anime_id);

create or replace function public.get_recent_history(p_limit integer default 12)
returns table(anime_json jsonb, episode integer, "position" double precision, duration double precision, updated_at bigint)
language sql stable security invoker set search_path = '' as $$
  select p.anime_json, p.episode, p.position, p.duration, p.updated_at
  from public.progress p
  where p.user_id = auth.uid()
    and not exists (
      select 1 from public.progress newer
      where newer.user_id = p.user_id
        and (newer.anime_id = p.anime_id or (
          p.anime_json ->> 'malId' is not null and newer.anime_json ->> 'malId' = p.anime_json ->> 'malId'
        ))
        and (newer.updated_at > p.updated_at or (newer.updated_at = p.updated_at and (
          newer.anime_id < p.anime_id or (newer.anime_id = p.anime_id and newer.episode < p.episode)
        )))
    )
  order by p.updated_at desc, p.anime_id, p.episode
  limit greatest(1, least(coalesce(p_limit, 12), 100));
$$;
revoke all on function public.get_recent_history(integer) from public, anon;
grant execute on function public.get_recent_history(integer) to authenticated;

create or replace function public.get_library_page(
  p_tab text, p_status text default 'all', p_page integer default 1, p_page_size integer default 24
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
  v_page integer := greatest(1, least(coalesce(p_page, 1), 1000000));
  v_page_size integer := greatest(1, least(coalesce(p_page_size, 24), 100));
  v_total bigint;
  v_items jsonb;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if p_tab is null or p_tab not in ('watchlist', 'favorites', 'history') then
    raise exception 'invalid library tab' using errcode = '22023';
  end if;

  if p_tab = 'history' then
    select count(*) into v_total from public.progress p where p.user_id = v_user_id;
    select coalesce(jsonb_agg(jsonb_build_object(
      'anime_json', page.anime_json, 'episode', page.episode, 'position', page.position,
      'duration', page.duration, 'updated_at', page.updated_at
    ) order by page.updated_at desc, page.anime_id, page.episode), '[]'::jsonb)
      into v_items
      from (
        select p.anime_id, p.anime_json, p.episode, p.position, p.duration, p.updated_at
        from public.progress p where p.user_id = v_user_id
        order by p.updated_at desc, p.anime_id, p.episode
        limit v_page_size offset (v_page - 1) * v_page_size
      ) page;
  else
    if p_tab = 'favorites' then
      select count(*) into v_total from public.library_entries e where e.user_id = v_user_id and e.favorite;
      select coalesce(jsonb_agg(jsonb_build_object(
        'anime_json', page.anime_json, 'status', page.status, 'favorite', page.favorite, 'updated_at', page.updated_at
      ) order by page.updated_at desc, page.anime_id), '[]'::jsonb)
        into v_items
        from (
          select e.anime_id, e.anime_json, e.status, e.favorite, e.updated_at
          from public.library_entries e where e.user_id = v_user_id and e.favorite
          order by e.updated_at desc, e.anime_id
          limit v_page_size offset (v_page - 1) * v_page_size
        ) page;
    else
      select count(*) into v_total from public.library_entries e
        where e.user_id = v_user_id and (e.status is not null or e.favorite)
          and (coalesce(p_status, 'all') = 'all' or e.status = p_status);
      select coalesce(jsonb_agg(jsonb_build_object(
        'anime_json', page.anime_json, 'status', page.status, 'favorite', page.favorite, 'updated_at', page.updated_at
      ) order by page.updated_at desc, page.anime_id), '[]'::jsonb)
        into v_items
        from (
          select e.anime_id, e.anime_json, e.status, e.favorite, e.updated_at
          from public.library_entries e where e.user_id = v_user_id and (e.status is not null or e.favorite)
            and (coalesce(p_status, 'all') = 'all' or e.status = p_status)
          order by e.updated_at desc, e.anime_id
          limit v_page_size offset (v_page - 1) * v_page_size
        ) page;
    end if;
  end if;
  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb), 'total', v_total);
end;
$$;
revoke all on function public.get_library_page(text, text, integer, integer) from public, anon;
grant execute on function public.get_library_page(text, text, integer, integer) to authenticated;
