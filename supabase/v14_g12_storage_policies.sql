-- HER9AL V14 — G1.2 least-privilege storage object policies. DRAFT / NOT APPLIED.
-- NON-DESTRUCTIVE DESIGN DRAFT: not strictly new-object-only; it declares policies
-- on the existing storage.objects table and never changes bucket settings.
-- DRAFT / NOT APPLIED. This file does not create or change buckets, and it must
-- not be run against Production. Bucket flags already declared in schema.sql and
-- v10_distribution.sql are left exactly as they are.
--
-- Server routes use the service role to issue short-lived signed URLs. Browser
-- clients receive no direct access to private masters or release audio.

-- Public catalog artwork: explicit read-only object policies. Existing public
-- bucket settings are unchanged; RLS on storage.objects still applies.
drop policy if exists "her9al public read beat-covers" on storage.objects;
create policy "her9al public read beat-covers"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'beat-covers');

drop policy if exists "her9al public read beat-previews" on storage.objects;
create policy "her9al public read beat-previews"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'beat-previews');

drop policy if exists "her9al public read profile-avatars" on storage.objects;
create policy "her9al public read profile-avatars"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'profile-avatars');

drop policy if exists "her9al public read release-art" on storage.objects;
create policy "her9al public read release-art"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'release-art');

-- Public image uploads stay inside the signed-in artist's own top-level folder.
drop policy if exists "her9al owner avatar upload" on storage.objects;
create policy "her9al owner avatar upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "her9al owner release art upload" on storage.objects;
create policy "her9al owner release art upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'release-art' and (storage.foldername(name))[1] = auth.uid()::text);

-- Private buckets: restrictive false policies guarantee denial even if another
-- permissive policy is later added by mistake. The service role is server-only.
drop policy if exists "her9al deny anon authenticated beat-masters" on storage.objects;
create policy "her9al deny anon authenticated beat-masters"
  on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id = 'beat-masters' and false)
  with check (bucket_id = 'beat-masters' and false);

drop policy if exists "her9al deny anon authenticated release-audio" on storage.objects;
create policy "her9al deny anon authenticated release-audio"
  on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id = 'release-audio' and false)
  with check (bucket_id = 'release-audio' and false);

-- G2 PROBES (authorized dedicated Preview/Staging project only; NOT RUN here):
-- 1) set local role anon;    select count(*) from storage.objects where bucket_id = 'beat-masters';   expect 0 rows
-- 2) set local role anon;    select count(*) from storage.objects where bucket_id = 'release-audio';  expect 0 rows
-- 3) set local role authenticated; repeat 1 and 2 with a valid JWT;                expect 0 rows
-- 4) service-role server route issues a signed URL; anonymous direct table read still returns 0 rows.
