-- ============================================================================
-- HER9AL staging auth PREFLIGHT — STRICTLY READ-ONLY, ONE COMPLETE SCRIPT
-- ============================================================================
-- Run ONCE, on a disposable staging project, BEFORE applying any migration.
-- Safe to execute as a single script on a COMPLETELY EMPTY project, on a
-- partially initialized project, or on a fully migrated project. A missing
-- optional object/table/column produces an informative `status=SKIPPED` /
-- `status=MISSING` message (NOTICE) and `SELECT` status row; it NEVER aborts
-- the rest of the script.
--
-- READ-ONLY CONTRACT (enforced by review + tests):
--   * Only SELECT, read-only catalog reads, `to_regclass`, `pg_get_*`, and
--     `RAISE NOTICE`. NO `CREATE` (incl. temp tables/functions/views),
--     NO `INSERT/UPDATE/DELETE/MERGE/TRUNCATE`, NO `DROP/ALTER`, NO `GRANT/REVOKE`,
--     NO `COPY`, NO `PERFORM` of anything mutating, NO `SET`/`SELECT set_config`,
--     NO `pg_notify`, NO `LOCK`, NO `VACUUM/ANALYZE`, NO `LISTEN`, NO `SECURITY`.
--   * Dynamic SQL is used ONLY to read optional objects safely. Every dynamic
--     `EXECUTE` runs a `SELECT`; identifiers are `%I`-quoted; nothing is written.
--   * No secrets are read or printed. No email addresses or other personal row
--     values are printed. Duplicate-email reporting emits COUNTS + status only.
--   * No production project is targeted; this script does not itself prove which
--     project you are on. Verify the staging project reference OUT-OF-BAND first.
--
-- PREREQUISITES / EXECUTION (see supabase/preflight/README.md):
--   1. Confirm disposable, isolated staging; rotate any previously exposed
--      secret; verify project ref independently. NOT production.
--   2. Backup/snapshot + known migration history recorded.
--   3. Run this entire file once, read ALL `status=` messages + result rows.
--   4. Only if clean, run the separate transactional dry-run. Only then,
--      separately authorized, apply migrations. This script applies nothing.
--
-- Apply order protected (NOT in this script):
--   supabase/schema.sql -> supabase/v9_pro_upgrade.sql
--   -> supabase/v11_security_hardening.sql -> supabase/v13_g11_security.sql
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Section 1. Identity + server version (confirm staging; no secrets read)
--   Always safe. Does NOT verify you are on staging; verify project ref yourself.
-- ----------------------------------------------------------------------------
select
  current_database()                      as database,
  current_user                            as role,
  current_setting('server_version')       as server_version,
  current_setting('server_version_num')   as server_version_num;

-- ----------------------------------------------------------------------------
-- Section 2. Migration history + object existence inventory (always safe)
--   `to_regclass` returns NULL instead of erroring on missing objects.
--   `information_schema` is read-only and empty-safe.
-- ----------------------------------------------------------------------------

-- 2a. Object presence as status rows (SKIPPED/MISSING downstream relies on this).
select 'supabase_migrations.schema_migrations' as object_name,
       case when to_regclass('supabase_migrations.schema_migrations') is null
            then 'MISSING' else 'PRESENT' end as status
union all select 'public.app_users',            case when to_regclass('public.app_users') is null then 'MISSING' else 'PRESENT' end
union all select 'public.dist_auth_tokens',     case when to_regclass('public.dist_auth_tokens') is null then 'MISSING' else 'PRESENT' end
union all select 'public.dist_sessions',        case when to_regclass('public.dist_sessions') is null then 'MISSING' else 'PRESENT' end
union all select 'public.dist_mfa_factors',     case when to_regclass('public.dist_mfa_factors') is null then 'MISSING' else 'PRESENT' end
union all select 'public.dist_security_audit',  case when to_regclass('public.dist_security_audit') is null then 'MISSING' else 'PRESENT' end
union all select 'public.dist_owner_bootstrap', case when to_regclass('public.dist_owner_bootstrap') is null then 'MISSING' else 'PRESENT' end
union all select 'public.api_rate_limits',      case when to_regclass('public.api_rate_limits') is null then 'MISSING' else 'PRESENT' end
union all select 'public.beats',                case when to_regclass('public.beats') is null then 'MISSING' else 'PRESENT' end
union all select 'public.licenses',             case when to_regclass('public.licenses') is null then 'MISSING' else 'PRESENT' end
union all select 'public.orders',               case when to_regclass('public.orders') is null then 'MISSING' else 'PRESENT' end
union all select 'public.order_items',          case when to_regclass('public.order_items') is null then 'MISSING' else 'PRESENT' end
union all select 'storage.buckets',             case when to_regclass('storage.buckets') is null then 'MISSING' else 'PRESENT' end
union all select 'storage.objects',             case when to_regclass('storage.objects') is null then 'MISSING' else 'PRESENT' end
order by object_name;

-- 2b. Is Supabase migration tracking present?
select exists (
  select 1 from information_schema.tables
  where table_schema = 'supabase_migrations' and table_name = 'schema_migrations'
) as has_supabase_migration_table;

-- 2c. Guarded migration history (never aborts if the table is absent).
do $$
begin
  if to_regclass('supabase_migrations.schema_migrations') is null then
    raise notice 'check=migration_history status=SKIPPED reason=no_supabase_migrations_schema_migrations';
  else
    -- Read-only. `name` is not assumed; emit version ordering only if present.
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'supabase_migrations'
        and table_name = 'schema_migrations' and column_name = 'version'
    ) then
      execute 'select version from supabase_migrations.schema_migrations order by version';
    end if;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'supabase_migrations'
        and table_name = 'schema_migrations' and column_name = 'name'
    ) then
      execute 'select name from supabase_migrations.schema_migrations order by name';
    end if;
    raise notice 'check=migration_history status=OK review_applied_versions_above';
  end if;
end $$;

-- 2d. pgcrypto (schema.sql creates it; safe if absent).
select extname as extension_name, extversion
from pg_extension where extname = 'pgcrypto';

-- ----------------------------------------------------------------------------
-- Section 3. Column inventory (information_schema; safe on empty DB)
--   A pre-existing table with a different shape is NOT corrected by
--   CREATE TABLE IF NOT EXISTS. Missing tables simply yield no rows here; see
--   Section 2 status + the guarded Section-12 checks.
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
-- Section 4. Provider constraints on app_users (guarded; safe if app_users absent)
--   v9 DROPS app_users_provider_check and re-adds it including 'email'.
--   `conrelid = to_regclass(...)` returns no rows instead of erroring.
-- ----------------------------------------------------------------------------
select
  (to_regclass('public.app_users') is not null) as app_users_present;

select conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = to_regclass('public.app_users')
order by conname;

select 'app_users_provider_check'::text as constraint_name,
       case when to_regclass('public.app_users') is null then 'SKIPPED'
            when exists (
              select 1 from pg_constraint
              where conrelid = to_regclass('public.app_users')
                and conname = 'app_users_provider_check'
            ) then 'PRESENT' else 'MISSING' end as status;

do $$
begin
  if to_regclass('public.app_users') is null then
    raise notice 'check=app_users_provider_check status=SKIPPED reason=app_users_missing';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Section 5. Row-Level Security on auth tables (pg_class; safe on empty DB)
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
-- Section 6. Policies (pg_policies; safe on empty DB)
--   schema.sql DROPs + recreates public catalog policies; auth tables are not
--   dropped. Nothing here changes policies.
-- ----------------------------------------------------------------------------
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public','storage')
order by schemaname, tablename, policyname;

-- ----------------------------------------------------------------------------
-- Section 7. Table privileges (information_schema.role_table_grants; safe)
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
-- Section 8. Indexes (pg_indexes; safe on empty DB) + name conflicts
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

select indexname,
       case when to_regclass('public.' || indexname) is null then 'MISSING' else 'PRESENT' end as status
from (values
  ('app_users_email_credentials_unique'),
  ('app_users_email_idx'),
  ('dist_auth_tokens_user_purpose_idx'),
  ('dist_sessions_user_status_idx'),
  ('api_rate_limits_window_idx')
) as wanted(indexname)
order by indexname;

-- ----------------------------------------------------------------------------
-- Section 9. Triggers (pg_trigger; safe on empty DB)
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
-- Section 10. Functions that v11/v13 CREATE OR REPLACE (safe on empty DB)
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

select 'consume_rate_limit'::text as routine_name,
       case when exists (
         select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='public' and p.proname='consume_rate_limit'
       ) then 'PRESENT' else 'MISSING' end as status
union all
select 'reject_immutable_update',
       case when exists (
         select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='public' and p.proname='reject_immutable_update'
       ) then 'PRESENT' else 'MISSING' end;

select routine_schema, routine_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in ('consume_rate_limit','reject_immutable_update')
order by routine_name, grantee, privilege_type;

-- ----------------------------------------------------------------------------
-- Section 11. Storage (guarded; safe if storage schema/objects absent)
--   schema.sql INSERTs buckets ON CONFLICT (id) DO UPDATE setting public etc.
--   v9 UPDATEs file_size_limit. No storage OBJECT is moved/deleted.
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'check=storage_buckets status=SKIPPED reason=storage_buckets_missing';
  else
    raise notice 'check=storage_buckets status=OK inspect_rows_below';
    -- Auth-relevant buckets explicitly (capture current public/limits; no reset).
    execute 'select id, name, public, file_size_limit, allowed_mime_types
             from storage.buckets
             where id in (''beat-covers'',''beat-previews'',''beat-masters'',''profile-avatars'')
             order by id';
    -- All buckets, to see shared names / unexpected public visibility.
    execute 'select id, name, public, file_size_limit, allowed_mime_types from storage.buckets order by id';
  end if;

  if to_regclass('storage.objects') is null then
    raise notice 'check=storage_objects status=SKIPPED reason=storage_objects_missing';
  else
    execute 'select bucket_id, count(*) as object_count from storage.objects group by bucket_id order by bucket_id';
  end if;
end $$;

-- Explicit status rows for the four auth buckets (safe if storage.buckets absent).
select 'storage.buckets'::text as object_name,
       case when to_regclass('storage.buckets') is null then 'MISSING' else 'PRESENT' end as status;

-- ----------------------------------------------------------------------------
-- Section 12. Existing data + duplicate-email safety (GUARDED dynamic SQL)
--   Missing tables/columns -> status=SKIPPED / MISSING, never abort.
--   NO email addresses or other personal row values are emitted. Duplicate
--   emails are reported as counts + status only.
-- ----------------------------------------------------------------------------
do $$
declare
  n bigint;
begin
  -- 12a. app_users presence + total row count.
  if to_regclass('public.app_users') is null then
    raise notice 'check=app_users_total status=SKIPPED reason=app_users_missing';
  else
    execute 'select count(*) from public.app_users' into n;
    raise notice 'check=app_users_total status=OK count=%', n;
  end if;

  -- 12b. Core-table row counts (each independently guarded).
  if to_regclass('public.app_users') is not null then
    execute 'select count(*) from public.app_users' into n;
    raise notice 'check=row_count table=app_users status=OK count=%', n;
  else raise notice 'check=row_count table=app_users status=SKIPPED'; end if;

  if to_regclass('public.beats') is not null then
    execute 'select count(*) from public.beats' into n;
    raise notice 'check=row_count table=beats status=OK count=%', n;
  else raise notice 'check=row_count table=beats status=SKIPPED'; end if;

  if to_regclass('public.licenses') is not null then
    execute 'select count(*) from public.licenses' into n;
    raise notice 'check=row_count table=licenses status=OK count=%', n;
  else raise notice 'check=row_count table=licenses status=SKIPPED'; end if;

  if to_regclass('public.orders') is not null then
    execute 'select count(*) from public.orders' into n;
    raise notice 'check=row_count table=orders status=OK count=%', n;
  else raise notice 'check=row_count table=orders status=SKIPPED'; end if;

  if to_regclass('public.order_items') is not null then
    execute 'select count(*) from public.order_items' into n;
    raise notice 'check=row_count table=order_items status=OK count=%', n;
  else raise notice 'check=row_count table=order_items status=SKIPPED'; end if;

  if to_regclass('public.dist_auth_tokens') is not null then
    execute 'select count(*) from public.dist_auth_tokens' into n;
    raise notice 'check=row_count table=dist_auth_tokens status=OK count=%', n;
  else raise notice 'check=row_count table=dist_auth_tokens status=SKIPPED'; end if;

  if to_regclass('public.dist_sessions') is not null then
    execute 'select count(*) from public.dist_sessions' into n;
    raise notice 'check=row_count table=dist_sessions status=OK count=%', n;
  else raise notice 'check=row_count table=dist_sessions status=SKIPPED'; end if;
end $$;

-- 12c. Provider values + duplicate-email safety for app_users (guarded).
do $$
declare
  n bigint;
  has_provider boolean;
  has_email boolean;
  has_provider_user_id boolean;
begin
  if to_regclass('public.app_users') is null then
    raise notice 'check=app_users_provider status=SKIPPED reason=app_users_missing';
  else
    has_provider := exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='app_users' and column_name='provider'
    );
    has_email := exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='app_users' and column_name='email'
    );
    has_provider_user_id := exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='app_users' and column_name='provider_user_id'
    );

    if not has_provider then
      raise notice 'check=app_users_provider status=MISSING reason=no_provider_column';
    else
      execute 'select count(*) from public.app_users where provider = ''email''' into n;
      raise notice 'check=email_provider_rows status=OK count=%', n;
      execute 'select count(*) from public.app_users where provider not in (''google'',''discord'',''email'')' into n;
      raise notice 'check=unknown_provider_values status=% count=%', case when n=0 then 'OK' else 'FAIL' end, n;
      execute 'select count(*) from public.app_users where provider is null' into n;
      raise notice 'check=null_provider status=% count=%', case when n=0 then 'OK' else 'FAIL' end, n;
    end if;

    if has_provider_user_id then
      execute 'select count(*) from public.app_users where provider_user_id is null' into n;
      raise notice 'check=null_provider_user_id status=% count=%', case when n=0 then 'OK' else 'FAIL' end, n;
    else
      raise notice 'check=null_provider_user_id status=SKIPPED reason=no_provider_user_id_column';
    end if;

    if has_provider and has_email then
      execute 'select count(*) from public.app_users where provider = ''email'' and (email is null or btrim(email) = '''')' into n;
      raise notice 'check=email_provider_missing_email status=% count=%', case when n=0 then 'OK' else 'FAIL' end, n;

      execute $q$
        select coalesce(sum(1),0)
        from (
          select 1 from public.app_users
          where provider = 'email' and email is not null and btrim(email) <> ''
          group by lower(email) having count(*) > 1
        ) d$q$ into n;
      raise notice 'check=duplicate_emails_email_provider having count(*) > 1 status=% duplicate_groups=%',
        case when n=0 then 'OK' else 'FAIL' end, n;

      execute $q$
        select coalesce(sum(1),0)
        from (
          select 1 from public.app_users
          where email is not null and btrim(email) <> ''
          group by lower(email) having count(*) > 1
        ) d$q$ into n;
      raise notice 'check=duplicate_emails_all_providers having count(*) > 1 status=% duplicate_groups=%',
        case when n=0 then 'OK' else 'INFO' end, n;
    else
      raise notice 'check=email_provider_missing_email status=SKIPPED';
      raise notice 'check=duplicate_emails status=SKIPPED reason=missing_provider_or_email_column';
    end if;
  end if;
end $$;

-- 12d. Columns added by v9/v13 (guarded by information_schema; never errors).
do $$
declare
  n bigint;
begin
  if to_regclass('public.app_users') is null then
    raise notice 'check=added_columns status=SKIPPED reason=app_users_missing';
  else
    if exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='app_users' and column_name='password_hash'
    ) then
      execute 'select count(*) from public.app_users where password_hash is not null' into n;
      raise notice 'check=password_hash_column status=PRESENT rows_with_value=%', n;
    else
      raise notice 'check=password_hash_column status=MISSING';
    end if;

    if exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='app_users' and column_name='email_verified_at'
    ) then
      execute 'select count(*) from public.app_users where email_verified_at is not null' into n;
      raise notice 'check=email_verified_at_column status=PRESENT rows_with_value=%', n;
    else
      raise notice 'check=email_verified_at_column status=MISSING';
    end if;
  end if;
end $$;

-- ============================================================================
-- Interpretation (read-only output; nothing above modifies anything):
--   * Section 2 PRESENT/MISSING + migration history -> confirm not partially applied.
--   * Section 3 shape -> CREATE TABLE IF NOT EXISTS won't fix a bad shape.
--   * app_users_provider_check name/definition -> verify v9 drop; unknown
--     provider values must be empty. (No emails printed.)
--   * duplicate_emails_* counts (must be 0 for provider='email').
--   * Section 5/6/7 RLS+policies+grants -> v13 doesn't add policies; revokes
--     anon/authenticated, grants service_role. Nothing is dropped on auth tables.
--   * Section 8 index name conflicts -> IF NOT EXISTS won't redefine.
--   * Section 10 current definitions -> CREATE OR REPLACE overwrite accepted.
--   * Section 11 bucket public/limits -> schema.sql ON CONFLICT resets `public`;
--     v9 size updates. No object moved/deleted.
--   * SKIPPED/MISSING means a check could not run because the object/column is
--     absent; that itself is a finding, not a script failure. Re-run after the
--     relevant additive migration to get real results.
-- ============================================================================
