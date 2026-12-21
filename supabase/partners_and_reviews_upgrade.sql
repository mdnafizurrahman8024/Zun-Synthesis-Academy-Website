-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Partners & Collaborations + Review Featuring
--  Safe & idempotent.
-- ============================================================================

create table if not exists public.partners (
  id            uuid        primary key default gen_random_uuid(),
  name          text        not null,
  partner_type  text        not null default 'Academic / Research',
  logo_url      text        not null default '',
  website_url   text        not null default '',
  description   text        not null default '',
  display_order int         not null default 0,
  is_active     boolean     not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

drop trigger if exists partners_set_updated_at on public.partners;
create trigger partners_set_updated_at
  before update on public.partners
  for each row execute function public.zsa_touch_updated_at();

create index if not exists idx_partners_active_order on public.partners (is_active, display_order asc, created_at desc);

alter table public.partners enable row level security;
revoke all on public.partners from anon, authenticated;
grant select on public.partners to anon, authenticated;
grant insert, update, delete on public.partners to authenticated;

drop policy if exists "Public can read active partners" on public.partners;
create policy "Public can read active partners"
  on public.partners
  for select
  to anon, authenticated
  using (is_active = true or public.is_zsa_admin());

drop policy if exists "Admins can insert partners" on public.partners;
create policy "Admins can insert partners"
  on public.partners for insert to authenticated
  with check (public.is_zsa_admin());

drop policy if exists "Admins can update partners" on public.partners;
create policy "Admins can update partners"
  on public.partners for update to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());

drop policy if exists "Admins can delete partners" on public.partners;
create policy "Admins can delete partners"
  on public.partners for delete to authenticated
  using (public.is_zsa_admin());

-- Upgrade course_reviews with featuring flag for Admin moderation.
alter table public.course_reviews
  add column if not exists is_featured boolean not null default false;

create index if not exists idx_course_reviews_public
  on public.course_reviews (is_approved, is_featured desc, created_at desc);
