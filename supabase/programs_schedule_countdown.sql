-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Program Schedule & Live Countdown Deadlines
--  File: supabase/programs_schedule_countdown.sql
--
--  Adds optional schedule and deadline columns to public.programs.
--  Safe & idempotent: NO table drops, NO data loss, existing RLS preserved.
-- ============================================================================

alter table public.programs
  add column if not exists start_date          date,
  add column if not exists end_date            date,
  add column if not exists class_days          text,
  add column if not exists class_time          text,
  add column if not exists enrollment_deadline timestamptz,
  add column if not exists waiver_deadline     timestamptz,
  add column if not exists offer_deadline      timestamptz,
  add column if not exists offer_label         text,
  add column if not exists schedule_notes      text;

-- Ensure end_date is not earlier than start_date when both are set.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'programs_date_range_check'
  ) then
    alter table public.programs
      add constraint programs_date_range_check
      check (start_date is null or end_date is null or end_date >= start_date);
  end if;
end $$;
