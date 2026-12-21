-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Selective Public Community Profiles
--  & Safe Permanent Account Deletion Schema
--  File: supabase/community_profiles_upgrade.sql
--
--  Safe & idempotent. Never exposes phone numbers, roles, or user IDs publicly.
-- ============================================================================

-- 1) Extend public.profiles with opt-in community fields
alter table public.profiles
  add column if not exists bio                 text    not null default '',
  add column if not exists show_email_publicly boolean not null default false,
  add column if not exists public_email        text    not null default '',
  add column if not exists researchgate_url    text    not null default '',
  add column if not exists scholar_url         text    not null default '',
  add column if not exists linkedin_url        text    not null default '',
  add column if not exists github_url          text    not null default '',
  add column if not exists portfolio_url       text    not null default '',
  add column if not exists custom_links        jsonb   not null default '[]'::jsonb,
  add column if not exists is_public_community boolean not null default false;

create index if not exists idx_profiles_public_community
  on public.profiles (updated_at desc)
  where is_public_community = true;

-- Grant column-level UPDATE so learners can save opt-in community fields
-- while role, email, id, and unsubscribe_token stay protected.
grant update (
  bio,
  show_email_publicly,
  public_email,
  researchgate_url,
  scholar_url,
  linkedin_url,
  github_url,
  portfolio_url,
  custom_links,
  is_public_community
) on table public.profiles to authenticated;

-- 2) Strictly masked public RPC for ZSA Community directory
--    NEVER returns phone, role, user_id, or private email.
drop function if exists public.get_public_community_profiles();

create function public.get_public_community_profiles()
returns table (
  full_name           text,
  institution         text,
  avatar_url          text,
  bio                 text,
  public_email        text,
  show_email_publicly boolean,
  researchgate_url    text,
  scholar_url         text,
  linkedin_url        text,
  github_url          text,
  portfolio_url       text,
  custom_links        jsonb,
  zsa_programs        jsonb,
  updated_at          timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.full_name,
    p.institution,
    p.avatar_url,
    left(coalesce(p.bio, ''), 500) as bio,
    case when p.show_email_publicly then coalesce(nullif(btrim(p.public_email), ''), p.email, '') else '' end as public_email,
    p.show_email_publicly,
    p.researchgate_url,
    p.scholar_url,
    p.linkedin_url,
    p.github_url,
    p.portfolio_url,
    coalesce(p.custom_links, '[]'::jsonb) as custom_links,
    coalesce((
      select jsonb_agg(item order by item->>'kind' asc, item->>'title' asc)
      from (
        select distinct on (lower(btrim(title)))
          jsonb_build_object(
            'title', title,
            'kind', kind,
            'tier', tier,
            'verify_code', verify_code,
            'issue_date', issue_date
          ) as item
        from (
          select
            c.course_title as title,
            'certificate'::text as kind,
            coalesce(c.program_tier, 'free') as tier,
            c.verify_code as verify_code,
            c.issue_date::text as issue_date,
            1 as priority
          from public.certificates c
          where lower(coalesce(c.status, 'valid')) = 'valid'
            and (
              c.user_id = p.id
              or (p.email is not null and btrim(p.email) <> '' and lower(btrim(coalesce(c.student_email, ''))) = lower(btrim(p.email)))
            )
          union all
          select
            pay.program_title as title,
            'enrolled'::text as kind,
            coalesce(pay.program_tier, 'free') as tier,
            ''::text as verify_code,
            ''::text as issue_date,
            2 as priority
          from public.payments pay
          where pay.status = 'approved'
            and pay.user_id = p.id
        ) combined
        order by lower(btrim(title)), priority asc
      ) deduped
    ), '[]'::jsonb) as zsa_programs,
    p.updated_at
  from public.profiles p
  where p.is_public_community = true
  order by p.updated_at desc nulls last, p.full_name asc;
$$;

revoke all on function public.get_public_community_profiles() from public;
grant execute on function public.get_public_community_profiles() to anon, authenticated;

-- 3) Admin moderation RPCs (hide/unpublish community profiles if inappropriate)
create or replace function public.admin_list_community_profiles()
returns table (
  id                  uuid,
  full_name           text,
  email               text,
  institution         text,
  bio                 text,
  is_public_community boolean,
  updated_at          timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_zsa_admin() then
    raise exception 'Admin access required.';
  end if;
  return query
    select p.id, p.full_name, p.email, p.institution, p.bio, p.is_public_community, p.updated_at
    from public.profiles p
    where p.is_public_community = true
    order by p.updated_at desc nulls last;
end;
$$;

revoke all on function public.admin_list_community_profiles() from public;
grant execute on function public.admin_list_community_profiles() to authenticated;

create or replace function public.admin_set_community_visibility(p_profile_id uuid, p_visible boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_zsa_admin() then
    raise exception 'Admin access required.';
  end if;
  update public.profiles
     set is_public_community = coalesce(p_visible, false),
         updated_at = now()
   where id = p_profile_id;
end;
$$;

revoke all on function public.admin_set_community_visibility(uuid, boolean) from public;
grant execute on function public.admin_set_community_visibility(uuid, boolean) to authenticated;

-- 4) Safe permanent self-deletion RPC (blocks accidental admin deletion)
create or replace function public.delete_my_account()
returns jsonb
language plpgsql
security definer
set search_path = public, storage, auth
as $$
declare
  v_uid  uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'Authentication required to delete your account.';
  end if;

  select lower(btrim(coalesce(role, 'student')))
    into v_role
    from public.profiles
   where id = v_uid;

  if v_role in ('admin', 'super_admin') then
    raise exception 'Admin accounts cannot be deleted here. Please reassign the admin role in Supabase first.';
  end if;

  -- Preserve public certificate verification records while unlinking user_id
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'certificates' and column_name = 'user_id'
  ) then
    update public.certificates set user_id = null where user_id = v_uid;
  end if;

  -- Remove learner progress rows
  if to_regclass('public.course_progress') is not null then
    delete from public.course_progress where user_id = v_uid;
  end if;

  -- Clean up avatar files inside zsa-media/avatars/<uid>/
  delete from storage.objects
   where bucket_id = 'zsa-media'
     and name like ('avatars/' || v_uid::text || '/%');

  -- Delete profile row and auth user
  delete from public.profiles where id = v_uid;
  delete from auth.users where id = v_uid;

  return jsonb_build_object('deleted', true);
end;
$$;

revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;
