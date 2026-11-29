import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  classifySupabaseKey,
  resolveSupabaseBrowserKey,
  resolveSupabaseServerKey,
  supabaseKeyProblems,
} from '../lib/supabase-keys.ts';

// Loads .env.local for local verification. Existing process environment values
// are left in place. This script prints labels and booleans only; it never
// prints a URL value, key value, or secret.
const envPath = path.join(process.cwd(), '.env.local');
if (existsSync(envPath)) {
  if (typeof process.loadEnvFile !== 'function') {
    console.error('This Node version cannot load .env.local. Use Node 20.12+ or export the variables first.');
    process.exit(1);
  }
  try {
    process.loadEnvFile(envPath);
  } catch {
    console.error('Could not load .env.local. Check that it is readable and well-formed.');
    process.exit(1);
  }
} else {
  console.log('.env.local: not found (using process environment)');
}

const env = process.env;

function urlState(value) {
  const raw = (value || '').trim();
  if (!raw) return { label: 'MISSING', ok: false };
  try {
    const parsed = new URL(raw);
    const local = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
    if (parsed.protocol === 'https:') return { label: 'present (https)', ok: true };
    if (parsed.protocol === 'http:' && local) return { label: 'present (local http)', ok: true };
    return { label: 'present (unsupported scheme)', ok: false };
  } catch {
    return { label: 'present (invalid URL)', ok: false };
  }
}

const keyLabels = {
  publishable: 'sb_publishable_...',
  secret: 'sb_secret_...',
  legacy_anon: 'legacy anon JWT',
  legacy_service_role: 'legacy service_role JWT',
  legacy_jwt_unknown: 'legacy JWT with an unexpected role',
  unknown: 'unrecognized format',
};

const url = urlState(env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL);
const server = resolveSupabaseServerKey(env);
const browser = resolveSupabaseBrowserKey(env);
const authSecretPresent = Boolean((env.AUTH_SECRET || '').trim());
const problems = supabaseKeyProblems(env);
const errors = problems.filter(problem => problem.severity === 'error');
const secretInPublic = problems.some(problem => problem.code === 'secret_key_in_public_env');

console.log('Supabase configuration check (no values are printed)');
console.log(`Project URL: ${url.label}`);
console.log(
  `Server key: ${server ? `present via ${server.name} (${keyLabels[classifySupabaseKey(server.value)]})` : 'MISSING'}`,
);
console.log(
  `Browser key: ${browser ? `present via ${browser.name} (${keyLabels[classifySupabaseKey(browser.value)]})` : 'MISSING'}`,
);
console.log(`AUTH_SECRET: ${authSecretPresent ? 'present' : 'MISSING'}`);
console.log(`Secret key in public env: ${secretInPublic ? 'YES (fix required)' : 'no'}`);

if (!browser) {
  console.log('Warning: browser key is missing; lib/supabase.ts getSupabase() will throw if it is used.');
}
for (const problem of problems) {
  console.log(`- [${problem.severity}] ${problem.message}`);
}

if (!url.ok || !server || !authSecretPresent || errors.length) {
  console.log('Result: NOT READY');
  process.exit(1);
}

console.log('Result: OK');
