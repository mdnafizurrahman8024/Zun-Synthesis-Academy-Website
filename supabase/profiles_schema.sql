-- ============================================================================
--  Zun Synthesis Academy (ZSA) — User Profiles & Auth Schema
--  Table: public.profiles
--
--  Run this in the Supabase SQL Editor (or via `apply_migration`).
--  Safe to re-run: uses IF NOT EXISTS / CREATE OR REPLACE / DROP IF EXISTS.
--
--  Security model:
--    * Linked 1:1 to auth.users(id) with ON DELETE CASCADE.
--    * Auto-creates a row on signup via trigger `on_auth_user_created`.
--    * Row Level Security is enabled: authenticated users can SELECT and
--      UPDATE only their own row (`auth.uid() = id`).
--    * `anon` has no access to public.profiles.
--    * A BEFORE UPDATE trigger prevents users from changing `role`, `id`,
--      or `email` to prevent privilege escalation.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Table
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid        primary key references auth.users (id) on delete cascade,
  full_name   text        not null default '',
  email       text        unique,
  phone       text        not null default '',
  institution text        not null default '',
  role        text        not null default 'student',
  avatar_url  text        not null default '',
  updated_at  timestamptz not null default now(),

  constraint profiles_role_check
    check (role in ('student', 'instructor', 'admin', 'super_admin'))
);

comment on table  public.profiles is 'Zun Synthesis Academy learner profiles linked 1:1 to auth.users.';
comment on column public.profiles.role is 'Managed exclusively by server/admin; users cannot elevate their own role.';

-- ----------------------------------------------------------------------------
-- Triggers: updated_at + privilege escalation guard + auto-create on signup
-- ----------------------------------------------------------------------------
create or replace function public.profiles_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.profiles_set_updated_at();

create or replace function public.profiles_guard_protected_fields()
returns trigger
language plpgsql
as $$
begin
  -- Block authenticated/client sessions from changing role, id, or email.
  if current_setting('request.jwt.claim.role', true) = 'authenticated' then
    if new.role is distinct from old.role then
      raise exception 'You are not allowed to change your account role.';
    end if;
    if new.id is distinct from old.id then
      raise exception 'You are not allowed to change your account ID.';
    end if;
    if new.email is distinct from old.email then
      raise exception 'Email is managed through authentication and cannot be edited here.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_protected_fields on public.profiles;
create trigger profiles_guard_protected_fields
  before update on public.profiles
  for each row execute function public.profiles_guard_protected_fields();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  safe_name   text;
  safe_avatar text;
begin
  safe_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    ''
  );
  safe_avatar := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'avatar_url'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'picture'), ''),
    ''
  );

  insert into public.profiles (id, full_name, email, phone, institution, role, avatar_url)
  values (
    new.id,
    safe_name,
    new.email,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'phone'), ''), ''),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'institution'), ''), ''),
    'student',
    safe_avatar
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = case
          when public.profiles.full_name = '' then excluded.full_name
          else public.profiles.full_name
        end,
        avatar_url = case
          when coalesce(public.profiles.avatar_url, '') = '' then excluded.avatar_url
          else public.profiles.avatar_url
        end;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- Row Level Security
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;

revoke all on public.profiles from anon;
revoke all on public.profiles from authenticated;
grant select, update (full_name, phone, institution, avatar_url, updated_at) on public.profiles to authenticated;

drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Users can view their own profile"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);
