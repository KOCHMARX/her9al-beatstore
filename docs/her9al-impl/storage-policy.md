# G1.2 storage policy design — DRAFT / NOT APPLIED / NOT VERIFIED

This document records the intended least-privilege object policy for the six existing buckets. It is software design only. No live storage policy, bucket flag, object, or Supabase project was read or changed. The SQL draft is `supabase/v14_g12_storage_policies.sql`; it has not been applied to any database.

| Bucket | Existing classification | Intended anon/authenticated object access | Server-only path |
|---|---|---|---|
| `beat-covers` | Public catalogue art | `SELECT` only | No browser write; existing admin routes use the service role |
| `beat-previews` | Public previews | `SELECT` only | Existing upload routes use the service role |
| `beat-masters` | Private masters | Explicit restrictive `USING (false)` / `WITH CHECK (false)` for `ALL` | Signed URLs issued only by server routes; direct browser reads denied |
| `profile-avatars` | Public user images | `SELECT` all; `INSERT` only into the signed-in user's own top-level folder | No anon write; service role still owns privileged changes |
| `release-art` | Public release images | `SELECT` all; `INSERT` only into the signed-in artist's own top-level folder | No anon write; artwork bytes are verified server-side |
| `release-audio` | Private masters | Explicit restrictive `USING (false)` / `WITH CHECK (false)` for `ALL` | Signed URLs issued only by server/admin routes; direct browser reads denied |

## G1.3 MIME declarations (draft only)

`supabase/v15_g13_bucket_mime.sql` is a separate additive draft that declares `allowed_mime_types` and `file_size_limit` for every existing public bucket (`beat-covers`, `beat-previews`, `profile-avatars`, `release-art`). `supabase/v15_g13_asset_rights.sql` declares the private `release-rights` bucket for rights evidence. Both remain `NOT APPLIED`; no live storage setting was read or changed. Server upload routes verify canonical MIME and actual bytes before any object write.

## Authorized G2 probes (not run)

These probes require a separately approved dedicated Preview/Staging project and read-only access. They are not evidence of the current live state.

1. With `set local role anon`, query `storage.objects` for `beat-masters` and `release-audio`: **expect 0 rows**.
2. With `set local role authenticated` and a valid synthetic JWT, repeat both queries: **expect 0 rows**.
3. With the service role, confirm a server-issued signed URL resolves to the expected private object, while direct anon/authenticated table access still returns 0 rows.
4. Confirm no bucket `public` flag, size limit, MIME list, or object path changed as a result of the policy application.

## Status

`IMPLEMENTED — NOT VERIFIED` for the design and local static checks only. Live policy application and probe execution are `BLOCKED` by `O-04`/`O-27` and deferred to the separately authorized G2 gate. No finding is claimed fixed by this document.
