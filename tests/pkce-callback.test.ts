import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function read(p: string) { return readFileSync(p, 'utf8'); }

test('Google login initiation and callback share one @supabase/ssr PKCE + HER9AL session architecture', () => {
  const login = read('app/login/page.tsx');
  const supabase = read('lib/supabase.ts');
  const callback = read('app/auth/callback/page.tsx');
  const actions = read('app/auth/callback/actions.ts');

  assert.match(supabase, /createBrowserClient/);
  assert.match(supabase, /@supabase\/ssr/);
  assert.match(login, /getSupabase\(\)/);
  assert.match(login, /signInWithOAuth/);
  assert.match(login, /redirectTo:\s*`\$\{location\.origin\}\/auth\/callback`/);
  // No second independent OAuth implementation; no accounts.google.com call.
  assert.doesNotMatch(callback, /createBrowserClient\(/);
  assert.doesNotMatch(callback, /accounts\.google\.com/);
  assert.doesNotMatch(login, /accounts\.google\.com/);
  // Server SSR callback.
  assert.match(actions, /createServerClient/);
  assert.match(actions, /@supabase\/ssr/);
});

test('callback exchanges code exactly once and redirects only after success', () => {
  const callback = read('app/auth/callback/page.tsx');
  assert.match(callback, /startedRef/);
  assert.match(callback, /if \(startedRef\.current\) return;/);
  assert.match(callback, /startedRef\.current = true;/);
  assert.match(callback, /params\.get\('code'\)/);
  assert.match(callback, /exchangeCodeForSession\(code\)/);
  assert.match(callback, /if \(error\) throw error;/);
  assert.match(callback, /router\.replace\('\/'\)/);
  assert.ok(callback.indexOf('router.replace') > callback.indexOf('exchangeCodeForSession'));
  assert.match(callback, /Missing login code/);
  assert.match(callback, /catch/);
  assert.match(callback, /setMessage\(e\?\.message \|\| 'Login failed\.'\)/); // no indefinite Signing you in
  // No OAuth code/token/cookie/secret logging; no temporary diagnostics.
  assert.doesNotMatch(callback, /console\.(log|error|warn|info)\(/);
  assert.doesNotMatch(callback, /HER9AL_PKCE_DIAG/);
  assert.doesNotMatch(callback, /skipBrowserRedirect/);
});

test('server callback persists PKCE + creates HER9AL session', () => {
  const actions = read('app/auth/callback/actions.ts');
  assert.match(actions, /^'use server';/);
  assert.match(actions, /cookies/);
  assert.match(actions, /getAll\(\)/);
  assert.match(actions, /setAll/);
  assert.match(actions, /cookieStore\.set/);
  assert.match(actions, /supabase\.auth\.exchangeCodeForSession\(code\)/);
  // HER9AL own session, not just Supabase auth.
  assert.match(actions, /upsertOAuthUser/);
  assert.match(actions, /issueSessionToken/);
  assert.match(actions, /sessionCookie\.name/);
  assert.match(actions, /sessionCookie\.options/);
  assert.match(actions, /her9al_session/);
  assert.match(actions, /email_confirmed_at/);
  // No logging; no `code` returned; no secret; no admin/db/Distribution change.
  assert.doesNotMatch(actions, /console\.(log|error|warn|info)\(/);
  assert.doesNotMatch(actions, /HER9AL_PKCE_DIAG/);
  assert.doesNotMatch(actions, /return\s*\{[^}]*\bcode\b/);
  assert.doesNotMatch(read('app/login/page.tsx'), /HER9AL_PKCE_DIAG/);
});

test('email/password login remains untouched', () => {
  const login = read('app/login/page.tsx');
  assert.match(login, /\/api\/auth\/email\/login/);
  assert.match(login, /type="password"/);
});
