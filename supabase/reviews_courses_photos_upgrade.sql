-- ============================================================================
--  Zun Synthesis Academy (ZSA): reviews for each course and for the academy
--    * one account: one review of the academy as a whole, and one for each course
--    * its writer can change or delete it, and add a place and one picture
--    * a picture is public together with its review; admins can take down either
--    * students write only through save_course_review(); admins work as before
--  Run after reviews_instant_upgrade.sql. Safe to re-run.
-- ============================================================================

-- 'overall', or the id of a program. Older reviews keep ''.
alter table public.course_reviews add column if not exists scope text not null default '';
alter table public.course_reviews add column if not exists district text not null default '';
alter table public.course_reviews add column if not exists upazila text not null default '';
alter table public.course_reviews add column if not exists edits smallint not null default 0;
alter table public.course_reviews add column if not exists edited_on date;
create unique index if not exists course_reviews_one_each_idx on public.course_reviews (user_id, scope) where scope <> '';

-- A place is one of the 64 districts, or 'Outside' for everybody who lives outside Bangladesh.
create or replace function public.review_place_ok(p_district text, p_upazila text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_district = '' and p_upazila = '') or (p_district = 'Outside' and p_upazila = '')
    or (p_upazila ~ '^[A-Za-z .''()-]{0,60}$' and p_district = any (array['Bagerhat', 'Bandarban', 'Barguna', 'Barishal', 'Bhola', 'Bogura', 'Brahmanbaria', 'Chandpur', 'Chapainababganj', 'Chattogram', 'Chuadanga', 'Cox''s Bazar', 'Cumilla', 'Dhaka', 'Dinajpur', 'Faridpur', 'Feni', 'Gaibandha', 'Gazipur', 'Gopalganj', 'Habiganj', 'Jamalpur', 'Jashore', 'Jhalokati', 'Jhenaidah', 'Joypurhat', 'Khagrachhari', 'Khulna', 'Kishoreganj', 'Kurigram', 'Kushtia', 'Lakshmipur', 'Lalmonirhat', 'Madaripur', 'Magura', 'Manikganj', 'Meherpur', 'Moulvibazar', 'Munshiganj', 'Mymensingh', 'Naogaon', 'Narail', 'Narayanganj', 'Narsingdi', 'Natore', 'Netrakona', 'Nilphamari', 'Noakhali', 'Pabna', 'Panchagarh', 'Patuakhali', 'Pirojpur', 'Rajbari', 'Rajshahi', 'Rangamati', 'Rangpur', 'Satkhira', 'Shariatpur', 'Sherpur', 'Sirajganj', 'Sunamganj', 'Sylhet', 'Tangail', 'Thakurgaon']));
$$;
revoke all on function public.review_place_ok(text, text) from public, anon, authenticated;

-- One picture for each review, made small in the browser and shown with it at once. A word check cannot read pictures,
-- so admins look through them and take down what does not belong.
-- ponytail: kept in the database so that a picture always goes with its review; move to Storage beyond a few thousand.
create table if not exists public.course_review_photos (
  review_id uuid primary key references public.course_reviews (id) on delete cascade,
  data text not null check (length(data) <= 280000 and data ~ '^data:image/(webp;base64,UklGR|jpeg;base64,/9j/)[A-Za-z0-9+/]+={0,2}$'),
  created_at timestamptz not null default now()
);
create index if not exists course_review_photos_day_idx on public.course_review_photos (created_at);
alter table public.course_review_photos enable row level security;
revoke all on public.course_review_photos from public, anon, authenticated;
grant select (review_id, data) on public.course_review_photos to anon, authenticated;
grant delete on public.course_review_photos to authenticated;

drop policy if exists "Pictures of shown reviews are public" on public.course_review_photos;
create policy "Pictures of shown reviews are public" on public.course_review_photos for select to anon, authenticated
  using (exists (select 1 from public.course_reviews r where r.id = review_id and r.is_approved));
drop policy if exists "Admins manage review pictures" on public.course_review_photos;
create policy "Admins manage review pictures" on public.course_review_photos for all to authenticated
  using (public.is_zsa_admin()) with check (public.is_zsa_admin());

-- The function below does what the insert triggers did.
drop trigger if exists course_reviews_check on public.course_reviews;
drop trigger if exists course_reviews_tell on public.course_reviews;
drop function if exists public.check_course_review();
drop function if exists public.tell_about_course_review();
drop policy if exists "Students submit their own review" on public.course_reviews;
revoke insert on public.course_reviews from authenticated;

create or replace function public.save_course_review(p_scope text, p_rating int, p_comment text, p_affiliation text,
  p_district text, p_upazila text, p_photo text default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text; v_title text := '';
  v_comment text := trim(regexp_replace(coalesce(p_comment, ''), '\n{3,}', E'\n\n', 'g'));
  v_aff text := left(trim(coalesce(p_affiliation, '')), 160);
  v_district text := coalesce(p_district, ''); v_upazila text := coalesce(p_upazila, '');
  v_flag text; v_live boolean; v_id uuid;
  v_new_photo boolean := false;
  old public.course_reviews;
begin
  if v_user is null then raise exception 'review_sign_in'; end if;
  if p_rating is null and v_comment = '' then raise exception 'review_empty'; end if;
  if p_rating is not null and p_rating not between 1 and 5 then raise exception 'review_rating'; end if;
  if length(v_comment) > 1000 then raise exception 'review_long'; end if;
  if v_district = '' or not public.review_place_ok(v_district, v_upazila) then raise exception 'review_place'; end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));
  select * into old from public.course_reviews where user_id = v_user and scope = p_scope and scope <> '';
  if p_scope is distinct from 'overall' then
    select left(p.title, 160) into v_title from public.programs p where p.id::text = p_scope and (p.is_active or old.id is not null);
    if v_title is null then
      if old.id is null then raise exception 'review_course'; end if;
      v_title := old.course_title; -- the course is gone, the review stays
    end if;
  end if;
  -- Nobody writes in another student's name.
  select left(coalesce(nullif(trim(p.full_name), ''), nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), 'ZSA student'), 120) into v_name
  from auth.users u left join public.profiles p on p.id = u.id where u.id = v_user;
  v_flag := public.review_flag(concat_ws(' ', v_name, v_aff, v_comment));

  if old.id is null then
    delete from public.review_alerts where created_at < now() - interval '7 days';
    if (select count(*) from public.course_reviews where user_id = v_user and created_at > now() - interval '1 day') >= 10 then
      raise exception 'review_too_many';
    end if;
    v_live := v_flag = '';
    insert into public.course_reviews (user_id, scope, student_name, affiliation, course_title, rating, comment, district, upazila, is_approved, held_for)
    values (v_user, p_scope, v_name, v_aff, v_title, p_rating, v_comment, v_district, v_upazila, v_live, v_flag) returning id into v_id;
  else
    if old.edited_on = current_date and old.edits >= 5 then raise exception 'review_too_many'; end if;
    v_id := old.id;
    -- What an admin took down (not approved, though nothing was wrong with the words) comes back only through an admin.
    if v_flag = '' and not old.is_approved and old.held_for in ('', 'edited') then v_flag := 'edited'; end if;
    v_live := v_flag = '';
    if old.is_approved and old.student_name = v_name and old.affiliation = v_aff and old.comment = v_comment then v_live := true; v_flag := old.held_for; end if;
    update public.course_reviews set student_name = v_name, affiliation = v_aff, course_title = v_title, rating = p_rating, comment = v_comment,
      district = v_district, upazila = v_upazila, is_approved = v_live, is_featured = is_featured and v_live and comment = v_comment, held_for = v_flag,
      edits = case when edited_on = current_date then edits + 1 else 1 end, edited_on = current_date
    where id = v_id;
  end if;

  -- null keeps the picture, '' removes it, anything else is a new one.
  if p_photo = '' then
    delete from public.course_review_photos where review_id = v_id;
  elsif p_photo is not null and not exists (select 1 from public.course_review_photos where review_id = v_id and data = p_photo) then
    if (select count(*) from public.course_review_photos where created_at > now() - interval '1 day') >= 60 then raise exception 'review_photo_full'; end if;
    insert into public.course_review_photos (review_id, data) values (v_id, p_photo)
    on conflict (review_id) do update set data = excluded.data, created_at = now();
    v_new_photo := true;
  end if;

  if v_new_photo or (old.id is null and (v_comment <> '' or not v_live))
     or (old.id is not null and (v_comment <> old.comment and v_comment <> '' or v_aff <> old.affiliation)) then
    perform public.send_review_alert(v_id);
  end if;
  return json_build_object('status', case when v_live then 'shown' else 'held' end);
end;
$$;
revoke all on function public.save_course_review(text, int, text, text, text, text, text) from public, anon;
grant execute on function public.save_course_review(text, int, text, text, text, text, text) to authenticated;

-- The writer's profile picture beside a review: from their Google account, or the one they uploaded. Read from the
-- profile each time, so a changed or removed picture changes here too. Pages ask for it as a column: select=avatar.
-- Only Google's and our own addresses: another one could count the visitors of the page.
create or replace function public.avatar(r public.course_reviews)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.avatar_url from public.course_reviews c join public.profiles p on p.id = c.user_id
  where c.id = r.id and c.is_approved
    and p.avatar_url ~ '^https://(lh[0-9]+[.]googleusercontent[.]com/|beqynrzrrmsklldivodc[.]supabase[.]co/storage/v1/object/public/zsa-media/avatars/)[^"<>[:space:]]+$';
$$;
revoke all on function public.avatar(public.course_reviews) from public;
grant execute on function public.avatar(public.course_reviews) to anon, authenticated;

create or replace function public.my_course_reviews()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(json_agg(json_build_object('scope', r.scope, 'course_title', r.course_title, 'affiliation', r.affiliation, 'rating', r.rating,
    'comment', r.comment, 'district', r.district, 'upazila', r.upazila, 'shown', r.is_approved, 'photo', p.data)
    order by r.created_at), '[]'::json)
  from public.course_reviews r left join public.course_review_photos p on p.review_id = r.id
  where r.user_id = auth.uid() and r.scope <> '';
$$;
revoke all on function public.my_course_reviews() from public, anon;
grant execute on function public.my_course_reviews() to authenticated;

create or replace function public.delete_my_course_review(p_scope text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.course_reviews where user_id = auth.uid() and scope = p_scope and scope <> '';
  return found;
end;
$$;
revoke all on function public.delete_my_course_review(text) from public, anon;
grant execute on function public.delete_my_course_review(text) to authenticated;

create or replace function public.read_review_alert(p_token uuid)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare v_review uuid; v_out json;
begin
  update public.review_alerts set read_at = now()
  where token = p_token and read_at is null and created_at > now() - interval '1 day' returning review_id into v_review;
  if v_review is null then return null; end if;
  select json_build_object('name', r.student_name, 'about', coalesce(nullif(r.course_title, ''), 'The academy as a whole'), 'rating', r.rating, 'comment', r.comment,
    'shown', r.is_approved, 'held_for', r.held_for, 'place', concat_ws(', ', nullif(r.upazila, ''), nullif(r.district, '')), 'edited', r.edits > 0,
    'picture', exists (select 1 from public.course_review_photos p where p.review_id = r.id))
  into v_out from public.course_reviews r where r.id = v_review;
  return v_out;
end;
$$;
revoke all on function public.read_review_alert(uuid) from public;
grant execute on function public.read_review_alert(uuid) to anon, authenticated;
