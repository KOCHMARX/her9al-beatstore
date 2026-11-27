-- HER9AL V15 — G1.3 public bucket MIME declarations. DRAFT / NOT APPLIED.
-- NON-DESTRUCTIVE DESIGN DRAFT: not strictly new-object-only; it updates existing
-- storage.buckets metadata rows. No object, policy or live setting was changed here.
-- This file is design evidence only. It must not be run against Production or any
-- existing project. It declares explicit allowed MIME types and size limits for
-- every public bucket; server routes independently verify canonical MIME and bytes.
-- No storage object, policy, or live bucket setting was read or changed here.

update storage.buckets
set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif'],
    file_size_limit = 8388608
where id = 'beat-covers' and public = true;

update storage.buckets
set allowed_mime_types = array['audio/wav','audio/x-wav','audio/wave','audio/flac','audio/x-flac','audio/mpeg'],
    file_size_limit = 104857600
where id = 'beat-previews' and public = true;

update storage.buckets
set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif'],
    file_size_limit = 10485760
where id = 'profile-avatars' and public = true;

update storage.buckets
set allowed_mime_types = array['image/jpeg','image/png'],
    file_size_limit = 10485760
where id = 'release-art' and public = true;

-- Status: IMPLEMENTED — NOT VERIFIED as additive draft SQL only. Live application
-- and verification remain BLOCKED until the separately authorised G2 gate.
