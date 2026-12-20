-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Unified Certificate Lifecycle Migration
--  File: supabase/certificates_sync_upgrade.sql
--
--  Safe & idempotent: NO table drops, NO data loss.
--  Adds tier/seal/collab/email tracking columns, indexes, strict admin RLS,
--  privacy-safe public verification RPC (masked email/phone), and aggregate
--  statistics RPC.
--
--  Prerequisite: run supabase/profiles_schema.sql first (or this script will
--  gracefully skip creating the profiles-dependent helper until it exists).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Ensure columns exist on public.certificates
-- ----------------------------------------------------------------------------
alter table public.certificates
  add column if not exists student_email         text,
  add column if not exists student_phone         text,
  add column if not exists course_description    text not null default '',
  add column if not exists program_tier          text not null default 'free',
  add column if not exists certificate_type      text not null default 'participation',
  add column if not exists is_scholarship_waiver boolean not null default false,
  add column if not exists show_seal             boolean not null default true,
  add column if not exists collaboration_logos   jsonb not null default '[]'::jsonb,
  add column if not exists signatories           jsonb not null default '[]'::jsonb,
  add column if not exists email_sent            boolean not null default false,
  add column if not exists email_sent_at         timestamptz,
  add column if not exists email_error           text,
  add column if not exists status                text not null default 'valid',
  add column if not exists created_at            timestamptz not null default now();

-- Ensure safe CHECK constraints without failing if already present
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'certificates_program_tier_check'
      and conrelid = 'public.certificates'::regclass
  ) then
    alter table public.certificates
      add constraint certificates_program_tier_check
      check (program_tier in ('free', 'paid'));
  end if;

  if exists (
    select 1 from pg_constraint
    where conname = 'certificates_type_check'
      and conrelid = 'public.certificates'::regclass
  ) then
    alter table public.certificates drop constraint certificates_type_check;
  end if;

  alter table public.certificates
    add constraint certificates_type_check
    check (certificate_type in (
      'participation', 'completion', 'excellence', 'appreciation',
      'course', 'workshop', 'seminar', 'internship', 'award'
    ));
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Indexes for fast lookup & stats
-- ----------------------------------------------------------------------------
create index if not exists idx_certificates_lower_email
  on public.certificates (lower(student_email));
create index if not exists idx_certificates_phone
  on public.certificates (student_phone);
create index if not exists idx_certificates_program_tier
  on public.certificates (program_tier);
create index if not exists idx_certificates_status
  on public.certificates (status);

-- ----------------------------------------------------------------------------
-- 3. Privacy masking helpers (for public RPC output)
-- ----------------------------------------------------------------------------
create or replace function public._zsa_mask_email(addr text)
returns text
language plpgsql
immutable
as $$
declare
  cleaned text := trim(coalesce(addr, ''));
  at_pos  int;
  local_p text;
  domain  text;
begin
  if cleaned = '' then return ''; end if;
  at_pos := position('@' in cleaned);
  if at_pos <= 1 then return '***'; end if;
  local_p := left(cleaned, at_pos - 1);
  domain  := substring(cleaned from at_pos);
  return left(local_p, 1) || '***' || domain;
end;
$$;

create or replace function public._zsa_mask_phone(phone text)
returns text
language plpgsql
immutable
as $$
declare
  digits text := regexp_replace(coalesce(phone, ''), '\D', '', 'g');
begin
  if length(digits) < 4 then return ''; end if;
  return '****' || right(digits, 4);
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Privacy-safe public multi-field verification RPC
-- ----------------------------------------------------------------------------
create or replace function public.verify_certificates_public(search_query text)
returns table (
  verify_code         text,
  student_name        text,
  masked_email        text,
  masked_phone        text,
  course_title        text,
  course_description  text,
  issue_date          date,
  program_tier        text,
  certificate_type    text,
  show_seal           boolean,
  collaboration_logos jsonb,
  signatories         jsonb,
  status              text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  q        text := trim(coalesce(search_query, ''));
  q_digits text := regexp_replace(q, '\D', '', 'g');
  q_esc    text;
begin
  if q = '' then
    return;
  end if;

  q_esc := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');

  -- Email search (exact case-insensitive)
  if position('@' in q) > 0 then
    return query
    select
      c.verify_code, c.student_name,
      public._zsa_mask_email(c.student_email),
      public._zsa_mask_phone(c.student_phone),
      c.course_title, coalesce(c.course_description, ''),
      c.issue_date, coalesce(c.program_tier, 'free'),
      coalesce(c.certificate_type, 'participation'),
      coalesce(c.show_seal, true),
      coalesce(c.collaboration_logos, '[]'::jsonb),
      coalesce(c.signatories, '[]'::jsonb),
      coalesce(c.status, 'valid')
    from public.certificates c
    where coalesce(c.status, 'valid') = 'valid'
      and lower(coalesce(c.student_email, '')) = lower(q)
    order by c.issue_date desc
    limit 20;
    return;
  end if;

  -- Phone search (digits normalized, min 6 digits)
  if q !~ '[a-zA-Z]' and length(q_digits) >= 6 then
    return query
    select
      c.verify_code, c.student_name,
      public._zsa_mask_email(c.student_email),
      public._zsa_mask_phone(c.student_phone),
      c.course_title, coalesce(c.course_description, ''),
      c.issue_date, coalesce(c.program_tier, 'free'),
      coalesce(c.certificate_type, 'participation'),
      coalesce(c.show_seal, true),
      coalesce(c.collaboration_logos, '[]'::jsonb),
      coalesce(c.signatories, '[]'::jsonb),
      coalesce(c.status, 'valid')
    from public.certificates c
    where coalesce(c.status, 'valid') = 'valid'
      and c.student_phone is not null
      and (
        regexp_replace(c.student_phone, '\D', '', 'g') like '%' || q_digits || '%'
        or q_digits like '%' || regexp_replace(c.student_phone, '\D', '', 'g') || '%'
      )
    order by c.issue_date desc
    limit 20;
    return;
  end if;

  -- Exact Certificate ID match first
  if exists (
    select 1 from public.certificates c
    where coalesce(c.status, 'valid') = 'valid'
      and lower(c.verify_code) = lower(q)
  ) then
    return query
    select
      c.verify_code, c.student_name,
      public._zsa_mask_email(c.student_email),
      public._zsa_mask_phone(c.student_phone),
      c.course_title, coalesce(c.course_description, ''),
      c.issue_date, coalesce(c.program_tier, 'free'),
      coalesce(c.certificate_type, 'participation'),
      coalesce(c.show_seal, true),
      coalesce(c.collaboration_logos, '[]'::jsonb),
      coalesce(c.signatories, '[]'::jsonb),
      coalesce(c.status, 'valid')
    from public.certificates c
    where coalesce(c.status, 'valid') = 'valid'
      and lower(c.verify_code) = lower(q)
    limit 1;
    return;
  end if;

  -- Partial case-insensitive full name match
  return query
  select
    c.verify_code, c.student_name,
    public._zsa_mask_email(c.student_email),
    public._zsa_mask_phone(c.student_phone),
    c.course_title, coalesce(c.course_description, ''),
    c.issue_date, coalesce(c.program_tier, 'free'),
    coalesce(c.certificate_type, 'participation'),
    coalesce(c.show_seal, true),
    coalesce(c.collaboration_logos, '[]'::jsonb),
    coalesce(c.signatories, '[]'::jsonb),
    coalesce(c.status, 'valid')
  from public.certificates c
  where coalesce(c.status, 'valid') = 'valid'
    and c.student_name ilike '%' || q_esc || '%' escape '\'
  order by c.issue_date desc
  limit 20;
end;
$$;

revoke all on function public.verify_certificates_public(text) from public;
grant execute on function public.verify_certificates_public(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Aggregate-only statistics RPC (zero personal data)
-- ----------------------------------------------------------------------------
create or replace function public.get_academy_stats()
returns table (
  total_programs       bigint,
  total_enrollments    bigint,
  certificates_issued  bigint,
  waiver_recipients    bigint
)
language sql
security definer
set search_path = public
as $$
  select
    count(distinct c.course_title)::bigint                             as total_programs,
    count(*)::bigint                                                   as total_enrollments,
    count(*) filter (where coalesce(c.status, 'valid') = 'valid')::bigint as certificates_issued,
    count(*) filter (where coalesce(c.is_scholarship_waiver, false))::bigint as waiver_recipients
  from public.certificates c;
$$;

revoke all on function public.get_academy_stats() from public;
grant execute on function public.get_academy_stats() to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Strict RLS policies for admin writes
-- ----------------------------------------------------------------------------
alter table public.certificates enable row level security;

drop policy if exists "Public can verify valid certificates" on public.certificates;
create policy "Public can verify valid certificates"
  on public.certificates
  for select
  to anon, authenticated
  using (coalesce(status, 'valid') = 'valid');

-- Only create admin write policies referencing public.profiles if the table exists.
do $$
begin
  if to_regclass('public.profiles') is not null then
    execute $pol$
      drop policy if exists "Admins can insert certificates" on public.certificates;
      create policy "Admins can insert certificates"
        on public.certificates
        for insert
        to authenticated
        with check (
          exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.role in ('admin', 'super_admin')
          )
        );

      drop policy if exists "Admins can update certificates" on public.certificates;
      create policy "Admins can update certificates"
        on public.certificates
        for update
        to authenticated
        using (
          exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.role in ('admin', 'super_admin')
          )
        )
        with check (
          exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.role in ('admin', 'super_admin')
          )
        );

      drop policy if exists "Admins can delete certificates" on public.certificates;
      create policy "Admins can delete certificates"
        on public.certificates
        for delete
        to authenticated
        using (
          exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.role in ('admin', 'super_admin')
          )
        );
    $pol$;

    grant select, insert, update, delete on public.certificates to authenticated;
  end if;
end;
$$;
