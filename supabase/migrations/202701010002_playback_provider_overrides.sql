alter table public.playback_provider_settings
  add column if not exists disabled_providers text[] not null default '{}';

alter table public.playback_provider_settings enable row level security;
revoke all on table public.playback_provider_settings from public, anon, authenticated;
revoke insert, update, delete on table public.playback_provider_settings from service_role;
grant select on table public.playback_provider_settings to service_role;

create or replace function public.set_playback_provider_enabled(
  p_provider_id text,
  p_enabled boolean,
  p_eligible_ids text[]
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_row public.playback_provider_settings%rowtype;
  next_anivexa boolean;
  next_disabled text[];
  provider_id text;
  has_enabled boolean := false;
begin
  if p_provider_id is null or p_provider_id !~ '^[a-z][a-z0-9-]{0,99}$'
     or p_enabled is null or p_eligible_ids is null or cardinality(p_eligible_ids) < 1
     or cardinality(p_eligible_ids) > 100 or array_position(p_eligible_ids, null) is not null
     or exists (select 1 from unnest(p_eligible_ids) as ids(value) where value !~ '^[a-z][a-z0-9-]{0,99}$')
     or cardinality(p_eligible_ids) <> (select count(distinct value) from unnest(p_eligible_ids) as ids(value))
     or (p_enabled and not (p_provider_id = any(p_eligible_ids))) then
    raise exception 'Invalid playback provider settings' using errcode = '22023';
  end if;

  insert into public.playback_provider_settings (id) values (1) on conflict (id) do nothing;
  select * into current_row from public.playback_provider_settings where id = 1 for update;
  next_anivexa := current_row.anivexa_enabled;
  next_disabled := array_remove(coalesce(current_row.disabled_providers, '{}'::text[]), 'anivexa');

  if p_provider_id = 'anivexa' then
    next_anivexa := p_enabled;
  elsif p_enabled then
    next_disabled := array_remove(next_disabled, p_provider_id);
  elsif not (p_provider_id = any(next_disabled)) then
    next_disabled := array_append(next_disabled, p_provider_id);
  end if;

  foreach provider_id in array p_eligible_ids loop
    if (provider_id = 'anivexa' and next_anivexa)
       or (provider_id <> 'anivexa' and not (provider_id = any(next_disabled))) then
      has_enabled := true;
      exit;
    end if;
  end loop;
  if not has_enabled then return null; end if;

  update public.playback_provider_settings
  set anivexa_enabled = next_anivexa,
      disabled_providers = coalesce(next_disabled, '{}'::text[])
  where id = 1;
  return jsonb_build_object(
    'anivexa_enabled', next_anivexa,
    'disabled_providers', coalesce(next_disabled, '{}'::text[])
  );
end;
$$;

revoke all on function public.set_playback_provider_enabled(text, boolean, text[]) from public, anon, authenticated;
grant execute on function public.set_playback_provider_enabled(text, boolean, text[]) to service_role;
