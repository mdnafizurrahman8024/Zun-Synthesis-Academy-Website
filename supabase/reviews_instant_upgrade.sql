-- ============================================================================
--  Zun Synthesis Academy (ZSA): student reviews appear at once
--    * a signed-in student gives a rating, a comment, or both
--    * an ordinary review is on the site at once; abuse, links, phone numbers and adverts wait for an admin
--    * every new comment sends the academy one email (pg_net calls /api/review-alert)
--    * reviews already waiting stay waiting: approve or delete them in Admin > Reviews
--  Run after reviews_schema.sql and partners_and_reviews_upgrade.sql. Safe to re-run.
-- ============================================================================

create extension if not exists pg_net with schema extensions;

alter table public.course_reviews alter column rating drop not null;
alter table public.course_reviews alter column comment set default '';
alter table public.course_reviews alter column course_title set default '';
alter table public.course_reviews add column if not exists held_for text not null default '';
alter table public.course_reviews drop constraint if exists course_reviews_something;
alter table public.course_reviews add constraint course_reviews_something check (rating is not null or comment <> '');
alter table public.course_reviews drop constraint if exists course_reviews_length;
alter table public.course_reviews add constraint course_reviews_length
  check (length(comment) <= 1000 and length(student_name) <= 120 and length(affiliation) <= 160 and length(course_title) <= 160) not valid;

create table if not exists public.review_alerts (
  token uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.course_reviews (id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists review_alerts_day_idx on public.review_alerts (created_at);
alter table public.review_alerts enable row level security;
revoke all on public.review_alerts from public, anon, authenticated;

create or replace function public.review_flag(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text := lower(normalize(coalesce(p_text, ''), NFC));
  plain text;
begin
  t := translate(t, '০১২৩৪৫৬৭৮৯' || chr(8203) || chr(8204) || chr(8205) || chr(8288) || chr(65279), '0123456789');
  -- A link, an email address or a phone number (our own addresses are fine).
  plain := regexp_replace(t, '(https?://)?(www\.)?(pranimedix\.app|zunsynthesisacademy\.me)', ' ', 'g');
  if plain ~ '(https?://|www\.|[a-z0-9]@[a-z0-9]|[a-z0-9-]\.(com|net|org|info|xyz|top|ru|io|me|shop|site|online|club|link|app|ly)([^a-z]|$))'
     or plain ~ '([0-9][ .()+-]{0,2}){10,}' then
    return 'contact';
  end if;
  -- Abuse. Only letters and digits count, so signs between words change nothing. Whole words only where the letters also occur in ordinary words (বালি, কর্মশালা, চোদ্দ).
  plain := ' ' || regexp_replace(t, '[^a-z0-9' || chr(2432) || '-' || chr(2531) || ']+', ' ', 'g') || ' ';
  if plain ~ normalize('(চুদ|চোদ(?!্দ)|খানকি|খানকী|হারামজাদ|হারামখোর|মাদারচ|বেশ্যা|পোঁদ| মাগি| মাগী| মাগির| বাল | বালের | বালছাল| ভোদা| গুদ | ধোন |(কুত্তা|শুয়োর|শুয়ার|শুওর|শূকর|জারজ)(র|ের)? (বাচ্চা|পোলা|জাত))', NFC)
     or plain ~ '( f+u+c+k| motherf| shit | shitty | bullshit | bitch| bastard| asshole| dickhead| cunt| whore| slut| porn| xxx | nude|chud(i|a|e|o|b|m|n|t)|choda|chodna|khanki|khankir| magir? |madarch|haramjad|haramkhor| bal | baler | balchal|bessha|(kuttar|suorer|shuorer|shuyorer) ba(ch|cch|chch)a)' then
    return 'words';
  end if;
  if plain ~ '( casino | viagra | betting | bet365 | 1xbet | jackpot | forex )' then return 'advert'; end if;
  if t ~ '(.)\1{11,}' then return 'nonsense'; end if;
  return '';
end;
$$;
revoke all on function public.review_flag(text) from public, anon, authenticated;

create or replace function public.send_review_alert(p_review uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_token uuid;
begin
  -- The token is the only key to the text of a comment, works once, and never reaches the visitor.
  if (select count(*) from public.review_alerts where created_at > now() - interval '1 day') >= 40 then return; end if;
  insert into public.review_alerts (review_id) values (p_review) returning token into v_token;
  perform net.http_post(
    url := 'https://www.zunsynthesisacademy.me/api/review-alert',
    body := jsonb_build_object('site', 'zsa', 'token', v_token),
    headers := '{"content-type": "application/json"}'::jsonb,
    timeout_milliseconds := 25000);
exception when others then
  raise warning 'review alert not sent: %', sqlerrm; -- a comment is never lost because of an email
end;
$$;
revoke all on function public.send_review_alert(uuid) from public, anon, authenticated;

-- The database decides whether a review is shown, whatever the browser sends.
create or replace function public.check_course_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_name text;
begin
  if auth.uid() is null or public.is_zsa_admin() then return new; end if;
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
  if (select count(*) from public.course_reviews where user_id = auth.uid() and created_at > now() - interval '1 day') >= 3 then
    raise exception 'You can send three reviews a day. Please come back tomorrow.';
  end if;
  select nullif(trim(p.full_name), '') into v_name from public.profiles p where p.id = auth.uid();
  new.student_name := left(coalesce(v_name, new.student_name), 120); -- nobody writes in another student's name
  new.comment := trim(coalesce(new.comment, ''));
  new.course_title := trim(coalesce(new.course_title, ''));
  new.created_at := now();
  new.is_featured := false;
  new.held_for := public.review_flag(concat_ws(' ', new.student_name, new.affiliation, new.course_title, new.comment));
  new.is_approved := new.held_for = '';
  return new;
end;
$$;
revoke all on function public.check_course_review() from public, anon, authenticated;
drop trigger if exists course_reviews_check on public.course_reviews;
create trigger course_reviews_check before insert on public.course_reviews for each row execute function public.check_course_review();

create or replace function public.tell_about_course_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.review_alerts where created_at < now() - interval '7 days';
  if new.comment <> '' or new.held_for <> '' then perform public.send_review_alert(new.id); end if;
  return null;
end;
$$;
revoke all on function public.tell_about_course_review() from public, anon, authenticated;
drop trigger if exists course_reviews_tell on public.course_reviews;
create trigger course_reviews_tell after insert on public.course_reviews for each row execute function public.tell_about_course_review();

-- The trigger above sets is_approved, so the rule only checks whose review it is.
drop policy if exists "Authenticated users can submit own pending review" on public.course_reviews;
drop policy if exists "Students submit their own review" on public.course_reviews;
create policy "Students submit their own review"
  on public.course_reviews for insert to authenticated
  with check (auth.uid() = user_id);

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
  select json_build_object('name', student_name, 'about', course_title, 'rating', rating, 'comment', comment, 'shown', is_approved, 'held_for', held_for)
  into v_out from public.course_reviews where id = v_review;
  return v_out;
end;
$$;
revoke all on function public.read_review_alert(uuid) from public;
grant execute on function public.read_review_alert(uuid) to anon, authenticated;
