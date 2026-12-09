-- Atomically replace the latest shared AniKoto summary snapshot.
create or replace function public.replace_anikoto_summary(p_rows jsonb, p_finished_at bigint)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or p_finished_at is null or p_finished_at <= 0 then
    raise exception 'summary rows and a positive timestamp are required' using errcode = '22023';
  end if;

  -- Reject malformed and duplicate MAL identifiers before changing the snapshot.
  if exists (
    select 1
      from pg_catalog.jsonb_to_recordset(p_rows) as r(mal_id bigint, sub_count integer, dub_count integer)
     where r.mal_id is null or r.mal_id <= 0 or r.sub_count < 0 or r.dub_count < 0
  ) or (select count(*) from pg_catalog.jsonb_to_recordset(p_rows) as r(mal_id bigint, sub_count integer, dub_count integer))
       <> (select count(distinct r.mal_id) from pg_catalog.jsonb_to_recordset(p_rows) as r(mal_id bigint, sub_count integer, dub_count integer)) then
    raise exception 'summary rows contain invalid or duplicate values' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(918273646);

  if jsonb_array_length(p_rows) = 0 then
    raise exception 'refusing to replace the snapshot with an empty list' using errcode = '22023';
  end if;

  if exists (select 1 from public.anikoto_sync_control where control_key = 'summary' and updated_at >= p_finished_at) then
    return;
  end if;

  insert into public.anikoto_summary_snapshot(mal_id, sub_count, dub_count, changed_at)
  select r.mal_id, r.sub_count, r.dub_count, p_finished_at
    from pg_catalog.jsonb_to_recordset(p_rows) as r(mal_id bigint, sub_count integer, dub_count integer)
  on conflict (mal_id) do update set
    sub_count = excluded.sub_count,
    dub_count = excluded.dub_count,
    changed_at = case
      when (public.anikoto_summary_snapshot.sub_count, public.anikoto_summary_snapshot.dub_count)
        is distinct from (excluded.sub_count, excluded.dub_count)
      then excluded.changed_at
      else public.anikoto_summary_snapshot.changed_at
    end;

  delete from public.anikoto_summary_snapshot s
   where not exists (
     select 1 from pg_catalog.jsonb_to_recordset(p_rows) as r(mal_id bigint, sub_count integer, dub_count integer)
      where r.mal_id = s.mal_id
   );

  insert into public.anikoto_sync_control(control_key, updated_at) values ('summary', p_finished_at)
  on conflict (control_key) do update set updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.replace_anikoto_summary(jsonb, bigint) from public, anon, authenticated;
grant execute on function public.replace_anikoto_summary(jsonb, bigint) to service_role;
