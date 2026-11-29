-- ============================================================================
-- HER9AL staging auth PREFLIGHT — READ-ONLY
-- ============================================================================
-- Run ONCE, on a disposable staging project, BEFORE applying any migration.
--
-- Safety contract
--   * Every statement is a SELECT (or read-only catalog read). NOTHING writes.
--   * No secret, key, or row value is printed beyond what a staging operator
--     needs to assess conflicts; no production project is ever targeted.
--   * It does NOT itself check that you are pointed at staging. Verify the
--     project ref / URL out-of-band BEFORE running. If it is production, STOP.
--   * `pg_catalog` / `information_schema` reads never error on missing objects.
--
-- Section grouping
--   Section 1–2 are safe on a completely empty database.
--   Sections marked `requires object` must only be run when section 2 shows the
--   object exists; on a fresh staging project they are simply skipped (and would
--   otherwise raise "relation does not exist", which is itself informative).
--
-- Apply order this preflight protects (separate step, NOT in this script):
--   supabase/schema.sql -> supabase/v9_pro_upgrade.sql
--   -> supabase/v11_security_hardening.sql -> supabase/v13_g11_security.sql
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Section 1. Identity + server version (confirm staging, no secrets read)
-- ----------------------------------------------------------------------------
select
  current_database()            as database,
  current_user                  as role,
  current_setting('server_version') as server_version,
  current_setting('server_version_num') as server_version_num;

-- ----------------------------------------------------------------------------
-- Section 2. Migration history + whether each object already exists
--   Detect pre-existing objects that CREATE TABLE IF NOT EXISTS would silently
--   skip (a shape mismatch would then break the app) and anything v9/v11/v13
--   would DROP / CREATE OR REPLACE / overwrite.
-- ----------------------------------------------------------------------------

-- 2a. Is Supabase migration tracking present, and what has already run?
select exists (
  select 1 from information_schema.tables
  where table_schema = 'supabase_migrations' and table_name = 'schema_migrations'
) as has_supabase_migration_table;

select to_regclass('supabase_migrations.schema_migrations') as migration_table;

-- Run only if has_supabase_migration_table = true:
select version, name
from supabase_migrations.schema_migrations
order by version;

-- 2b. Which required tables already exist?
select
  to_regclass('public.app_users')              as app_users,
  to_regclass('public.dist_auth_tokens')       as dist_auth_tokens,
  to_regclass('public.dist_sessions')          as dist_sessions,
  to_regclass('public.dist_mfa_factors')       as dist_mfa_factors,
  to_regclass('public.dist_security_audit')    as dist_security_audit,
  to_regclass('public.dist_owner_bootstrap')   as dist_owner_bootstrap,
  to_regclass('public.api_rate_limits')        as api_rate_limits,
  to_regclass('public.beats')                  as beats,
  to_regclass('public.licenses')               as licenses,
  to_regclass('public.orders')                 as orders,
  to_regclass('public.order_items')            as order_items,
  to_regclass('storage.buckets')               as storage_buckets;

-- 2c. Existing extension.
select extname as extension_name, extversion
from pg_extension
where extname = 'pgcrypto';

-- ----------------------------------------------------------------------------
-- Section 3. Column inventory for tables the migrations create/extend
--   Compare against what schema.sql/v9/v11/v13 create; a pre-existing table with
--   a different shape is NOT corrected by `CREATE TABLE IF NOT EXISTS`.
-- ----------------------------------------------------------------------------
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'app_users','dist_auth_tokens','dist_sessions','dist_mfa_factors',
    'dist_security_audit','dist_owner_bootstrap','api_rate_limits'
  )
order by table_name, ordinal_position;

-- ----------------------------------------------------------------------------
-- Section 4. Provider constraints on app_users   [requires object app_users]
--   v9 DROPS app_users_provider_check and re-adds it including 'email'.
--   Confirm the real constraint name; an unexpectedly named check would NOT be
--   dropped and would still reject provider='email'. Also confirm no extra check.
-- ----------------------------------------------------------------------------
select conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.app_users'::regclass
order by conname;

-- Specifically: is the expected name present?
select conname
from pg_constraint
where conrelid = 'public.app_users'::regclass and conname = 'app_users_provider_check';

-- ----------------------------------------------------------------------------
-- Section 5. Row-Level Security on auth tables
-- ----------------------------------------------------------------------------
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relname in (
    'app_users','dist_auth_tokens','dist_sessions','dist_mfa_factors',
    'dist_security_audit','dist_owner_bootstrap','api_rate_limits'
  )
order by c.relname;

-- ----------------------------------------------------------------------------
-- Section 6. Policies that already exist (and would be dropped/recreated)
--   schema.sql DROPs + recreates: "public published beats", "public active
--   licenses", "public published albums". v13 owns auth tables. Nothing is
--   dropped on auth tables by the migrations; existing extra policies persist.
-- ----------------------------------------------------------------------------
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public','storage')
order by schemaname, tablename, policyname;

-- ----------------------------------------------------------------------------
-- Section 7. Table privileges (grants) for anon / authenticated / service_role
-- ----------------------------------------------------------------------------
select table_schema, table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema in ('public','storage')
  and table_name in (
    'app_users','dist_auth_tokens','dist_sessions','dist_mfa_factors',
    'dist_security_audit','dist_owner_bootstrap','api_rate_limits',
    'buckets','objects'
  )
order by table_schema, table_name, grantee, privilege_type;

-- ----------------------------------------------------------------------------
-- Section 8. Indexes on relevant tables (names the migrations use are checked)
-- ----------------------------------------------------------------------------
select schemaname, tablename, indexname, indexdef
from pg_indexes
where schemaname in ('public','storage')
  and tablename in (
    'app_users','dist_auth_tokens','dist_sessions','dist_mfa_factors',
    'dist_security_audit','dist_owner_bootstrap','api_rate_limits',
    'buckets','objects'
  )
order by schemaname, tablename, indexname;

-- Index-name conflicts the migrations would hit (CREATE INDEX IF NOT EXISTS
-- silently skips; verify the existing definition matches):
select indexname
from pg_indexes
where schemaname = 'public'
  and indexname in (
    'app_users_email_credentials_unique','app_users_email_idx',
    'dist_auth_tokens_user_purpose_idx','dist_sessions_user_status_idx',
    'api_rate_limits_window_idx'
  )
order by indexname;

-- ----------------------------------------------------------------------------
-- Section 9. Triggers already installed on auth tables
--   v13 DROPs trg_dist_security_audit_immutable / trg_dist_owner_bootstrap_immutable
--   before recreating them. Nothing else is touched.
-- ----------------------------------------------------------------------------
select n.nspname as schema_name, c.relname as table_name, t.tgname, pg_get_triggerdef(t.oid) as definition
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal
order by schema_name, table_name, t.tgname;

-- ----------------------------------------------------------------------------
-- Section 10. Functions that v11 / v13 CREATE OR REPLACE (capture current body)
--   v11 replaces consume_rate_limit; v13 replaces reject_immutable_update.
--   Confirm you accept overwriting any existing definition.
-- ----------------------------------------------------------------------------
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid)             as result_type,
       p.prosecdef                               as security_definer,
       pg_get_functiondef(p.oid)                 as current_definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('consume_rate_limit','reject_immutable_update')
order by p.proname;

-- Function privileges for those functions.
select routine_schema, routine_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in ('consume_rate_limit','reject_immutable_update')
order by routine_name, grantee, privilege_type;

-- ----------------------------------------------------------------------------
-- Section 11. Storage bucket configuration   [Supabase storage schema]
--   schema.sql INSERTs 4 buckets ON CONFLICT (id) DO UPDATE set public=...
--   (and file_size_limit/allowed_mime_types for profile-avatars). Capture
--   current values so an intentional override is not silently reset.
--   v9 UPDATEs file_size_limit for beat-masters (524288000) and beat-previews
--   (104857600). No storage OBJECT is moved or deleted.
-- ----------------------------------------------------------------------------
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('beat-covers','beat-previews','beat-masters','profile-avatars')
order by id;

-- All buckets, to see anything sharing names / unexpected public visibility:
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;

-- Storage object counts per auth-relevant bucket (no overwrite; informational):
select bucket_id, count(*) as object_count
from storage.objects
where bucket_id in ('beat-covers','beat-previews','beat-masters','profile-avatars')
group by bucket_id
order by bucket_id;

-- ----------------------------------------------------------------------------
-- Section 12. Existing data + duplicate-email safety   [requires object app_users]
--   v9 creates UNIQUE INDEX app_users_email_credentials_unique ON
--   app_users(lower(email)) WHERE provider='email'. If any of these return rows,
--   v9 would FAIL; you must clean data separately under authorization first.
-- ----------------------------------------------------------------------------

-- Total existing rows.
select count(*) as app_users_total from public.app_users;

-- Row counts of tables the auth migrations must not disturb.
select 'app_users' as table_name, count(*) as rows from public.app_users
union all select 'beats', count(*) from public.beats
union all select 'licenses', count(*) from public.licenses
union all select 'orders', count(*) from public.orders
union all select 'order_items', count(*) from public.order_items;

-- Provider distribution.
select provider, count(*) as rows from public.app_users group by provider order by provider;

-- Provider values that v9's re-added check would reject (must be empty).
select provider, count(*) as rows
from public.app_users
where provider not in ('google','discord','email')
group by provider
order by provider;

-- Null provider_user_id (unique(provider, provider_user_id) would not stop NULLs
-- in Postgres, but the app cannot match such rows).
select provider, count(*) as rows
from public.app_users
where provider_user_id is null
group by provider
order by provider;

-- provider='email' rows with missing/blank email (would break email login and
-- the partial unique index is on lower(email) where provider='email').
select count(*) as email_provider_rows_missing_email
from public.app_users
where provider = 'email' and (email is null or btrim(email) = '');

-- DUPLICATE EMAILS (case-insensitive) among provider='email' — must be empty
-- for v9 to succeed:
select lower(email) as email, count(*) as rows
from public.app_users
where provider = 'email' and email is not null and btrim(email) <> ''
group by lower(email)
having count(*) > 1
order by rows desc;

-- DUPLICATE EMAILS (case-insensitive) across ALL providers — informational;
-- only provider='email' rows are constrained, but collisions affect login:
select lower(email) as email, count(*) as rows, array_agg(provider order by provider) as providers
from public.app_users
where email is not null and btrim(email) <> ''
group by lower(email)
having count(*) > 1
order by rows desc;

-- Existing state of columns added by v9 / v13 (run only if column exists; see
-- Section 3). Blank lines here mean nothing already populated.
select count(*) as rows_with_password_hash
from public.app_users where password_hash is not null;          -- requires password_hash

select count(*) as rows_with_email_verified_at
from public.app_users where email_verified_at is not null;      -- requires email_verified_at

-- Existing auth-token / session volume (informational; v13 uses CREATE TABLE
-- IF NOT EXISTS, so a pre-existing differently-shaped table would be kept):
select count(*) as dist_auth_tokens_rows from public.dist_auth_tokens;  -- requires object
select count(*) as dist_sessions_rows    from public.dist_sessions;     -- requires object

-- ============================================================================
-- Interpretation (READ-ONLY output; nothing above modifies anything):
--   * has_supabase_migration_table + already-applied versions  -> confirm the
--     four files are not already partially applied; v9/v11/v13 are written to
--     be re-runnable but confirm intent.
--   * pre-existing app_users/auth tables                       -> verify Section 3
--     shape matches what the code expects.
--   * app_users_provider_check actual name/definition          -> verify v9 drop.
--   * duplicate provider='email' lower(email)                   -> MUST be empty.
--   * provider outside {google,discord,email}                   -> MUST be empty.
--   * bucket public/current limits                              -> confirm reset
--     of `public` and size limits is intended before schema.sql/v9.
--   * current consume_rate_limit / reject_immutable_update      -> confirm
--     CREATE OR REPLACE overwrite is intended.
--   * RLS/policies/grants on auth tables                        -> v13 does NOT
--     add policies; it revokes anon/authenticated and grants service_role.
-- ============================================================================
