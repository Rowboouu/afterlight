-- Canonical public usernames used for login-name resolution.
create table if not exists public.account_usernames (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  constraint account_usernames_canonical_username
    check (username collate "C" ~ '^[a-z0-9_]{3,30}$')
);

alter table public.account_usernames enable row level security;

drop policy if exists account_usernames_own_select on public.account_usernames;
create policy account_usernames_own_select on public.account_usernames
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists account_usernames_own_insert on public.account_usernames;
create policy account_usernames_own_insert on public.account_usernames
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists account_usernames_own_update on public.account_usernames;
create policy account_usernames_own_update on public.account_usernames
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.account_usernames from public, anon;
grant select, insert, update on public.account_usernames to authenticated;

-- Only trusted server code may resolve a canonical username to an auth email.
create or replace function public.resolve_login_email(p_username text)
returns text
language sql
security definer
set search_path = ''
as $$
  select u.email
    from public.account_usernames m
    join auth.users u on u.id = m.user_id
   where m.username = p_username
     and p_username collate "C" ~ '^[a-z0-9_]{3,30}$'
   limit 1;
$$;
revoke all on function public.resolve_login_email(text) from public, anon, authenticated;
grant execute on function public.resolve_login_email(text) to service_role;
