-- Replaces the first seminar (Layer Farming Excellence, Part 1) with Advancing Poultry Health (8 January 2027).
-- Run once in the academy's Supabase > SQL Editor. Safe to run again.
-- Registrations, payments and certificates are never touched. If anyone had registered for the old
-- seminar it is only hidden, so their records keep their program; if nobody had, it is deleted.
begin;

do $$
declare
  old_id uuid;
  used boolean := false;
begin
  select id into old_id from public.programs where slug = 'layer-farming-excellence';
  if old_id is not null then
    used := exists (select 1 from public.payments where program_id in ('layer-farming-excellence', old_id::text))
         or exists (select 1 from public.program_attendees where program_id in ('layer-farming-excellence', old_id::text));
    if used then
      update public.programs set is_active = false, updated_at = now() where id = old_id;
    else
      delete from public.programs where id = old_id;
    end if;
  end if;
  delete from public.announcements where link_url = '/seminars/layer-farming-excellence';
end $$;

insert into public.programs (slug, program_code, title, short_summary, description, highlights, category, tier, fee_bdt, course_mode,
  start_date, end_date, class_time, schedule_text, enrollment_deadline, cover_image_url, cta_url, external_form_url, is_active)
select 'advancing-poultry-health', 'APH', 'Advancing Poultry Health', 'Field Challenges, Antibiotic-Free Brooding and Entrepreneurship', 'PraniMedix and Zun Synthesis Academy (ZSA), powered by PoultryMedix, are hosting a free live online seminar bringing practical field insights together for veterinary students, poultry farmers, and emerging agri-entrepreneurs.', 'Field Challenges: Disease ID & Differential Diagnosis (DD)
Antibiotic-Free Brooding & AMR Safety
Poultry Entrepreneurship
Live Demo: PoultryMedix AI App
Standard Participation E-Certificate (Non-Verified)
Up to a 50%–70% waiver on upcoming paid workshops and courses', 'Free Seminar', 'free', 0, 'live',
  date '2027-01-08', date '2027-01-08', '7:00 – 8:30 PM BST', 'Google Meet · Live Online', timestamptz '2027-01-07 23:59:59+06',
  'https://www.zunsynthesisacademy.me/images/advancing-poultry-health.webp', '/seminars/advancing-poultry-health', 'https://docs.google.com/forms/d/e/1FAIpQLSevHem0cZd2GXZfSi2-9TVZCejYiklSDbgSpW0LvFpB464Oig/viewform', true
where not exists (select 1 from public.programs where slug = 'advancing-poultry-health');

insert into public.announcements (badge, title, link_url, date_label, is_active, display_order)
select 'FREE SEMINAR', 'Advancing Poultry Health: Field Challenges, Antibiotic-Free Brooding and Entrepreneurship', '/seminars/advancing-poultry-health', '8 January 2027', true, 1
where not exists (select 1 from public.announcements where link_url = '/seminars/advancing-poultry-health');

-- The joint-work list on /partners/pranimedix: the old seminar out, the new one in.
update public.partners set activities = '[{"date": "2027-01-08", "title": "Free seminar: Advancing Poultry Health", "title_bn": "ফ্রি সেমিনার: পোল্ট্রি স্বাস্থ্য ও আধুনিক খামার ব্যবস্থাপনা", "body": "Field Challenges, Antibiotic-Free Brooding and Entrepreneurship.", "body_bn": "মাঠপর্যায়ের চ্যালেঞ্জ, অ্যান্টিবায়োটিক-মুক্ত ব্রুডিং ও উদ্যোক্তা বিষয়ক আলোচনা ও পরামর্শ।", "link": "/seminars/advancing-poultry-health"}]'::jsonb || coalesce((
    select jsonb_agg(a) from jsonb_array_elements(activities) a
    where coalesce(a->>'link', '') not in ('/seminars/layer-farming-excellence', '/seminars/advancing-poultry-health')), '[]'::jsonb)
where slug = 'pranimedix';

commit;

-- Check: the new seminar is on, the old one is gone (or hidden), and the joint-work list has it.
select slug, is_active, start_date, external_form_url from public.programs where slug in ('layer-farming-excellence', 'advancing-poultry-health');
