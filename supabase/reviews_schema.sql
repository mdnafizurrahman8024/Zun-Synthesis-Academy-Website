-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Course Reviews & Star Ratings
--  Table: public.course_reviews
--  Safe & idempotent.
-- ============================================================================

create table if not exists public.course_reviews (
  id           uuid        primary key default gen_random_uuid(),
  user_id      uuid        references auth.users (id) on delete set null,
  student_name text        not null,
  affiliation  text        not null default '',
  course_title text        not null,
  rating       int         not null check (rating between 1 and 5),
  comment      text        not null,
  is_approved  boolean     not null default false,
  created_at   timestamptz not null default now()
);

create index if not exists idx_course_reviews_approved on public.course_reviews (is_approved, created_at desc);

alter table public.course_reviews enable row level security;
revoke all on public.course_reviews from anon, authenticated;
grant select on public.course_reviews to anon, authenticated;
grant insert, update, delete on public.course_reviews to authenticated;

drop policy if exists "Public can read approved reviews" on public.course_reviews;
create policy "Public can read approved reviews"
  on public.course_reviews
  for select
  to anon, authenticated
  using (is_approved = true or public.is_zsa_admin() or auth.uid() = user_id);

drop policy if exists "Authenticated users can submit own pending review" on public.course_reviews;
create policy "Authenticated users can submit own pending review"
  on public.course_reviews
  for insert
  to authenticated
  with check (auth.uid() = user_id and is_approved = false);

drop policy if exists "Admins can update reviews" on public.course_reviews;
create policy "Admins can update reviews"
  on public.course_reviews
  for update
  to authenticated
  using (public.is_zsa_admin())
  with check (public.is_zsa_admin());

drop policy if exists "Admins can delete reviews" on public.course_reviews;
create policy "Admins can delete reviews"
  on public.course_reviews
  for delete
  to authenticated
  using (public.is_zsa_admin());
