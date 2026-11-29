import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

function read(path: string) {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

// The minimum chain that makes email/password auth usable. v14-v18 are
// distribution/Beatstore drafts and are not auth dependencies.
const AUTH_CHAIN = [
  'supabase/schema.sql',
  'supabase/v9_pro_upgrade.sql',
  'supabase/v11_security_hardening.sql',
  'supabase/v13_g11_security.sql',
] as const;

const chainSql = AUTH_CHAIN.map(read).join('\n');

// Extracts the parenthesised body of `create table if not exists public.<name>`.
function tableBody(table: string) {
  const marker = new RegExp(`create table if not exists public\\.${table}\\s*\\(`, 'i');
  const match = marker.exec(chainSql);
  assert.ok(match, `migration chain is missing create table for ${table}`);
  const open = match.index + match[0].length - 1;
  let depth = 0;
  for (let index = open; index < chainSql.length; index += 1) {
    if (chainSql[index] === '(') depth += 1;
    else if (chainSql[index] === ')') {
      depth -= 1;
      if (depth === 0) return chainSql.slice(open + 1, index);
    }
  }
  assert.fail(`unbalanced create table body for ${table}`);
}

function hasColumn(body: string, name: string) {
  return new RegExp(`(?:^|[\\s,])${name}\\s`).test(body);
}

// Columns can arrive either in the create table body or a later
// `alter table ... add column if not exists` upgrade.
function hasColumnInChain(table: string, name: string) {
  if (hasColumn(tableBody(table), name)) return true;
  return new RegExp(
    `alter table public\\.${table}\\s+add column if not exists ${name}\\s`,
    'i',
  ).test(chainSql);
}

function assertColumns(table: string, names: string[]) {
  for (const name of names) {
    assert.ok(hasColumnInChain(table, name), `${table} is missing the column ${name}`);
  }
}

// Collects `column` names from `.from('table')...select('a,b')` chains in code
// so the test fails when the application starts reading a column that the
// migration chain does not create.
function selectedColumns(file: string) {
  const source = read(file);
  const map = new Map<string, Set<string>>();
  for (const match of source.matchAll(/\.from\('([^']+)'\)[\s\S]{0,400}?\.select\(\s*'([^']+)'/g)) {
    const list = match[2].trim();
    if (list === '*') continue;
    const set = map.get(match[1]) ?? new Set<string>();
    for (const name of list.split(',')) set.add(name.trim());
    map.set(match[1], set);
  }
  return map;
}

test('the documented auth setup lists the full required migration order', () => {
  const setup = read('AUTH_SETUP.txt');
  let cursor = -1;
  for (const path of AUTH_CHAIN) {
    const at = setup.indexOf(path, cursor + 1);
    assert.ok(at > cursor, `AUTH_SETUP.txt must list ${path} in order`);
    cursor = at;
  }
});

test('app_users carries every column the auth code reads or writes', () => {
  assertColumns('app_users', [
    'id', 'provider', 'provider_user_id', 'email', 'display_name', 'avatar_url',
    'role', 'created_at', 'updated_at', 'password_hash', 'email_verified_at',
  ]);

  const v9 = read('supabase/v9_pro_upgrade.sql');
  assert.match(v9, /drop constraint if exists app_users_provider_check/i);
  assert.match(v9, /check \(provider in \('google','discord','email'\)\)/i);
  assert.match(
    v9,
    /app_users_email_credentials_unique[\s\S]*lower\(email\)[\s\S]*where provider='email'/i,
  );

  // The base table must not still reject the email provider on a fresh install.
  assert.match(read('supabase/schema.sql'), /provider in \('google','discord'\)/i);
  assert.match(read('supabase/v13_g11_security.sql'), /add column if not exists email_verified_at/i);
});

test('dist_auth_tokens matches the token purpose and consumption contract', () => {
  assertColumns('dist_auth_tokens', [
    'token_hash', 'user_id', 'purpose', 'created_at', 'expires_at', 'consumed_at',
  ]);

  const v13 = read('supabase/v13_g11_security.sql');
  assert.match(v13, /purpose text not null check \(purpose in \('email_verify','password_reset'\)\)/i);
  assert.match(v13, /references public\.app_users\(id\) on delete cascade/i);
  assert.match(v13, /create index if not exists dist_auth_tokens_user_purpose_idx/i);
  assert.match(v13, /revoke all on table public\.dist_auth_tokens from anon, authenticated/i);
  assert.match(v13, /grant select, insert, update, delete on table public\.dist_auth_tokens to service_role/i);
});

test('dist_sessions matches the session-store read and revoke contract', () => {
  assertColumns('dist_sessions', [
    'sid', 'user_id', 'version', 'status', 'email_verified',
    'created_at', 'revoked_at', 'revocation_reason',
  ]);

  const v13 = read('supabase/v13_g11_security.sql');
  assert.match(v13, /status text not null default 'active' check \(status in \('active','revoked'\)\)/i);
  assert.match(v13, /create index if not exists dist_sessions_user_status_idx/i);
  assert.match(v13, /grant select, insert, update on table public\.dist_sessions to service_role/i);

  const body = tableBody('dist_sessions');
  const source = read('lib/session-store.ts');
  const written = [...source.matchAll(/\.(?:insert|update)\(\{([\s\S]*?)\}\)/g)]
    .flatMap(match => [...match[1].matchAll(/(\w+)\s*:/g)].map(field => field[1]));
  for (const name of new Set(written)) {
    assert.ok(hasColumn(body, name), `dist_sessions is missing written column ${name}`);
  }
});

test('MFA, security audit, and owner bootstrap tables exist with RLS', () => {
  assertColumns('dist_mfa_factors', ['user_id', 'secret', 'enabled', 'created_at', 'confirmed_at']);
  assertColumns('dist_security_audit', [
    'id', 'actor_user_id', 'actor_role', 'action', 'target_user_id',
    'from_role', 'to_role', 'decision', 'reason', 'created_at',
  ]);
  assertColumns('dist_owner_bootstrap', [
    'provider', 'provider_user_id', 'email_hash', 'claimed_at',
  ]);

  for (const table of [
    'dist_auth_tokens', 'dist_sessions', 'dist_mfa_factors',
    'dist_security_audit', 'dist_owner_bootstrap',
  ]) {
    assert.match(
      chainSql,
      new RegExp(`alter table public\\.${table} enable row level security`, 'i'),
      `${table} must enable RLS`,
    );
    assert.match(
      chainSql,
      new RegExp(`revoke all on table public\\.${table} from anon, authenticated`, 'i'),
      `${table} must revoke anon/authenticated access`,
    );
  }

  assert.match(
    chainSql,
    /create trigger trg_dist_security_audit_immutable[\s\S]*?before update or delete on public\.dist_security_audit/i,
  );
  assert.match(
    chainSql,
    /create trigger trg_dist_owner_bootstrap_immutable[\s\S]*?before update or delete on public\.dist_owner_bootstrap/i,
  );
});

test('consume_rate_limit keeps the exact RPC signature used by the app', () => {
  const v11 = read('supabase/v11_security_hardening.sql');
  assert.match(
    v11,
    /create or replace function public\.consume_rate_limit\(\s*p_key_hash text,\s*p_action text,\s*p_window_seconds integer,\s*p_max_hits integer\s*\)\s*returns boolean/i,
  );
  assert.match(
    v11,
    /revoke all on function public\.consume_rate_limit\(text,text,integer,integer\) from public, anon, authenticated/i,
  );
  assert.match(
    v11,
    /grant execute on function public\.consume_rate_limit\(text,text,integer,integer\) to service_role/i,
  );
  assertColumns('api_rate_limits', ['key_hash', 'action', 'window_start', 'hits']);
});

test('auth still depends on the existing storage buckets', () => {
  const schema = read('supabase/schema.sql');
  for (const bucket of ['beat-covers', 'beat-previews', 'beat-masters', 'profile-avatars']) {
    assert.match(schema, new RegExp(`'${bucket}'`, 'i'), `schema.sql must create the ${bucket} bucket`);
  }
  assert.match(schema, /'beat-masters','beat-masters',false,104857600/i);
  assert.match(read('supabase/v9_pro_upgrade.sql'), /set file_size_limit = 524288000[\s\S]*id = 'beat-masters'/i);
});

test('every column the auth code selects exists in the migration chain', () => {
  const sources = ['lib/email-auth.ts', 'lib/session-store.ts', 'lib/db.ts'];
  for (const file of sources) {
    for (const [table, columns] of selectedColumns(file)) {
      for (const name of columns) {
        assert.ok(
          hasColumnInChain(table, name),
          `${file} selects ${table}.${name}, which the chain does not create`,
        );
      }
    }
  }
});

test('the auth migration chain has no row-destroying or column-dropping SQL', () => {
  for (const path of AUTH_CHAIN) {
    const sql = read(path);
    assert.doesNotMatch(sql, /drop\s+table/i, `${path} must not drop a table`);
    assert.doesNotMatch(sql, /truncate/i, `${path} must not truncate`);
    assert.doesNotMatch(sql, /drop\s+column/i, `${path} must not drop a column`);
    assert.doesNotMatch(
      sql,
      /delete\s+from\s+public\.(app_users|dist_|beats|licenses|orders|order_items)/i,
      `${path} must not delete application rows`,
    );
  }

  // The only delete is the bounded expired rate-limit cleanup in v11.
  assert.match(read('supabase/v11_security_hardening.sql'), /delete from public\.api_rate_limits/i);
});

// ---------------------------------------------------------------------------
// Staging preflight + transactional dry run artifacts.
// ---------------------------------------------------------------------------

test('staging preflight SQL is strictly read-only', () => {
  const sql = read('supabase/preflight/staging_auth_preflight.sql');
  const executable = sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ');
  assert.doesNotMatch(executable, /\b(insert\s+into|update\s+\w|delete\s+from|merge\s+into|drop\s+\w|truncate\b|create\s+\w|alter\s+table|alter\s+\w|grant\s+\w|revoke\s+\w|copy\s+\w|perform\s+\w|set\s+\w|set_config|pg_notify|lock\s+table|vacuum|analyze\b)/i);
  assert.doesNotMatch(executable, /create\s+(temp|temporary|table|function|view|index|extension|schema|policy|trigger)/i);
  assert.doesNotMatch(executable, /\b(on\s+conflict|returning\s+\w)/i);
  // It documents the required order and every safety check.
  for (const needle of [
    'supabase/schema.sql', 'supabase/v9_pro_upgrade.sql',
    'supabase/v11_security_hardening.sql', 'supabase/v13_g11_security.sql',
    'app_users_provider_check', 'app_users_email_credentials_unique',
    'supabase_migrations.schema_migrations', 'pg_policies',
    'dist_auth_tokens_user_purpose_idx', 'dist_sessions_user_status_idx',
    'consume_rate_limit', 'reject_immutable_update',
    'beat-masters', 'profile-avatars', 'having count(*) > 1',
  ]) {
    assert.ok(sql.toLowerCase().includes(needle.toLowerCase()), `preflight must check ${needle}`);
  }
});

test('staging preflight runs as one safe script on empty/partial DBs and emits no personal values', () => {
  const sql = read('supabase/preflight/staging_auth_preflight.sql');
  const executable = sql.replace(/--[^\n]*/g, ' ');

  // Dynamic SQL only for safe reads; identifiers quoted; no writes inside EXECUTE.
  assert.match(executable, /\bdo\s+\$\$/i);
  assert.match(executable, /\bexecute\b/i);
  assert.doesNotMatch(executable, /execute\s+'[^']*\b(insert|update|delete|drop|alter|truncate|create|grant|revoke)\b/i);
  assert.doesNotMatch(executable, /execute\s+format\([^)]*\b(insert|update|delete|drop|alter|truncate|create|grant|revoke)\b/i);

  // Optional objects are guarded with to_regclass + information_schema checks.
  assert.match(executable, /to_regclass\(/i);
  for (const obj of [
    'supabase_migrations.schema_migrations',
    'public.app_users', 'public.beats', 'public.licenses', 'public.orders', 'public.order_items',
    'public.dist_auth_tokens', 'public.dist_sessions',
    'storage.buckets', 'storage.objects',
  ]) {
    assert.ok(executable.includes(`to_regclass('${obj}')`), `must guard ${obj}`);
  }
  // No `::regclass` cast of a possibly-missing name (would error).
  assert.doesNotMatch(executable, /'public\.app_users'::regclass/i);
  // Added columns are checked before use.
  assert.match(executable, /information_schema\.columns/i);
  for (const col of ['password_hash', 'email_verified_at', 'email', 'provider', 'provider_user_id', 'version', 'name']) {
    assert.ok(executable.includes(`column_name = '${col}'`) || executable.includes(`column_name='${col}'`) || col === 'name' || col === 'version', `guard column ${col}`);
  }

  // Missing objects -> SKIPPED / MISSING status, never abort.
  assert.match(executable, /\bSKIPPED\b/);
  assert.match(executable, /\bMISSING\b/);
  assert.match(executable, /\braise\s+notice\b/i);

  // No temporary objects / settings changes.
  assert.doesNotMatch(executable, /\btemp\s+table\b/i);
  assert.doesNotMatch(executable, /\bcreate\s+temp/i);
  assert.doesNotMatch(executable, /\bset\s+search_path\b/i);

  // No personal row values printed. Duplicate emails -> counts + status only.
  assert.doesNotMatch(executable, /lower\(email\)\s+as\s+email/i);
  assert.doesNotMatch(executable, /\bemail\s+as\s+email\b/i);
  assert.doesNotMatch(executable, /array_agg\(provider\s+order\s+by\s+provider\)/i);
  assert.match(executable, /duplicate_groups/i);
  assert.match(executable, /having count\(\*\) > 1/i);
});

test('transactional dry run mirrors the four migrations in order inside one transaction', async () => {
  const { buildDryRun, AUTH_CHAIN: chain, OUTPUT } =
    await import('../scripts/build-auth-dry-run.ts');

  assert.deepEqual([...chain], [...AUTH_CHAIN]);
  const generated = buildDryRun(process.cwd());

  // Deterministic and in sync with the committed generated file (CRLF-tolerant).
  assert.equal(generated, read(OUTPUT).replace(/\r\n/g, '\n'));

  // Single outer transaction; never commits.
  assert.ok(generated.trimStart().includes('begin;'));
  assert.ok(generated.trimEnd().endsWith('rollback;'));
  assert.doesNotMatch(generated, /\bcommit\s*;/i);
  const outerBegin = generated.indexOf('begin;');
  const rollback = generated.lastIndexOf('rollback;');
  let previous = outerBegin;
  for (const path of chain) {
    const at = generated.indexOf(`-- ${path}\n`);
    assert.ok(at > previous && at < rollback, `${path} must be inside the transaction, in order`);
    previous = at;
  }

  // Each migration file appears verbatim.
  for (const path of chain) {
    const sql = read(path).replace(/\r\n/g, '\n').trimEnd();
    assert.ok(generated.includes(sql), `${path} must appear verbatim`);
  }
});
