-- Server-only request throttling for authentication endpoints.
create table if not exists public.auth_request_limits (
  action text not null check (action in ('sign-in', 'password-reset')),
  client_hash text not null check (client_hash collate "C" ~ '^[0-9a-f]{64}$'),
  request_count integer not null check (request_count > 0),
  expires_at timestamptz not null,
  primary key (action, client_hash)
);
create index if not exists auth_request_limits_expires_at on public.auth_request_limits (expires_at);

alter table public.auth_request_limits enable row level security;
revoke all on public.auth_request_limits from public, anon, authenticated;
grant select, insert, update, delete on public.auth_request_limits to service_role;

create or replace function public.take_auth_request_slot(p_action text, p_client_hash text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_window interval;
  v_limit integer;
begin
  if p_action is null or p_action not in ('sign-in', 'password-reset') then
    raise exception 'invalid authentication action' using errcode = '22023';
  end if;
  if p_client_hash is null or p_client_hash collate "C" !~ '^[0-9a-f]{64}$' then
    raise exception 'client hash must be lowercase SHA-256 hex' using errcode = '22023';
  end if;

  if p_action = 'sign-in' then
    v_window := interval '1 minute';
    v_limit := 20;
  else
    v_window := interval '15 minutes';
    v_limit := 5;
  end if;

  -- Bound cleanup work so a large expired backlog cannot make each request slow.
  with expired as (
    select action, client_hash
      from public.auth_request_limits
     where expires_at <= v_now
     order by expires_at
     limit 500
     for update skip locked
  )
  delete from public.auth_request_limits l
   using expired e
   where l.action = e.action and l.client_hash = e.client_hash;

  insert into public.auth_request_limits as l(action, client_hash, request_count, expires_at)
  values (p_action, p_client_hash, 1, v_now + v_window)
  on conflict (action, client_hash) do update set
    request_count = case when l.expires_at <= v_now then 1 else l.request_count + 1 end,
    expires_at = case when l.expires_at <= v_now then v_now + v_window else l.expires_at end
  where l.expires_at <= v_now or l.request_count < v_limit;

  return found;
end;
$$;
revoke all on function public.take_auth_request_slot(text, text) from public, anon, authenticated;
grant execute on function public.take_auth_request_slot(text, text) to service_role;

-- Explicitly keep username mappings non-deletable by signed-in clients.
revoke delete on public.account_usernames from authenticated;
