-- Service-only lease and fenced publication for the hosted AniKoto refresh.
alter table public.anikoto_sync_control
  add column if not exists owner_run_id text,
  add column if not exists lease_until bigint,
  add column if not exists lease_started bigint,
  add column if not exists last_success_utc_date date,
  add column if not exists last_success_run_id text;

create or replace function public.begin_anikoto_cron_sync(p_run_id text, p_now bigint)
returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v_day date;
  v_owner text;
  v_until bigint;
  v_success_day date;
begin
  if p_run_id is null or length(p_run_id) = 0 or p_now is null or p_now <= 0 then
    raise exception 'run id and positive timestamp are required' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(918273647);
  v_day := (pg_catalog.to_timestamp(p_now::double precision / 1000) at time zone 'UTC')::date;
  select owner_run_id, lease_until, last_success_utc_date
    into v_owner, v_until, v_success_day
    from public.anikoto_sync_control where control_key = 'cloud_cron' for update;
  if found and v_success_day = v_day then return false; end if;
  if found and v_owner is not null and v_until > p_now and v_owner <> p_run_id then return false; end if;
  insert into public.anikoto_sync_control(control_key, updated_at, owner_run_id, lease_until, lease_started)
  values ('cloud_cron', 0, p_run_id, p_now + 1800000, p_now)
  on conflict (control_key) do update set owner_run_id = excluded.owner_run_id,
    lease_until = excluded.lease_until,
    lease_started = case when public.anikoto_sync_control.owner_run_id = excluded.owner_run_id
      and public.anikoto_sync_control.lease_until > p_now
      then public.anikoto_sync_control.lease_started else excluded.lease_started end;
  return true;
end;
$$;

create or replace function public.finish_anikoto_cron_sync(p_run_id text, p_rows jsonb, p_finished_at bigint)
returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v_owner text;
  v_until bigint;
  v_started bigint;
  v_day date;
  v_completed text;
begin
  if p_run_id is null or p_rows is null or p_finished_at is null or p_finished_at <= 0 then
    raise exception 'run id, rows and positive timestamp are required' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(918273647);
  select owner_run_id, lease_until, lease_started, last_success_run_id into v_owner, v_until, v_started, v_completed
    from public.anikoto_sync_control where control_key = 'cloud_cron' for update;
  if found and v_completed = p_run_id then return true; end if;
  if not found or v_owner is distinct from p_run_id or v_until <= p_finished_at
     or p_finished_at < v_started then return false; end if;
  -- Coordinate with a manual snapshot import that may have finished since this run began.
  perform pg_catalog.pg_advisory_xact_lock(918273646);
  if exists (select 1 from public.anikoto_sync_control where control_key = 'summary' and updated_at > v_started) then
    return false;
  end if;
  -- This function validates and publishes the full snapshot atomically. Any error
  -- rolls back the lease update along with the snapshot transaction.
  perform public.replace_anikoto_summary(p_rows, p_finished_at);
  v_day := (pg_catalog.to_timestamp(p_finished_at::double precision / 1000) at time zone 'UTC')::date;
  update public.anikoto_sync_control set owner_run_id = null, lease_until = null,
    lease_started = null, updated_at = p_finished_at, last_success_utc_date = v_day, last_success_run_id = p_run_id
    where control_key = 'cloud_cron' and owner_run_id = p_run_id;
  return true;
end;
$$;

create or replace function public.release_anikoto_cron_sync(p_run_id text)
returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if p_run_id is null then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(918273647);
  update public.anikoto_sync_control set owner_run_id = null, lease_until = null, lease_started = null
   where control_key = 'cloud_cron' and owner_run_id = p_run_id;
end;
$$;

revoke all on function public.begin_anikoto_cron_sync(text, bigint) from public, anon, authenticated;
revoke all on function public.finish_anikoto_cron_sync(text, jsonb, bigint) from public, anon, authenticated;
revoke all on function public.release_anikoto_cron_sync(text) from public, anon, authenticated;
grant execute on function public.begin_anikoto_cron_sync(text, bigint) to service_role;
grant execute on function public.finish_anikoto_cron_sync(text, jsonb, bigint) to service_role;
grant execute on function public.release_anikoto_cron_sync(text) to service_role;
