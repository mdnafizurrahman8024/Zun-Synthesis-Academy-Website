-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Fix pgcrypto Enrollment Error,
--  Link Programs to Homepage Categories, & Add Dynamic LIVE News Table
--  File: supabase/fix_categories_and_live_news.sql
--
--  Safe & idempotent. Preserves all existing data.
-- ============================================================================

-- 1) Ensure pgcrypto exists (never hurts) and eliminate search_path failures
create extension if not exists pgcrypto;

-- Fix profiles.unsubscribe_token default to use native gen_random_uuid()
alter table public.profiles
  alter column unsubscribe_token
  set default (replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));

-- Fix enroll_free_program() to avoid unqualified gen_random_bytes() error
create or replace function public.enroll_free_program(
  p_program_id text,
  p_student_name text,
  p_student_phone text default ''::text
)
returns public.payments
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_email   text;
  v_name    text;
  v_phone   text;
  v_prog    public.programs;
  v_ref     text;
  v_row     public.payments;
begin
  if v_user_id is null then
    raise exception 'Authentication required to enroll.';
  end if;

  select u.email into v_email from auth.users u where u.id = v_user_id;
  if coalesce(trim(v_email), '') = '' then
    raise exception 'Authenticated user email could not be determined.';
  end if;

  select * into v_prog from public.programs p
   where p.is_active = true
     and (p.slug = trim(p_program_id) or p.id::text = trim(p_program_id))
   limit 1;
  if not found then
    raise exception 'Program not found or is no longer active.';
  end if;
  if v_prog.tier <> 'free' then
    raise exception 'This program requires paid checkout or a scholarship waiver application.';
  end if;

  select * into v_row from public.payments pay
   where pay.user_id = v_user_id
     and (pay.program_id = v_prog.slug or pay.program_id = v_prog.id::text)
     and pay.status in ('pending', 'approved')
   order by pay.created_at desc
   limit 1;
  if found then
    return v_row;
  end if;

  v_name := coalesce(
    nullif(trim(p_student_name), ''),
    (select nullif(trim(full_name), '') from public.profiles where id = v_user_id),
    split_part(v_email, '@', 1)
  );
  v_phone := coalesce(
    nullif(trim(p_student_phone), ''),
    (select nullif(trim(phone), '') from public.profiles where id = v_user_id),
    ''
  );
  v_ref := upper(regexp_replace(coalesce(nullif(v_prog.program_code, ''), 'ZSA'), '[^A-Za-z0-9]', '', 'g'))
           || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.payments (
    user_id, student_name, student_email, student_phone,
    program_id, program_title, program_tier, program_fee_bdt,
    payment_method, amount_bdt, charge_acknowledged,
    reference_code, status, reviewed_at
  )
  values (
    v_user_id, v_name, v_email, nullif(v_phone, ''),
    v_prog.slug, v_prog.title, 'free', 0,
    'free', 0, true,
    v_ref, 'approved', now()
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- 2) Ensure public.programs.category exists & assign existing test program PYP cleanly
alter table public.programs
  add column if not exists category text not null default 'Free Seminars & Workshops';

update public.programs
   set category = 'Programming & Tech'
 where slug = 'python-programming-practice'
   and category in ('paid_course', 'course', 'free_seminar', '');

-- 3) Create public.announcements table for the dynamic top LIVE ticker
create table if not exists public.announcements (
  id            uuid        primary key default gen_random_uuid(),
  badge         text        not null default 'LIVE',
  title         text        not null,
  link_url      text        default '',
  date_label    text        not null default '',
  is_active     boolean     not null default true,
  display_order integer     not null default 0,
  created_at    timestamptz not null default now()
);

create index if not exists idx_announcements_active_order
  on public.announcements (is_active, display_order asc, created_at desc);

alter table public.announcements enable row level security;
revoke all on public.announcements from anon, authenticated;
grant select on public.announcements to anon, authenticated;
grant insert, update, delete on public.announcements to authenticated;

drop policy if exists "Public can read active announcements" on public.announcements;
create policy "Public can read active announcements"
  on public.announcements for select to anon, authenticated
  using (is_active = true);

drop policy if exists "Admins manage announcements" on public.announcements;
create policy "Admins manage announcements"
  on public.announcements for all to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());

-- Seed initial announcements only if the table is empty
insert into public.announcements (badge, title, link_url, date_label, is_active, display_order)
select v.badge, v.title, v.link_url, v.date_label, true, v.ord
from (
  values
    ('LIVE', 'Certificate verification is live — verify IDs like ZSA-2026-NGS001 instantly', '/verify.html', 'Dec 2026', 1),
    ('NEW', 'Explore our AI-Powered Research & Vibe Coding track', '#services', 'Dec 2026', 2),
    ('UPDATE', 'Live aggregate program statistics are now available', '/statistics', 'Dec 2026', 3)
) as v(badge, title, link_url, date_label, ord)
where not exists (select 1 from public.announcements);

-- 4) Ensure get_academy_stats() counts only real published courses/seminars
--    (excluding the legacy category track placeholder slugs).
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
  with prog as (
    select count(*)::bigint as cnt
    from public.programs
    where is_active = true
      and slug not in (
        'biological-sciences', 'bioinformatics-data', 'programming-tech',
        'ai-research-vibe-coding', 'ielts-preparation', 'scholarship-guidance',
        'training-workshops', 'free-seminar', 'custom-training'
      )
  ),
  certs as (
    select
      count(*) filter (where coalesce(status, 'valid') = 'valid')::bigint as valid_cnt,
      count(*) filter (where coalesce(is_scholarship_waiver, false))::bigint as legacy_waiver_cnt
    from public.certificates
  ),
  pays as (
    select
      count(*) filter (where status = 'approved')::bigint as approved_cnt,
      count(*) filter (where payment_method = 'waiver' and status = 'approved')::bigint as waiver_cnt
    from public.payments
  ),
  legacy_unmatched_enroll as (
    select count(*)::bigint as cnt from public.certificates c
    where coalesce(c.status, 'valid') = 'valid'
      and not exists (
        select 1 from public.payments p
        where p.status = 'approved'
          and lower(coalesce(p.student_email, '')) = lower(coalesce(c.student_email, ''))
          and lower(trim(p.program_title)) = lower(trim(c.course_title))
      )
  )
  select
    (select cnt from prog),
    (select approved_cnt from pays) + (select cnt from legacy_unmatched_enroll),
    (select valid_cnt from certs),
    (select waiver_cnt from pays) + (select legacy_waiver_cnt from certs);
$$;

-- 5) Per-program aggregate breakdown for /statistics (zero personal data)
create or replace function public.get_academy_program_breakdown()
returns table (
  program              text,
  enrollments          bigint,
  certificates_issued  bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.title as program,
    coalesce((
      select count(*)::bigint
      from public.payments pay
      where pay.status = 'approved'
        and (pay.program_id = p.slug or pay.program_id = p.id::text)
    ), 0) as enrollments,
    coalesce((
      select count(*)::bigint
      from public.certificates c
      where coalesce(c.status, 'valid') = 'valid'
        and lower(trim(c.course_title)) = lower(trim(p.title))
    ), 0) as certificates_issued
  from public.programs p
  where p.is_active = true
    and p.slug not in (
      'biological-sciences', 'bioinformatics-data', 'programming-tech',
      'ai-research-vibe-coding', 'ielts-preparation', 'scholarship-guidance',
      'training-workshops', 'free-seminar', 'custom-training'
    )
  order by p.created_at desc;
$$;

revoke all on function public.get_academy_program_breakdown() from public;
grant execute on function public.get_academy_program_breakdown() to anon, authenticated;
