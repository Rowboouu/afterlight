create table if not exists public.playback_provider_settings (
  id integer primary key check (id = 1),
  anivexa_enabled boolean not null default false
);

alter table public.playback_provider_settings enable row level security;
revoke all on table public.playback_provider_settings from public, anon, authenticated;
grant select, insert, update on table public.playback_provider_settings to service_role;
