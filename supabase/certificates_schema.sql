-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Supabase reference schema
--  Table: public.certificates
--
--  Run this in the Supabase SQL Editor (or `supabase db execute`/psql) to
--  create the certificate verification table used by the ZSA website.
--  Safe to re-run: uses IF NOT EXISTS / CREATE OR REPLACE / ON CONFLICT.
--
--  Access model:
--    * The browser reads with the publishable (anon) key ONLY.
--    * Row Level Security is enabled; anon may SELECT only rows whose
--      status is 'valid' (verification pages never see revoked records).
--    * No INSERT/UPDATE/DELETE policy is granted to anon.
--    * Optional browser batch issuance: the bulk importer connects separately
--      with Supabase Auth. To enable it, configure app_metadata.role = 'admin'
--      or 'super_admin' on trusted Supabase users, then apply the INSERT policy
--      below. Never authorize by user_metadata (users can edit that themselves).
--    * Never expose a service_role key or database password in browser code.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- Table
-- ----------------------------------------------------------------------------
create table if not exists public.certificates (
  id                uuid        primary key default gen_random_uuid(),
  verify_code       text        not null unique,
  student_name      text        not null,
  student_email     text        not null default '',
  student_phone     text,
  course_title      text        not null,
  issue_date        date        not null default current_date,
  certificate_type  text        not null default 'course',
  signatories       jsonb       not null default '[]'::jsonb,
  status            text        not null default 'valid',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint certificates_status_check
    check (status in ('valid', 'revoked', 'expired')),
  constraint certificates_type_check
    check (certificate_type in ('course', 'workshop', 'seminar', 'internship', 'award')),
  constraint certificates_signatories_is_array
    check (jsonb_typeof(signatories) = 'array')
);

comment on table  public.certificates is 'Zun Synthesis Academy issued certificates, looked up publicly by verify_code.';
comment on column public.certificates.verify_code      is 'Human-readable verification / credential ID, e.g. ZSA-2026-NGS001.';
comment on column public.certificates.student_name     is 'Recipient full name as printed on the certificate.';
comment on column public.certificates.student_email    is 'Recipient email (kept private in UI; never exposed on the public verify page).';
comment on column public.certificates.student_phone    is 'Recipient phone number (optional; kept private in UI and indexed for lookup).';
comment on column public.certificates.course_title     is 'Program / course title shown on the certificate.';
comment on column public.certificates.issue_date       is 'Date the certificate was issued.';
comment on column public.certificates.certificate_type is 'course | workshop | seminar | internship | award.';
comment on column public.certificates.signatories      is 'JSON array of signatories: [{"name","title","signature_url","signature_text"}].';
comment on column public.certificates.status           is 'valid | revoked | expired. Only valid rows are readable by anon.';

-- Lookup index for verification pages (verify_code already has a unique index).
create index if not exists certificates_status_idx on public.certificates (status);
create index if not exists certificates_issue_date_idx on public.certificates (issue_date);
create index if not exists idx_certificates_phone on public.certificates (student_phone);

-- Keep updated_at fresh on updates.
create or replace function public.certificates_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists certificates_set_updated_at on public.certificates;
create trigger certificates_set_updated_at
  before update on public.certificates
  for each row execute function public.certificates_set_updated_at();

-- ----------------------------------------------------------------------------
-- Row Level Security
-- ----------------------------------------------------------------------------
alter table public.certificates enable row level security;

-- Public verification lookup: anon/authenticated may read valid certificates.
drop policy if exists "Public can verify valid certificates" on public.certificates;
create policy "Public can verify valid certificates"
  on public.certificates
  for select
  to anon, authenticated
  using (status = 'valid');

-- Defence in depth: give the anon role SELECT on the table (row access is
-- then filtered to status = 'valid' by the RLS policy above) and keep writes
-- impossible for anon. Supabase's default privileges do not include this
-- table, so without the GRANT below every lookup fails with 42501
-- "permission denied for table certificates".
revoke all on public.certificates from anon;
grant select on public.certificates to anon;

-- ----------------------------------------------------------------------------
-- Demo seed (verification test record)
-- ----------------------------------------------------------------------------
insert into public.certificates
  (verify_code, student_name, student_email, course_title, issue_date,
   certificate_type, signatories, status)
values
  (
    'ZSA-2026-NGS001',
    'Demo Student',
    'demo.student@zsacademy.example',
    'Next-Generation Synthesis Cohort 2026',
    date '2026-12-19',
    'course',
    jsonb_build_array(
      jsonb_build_object(
        'name', 'Md. Nafizur Rahman',
        'title', 'Founder & Lead Instructor, Zun Synthesis Academy',
        'signature_url', '',
        'signature_text', 'Md. Nafizur Rahman'
      )
    ),
    'valid'
  )
on conflict (verify_code) do nothing;

-- Optional authenticated-admin browser INSERT for the bulk CSV/XLSX importer.
-- Configure auth.users app_metadata.role = 'admin'/'super_admin' only through a
-- trusted server/Admin API (never user_metadata). Apply the following statements
-- to allow those signed-in users to insert valid metadata. anon remains SELECT-
-- only; this does not grant UPDATE/DELETE. No PDF/PNG is uploaded by the UI.
--
-- grant usage on schema public to authenticated;
-- grant insert on table public.certificates to authenticated;
-- drop policy if exists "Authenticated admins can issue certificates" on public.certificates;
-- create policy "Authenticated admins can issue certificates"
--   on public.certificates
--   for insert to authenticated
--   with check (
--     status = 'valid'
--     and (auth.jwt() -> 'app_metadata' ->> 'role') in ('admin', 'super_admin')
--   );
