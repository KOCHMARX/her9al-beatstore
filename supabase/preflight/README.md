# HER9AL staging auth — preflight & dry run

These scripts prepare a **separately authorized** staging migration. **Nothing here
executes SQL, applies a migration, contacts Supabase, or reads a secret.** Running
`scripts/build-auth-dry-run.ts` only reads the migration files and writes one local
`.sql` file.

## Ordered auth chain (do not add v12 / v14-v18)

1. `supabase/schema.sql`
2. `supabase/v9_pro_upgrade.sql`
3. `supabase/v11_security_hardening.sql`
4. `supabase/v13_g11_security.sql`

`v11` is required: every auth route calls `consume_rate_limit`, and the app fails
closed with a 503 when it is absent. `v13` creates `dist_auth_tokens`,
`dist_sessions`, `dist_mfa_factors`, `dist_security_audit`, `dist_owner_bootstrap`
and `email_verified_at`. Later `v14`-`v18` are distribution/Beatstore drafts and
are **not** auth dependencies.

## Step 0 — isolation (before anything)

- Confirm the project ref / URL is a **disposable staging** project, never
  production. Confirm `APP_URL`, `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_*` point at
  staging. **Do not print or commit secrets.**
- Take a backup / snapshot and record it. On a brand-new empty project, confirm it.
- Record current migration history (see preflight Section 2).
- Use a rotated staging secret key; never reuse a production key.

## Step 1 — read-only preflight

`supabase/preflight/staging_auth_preflight.sql`

Run once on staging **before** applying anything. Every statement is a SELECT or a
read-only catalog read; nothing writes. It checks:

- **Identity / version** (Section 1): database, role, Postgres version. Verify
  staging out-of-band; the script does not prove which project you are on.
- **Migration history** (Section 2): `supabase_migrations.schema_migrations`
  presence and already-applied versions; which required tables already exist;
  `pgcrypto`. Detects partial application and pre-existing objects that
  `CREATE TABLE IF NOT EXISTS` would silently skip.
- **Column inventory** (Section 3): exact columns of the seven tables the
  migrations create/extend, to catch a pre-existing differently-shaped table.
- **Provider constraints** (Section 4): real name/definition of
  `app_users_provider_check`; confirm v9's `DROP CONSTRAINT` matches; confirm no
  extra check. `app_users` table name required.
- **RLS** (Section 5): `relrowsecurity` on the auth tables.
- **Policies** (Section 6): all current `pg_policies` on `public` + `storage`;
  confirm what schema.sql drops/recreates; confirm nothing unexpected on auth
  tables. Nothing on auth tables is dropped by the migrations.
- **Grants** (Section 7): `anon` / `authenticated` / `service_role` table grants;
  confirm v13 revokes/grants are the only changes.
- **Indexes** (Section 8): existing indexes and name conflicts for
  `app_users_email_credentials_unique`, `app_users_email_idx`,
  `dist_auth_tokens_user_purpose_idx`, `dist_sessions_user_status_idx`,
  `api_rate_limits_window_idx`.
- **Triggers** (Section 9): existing triggers; confirm v13's
  `trg_dist_security_audit_immutable` / `trg_dist_owner_bootstrap_immutable`
  drop-then-recreate is safe.
- **Functions** (Section 10): current body + args of `consume_rate_limit`
  (v11 replaces) and `reject_immutable_update` (v13 replaces); confirm the
  overwrite; confirm `EXECUTE` grants.
- **Buckets** (Section 11): current `public`, `file_size_limit`,
  `allowed_mime_types` for `beat-covers`, `beat-previews`, `beat-masters`,
  `profile-avatars`; confirm schema.sql `ON CONFLICT DO UPDATE` resetting
  `public`, and v9 size updates, are intended. No storage object is touched.
- **Existing data / duplicates** (Section 12): total rows; core-table counts;
  provider distribution; providers outside `google/discord/email`; null
  `provider_user_id`; `provider='email'` with blank email; **duplicate emails
  case-insensitive** for `provider='email'` (must be empty for v9) and across
  all providers (informational); rows already having `password_hash` /
  `email_verified_at`; existing auth-token/session counts.

Sections marked `requires object` only run when Section 2 shows the object (and,
where noted, the column) exists; on a fresh project they are skipped.

## Step 2 — transactional dry run

`supabase/preflight/staging_auth_dry_run.sql`

**Generated.** Regenerate after any migration edit:

```sh
node --experimental-strip-types scripts/build-auth-dry-run.ts
```

Structure: `begin;` -> the four migrations verbatim, in order -> `rollback;`.
There is **no `commit`**. Unlike preflight, this **does issue DDL and write
inside the transaction**; `rollback` undoes everything, but you still need a
disposable staging project and explicit authorization. Run preflight first.

It proves each statement succeeds in order with no missing dependency, duplicate,
constraint conflict, or type mismatch. It does **not** prove existing data is
satisfied on a non-empty re-applied database; read preflight Section 12 output.

## Step 3 — real migration (separate authorization; not part of this artifact)

Only after preflight is clean and backup recorded, apply the four files in order
on staging, then verify objects and re-run the read-only preflight, then perform
a real staging signup -> email verification -> login. **Nothing in these scripts
does that for you, and no production run is authorized.**

## What would be overwritten (classification)

See the audit in `docs/her9al-impl/PROGRESS.md`. Summary:

- `schema.sql`: `DROP POLICY IF EXISTS` + recreate on `public.beats`
  ("public published beats"), `public.licenses` ("public active licenses"),
  `public.albums` ("public published albums"); `ON CONFLICT (id) DO UPDATE` on
  `storage.buckets` setting `public` (and `file_size_limit` /
  `allowed_mime_types` for `profile-avatars`). `CREATE TABLE IF NOT EXISTS`
  does not modify an existing table. `CREATE INDEX IF NOT EXISTS` does not
  redefine an existing index.
- `v9`: `DROP CONSTRAINT IF EXISTS app_users_provider_check` + re-add incl.
  `email`; `CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_credentials_unique`;
  `ADD COLUMN IF NOT EXISTS password_hash`; `UPDATE storage.buckets` size
  limits. No row deleted.
- `v11`: `CREATE OR REPLACE FUNCTION consume_rate_limit`; upsert into
  `api_rate_limits`; bounded `DELETE` of expired rate-limit rows. No app data.
- `v13`: `ADD COLUMN IF NOT EXISTS email_verified_at`; `CREATE TABLE IF NOT
  EXISTS`; `CREATE OR REPLACE FUNCTION reject_immutable_update`; `DROP TRIGGER
  IF EXISTS` + recreate two triggers. No table dropped, renamed, no row rewritten.

No `DROP TABLE`, `TRUNCATE`, `DROP COLUMN`, or application-row `DELETE` anywhere
in the four files.
