-- Preserve legacy profile display names as canonical login usernames where safe.
with candidates as (
  select
    u.id as user_id,
    lower(btrim(u.raw_user_meta_data -> 'afterlight_profile' ->> 'displayName') collate "C") as username
  from auth.users u
  where not exists (
    select 1 from public.account_usernames existing where existing.user_id = u.id
  )
    and jsonb_typeof(u.raw_user_meta_data -> 'afterlight_profile' -> 'displayName') = 'string'
    and btrim(u.raw_user_meta_data -> 'afterlight_profile' ->> 'displayName') collate "C"
      ~ '^[A-Za-z0-9_]{3,30}$'
), unambiguous as (
  select user_id, username
  from candidates
  where username not in (select username from public.account_usernames)
    and username in (
      select username from candidates group by username having count(*) = 1
    )
)
insert into public.account_usernames (user_id, username)
select user_id, username from unambiguous
on conflict do nothing;
