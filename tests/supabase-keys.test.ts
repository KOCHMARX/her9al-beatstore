import assert from 'node:assert/strict';
import test from 'node:test';
import { createBrowserClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import {
  classifySupabaseKey,
  resolveSupabaseBrowserKey,
  resolveSupabaseServerKey,
  supabaseKeyProblems,
} from '../lib/supabase-keys.ts';

const FAKE_PUBLISHABLE = 'sb_publishable_FAKE_TEST_ONLY_000000000000000';
const FAKE_SECRET = 'sb_secret_FAKE_TEST_ONLY_000000000000000000';

function jwt(role: string): string {
  const encode = (value: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ role }),
    'fake-signature',
  ].join('.');
}

test('new and legacy Supabase key formats are classified without decoding errors', () => {
  assert.equal(classifySupabaseKey(FAKE_PUBLISHABLE), 'publishable');
  assert.equal(classifySupabaseKey(FAKE_SECRET), 'secret');
  assert.equal(classifySupabaseKey(jwt('anon')), 'legacy_anon');
  assert.equal(classifySupabaseKey(jwt('service_role')), 'legacy_service_role');
  assert.equal(classifySupabaseKey(jwt('authenticated')), 'legacy_jwt_unknown');
  assert.equal(classifySupabaseKey('not-a-key'), 'unknown');
  assert.equal(classifySupabaseKey(''), 'unknown');
});

test('server and browser key aliases resolve in documented precedence order', () => {
  assert.deepEqual(
    resolveSupabaseServerKey({ SUPABASE_SECRET_KEY: FAKE_SECRET }),
    { name: 'SUPABASE_SECRET_KEY', value: FAKE_SECRET, kind: 'secret' },
  );
  assert.deepEqual(
    resolveSupabaseServerKey({
      SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET,
      SUPABASE_SECRET_KEY: 'sb_secret_SECOND_FAKE',
    }),
    { name: 'SUPABASE_SERVICE_ROLE_KEY', value: FAKE_SECRET, kind: 'secret' },
  );
  assert.deepEqual(
    resolveSupabaseBrowserKey({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: FAKE_PUBLISHABLE }),
    { name: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', value: FAKE_PUBLISHABLE, kind: 'publishable' },
  );
  assert.equal(resolveSupabaseServerKey({}), null);
  assert.equal(resolveSupabaseBrowserKey({}), null);
});

test('key-slot mistakes are reported without exposing key values', () => {
  const publicInServer = supabaseKeyProblems({ SUPABASE_SERVICE_ROLE_KEY: FAKE_PUBLISHABLE });
  assert.equal(publicInServer.length, 1);
  assert.equal(publicInServer[0].code, 'server_key_is_public');
  assert.equal(publicInServer[0].severity, 'error');
  assert.equal(JSON.stringify(publicInServer).includes(FAKE_PUBLISHABLE), false);

  const secretInPublic = supabaseKeyProblems({
    SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_SECRET,
  });
  assert.equal(secretInPublic.some(problem => problem.code === 'secret_key_in_public_env'), true);
  assert.equal(JSON.stringify(secretInPublic).includes(FAKE_SECRET), false);

  // Any NEXT_PUBLIC_ variable is checked, not only the two known names.
  const customPublic = supabaseKeyProblems({ NEXT_PUBLIC_CUSTOM_KEY: FAKE_SECRET });
  assert.equal(customPublic.some(problem => problem.code === 'secret_key_in_public_env'), true);
  assert.equal(JSON.stringify(customPublic).includes(FAKE_SECRET), false);

  const unknown = supabaseKeyProblems({ SUPABASE_SECRET_KEY: 'not-a-known-format' });
  assert.equal(unknown[0].code, 'unknown_server_key');
  assert.equal(unknown[0].severity, 'warning');
});

test('installed supabase-js accepts the new publishable and secret key prefixes', () => {
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  assert.doesNotThrow(() => createClient('https://example.supabase.co', FAKE_PUBLISHABLE, options));
  assert.doesNotThrow(() => createClient('https://example.supabase.co', FAKE_SECRET, options));
  assert.doesNotThrow(() => createBrowserClient('https://example.supabase.co', FAKE_PUBLISHABLE));
});

test('the new-format secret key is passed through the apikey header', async () => {
  let headers: Headers | null = null;
  const client = createClient('https://example.supabase.co', FAKE_SECRET, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (_input, init) => {
        headers = new Headers(init?.headers);
        return new Response('[]', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    },
  });

  const { error } = await client.from('app_users').select('id');
  assert.equal(error, null);
  assert.ok(headers);
  assert.equal((headers as Headers).get('apikey'), FAKE_SECRET);
});
