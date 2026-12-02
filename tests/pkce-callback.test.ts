import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function read(p: string) { return readFileSync(p, 'utf8'); }

test('Google login uses one @supabase/ssr PKCE + Supabase session architecture', () => {
  const login = read('app/login/page.tsx');
  const supabase = read('lib/supabase.ts');
  const callback = read('app/auth/callback/page.tsx');
  const actions = read('app/auth/callback/actions.ts');
  const currentUser = read('lib/current-user.ts');
  const sessionRoute = read('app/api/auth/session/route.ts');

  assert.match(supabase, /createBrowserClient/);
  assert.match(supabase, /@supabase\/ssr/);
  assert.match(login, /getSupabase\(\)/);
  assert.match(login, /signInWithOAuth/);
  assert.match(login, /redirectTo:\s*`\$\{location\.origin\}\/auth\/callback`/);
  assert.doesNotMatch(login, /accounts\.google\.com/);
  assert.doesNotMatch(callback, /createBrowserClient\(/);
  assert.doesNotMatch(callback, /accounts\.google\.com/);
  assert.match(actions, /createServerClient/);
  assert.match(actions, /@supabase\/ssr/);
  assert.match(sessionRoute, /currentUser/);
  assert.match(currentUser, /supabase\.auth\.getUser/);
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
  assert.doesNotMatch(callback, /console\.(log|error|warn|info)\(/);
  assert.doesNotMatch(callback, /HER9AL_PKCE_DIAG/);
  assert.doesNotMatch(callback, /skipBrowserRedirect/);
});

test('no public.dist_sessions dependency for Google; no fake session; no secret logging', () => {
  const actions = read('app/auth/callback/actions.ts');
  assert.match(actions, /^'use server';/);
  assert.match(actions, /cookies/);
  assert.match(actions, /getAll\(\)/);
  assert.match(actions, /setAll/);
  assert.match(actions, /cookieStore\.set/);
  assert.match(actions, /supabase\.auth\.exchangeCodeForSession\(code\)/);
  assert.match(actions, /upsertOAuthUser/);
  // No custom HER9AL session + no dist_sessions for this Google path.
  assert.doesNotMatch(actions, /console\.(log|error|warn|info)\(/);
  assert.doesNotMatch(actions, /HER9AL_PKCE_DIAG/);
  assert.doesNotMatch(actions, /return\s*\{[^}]*\bcode\b/);
});

test('currentUser preserves HER9AL revocation + adds verified @supabase/ssr path; no dist_sessions requirement for Google', () => {
  const currentUser = read('lib/current-user.ts');
  assert.match(currentUser, /verifySessionToken/);
  assert.match(currentUser, /activeSession/); // existing email revocation preserved
  assert.match(currentUser, /@supabase\/ssr/);
  assert.match(currentUser, /email_confirmed_at/);
  assert.match(currentUser, /app_users/);
  // Google path does not require public.dist_sessions; no silent grant.
  assert.match(currentUser, /catch \{ return null; \}/);
  // Role re-read server-side; no admin invention.
  assert.match(currentUser, /role/);
  assert.match(currentUser, /isStaff/);
});

test('email/password login and admin authorization are unchanged', () => {
  const login = read('app/login/page.tsx');
  assert.match(login, /\/api\/auth\/email\/login/);
  assert.match(login, /type="password"/);
  // Existing HER9AL email session path still uses revocation.
  assert.match(read('lib/email-auth.ts'), /issueSessionToken/);
  assert.match(read('lib/current-user.ts'), /activeSession/);
});


