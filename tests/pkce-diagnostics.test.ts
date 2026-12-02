import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cookiePresent, pkceStorageKey, pkceVerifierCookieName } from '../lib/pkce-diagnostics.ts';

function read(p: string) { return readFileSync(p, 'utf8'); }

test('PKCE verifier name/storage key derive from Supabase project ref', () => {
  const url = 'https://kexsqnidatfbzcflilrn.supabase.co';
  assert.equal(pkceStorageKey(url), 'sb-kexsqnidatfbzcflilrn-auth-token');
  assert.equal(pkceVerifierCookieName(url), 'sb-kexsqnidatfbzcflilrn-auth-token-code-verifier');
  assert.equal(pkceVerifierCookieName('not a url'), 'sb-unknown-auth-token-code-verifier');
});

test('cookiePresent reports name presence only, incl chunks; never value', () => {
  const name = 'sb-kexsqnidatfbzcflilrn-auth-token-code-verifier';
  assert.equal(cookiePresent(`${name}=SECRET; other=1`, name), true);
  assert.equal(cookiePresent(`other=1; ${name}.0=SECRET`, name), true);
  assert.equal(cookiePresent('other=1', name), false);
  // Returns boolean, not value.
  assert.equal(typeof cookiePresent(`${name}=SECRET`, name), 'boolean');
});

test('diagnostics log names/flags only; no codes, cookie values, headers, secrets', () => {
  const login = read('app/login/page.tsx');
  const callback = read('app/auth/callback/page.tsx');
  const actions = read('app/auth/callback/actions.ts');

  assert.match(login, /HER9AL_PKCE_DIAG/);
  assert.match(login, /verifierCookieExists/);
  assert.match(login, /skipBrowserRedirect:\s*true/);
  assert.match(login, /window\.location\.assign\(data\.url\)/);
  // No raw cookie value output.
  assert.doesNotMatch(login, /console\.(info|log|error)\([^)]*document\.cookie/);

  assert.match(callback, /HER9AL_PKCE_DIAG/);
  assert.match(callback, /queryHasCode:\s*!!code/); // never `code` value
  assert.doesNotMatch(callback, /queryKeys:/);
  assert.match(callback, /startedRef/);

  assert.match(actions, /verifierCookieInCookieStore/);
  assert.match(actions, /verifierCookieInIncomingHeader/);
  assert.match(actions, /expectedStorageKey/);
  assert.match(actions, /exchangeStarting/);
  assert.match(actions, /exchange_result/);
  // `code` never logged; no auth header; no secret; no cookie value.
  assert.doesNotMatch(actions, /console\.(info|log|error)\([^)]*\bcode\b/);
  assert.doesNotMatch(actions, /authorization/i);
  assert.doesNotMatch(actions, /incomingCookieHeader[,\s}]*\}/);
});

