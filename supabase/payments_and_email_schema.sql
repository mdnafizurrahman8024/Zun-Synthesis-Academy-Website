-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Part 1: Programs, Manual MFS Payments,
--  Scholarship Waivers, Safe Free Enrollment, Launch Email Prefs & Audit Logs
--  File: supabase/payments_and_email_schema.sql
--
--  Safe & idempotent: NO table drops, NO data loss.
--  Run once in Supabase SQL Editor or apply via Supabase MCP.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- Shared admin helper (checks public.profiles.role IN ('admin', 'super_admin'))
-- ----------------------------------------------------------------------------
create or replace function public.is_zsa_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role in ('admin', 'super_admin')
  );
$$;

revoke all on function public.is_zsa_admin() from public;
grant execute on function public.is_zsa_admin() to authenticated, anon;

-- ----------------------------------------------------------------------------
-- a) Authoritative Programs Table (public.programs)
-- ----------------------------------------------------------------------------
create table if not exists public.programs (
  id                    uuid        primary key default gen_random_uuid(),
  slug                  text        not null unique,
  program_code          text        not null default 'ZSA',
  title                 text        not null,
  description           text        not null default '',
  tier                  text        not null default 'free' check (tier in ('free', 'paid')),
  fee_bdt               numeric     not null default 0 check (fee_bdt >= 0),
  schedule_text         text        not null default '',
  highlights            text        not null default '',
  cta_url               text        not null default '',
  is_active             boolean     not null default true,
  launch_notify_enabled boolean     not null default true,
  launch_notified       boolean     not null default false,
  launch_notified_at    timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create or replace function public.zsa_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists programs_set_updated_at on public.programs;
create trigger programs_set_updated_at
  before update on public.programs
  for each row execute function public.zsa_touch_updated_at();

-- Seed ONLY the 8 active programs already present in the ZSA site code.
insert into public.programs (slug, program_code, title, description, tier, fee_bdt, is_active)
values
  ('biological-sciences', 'BIO', 'Biological Sciences', 'Workshops focusing on One Health, epidemiology, nanomedicine, and advanced veterinary sciences.', 'free', 0, true),
  ('bioinformatics-data', 'NGS', 'Bioinformatics & Data', 'Merge biology with data science. Master GeoPandas, Matplotlib, and computational biology tools.', 'free', 0, true),
  ('programming-tech', 'PY', 'Programming & Tech', 'Learn Python, SQL, and core programming concepts tailored for scientific research and data analysis.', 'free', 0, true),
  ('ai-research-vibe-coding', 'AI', 'AI-Powered Research & Vibe Coding', 'Master ethical AI integration for academic research, data analytics, prompt engineering, and Vibe Coding to build tech tools without traditional programming.', 'free', 0, true),
  ('ielts-preparation', 'IELTS', 'IELTS Preparation', 'Comprehensive guidance and practice sessions to achieve your target band score for studying abroad.', 'free', 0, true),
  ('scholarship-guidance', 'SCH', 'Scholarship Guidance', 'End-to-end support for higher education, application strategies, and finding global research opportunities.', 'free', 0, true),
  ('training-workshops', 'WRK', 'Training & Workshops', 'Join practical workshops that turn research ideas into confident, hands-on skills.', 'free', 0, true),
  ('custom-training', 'CST', 'Custom Training', 'Need specific research methodology or software training?', 'free', 0, true)
on conflict (slug) do nothing;

alter table public.programs enable row level security;
revoke all on public.programs from anon, authenticated;
grant select on public.programs to anon, authenticated;
grant insert, update, delete on public.programs to authenticated;

drop policy if exists "Public can read active programs" on public.programs;
create policy "Public can read active programs"
  on public.programs
  for select
  to anon, authenticated
  using (is_active = true or public.is_zsa_admin());

drop policy if exists "Admins can insert programs" on public.programs;
create policy "Admins can insert programs"
  on public.programs for insert to authenticated
  with check (public.is_zsa_admin());

drop policy if exists "Admins can update programs" on public.programs;
create policy "Admins can update programs"
  on public.programs for update to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());

drop policy if exists "Admins can delete programs" on public.programs;
create policy "Admins can delete programs"
  on public.programs for delete to authenticated
  using (public.is_zsa_admin());

-- ----------------------------------------------------------------------------
-- b) Single-Row Payment Settings (public.payment_settings)
-- ----------------------------------------------------------------------------
create table if not exists public.payment_settings (
  id                   int         primary key default 1 check (id = 1),
  bkash_number         text,
  bkash_label          text        not null default 'Personal — Send Money',
  nagad_number         text,
  nagad_label          text        not null default 'Personal — Send Money',
  rocket_number        text,
  rocket_label         text        not null default 'Personal — Send Money',
  bank_details         text,
  charge_notice        text        not null default 'Please add any applicable Send Money / transfer charge on top of the program fee so the full program fee is received. Payments missing the transfer charge or sent with an incomplete amount may be delayed or rejected during verification.',
  general_instructions text,
  updated_at           timestamptz not null default now()
);

drop trigger if exists payment_settings_set_updated_at on public.payment_settings;
create trigger payment_settings_set_updated_at
  before update on public.payment_settings
  for each row execute function public.zsa_touch_updated_at();

insert into public.payment_settings (id) values (1) on conflict (id) do nothing;

alter table public.payment_settings enable row level security;
revoke all on public.payment_settings from anon, authenticated;
grant select on public.payment_settings to anon, authenticated;
grant insert, update on public.payment_settings to authenticated;

drop policy if exists "Public can read payment settings" on public.payment_settings;
create policy "Public can read payment settings"
  on public.payment_settings
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Admins can manage payment settings" on public.payment_settings;
create policy "Admins can manage payment settings"
  on public.payment_settings
  for all
  to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());

-- ----------------------------------------------------------------------------
-- c) Payments, Enrollments & Scholarship Waiver Applications (public.payments)
-- ----------------------------------------------------------------------------
create table if not exists public.payments (
  id                   uuid        primary key default gen_random_uuid(),
  user_id              uuid        references auth.users (id) on delete set null,
  student_name         text        not null,
  student_email        text        not null,
  student_phone        text,
  program_id           text        not null,
  program_title        text        not null,
  program_tier         text        not null check (program_tier in ('free', 'paid')),
  program_fee_bdt      numeric     not null default 0 check (program_fee_bdt >= 0),
  payment_method       text        not null check (payment_method in ('bkash', 'nagad', 'rocket', 'bank', 'free', 'waiver')),
  sender_number        text,
  trx_id               text,
  amount_bdt           numeric     not null default 0 check (amount_bdt >= 0),
  charge_acknowledged  boolean     not null default false,
  reference_code       text,
  reference_note       text,
  waiver_type          text        check (waiver_type is null or waiver_type in ('full', 'partial')),
  institution          text,
  academic_status      text,
  waiver_reason        text,
  waiver_motivation    text,
  supporting_doc_url   text,
  waiver_declaration   boolean     not null default false,
  status               text        not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  approved_waiver_type text        check (approved_waiver_type is null or approved_waiver_type in ('full', 'partial')),
  admin_note           text,
  reviewed_at          timestamptz,
  reviewed_by          uuid,
  notification_sent    boolean     not null default false,
  notification_sent_at timestamptz,
  notification_error   text,
  created_at           timestamptz not null default now()
);

-- Prevent duplicate Transaction ID reuse per payment method.
create unique index if not exists idx_payments_unique_trx
  on public.payments (payment_method, upper(trim(trx_id)))
  where trx_id is not null and trim(trx_id) <> '';

create index if not exists idx_payments_user_id on public.payments (user_id);
create index if not exists idx_payments_lower_email on public.payments (lower(student_email));
create index if not exists idx_payments_status on public.payments (status);
create index if not exists idx_payments_method on public.payments (payment_method);
create index if not exists idx_payments_reference_code on public.payments (reference_code);
create index if not exists idx_payments_program_id on public.payments (program_id);

alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated;
grant select, insert, update on public.payments to authenticated;

drop policy if exists "Users can view own payments" on public.payments;
create policy "Users can view own payments"
  on public.payments
  for select
  to authenticated
  using (auth.uid() = user_id or public.is_zsa_admin());

-- Strict anti-spoofing: students can only insert pending rows for MFS/bank/waiver (never 'free' or pre-approved).
drop policy if exists "Users can submit own pending payments" on public.payments;
create policy "Users can submit own pending payments"
  on public.payments
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and status = 'pending'
    and payment_method in ('bkash', 'nagad', 'rocket', 'bank', 'waiver')
    and approved_waiver_type is null
    and reviewed_at is null
    and reviewed_by is null
  );

drop policy if exists "Admins can update payments" on public.payments;
create policy "Admins can update payments"
  on public.payments
  for update
  to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());

-- ----------------------------------------------------------------------------
-- d) Safe Free Enrollment RPC (public.enroll_free_program)
-- ----------------------------------------------------------------------------
create or replace function public.enroll_free_program(
  p_program_id    text,
  p_student_name  text,
  p_student_phone text default ''
)
returns public.payments
language plpgsql
security definer
set search_path = public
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

  select * into v_prog
  from public.programs p
  where p.is_active = true
    and (p.slug = trim(p_program_id) or p.id::text = trim(p_program_id))
  limit 1;

  if not found then
    raise exception 'Program not found or is no longer active.';
  end if;

  if v_prog.tier <> 'free' then
    raise exception 'This program requires paid checkout or a scholarship waiver application.';
  end if;

  -- Prevent duplicate active enrollment for same user + program.
  select * into v_row
  from public.payments pay
  where pay.user_id = v_user_id
    and (pay.program_id = v_prog.slug or pay.program_id = v_prog.id::text)
    and pay.status in ('pending', 'approved')
  order by pay.created_at desc
  limit 1;

  if found then
    return v_row;
  end if;

  v_name := coalesce(nullif(trim(p_student_name), ''), (select nullif(trim(full_name), '') from public.profiles where id = v_user_id), split_part(v_email, '@', 1));
  v_phone := coalesce(nullif(trim(p_student_phone), ''), (select nullif(trim(phone), '') from public.profiles where id = v_user_id), '');
  v_ref := upper(regexp_replace(coalesce(v_prog.program_code, 'ZSA'), '[^A-Za-z0-9]', '', 'g')) || '-' || upper(substr(encode(gen_random_bytes(3), 'hex'), 1, 6));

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

revoke all on function public.enroll_free_program(text, text, text) from public;
grant execute on function public.enroll_free_program(text, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- e) Profile Launch Email Preferences (alter public.profiles safely)
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists receive_launch_emails boolean not null default true,
  add column if not exists unsubscribe_token     text unique default encode(gen_random_bytes(24), 'hex');

update public.profiles
set unsubscribe_token = encode(gen_random_bytes(24), 'hex')
where unsubscribe_token is null;

-- Keep unsubscribe_token protected alongside role/id/email.
create or replace function public.profiles_guard_protected_fields()
returns trigger
language plpgsql
as $$
begin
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
    if new.unsubscribe_token is distinct from old.unsubscribe_token then
      raise exception 'Unsubscribe token cannot be modified directly.';
    end if;
  end if;
  return new;
end;
$$;

grant update (full_name, phone, institution, avatar_url, receive_launch_emails, updated_at) on public.profiles to authenticated;

-- ----------------------------------------------------------------------------
-- f) Unified Email Audit Log & Launch Deduplication (public.email_logs)
-- ----------------------------------------------------------------------------
create table if not exists public.email_logs (
  id              uuid        primary key default gen_random_uuid(),
  email_type      text        not null,
  recipient_email text        not null,
  recipient_name  text,
  subject         text,
  related_table   text,
  related_id      text,
  status          text        not null check (status in ('sent', 'failed', 'skipped')),
  error_message   text,
  triggered_by    uuid,
  sent_at         timestamptz not null default now()
);

-- Deduplication: never send duplicate launch emails for the same program + recipient.
create unique index if not exists idx_email_logs_launch_dedup
  on public.email_logs (related_id, lower(recipient_email))
  where email_type = 'program_launch' and status = 'sent';

create index if not exists idx_email_logs_type_sent on public.email_logs (email_type, sent_at desc);

alter table public.email_logs enable row level security;
revoke all on public.email_logs from anon, authenticated;
grant select, insert on public.email_logs to authenticated;

drop policy if exists "Admins can view email logs" on public.email_logs;
create policy "Admins can view email logs"
  on public.email_logs for select to authenticated
  using (public.is_zsa_admin());

drop policy if exists "Admins can insert email logs" on public.email_logs;
create policy "Admins can insert email logs"
  on public.email_logs for insert to authenticated
  with check (public.is_zsa_admin());

-- ----------------------------------------------------------------------------
-- g) Updated Aggregate-Only Statistics RPC (public.get_academy_stats)
-- ----------------------------------------------------------------------------
create or replace function public.get_academy_stats()
returns table (
  total_programs      bigint,
  total_enrollments   bigint,
  certificates_issued bigint,
  waiver_recipients   bigint
)
language sql
security definer
set search_path = public
as $$
  with prog as (
    select count(*)::bigint as cnt from public.programs where is_active = true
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
  -- Count legacy certificates whose email+course do not already exist as an approved payment.
  legacy_unmatched_enroll as (
    select count(*)::bigint as cnt
    from public.certificates c
    where coalesce(c.status, 'valid') = 'valid'
      and not exists (
        select 1 from public.payments p
        where p.status = 'approved'
          and lower(coalesce(p.student_email, '')) = lower(coalesce(c.student_email, ''))
          and lower(trim(p.program_title)) = lower(trim(c.course_title))
      )
  )
  select
    coalesce(nullif((select cnt from prog), 0), (select count(distinct course_title)::bigint from public.certificates)),
    (select approved_cnt from pays) + (select cnt from legacy_unmatched_enroll),
    (select valid_cnt from certs),
    (select waiver_cnt from pays) + (select legacy_waiver_cnt from certs);
$$;

revoke all on function public.get_academy_stats() from public;
grant execute on function public.get_academy_stats() to anon, authenticated;
