-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Storage Media Bucket + Certificates Privacy Lock
--  File: supabase/storage_media_setup.sql
--  Safe & idempotent.
-- ============================================================================

-- 1) Public display assets bucket (avatars/, partners/, programs/ ONLY —
--    never store private student documents here).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'zsa-media',
  'zsa-media',
  true,
  1048576,
  array['image/webp', 'image/png', 'image/jpeg']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 1048576,
      allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg'];

-- Public read for avatars/, partners/, programs/.
drop policy if exists "Public read zsa-media assets" on storage.objects;
create policy "Public read zsa-media assets"
  on storage.objects
  for select
  to anon, authenticated
  using (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] in ('avatars', 'partners', 'programs')
  );

-- Authenticated users can upload / overwrite / delete ONLY inside avatars/<auth.uid()>/.
drop policy if exists "Users manage own avatar" on storage.objects;
create policy "Users manage own avatar"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "Users update own avatar" on storage.objects;
create policy "Users update own avatar"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  )
  with check (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "Users delete own avatar" on storage.objects;
create policy "Users delete own avatar"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- Only admins can upload / update / delete inside partners/ and programs/.
drop policy if exists "Admins manage partners and programs media" on storage.objects;
create policy "Admins manage partners and programs media"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] in ('partners', 'programs')
    and public.is_zsa_admin()
  );

drop policy if exists "Admins update partners and programs media" on storage.objects;
create policy "Admins update partners and programs media"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] in ('partners', 'programs')
    and public.is_zsa_admin()
  )
  with check (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] in ('partners', 'programs')
    and public.is_zsa_admin()
  );

drop policy if exists "Admins delete partners and programs media" on storage.objects;
create policy "Admins delete partners and programs media"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'zsa-media'
    and (storage.foldername(name))[1] in ('partners', 'programs')
    and public.is_zsa_admin()
  );

-- 2) Lock down public.certificates SELECT privacy!
--    Public verification uses SECURITY DEFINER RPC verify_certificates_public()
--    which masks email/phone. Direct table reads are strictly owner/admin only.
alter table public.certificates
  add column if not exists user_id uuid references auth.users (id) on delete set null;

create index if not exists idx_certificates_user_id on public.certificates (user_id);

drop policy if exists "Public can verify certificates" on public.certificates;
drop policy if exists "Public can verify valid certificates" on public.certificates;
drop policy if exists "Users can view own certificates" on public.certificates;

revoke select on public.certificates from anon;
grant select on public.certificates to authenticated;

create policy "Users can view own certificates"
  on public.certificates
  for select
  to authenticated
  using (
    public.is_zsa_admin()
    or (user_id is not null and auth.uid() = user_id)
    or (
      student_email is not null
      and lower(trim(student_email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
    )
  );
