-- Invitation records are private to trusted server code. Only the HMAC digest
-- of the presented secret is stored; the raw secret never reaches the database.
create table if not exists public.account_invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(btrim(email))),
  secret_hash text not null unique check (secret_hash collate "C" ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_by uuid references auth.users(id) on delete set null,
  used_at timestamptz
);

create index if not exists account_invitations_expires_at
  on public.account_invitations (expires_at);
create index if not exists account_invitations_open_email
  on public.account_invitations (email) where used_at is null;

alter table public.account_invitations enable row level security;
revoke all on public.account_invitations from public, anon, authenticated;
grant select, insert, update, delete on public.account_invitations to service_role;

create or replace function public.issue_account_invitation(
  p_email text,
  p_secret_hash text,
  p_created_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
begin
  if p_email is null or v_email = '' or p_secret_hash is null
     or p_secret_hash collate "C" !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid invitation' using errcode = '22023';
  end if;

  if exists (select 1 from auth.users u where pg_catalog.lower(u.email) = v_email) then
    return null;
  end if;

  -- Expired and long-used records can be pruned without affecting live invites.
  delete from public.account_invitations
   where expires_at < pg_catalog.now() - interval '30 days'
      or (used_at is not null and used_at < pg_catalog.now() - interval '30 days');

  insert into public.account_invitations(email, secret_hash, created_by)
  values (v_email, p_secret_hash, p_created_by)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.issue_account_invitation(text, text, uuid) from public, anon, authenticated;
grant execute on function public.issue_account_invitation(text, text, uuid) to service_role;

create or replace function public.consume_account_invitation_on_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation_id uuid;
  v_username text;
begin
  -- Only the trusted server-supplied app metadata opt-in activates this gate.
  if new.raw_app_meta_data is null
     or not (new.raw_app_meta_data ? 'afterlight_invitation_id') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.raw_app_meta_data ? 'afterlight_invitation_id' then
      return new;
    end if;
  end if;

  begin
    v_invitation_id := (new.raw_app_meta_data ->> 'afterlight_invitation_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'invalid invitation' using errcode = '23514';
  end;
  v_username := new.raw_app_meta_data ->> 'afterlight_invitation_username';

  update public.account_invitations i
     set used_at = pg_catalog.clock_timestamp()
   where i.id = v_invitation_id
     and i.email = pg_catalog.lower(pg_catalog.btrim(new.email))
     and i.expires_at > pg_catalog.clock_timestamp()
     and i.used_at is null;

  if not found then
    raise exception 'invitation is invalid, expired, or already used' using errcode = '23514';
  end if;

  insert into public.account_usernames(user_id, username)
  values (new.id, v_username);

  -- The address has an account now. Close any earlier or later resends as well.
  update public.account_invitations i set used_at = pg_catalog.clock_timestamp()
   where i.email = pg_catalog.lower(pg_catalog.btrim(new.email)) and i.used_at is null;
  return new;
end;
$$;
revoke all on function public.consume_account_invitation_on_signup() from public, anon, authenticated;

drop trigger if exists consume_account_invitation_after_signup on auth.users;
create trigger consume_account_invitation_after_signup
  -- Supabase can set custom app metadata in an UPDATE after its initial INSERT,
  -- within the same account-creation transaction.
  after insert or update of raw_app_meta_data on auth.users
  for each row execute function public.consume_account_invitation_on_signup();
