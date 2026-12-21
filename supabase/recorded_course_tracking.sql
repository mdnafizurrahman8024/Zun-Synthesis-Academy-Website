-- ============================================================================
--  Zun Synthesis Academy (ZSA) — YouTube Unlisted Recorded Course LMS Schema
--  File: supabase/recorded_course_tracking.sql
--
--  Safe & idempotent migration. Uses strict RLS and (select auth.uid()).
-- ============================================================================

-- 1) Extend public.programs with course mode, access duration, and auto-cert toggle
alter table public.programs
  add column if not exists course_mode             text not null default 'live',
  add column if not exists access_duration_days    integer,
  add column if not exists auto_unlock_certificate boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'programs_course_mode_check'
  ) then
    alter table public.programs
      add constraint programs_course_mode_check
      check (course_mode in ('live', 'recorded', 'hybrid'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'programs_access_duration_positive'
  ) then
    alter table public.programs
      add constraint programs_access_duration_positive
      check (access_duration_days is null or access_duration_days > 0);
  end if;
end $$;

-- Optional override expiry on individual enrollments/payments
alter table public.payments
  add column if not exists access_expires_at timestamptz;

-- 2) Shared updated_at helper
create or replace function public.zsa_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 3) public.course_modules (YouTube Unlisted lessons per program)
create table if not exists public.course_modules (
  id               uuid        primary key default gen_random_uuid(),
  program_id       uuid        not null references public.programs(id) on delete cascade,
  title            text        not null,
  description      text        not null default '',
  video_url        text        not null default '',
  youtube_video_id text        not null default '',
  resource_url     text,
  duration_minutes numeric(8,2) not null default 0 check (duration_minutes >= 0),
  duration_seconds integer     not null default 0 check (duration_seconds >= 0),
  module_order     integer     not null default 0,
  is_preview       boolean     not null default false,
  unlock_at        timestamptz,
  is_active        boolean     not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists idx_course_modules_program_order
  on public.course_modules (program_id, module_order asc, created_at asc);

drop trigger if exists trg_course_modules_updated_at on public.course_modules;
create trigger trg_course_modules_updated_at
  before update on public.course_modules
  for each row execute function public.zsa_set_updated_at();

alter table public.course_modules enable row level security;
revoke all on public.course_modules from anon, authenticated;
grant select on public.course_modules to anon, authenticated;
grant insert, update, delete on public.course_modules to authenticated;

drop policy if exists "Admins manage course modules" on public.course_modules;
create policy "Admins manage course modules"
  on public.course_modules for all to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());

drop policy if exists "Anyone can view preview modules" on public.course_modules;
create policy "Anyone can view preview modules"
  on public.course_modules for select to anon, authenticated
  using (
    is_active = true
    and is_preview = true
    and exists (
      select 1 from public.programs p
      where p.id = course_modules.program_id
        and p.is_active = true
    )
  );

drop policy if exists "Enrolled learners can view program modules" on public.course_modules;
create policy "Enrolled learners can view program modules"
  on public.course_modules for select to authenticated
  using (
    is_active = true
    and exists (
      select 1
      from public.programs pr
      join public.payments pay
        on (pay.program_id = pr.slug or pay.program_id = pr.id::text)
      where pr.id = course_modules.program_id
        and pay.user_id = (select auth.uid())
        and pay.status = 'approved'
    )
  );

-- Safe syllabus summary RPC (hides video URLs/IDs for non-preview lessons)
create or replace function public.get_program_modules_preview(p_program_id uuid)
returns table (
  id               uuid,
  title            text,
  duration_minutes numeric,
  module_order     integer,
  is_preview       boolean,
  unlock_at        timestamptz,
  has_resource     boolean,
  youtube_video_id text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    m.id,
    m.title,
    m.duration_minutes,
    m.module_order,
    m.is_preview,
    m.unlock_at,
    (m.resource_url is not null and btrim(m.resource_url) <> '') as has_resource,
    case when m.is_preview then m.youtube_video_id else '' end as youtube_video_id
  from public.course_modules m
  join public.programs p on p.id = m.program_id
  where m.program_id = p_program_id
    and m.is_active = true
    and p.is_active = true
  order by m.module_order asc, m.created_at asc;
$$;

revoke all on function public.get_program_modules_preview(uuid) from public;
grant execute on function public.get_program_modules_preview(uuid) to anon, authenticated;

-- 4) public.course_progress (per-user, per-module watch tracking & resume)
create table if not exists public.course_progress (
  id                     uuid        primary key default gen_random_uuid(),
  user_id                uuid        not null references auth.users(id) on delete cascade,
  program_id             uuid        not null references public.programs(id) on delete cascade,
  module_id              uuid        not null references public.course_modules(id) on delete cascade,
  watched_seconds        integer     not null default 0 check (watched_seconds >= 0),
  last_position_seconds  integer     not null default 0 check (last_position_seconds >= 0),
  video_duration_seconds integer     not null default 0 check (video_duration_seconds >= 0),
  watched_ranges         jsonb       not null default '[]'::jsonb,
  unique_watched_percent numeric(5,2) not null default 0 check (unique_watched_percent >= 0 and unique_watched_percent <= 100),
  is_completed           boolean     not null default false,
  completed_at           timestamptz,
  last_watched_at        timestamptz not null default now(),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint course_progress_user_module_unique unique (user_id, module_id)
);

create index if not exists idx_course_progress_user_program
  on public.course_progress (user_id, program_id);
create index if not exists idx_course_progress_program
  on public.course_progress (program_id);
create index if not exists idx_course_progress_module
  on public.course_progress (module_id);

-- Guarantee completion status is NEVER lost during unlimited rewatch
create or replace function public.zsa_protect_course_completion()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  new.last_watched_at = now();

  if tg_op = 'UPDATE' and old.is_completed = true then
    new.is_completed = true;
    new.completed_at = coalesce(old.completed_at, now());
    if new.unique_watched_percent < old.unique_watched_percent then
      new.unique_watched_percent = old.unique_watched_percent;
    end if;
    if new.watched_seconds < old.watched_seconds then
      new.watched_seconds = old.watched_seconds;
    end if;
  elsif new.is_completed = true and new.completed_at is null then
    new.completed_at = now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_course_progress_protect on public.course_progress;
create trigger trg_course_progress_protect
  before insert or update on public.course_progress
  for each row execute function public.zsa_protect_course_completion();

alter table public.course_progress enable row level security;
revoke all on public.course_progress from anon, authenticated;
grant select, insert, update on public.course_progress to authenticated;
grant delete on public.course_progress to authenticated;

drop policy if exists "Learners read own progress" on public.course_progress;
create policy "Learners read own progress"
  on public.course_progress for select to authenticated
  using ((select auth.uid()) = user_id or public.is_zsa_admin());

drop policy if exists "Learners insert own progress" on public.course_progress;
create policy "Learners insert own progress"
  on public.course_progress for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.course_modules m
      where m.id = course_progress.module_id
        and m.program_id = course_progress.program_id
    )
  );

drop policy if exists "Learners update own progress" on public.course_progress;
create policy "Learners update own progress"
  on public.course_progress for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Admins delete course progress" on public.course_progress;
create policy "Admins delete course progress"
  on public.course_progress for delete to authenticated
  using (public.is_zsa_admin());

-- 5) Safe self-claim certificate RPC once learner hits 100% completion
create or replace function public.claim_course_certificate(p_program_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_prog        public.programs%rowtype;
  v_pay         public.payments%rowtype;
  v_profile     public.profiles%rowtype;
  v_total       integer := 0;
  v_done        integer := 0;
  v_existing    public.certificates%rowtype;
  v_code        text;
  v_sigs        jsonb := '[]'::jsonb;
  v_email       text;
  v_name        text;
  v_phone       text;
  v_cert_type   text;
  v_created     public.certificates%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required to claim certificate.';
  end if;

  select * into v_prog from public.programs where id = p_program_id;
  if not found then
    raise exception 'Program not found.';
  end if;

  if not coalesce(v_prog.auto_unlock_certificate, true) then
    raise exception 'Automatic certificate claiming is disabled for this program. Please contact ZSA.';
  end if;

  select * into v_pay
  from public.payments
  where user_id = v_uid
    and status = 'approved'
    and (program_id = v_prog.slug or program_id = v_prog.id::text)
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'No approved enrollment found for this program.';
  end if;

  select count(*) into v_total
  from public.course_modules
  where program_id = v_prog.id and is_active = true;

  if v_total = 0 then
    raise exception 'This program has no lessons yet.';
  end if;

  select count(*) into v_done
  from public.course_progress cp
  join public.course_modules cm on cm.id = cp.module_id
  where cp.user_id = v_uid
    and cp.program_id = v_prog.id
    and cm.is_active = true
    and cp.is_completed = true;

  if v_done < v_total then
    raise exception 'Complete all lessons (%) to unlock your certificate (%/% completed).', v_total, v_done, v_total;
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  v_email := lower(btrim(coalesce(nullif(v_profile.email, ''), v_pay.student_email, '')));
  v_name  := btrim(coalesce(nullif(v_profile.full_name, ''), nullif(v_pay.student_name, ''), split_part(v_email, '@', 1)));
  v_phone := nullif(btrim(coalesce(v_profile.phone, v_pay.student_phone, '')), '');

  -- Return existing certificate if already issued for this learner + program
  select * into v_existing
  from public.certificates
  where lower(btrim(course_title)) = lower(btrim(v_prog.title))
    and (user_id = v_uid or (v_email <> '' and lower(btrim(coalesce(student_email, ''))) = v_email))
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'already_issued', true,
      'verify_code', v_existing.verify_code,
      'course_title', v_existing.course_title,
      'issue_date', v_existing.issue_date
    );
  end if;

  -- Load up to 3 default signatories from public.signatories
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'name', s.full_name,
      'role', s.designation,
      'title', s.designation,
      'affiliation', s.affiliation,
      'signature_svg_or_url', nullif(btrim(s.signature_url), ''),
      'signature_text', nullif(btrim(s.signature_text), '')
    ) order by s.display_order asc, s.created_at asc
  ), '[]'::jsonb)
  into v_sigs
  from (
    select * from public.signatories
    where is_default = true
    order by display_order asc, created_at asc
    limit 3
  ) s;

  v_code := 'ZSA-' || extract(year from now())::int || '-' ||
            upper(regexp_replace(coalesce(nullif(v_prog.program_code, ''), 'CRS'), '[^A-Za-z0-9]', '', 'g')) ||
            upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 5));

  v_cert_type := case when v_prog.tier = 'paid' then 'completion' else 'participation' end;

  insert into public.certificates (
    verify_code,
    user_id,
    student_name,
    student_email,
    student_phone,
    course_title,
    course_description,
    issue_date,
    program_tier,
    certificate_type,
    is_scholarship_waiver,
    show_seal,
    collaboration_logos,
    signatories,
    status
  ) values (
    v_code,
    v_uid,
    v_name,
    nullif(v_email, ''),
    v_phone,
    v_prog.title,
    coalesce(nullif(btrim(v_prog.short_summary), ''), left(coalesce(v_prog.description, ''), 240)),
    current_date,
    v_prog.tier,
    v_cert_type,
    (v_pay.payment_method = 'waiver'),
    (v_prog.tier = 'paid'),
    '[]'::jsonb,
    v_sigs,
    'valid'
  ) returning * into v_created;

  return jsonb_build_object(
    'already_issued', false,
    'verify_code', v_created.verify_code,
    'course_title', v_created.course_title,
    'issue_date', v_created.issue_date
  );
end;
$$;

revoke all on function public.claim_course_certificate(uuid) from public;
grant execute on function public.claim_course_certificate(uuid) to authenticated;
