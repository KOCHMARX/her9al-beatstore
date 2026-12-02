import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function read(p: string) { return readFileSync(p, 'utf8'); }

test('Google login initiation and callback share one @supabase/ssr PKCE architecture', () => {
  const login = read('app/login/page.tsx');
  const supabase = read('lib/supabase.ts');
  const callback = read('app/auth/callback/page.tsx');

  assert.match(supabase, /createBrowserClient/);
  assert.match(supabase, /@supabase\/ssr/);
  assert.match(login, /getSupabase\(\)/);
  assert.match(login, /signInWithOAuth/);
  assert.match(login, /redirectTo:\s*`\$\{location\.origin\}\/auth\/callback`/);
  assert.match(callback, /@supabase\/ssr|exchangeCodeForSession/);
  // No second independent OAuth implementation on the callback.
  assert.doesNotMatch(callback, /createBrowserClient\(/);
  assert.doesNotMatch(callback, /accounts\.google\.com/);
});

test('callback exchanges code exactly once and redirects only after success', () => {
  const callback = read('app/auth/callback/page.tsx');
  assert.match(callback, /startedRef/);
  assert.match(callback, /if \(startedRef\.current\) return;/);
  assert.match(callback, /startedRef\.current = true;/);
  assert.match(callback, /params\.get\('code'\)/);
  assert.match(callback, /exchangeCodeForSession\(code(,|\))/);
  assert.doesNotMatch(callback, /getSupabase\(\)\.auth\.exchangeCodeForSession/);
  assert.match(callback, /if \(error\) throw error;/);
  assert.match(callback, /router\.replace\('\/'\)/);
  assert.ok(callback.indexOf('router.replace') > callback.indexOf('exchangeCodeForSession'));
  assert.match(callback, /Missing login code/);
  // No OAuth code/token/cookie/secret logging. Temporary diagnostics log only
  // `queryHasCode` boolean, never the `code` value.
  assert.match(callback, /queryHasCode/);
  assert.doesNotMatch(callback, /queryKeys:/);
});

test('server callback persists PKCE verifier/session cookies with @supabase/ssr', () => {
  const actions = read('app/auth/callback/actions.ts');
  assert.match(actions, /^'use server';/);
  assert.match(actions, /createServerClient/);
  assert.match(actions, /@supabase\/ssr/);
  assert.match(actions, /cookies/);
  assert.match(actions, /getAll\(\)/);
  assert.match(actions, /setAll/);
  assert.match(actions, /cookieStore\.set/);
  assert.match(actions, /supabase\.auth\.exchangeCodeForSession\(code\)/);
  // OAuth `code` is never logged or returned; temporary diagnostics are
  // names/flags only.
  assert.doesNotMatch(actions, /console\.(log|error|warn|info)\([^)]*\bcode\s*:/);
  assert.doesNotMatch(actions, /console\.(log|error|warn|info)\([^)]*\bcode\s*[,}]/);
  assert.doesNotMatch(actions, /authorization\s*:/i);
  assert.doesNotMatch(actions, /return\s*\{[^}]*\bcode\b/);
});
