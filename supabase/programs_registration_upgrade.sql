-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Program Cover, Dual Registration,
--  Attendees Merge & Reusable Signatories/Instructors Schema
--  File: supabase/programs_registration_upgrade.sql
--
--  Safe & idempotent. Zero PII exposed publicly.
-- ============================================================================

-- 1) Extend public.programs with cover image, category, summary, Google Form & presets
alter table public.programs
  add column if not exists cover_image_url   text,
  add column if not exists category          text not null default 'course',
  add column if not exists short_summary     text,
  add column if not exists external_form_url text,
  add column if not exists instructor_ids    jsonb not null default '[]'::jsonb,
  add column if not exists collaborator_ids  jsonb not null default '[]'::jsonb;

-- 2) Extend public.partners with optional role/label (e.g. 'In Collaboration With')
alter table public.partners
  add column if not exists label text not null default 'In Collaboration With';

-- 3) Reusable Signatories & Instructors presets (public display info only)
create table if not exists public.signatories (
  id             uuid        primary key default gen_random_uuid(),
  full_name      text        not null,
  designation    text        not null default '',
  affiliation    text        not null default '',
  signature_url  text        not null default '',
  signature_text text        not null default '',
  photo_url      text        not null default '',
  is_instructor  boolean     not null default false,
  is_default     boolean     not null default false,
  display_order  int         not null default 0,
  created_at     timestamptz not null default now()
);

create index if not exists idx_signatories_order on public.signatories (display_order asc, created_at asc);

alter table public.signatories enable row level security;
revoke all on public.signatories from anon, authenticated;
grant select on public.signatories to anon, authenticated;
grant insert, update, delete on public.signatories to authenticated;

drop policy if exists "Public can read signatories" on public.signatories;
create policy "Public can read signatories"
  on public.signatories for select to anon, authenticated
  using (true);

drop policy if exists "Admins manage signatories" on public.signatories;
create policy "Admins manage signatories"
  on public.signatories for all to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());

-- 4) Program Attendees table (imported Google Form CSVs — ADMIN ONLY, no public read!)
create table if not exists public.program_attendees (
  id            uuid        primary key default gen_random_uuid(),
  program_id    text        not null,
  program_title text        not null,
  student_name  text        not null,
  student_email text        not null,
  student_phone text        not null default '',
  institution   text        not null default '',
  source        text        not null default 'google_form',
  status        text        not null default 'registered',
  registered_at timestamptz not null default now()
);

create unique index if not exists idx_program_attendees_unique
  on public.program_attendees (program_id, lower(trim(student_email)));

alter table public.program_attendees enable row level security;
revoke all on public.program_attendees from anon, authenticated;
grant select, insert, update, delete on public.program_attendees to authenticated;

drop policy if exists "Admins manage program attendees" on public.program_attendees;
create policy "Admins manage program attendees"
  on public.program_attendees for all to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());
