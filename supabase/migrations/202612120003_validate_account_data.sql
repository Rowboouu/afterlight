-- Apply constraints to new writes while retaining legacy rows for review.
create function public.valid_anime_snapshot(p_anime jsonb, p_anime_id bigint)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    p_anime_id between -3 and 9007199254740991 and p_anime_id <> 0
    and jsonb_typeof(p_anime) = 'object'
    and octet_length(p_anime::text) <= 131072
    and p_anime -> 'id' = to_jsonb(p_anime_id)
    and jsonb_typeof(p_anime -> 'title') = 'string'
    and char_length(btrim(p_anime ->> 'title')) between 1 and 500
    and case when jsonb_typeof(p_anime -> 'genres') = 'array' then
      jsonb_array_length(p_anime -> 'genres') <= 30
      and not exists (
        select 1 from jsonb_array_elements(p_anime -> 'genres') as genre(value)
        where jsonb_typeof(value) <> 'string' or char_length(value #>> '{}') > 160
      )
    else false end
    and not exists (
      select 1 from jsonb_each(case when jsonb_typeof(p_anime) = 'object' then p_anime else '{}'::jsonb end) as field(key, value)
      where case
        when key in ('cover', 'banner') then jsonb_typeof(value) <> 'string' or not (
          value #>> '{}' in ('/big-buck-bunny-poster.jpg', '/big-buck-bunny-banner.png', '/namakura-gatana.jpg', '/taros-train.jpg')
          or value #>> '{}' ~ '^https://(s4[.]anilist[.]co|cdn[.]myanimelist[.]net)/'
        )
        when key in ('english', 'native', 'romaji', 'description', 'season', 'format', 'status', 'startDate')
          then jsonb_typeof(value) <> 'string'
        when key in ('malId', 'score', 'episodes', 'year') then jsonb_typeof(value) <> 'number'
        when key = 'studios' then jsonb_typeof(value) <> 'array'
        else false
      end
    ), false);
$$;

create function public.valid_playback_settings(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_value) = 'object' and octet_length(p_value::text) <= 4096
    and not exists (
      select 1 from jsonb_each(case when jsonb_typeof(p_value) = 'object' then p_value else '{}'::jsonb end) as field(key, value)
      where case
        when key = 'quality' then jsonb_typeof(value) <> 'string' or char_length(value #>> '{}') not between 1 and 30
        when key = 'subtitle' then jsonb_typeof(value) <> 'string' or char_length(value #>> '{}') > 35
        when key = 'provider' then jsonb_typeof(value) <> 'string' or char_length(value #>> '{}') > 50
        when key = 'directory' then value <> '""'::jsonb
        when key in ('autoplay', 'autoNext', 'autoSkip') then jsonb_typeof(value) <> 'boolean'
        when key = 'speed' then case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric not between 0.25 and 4 else true end
        when key = 'theme' then value not in ('"light"'::jsonb, '"dark"'::jsonb, '"system"'::jsonb)
        else true
      end
    );
$$;

alter table public.library_entries add constraint library_entry_shape check (
  public.valid_anime_snapshot(anime_json, anime_id)
  and (status is null or status in ('watching', 'completed', 'planned', 'on-hold', 'dropped'))
) not valid;

alter table public.progress add column revision text collate "C";
alter table public.progress add constraint progress_shape check (
  public.valid_anime_snapshot(anime_json, anime_id)
  and episode between 1 and 10000 and duration between 0 and 604800 and position between 0 and duration
  and (revision is null or revision ~ '^[0-9]{13}:[a-f0-9]{32}:[0-9]{10}$')
) not valid;

alter table public.settings add constraint settings_shape check (public.valid_playback_settings(value_json)) not valid;

create function public.save_playback_progress(
  p_anime_id bigint, p_anime jsonb, p_episode integer, p_position double precision,
  p_duration double precision, p_updated_at bigint, p_revision text
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if p_revision is null or p_revision !~ '^[0-9]{13}:[a-f0-9]{32}:[0-9]{10}$'
    or left(p_revision, 13)::bigint > extract(epoch from clock_timestamp()) * 1000 + 60000 then
    raise exception 'invalid playback revision' using errcode = '22023';
  end if;
  insert into public.progress(user_id, anime_id, anime_json, episode, position, duration, updated_at, revision)
  values (v_user_id, p_anime_id, p_anime, p_episode, p_position, p_duration, p_updated_at, p_revision)
  on conflict (user_id, anime_id, episode) do update set
    anime_json = excluded.anime_json,
    position = excluded.position,
    duration = excluded.duration,
    updated_at = excluded.updated_at,
    revision = excluded.revision
  where progress.revision is null or progress.revision < excluded.revision;
end;
$$;

revoke all on function public.save_playback_progress(bigint,jsonb,integer,double precision,double precision,bigint,text) from public, anon;
grant execute on function public.save_playback_progress(bigint,jsonb,integer,double precision,double precision,bigint,text) to authenticated;
