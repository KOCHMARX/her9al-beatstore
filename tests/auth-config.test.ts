import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { emailAuthConfigurationError, missingEmailAuthEnv } from '../lib/auth-config.ts';
import { verifySessionToken } from '../lib/auth-session.ts';
import { createAuthToken } from '../lib/auth-tokens.ts';
import { loginEmailAccount, registerEmailAccount, resetPasswordWithToken, verifyEmailAccount } from '../lib/email-auth.ts';
import { oauthProviderStatus } from '../lib/oauth-flow.ts';
import { verifyPassword } from '../lib/password.ts';
import { fakeDb } from './fake-db.ts';

process.env.AUTH_SECRET = 'test-auth-secret';

const FAKE_SECRET = 'sb_secret_FAKE_TEST_ONLY_000000000000000000';
const FAKE_PUBLISHABLE = 'sb_publishable_FAKE_TEST_ONLY_000000000000000';

const configuredEnv = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET,
  AUTH_SECRET: 'test-auth-secret',
};

test('missing email auth configuration reports variable names, never values', () => {
  assert.deepEqual(missingEmailAuthEnv({}), [
    'SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)',
    'SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)',
    'AUTH_SECRET',
  ]);

  // NEXT_PUBLIC_SUPABASE_URL is an accepted alias for the server URL.
  assert.deepEqual(
    missingEmailAuthEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co' }),
    ['SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)', 'AUTH_SECRET'],
  );

  const problem = emailAuthConfigurationError({});
  assert.ok(problem);
  assert.equal(problem.code, 'auth_not_configured');
  assert.deepEqual(problem.missing, [
    'SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)',
    'SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)',
    'AUTH_SECRET',
  ]);
  // The actionable message names what to add but must not contain a value.
  assert.match(problem.message, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(problem.message, /SUPABASE_SECRET_KEY/);
  assert.match(problem.message, /\.env\.local/);
  assert.match(problem.message, /restart/i);
});

test('configured email auth has no configuration problem', () => {
  assert.deepEqual(missingEmailAuthEnv(configuredEnv), []);
  assert.equal(emailAuthConfigurationError(configuredEnv), null);
});

test('new Supabase key names and legacy service_role JWTs are accepted', () => {
  const aliasEnv = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: FAKE_SECRET,
    AUTH_SECRET: 'test-auth-secret',
  };
  assert.deepEqual(missingEmailAuthEnv(aliasEnv), []);
  assert.equal(emailAuthConfigurationError(aliasEnv), null);

  const encode = (value: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const legacyServiceRoleJwt = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ role: 'service_role' }),
    'fake-signature',
  ].join('.');
  const legacyEnv = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: legacyServiceRoleJwt,
    AUTH_SECRET: 'test-auth-secret',
  };
  assert.deepEqual(missingEmailAuthEnv(legacyEnv), []);
  assert.equal(emailAuthConfigurationError(legacyEnv), null);
});

test('a publishable key in the server slot is rejected without echoing the key', () => {
  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: FAKE_PUBLISHABLE,
    AUTH_SECRET: 'test-auth-secret',
  };
  const problem = emailAuthConfigurationError(env);
  assert.ok(problem);
  assert.equal(problem.code, 'supabase_key_mismatch');
  assert.deepEqual(problem.missing, ['SUPABASE_SERVICE_ROLE_KEY']);
  assert.match(problem.message, /publishable\/anon/);
  assert.equal(JSON.stringify(problem).includes(FAKE_PUBLISHABLE), false);
});

test('a secret key in a NEXT_PUBLIC_ variable is rejected without echoing the key', () => {
  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_SECRET,
    AUTH_SECRET: 'test-auth-secret',
  };
  const problem = emailAuthConfigurationError(env);
  assert.ok(problem);
  assert.equal(problem.code, 'supabase_key_mismatch');
  assert.deepEqual(problem.missing, ['NEXT_PUBLIC_SUPABASE_ANON_KEY']);
  assert.match(problem.message, /NEXT_PUBLIC_/);
  assert.equal(JSON.stringify(problem).includes(FAKE_SECRET), false);
});

test('OAuth providers stay unavailable until credentials exist and a real test is recorded', () => {
  const credentialsOnly = {
    GOOGLE_CLIENT_ID: 'google-id',
    GOOGLE_CLIENT_SECRET: 'google-secret',
    AUTH_SECRET: 'test-auth-secret',
  };

  const configured = oauthProviderStatus('google', credentialsOnly);
  assert.equal(configured.configured, true);
  assert.equal(configured.tested, false);
  assert.equal(configured.available, false);
  assert.deepEqual(configured.missing, []);

  const verified = oauthProviderStatus('google', { ...credentialsOnly, GOOGLE_OAUTH_VERIFIED: 'true' });
  assert.equal(verified.available, true);

  // Only the exact true flag counts; any other value keeps the button hidden.
  assert.equal(oauthProviderStatus('google', { ...credentialsOnly, GOOGLE_OAUTH_VERIFIED: 'yes' }).available, false);
  assert.equal(oauthProviderStatus('google', { ...credentialsOnly, GOOGLE_OAUTH_VERIFIED: 'TRUE' }).available, false);
  assert.equal(oauthProviderStatus('google', { ...credentialsOnly, GOOGLE_OAUTH_VERIFIED: '' }).available, false);

  const unconfigured = oauthProviderStatus('discord', {});
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.available, false);
  assert.deepEqual(unconfigured.missing, ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'AUTH_SECRET']);
});

function authDb() {
  return fakeDb(
    { app_users: [], dist_auth_tokens: [], dist_sessions: [] },
    { unique: { app_users: ['provider', 'provider_user_id'] } },
  );
}

test('email signup stores a scrypt hash, never the plaintext password', async () => {
  const db = authDb();
  const result = await registerEmailAccount(db, {
    email: 'local-auth-test@example.invalid',
    password: 'correct horse battery',
    displayName: 'Local Test',
  });

  assert.equal(result.kind, 'created');
  if (result.kind !== 'created') return;
  assert.equal(result.user.role, 'customer');
  assert.ok(result.verificationToken.length > 20);

  const row = db.tables.app_users[0];
  assert.equal(row.provider, 'email');
  assert.equal(row.email, 'local-auth-test@example.invalid');
  assert.match(String(row.password_hash), /^scrypt\$[a-f0-9]+\$[a-f0-9]+$/);
  assert.ok(!String(row.password_hash).includes('correct horse battery'));
  assert.equal(verifyPassword('correct horse battery', row.password_hash), true);
  assert.equal(verifyPassword('wrong password', row.password_hash), false);

  // Only a hash of the one-time token is stored.
  const tokenRow = db.tables.dist_auth_tokens[0];
  assert.equal(tokenRow.purpose, 'email_verify');
  assert.notEqual(tokenRow.token_hash, result.verificationToken);
});

test('duplicate email signup is refused without creating a second account', async () => {
  const db = authDb();
  await registerEmailAccount(db, { email: 'dupe@example.invalid', password: 'password-123' });
  const second = await registerEmailAccount(db, { email: 'dupe@example.invalid', password: 'password-456' });
  assert.equal(second.kind, 'exists');
  assert.equal(db.tables.app_users.length, 1);
});

test('login is refused before email verification and works afterwards', async () => {
  const db = authDb();
  const created = await registerEmailAccount(db, {
    email: 'verify-me@example.invalid',
    password: 'password-123',
  });
  assert.equal(created.kind, 'created');
  if (created.kind !== 'created') return;

  const blocked = await loginEmailAccount(db, { email: 'verify-me@example.invalid', password: 'password-123' });
  assert.equal(blocked.kind, 'unverified');

  const verified = await verifyEmailAccount(db, created.verificationToken);
  assert.equal(verified.kind, 'ok');
  if (verified.kind !== 'ok') return;

  const session = verifySessionToken(verified.session.token);
  assert.ok(session);
  assert.equal(session?.provider, 'email');
  assert.equal(session?.email, 'verify-me@example.invalid');
  assert.equal(session?.emailVerified, true);
  assert.ok(db.tables.dist_sessions.some(row => row.sid === verified.session.sid && row.status === 'active'));

  const login = await loginEmailAccount(db, { email: 'verify-me@example.invalid', password: 'password-123' });
  assert.equal(login.kind, 'ok');
  if (login.kind !== 'ok') return;
  assert.equal(verifySessionToken(login.session.token)?.emailVerified, true);

  const wrong = await loginEmailAccount(db, { email: 'verify-me@example.invalid', password: 'not-the-password' });
  assert.equal(wrong.kind, 'invalid');

  // The verification token is single-use.
  const replay = await verifyEmailAccount(db, created.verificationToken);
  assert.equal(replay.kind, 'invalid');

  // Consuming the token must use PostgREST's `.is('consumed_at', null)`; an
  // `.eq(..., null)` filter never matches a NULL column, so the token would
  // never be marked used and replay protection would silently fail.
  const consume = db.calls.find(call => call.op === 'update' && call.table === 'dist_auth_tokens');
  assert.ok(consume);
  assert.ok(consume.filters.some(filter => filter.field === 'consumed_at' && filter.is === true));
});

test('an expired verification token is rejected', async () => {
  const db = authDb();
  const created = await registerEmailAccount(db, {
    email: 'expired@example.invalid',
    password: 'password-123',
  });
  assert.equal(created.kind, 'created');
  if (created.kind !== 'created') return;

  db.tables.dist_auth_tokens[0].expires_at = new Date(Date.now() - 60_000).toISOString();
  const result = await verifyEmailAccount(db, created.verificationToken);
  assert.equal(result.kind, 'invalid');
  assert.equal(db.tables.app_users[0].email_verified_at, undefined);
});

test('one-time token consumption never filters NULL with eq', () => {
  // PostgREST serialises `.eq(column, null)` as `eq.null`, which does not match
  // NULL, so the UPDATE would affect zero rows and the token could be replayed.
  for (const file of ['lib/email-auth.ts', 'app/api/auth/email/reset/route.ts']) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /\.eq\('consumed_at',\s*null\)/, `${file} must not use eq with NULL`);
  }

  // Consumption is centralised in claimAuthToken and must read the affected
  // row back, otherwise a lost race would be treated as success.
  const auth = readFileSync('lib/email-auth.ts', 'utf8');
  assert.match(auth, /\.is\('consumed_at',\s*null\)/);
  assert.match(auth, /\.select\('user_id'\)/);
  assert.match(readFileSync('app/api/auth/email/reset/route.ts', 'utf8'), /resetPasswordWithToken\(/);
});

test('concurrent verification double-submit consumes the token once', async () => {
  const db = authDb();
  const created = await registerEmailAccount(db, {
    email: 'race-verify@example.invalid',
    password: 'password-123',
  });
  assert.equal(created.kind, 'created');
  if (created.kind !== 'created') return;

  const results = await Promise.all([
    verifyEmailAccount(db, created.verificationToken),
    verifyEmailAccount(db, created.verificationToken),
  ]);

  assert.equal(results.filter(result => result.kind === 'ok').length, 1);
  assert.equal(results.filter(result => result.kind === 'invalid').length, 1);
  assert.equal(db.tables.dist_sessions.filter(row => row.status === 'active').length, 1);
  assert.ok(db.tables.app_users[0].email_verified_at);
});

test('concurrent password-reset double-submit changes the password once', async () => {
  const db = authDb();
  const created = await registerEmailAccount(db, {
    email: 'race-reset@example.invalid',
    password: 'original-pass',
  });
  assert.equal(created.kind, 'created');
  if (created.kind !== 'created') return;

  const issued = createAuthToken('password_reset', 3_600);
  db.tables.dist_auth_tokens.push({
    token_hash: issued.tokenHash,
    user_id: db.tables.app_users[0].id,
    purpose: 'password_reset',
    created_at: new Date(issued.createdAt).toISOString(),
    expires_at: new Date(issued.expiresAt).toISOString(),
    consumed_at: null,
  });

  const results = await Promise.all([
    resetPasswordWithToken(db, { token: issued.token, password: 'first-new-pass' }),
    resetPasswordWithToken(db, { token: issued.token, password: 'second-new-pass' }),
  ]);

  assert.equal(results.filter(result => result.kind === 'ok').length, 1);
  assert.equal(results.filter(result => result.kind === 'invalid').length, 1);

  const stored = db.tables.app_users[0].password_hash;
  const winners = [
    verifyPassword('first-new-pass', stored),
    verifyPassword('second-new-pass', stored),
  ];
  assert.equal(winners.filter(Boolean).length, 1);
  assert.equal(verifyPassword('original-pass', stored), false);
  assert.ok(db.tables.dist_auth_tokens.find(row => row.token_hash === issued.tokenHash)?.consumed_at);
});
