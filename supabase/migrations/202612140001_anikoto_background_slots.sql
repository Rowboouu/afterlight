alter table public.anikoto_request_slots
  add column if not exists is_background boolean not null default false;

create or replace function public.take_anikoto_background_request_slot(p_now bigint)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  v_total integer;
  v_background integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(918273645);
  delete from public.anikoto_request_slots where requested_at <= p_now - 120000;
  select count(*) into v_total from public.anikoto_request_slots
   where requested_at > p_now - 120000;
  if v_total >= 36 then return false; end if;
  select count(*) into v_background from public.anikoto_request_slots
   where requested_at > p_now - 120000 and is_background;
  if v_background >= 4 then return false; end if;
  insert into public.anikoto_request_slots(requested_at, is_background) values (p_now, true);
  return true;
end;
$$;

create or replace function public.claim_anikoto_recent_refresh(p_now bigint)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  v_updated_at bigint;
begin
  if p_now is null or p_now <= 0 then
    raise exception 'positive timestamp is required' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(918273645);
  select updated_at into v_updated_at from public.anikoto_sync_control
   where control_key = 'recent_availability' for update;
  if found and v_updated_at > p_now - 120000 then return false; end if;
  insert into public.anikoto_sync_control(control_key, updated_at)
  values ('recent_availability', p_now)
  on conflict (control_key) do update set updated_at = excluded.updated_at;
  return true;
end;
$$;

revoke all on function public.take_anikoto_background_request_slot(bigint) from public, anon, authenticated;
revoke all on function public.claim_anikoto_recent_refresh(bigint) from public, anon, authenticated;
grant execute on function public.take_anikoto_background_request_slot(bigint) to service_role;
grant execute on function public.claim_anikoto_recent_refresh(bigint) to service_role;
