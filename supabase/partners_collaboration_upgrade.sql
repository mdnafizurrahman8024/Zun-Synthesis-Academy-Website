-- ============================================================================
--  Zun Synthesis Academy (ZSA): collaboration details for partners
--  Run once in the SQL Editor of the ACADEMY Supabase project. Safe to run again.
--  Adds: Bangla texts, a page address (slug), start and end dates, the full story
--  of the collaboration, and the list of joint work. Nothing is deleted.
-- ============================================================================

begin;

alter table public.partners
  add column if not exists slug           text,
  add column if not exists name_bn        text  not null default '',
  add column if not exists description_bn text  not null default '',
  add column if not exists details        text  not null default '',
  add column if not exists details_bn     text  not null default '',
  add column if not exists started_on     date,
  add column if not exists ended_on       date,   -- empty = still going on
  add column if not exists activities     jsonb not null default '[]'::jsonb;

-- Every partner gets a page address made from its name.
with base as (
  select id, coalesce(nullif(trim(both '-' from left(regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'), 48)), ''), 'partner') as slug, created_at
  from public.partners
  where slug is null and lower(name) not in ('poultrymedix', 'pranimedix')
), numbered as (
  select id, slug, row_number() over (partition by slug order by created_at, id) as n from base
)
update public.partners p
set slug = case when b.n = 1 and b.slug <> 'partner' and not exists (select 1 from public.partners q where q.slug = b.slug)
                then b.slug else b.slug || '-' || left(p.id::text, 8) end
from numbered b
where b.id = p.id;

-- The collaboration is with PraniMedix (PoultryMedix is one of its apps): the existing row is renamed.
update public.partners
set name = 'PraniMedix',
    slug = 'pranimedix',
    started_on = coalesce(started_on, date '2026-12-24'), -- no end date: the work goes on
    partner_type = 'Animal health apps',
    logo_url = 'https://www.zunsynthesisacademy.me/images/partners/pranimedix.webp',
    website_url = 'https://pranimedix.app',
    description = 'Animal health apps for farmers and vets in Bangladesh',
    description_bn = 'বাংলাদেশের খামারি ও ভেটদের জন্য প্রাণিস্বাস্থ্যের অ্যাপ',
    details = 'PraniMedix builds the apps, and Zun Synthesis Academy teaches: seminars, courses and registration happen here.',
    details_bn = 'PraniMedix অ্যাপ বানায়, আর Zun Synthesis Academy শেখায়: সেমিনার, কোর্স ও নিবন্ধন এখানেই হয়।',
    activities = '[
      {"date": "2026-12-24", "title": "PraniMedix news on the academy site", "title_bn": "একাডেমির সাইটে PraniMedix-এর খবর",
       "body": "News published on pranimedix.app now appears on the academy site by itself.", "body_bn": "pranimedix.app-এ প্রকাশিত খবর এখন একাডেমির সাইটেও নিজে থেকে দেখা যায়।", "link": "https://pranimedix.app"},
      {"date": "", "title": "Free seminar: Layer Farming Excellence (Part 1)", "title_bn": "ফ্রি সেমিনার: লেয়ার ফার্মিং এক্সেলেন্স (পর্ব ১)",
       "body": "Key field diseases of layers, brooding without antibiotics, and advice for new farm owners. The date will be announced.", "body_bn": "লেয়ার মুরগির প্রধান রোগ, অ্যান্টিবায়োটিক ছাড়া ব্রুডিং এবং নতুন উদ্যোক্তাদের পরামর্শ। তারিখ শিগগিরই জানানো হবে।", "link": "/seminars/layer-farming-excellence"}
    ]'::jsonb
where slug is null
  and id = (select id from public.partners where lower(name) in ('pranimedix', 'poultrymedix') order by (lower(name) = 'pranimedix') desc, created_at limit 1)
  and not exists (select 1 from public.partners where slug = 'pranimedix');

update public.partners set slug = 'partner-' || left(id::text, 8) where slug is null;

create unique index if not exists partners_slug_key on public.partners (slug);

alter table public.partners drop constraint if exists partners_slug_format;
alter table public.partners add constraint partners_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 60);
alter table public.partners drop constraint if exists partners_dates_order;
alter table public.partners add constraint partners_dates_order check (ended_on is null or started_on is null or ended_on >= started_on);
alter table public.partners drop constraint if exists partners_activities_list;
alter table public.partners add constraint partners_activities_list check (jsonb_typeof(activities) = 'array' and length(activities::text) < 100000);

commit;

notify pgrst, 'reload schema';

-- Check: one row per partner, PraniMedix with slug "pranimedix", started 2026-12-24 and no end date.
select name, slug, started_on, ended_on, jsonb_array_length(activities) as joint_work, is_active from public.partners order by display_order;
