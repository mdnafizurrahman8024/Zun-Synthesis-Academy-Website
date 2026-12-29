-- ============================================================================
--  Zun Synthesis Academy (ZSA) — the record of a program after it is over
--  File: supabase/programs_record_upgrade.sql
--
--  How many registered, attended and got a certificate, and a short note. Written in Admin > Programs & Launch.
--  Empty means "not known" and is never shown as 0. Safe to run again. Nothing is deleted.
-- ============================================================================
alter table public.programs
  add column if not exists record_registered   integer,
  add column if not exists record_attended     integer,
  add column if not exists record_certificates integer,
  add column if not exists record_note         text not null default '';

alter table public.programs drop constraint if exists programs_record_check;
alter table public.programs add constraint programs_record_check check (
  coalesce(record_registered, 0) between 0 and 1000000 and coalesce(record_attended, 0) between 0 and 1000000
  and coalesce(record_certificates, 0) between 0 and coalesce(record_attended, 1000000)
  and char_length(record_note) <= 1000);

notify pgrst, 'reload schema';
