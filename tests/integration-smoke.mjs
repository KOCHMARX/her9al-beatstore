import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function waitUntilReady(child, output) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Next server did not become ready.\n${output.join('')}`)), 20_000);
    const onData = chunk => {
      const text = chunk.toString();
      output.push(text);
      if (/Ready in|Ready on/i.test(text)) {
        clearTimeout(timeout);
        child.stdout.off('data', onData);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.once('exit', code => {
      clearTimeout(timeout);
      reject(new Error(`Next server exited before readiness (${code}).\n${output.join('')}`));
    });
  });
}

async function stop(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    new Promise(resolve => setTimeout(resolve, 5_000)),
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

async function startServer(distributionEnabled, { useEnvFile = false, supabaseConfigured = false } = {}) {
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const output = [];
  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  const env = {
    ...process.env,
    APP_URL: origin,
    AUTH_SECRET: 'integration-test-secret-that-is-longer-than-thirty-two-bytes',
    GOOGLE_CLIENT_ID: 'dummy-google-client',
    GOOGLE_CLIENT_SECRET: 'dummy-google-secret',
    GOOGLE_OAUTH_VERIFIED: 'true',
    DISCORD_CLIENT_ID: 'dummy-discord-client',
    DISCORD_CLIENT_SECRET: 'dummy-discord-secret',
    DISCORD_OAUTH_VERIFIED: 'true',
    STRIPE_WEBHOOK_SECRET: 'whsec_integration_test_only',
    SUPABASE_URL: '',
    NEXT_PUBLIC_SUPABASE_URL: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
    SUPABASE_SECRET_KEY: '',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
  };
  if (supabaseConfigured) {
    // Presence and format only. These are fake keys and no request is sent.
    env.SUPABASE_URL = 'https://integration-test.supabase.co';
    env.NEXT_PUBLIC_SUPABASE_URL = 'https://integration-test.supabase.co';
    env.SUPABASE_SECRET_KEY = 'sb_secret_FAKE_INTEGRATION_TEST_000000000000';
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_FAKE_INTEGRATION_TEST_000000';
  }
  if (useEnvFile) delete env.DISTRIBUTION_ENABLED;
  else env.DISTRIBUTION_ENABLED = distributionEnabled;
  const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port)], {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', chunk => output.push(chunk.toString()));
  await waitUntilReady(child, output);
  return { child, origin };
}

const disabled = await startServer('');
try {
  const pages = ['/', '/beats', '/admin', '/login', '/signup', '/library', '/profile'];
  for (const page of pages) {
    const response = await fetch(`${disabled.origin}${page}`, { redirect: 'manual' });
    assert.equal(response.status, 200, `${page} should render with Distribution disabled`);
  }

  const gatedPages = ['/distribution', '/distribution/studio', '/admin/distribution', '/distribution/does-not-exist'];
  for (const page of gatedPages) {
    const response = await fetch(`${disabled.origin}${page}`, { redirect: 'manual' });
    assert.equal(response.status, 404, `${page} must fail closed when Distribution is disabled`);
  }

  const gatedApis = [
    '/api/distribution/artist', '/api/distribution/releases',
    '/api/admin/distribution/rights', '/api/admin/releases',
  ];
  for (const route of gatedApis) {
    const response = await fetch(`${disabled.origin}${route}`, { redirect: 'manual' });
    assert.equal(response.status, 404, `${route} must fail closed when Distribution is disabled`);
  }
  const gatedPost = await fetch(`${disabled.origin}/api/distribution/upload`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: '{}',
  });
  assert.equal(gatedPost.status, 404, 'distribution upload must fail closed when disabled');

  const config = await fetch(`${disabled.origin}/api/public-config`);
  assert.equal(config.status, 200);
  assert.match(config.headers.get('cache-control') || '', /no-store/i);
  assert.deepEqual(await config.json(), { distributionEnabled: false });

  const home = await (await fetch(`${disabled.origin}/`)).text();
  assert.equal(home.includes('Open Distribution Room'), false, 'homepage must not advertise a disabled feature');
  assert.equal(home.includes('>Distribution</a>'), false, 'navigation must not advertise a disabled feature');

  const headers = await fetch(`${disabled.origin}/`);
  assert.equal(headers.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.headers.get('x-frame-options'), 'DENY');
  assert.equal(headers.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
} finally {
  await stop(disabled.child);
}

const enabled = await startServer('true', { supabaseConfigured: true });
try {
  const pages = ['/', '/beats', '/distribution', '/distribution/studio', '/admin', '/admin/distribution', '/login', '/signup', '/library', '/profile'];
  for (const page of pages) {
    const response = await fetch(`${enabled.origin}${page}`, { redirect: 'manual' });
    assert.equal(response.status, 200, `${page} should render when Distribution is enabled`);
  }

  const config = await fetch(`${enabled.origin}/api/public-config`);
  assert.deepEqual(await config.json(), { distributionEnabled: true });

  const home = await (await fetch(`${enabled.origin}/`)).text();
  assert.match(home, /Open Distribution Room/, 'homepage promo should return when enabled');

  const landing = await (await fetch(`${enabled.origin}/distribution`)).text();
  assert.match(landing, /GET YOUR RELEASE/, 'Distribution landing should render when enabled');
  assert.match(landing, /manual delivery through a licensed distributor/i);
  assert.match(landing, /royalty statements, rates, splits and payouts are not available here/i);

  const invalid = await fetch(`${enabled.origin}/distribution/does-not-exist`, { redirect: 'manual' });
  assert.equal(invalid.status, 404, 'unknown Distribution routes must stay 404 when enabled');

  const protectedGets = ['/api/profile', '/api/library', '/api/admin/beats', '/api/distribution/artist', '/api/distribution/releases', '/api/admin/releases'];
  for (const route of protectedGets) {
    const response = await fetch(`${enabled.origin}${route}`, { redirect: 'manual' });
    assert.ok(response.status === 401 || response.status === 403, `${route} should require authentication (got ${response.status})`);
  }

  const protectedPosts = ['/api/checkout', '/api/distribution/upload', '/api/library/claim-free', '/api/admin/licenses', '/api/admin/distribution/rights'];
  for (const route of protectedPosts) {
    const response = await fetch(`${enabled.origin}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: '{}',
      redirect: 'manual',
    });
    assert.equal(response.status, 401, `${route} should require authentication`);
  }

  const session = await fetch(`${enabled.origin}/api/auth/session`);
  assert.equal(session.status, 200);
  assert.deepEqual(await session.json(), { user: null });

  const providers = await fetch(`${enabled.origin}/api/auth/providers`);
  assert.equal(providers.status, 200);
  const providerStatus = await providers.json();
  assert.deepEqual(providerStatus.email.missing, [], 'configured email auth reports no missing names');
  assert.equal(providerStatus.google.available, true, 'a tested provider with DB config should be available');
  assert.equal(providerStatus.discord.available, true, 'a tested provider with DB config should be available');
  assert.equal(JSON.stringify(providerStatus).includes('dummy-google-secret'), false, 'provider secrets must never be returned');
  assert.equal(JSON.stringify(providerStatus).includes('integration-test-service-role-key'), false, 'service-role values must never be returned');

  for (const provider of ['google', 'discord']) {
    const response = await fetch(`${enabled.origin}/api/auth/${provider}`, { redirect: 'manual' });
    assert.equal(response.status, 307, `${provider} should initiate OAuth`);
    const location = new URL(response.headers.get('location'));
    assert.equal(location.hostname, provider === 'google' ? 'accounts.google.com' : 'discord.com');
    assert.equal(location.searchParams.get('redirect_uri'), `${enabled.origin}/api/auth/${provider}/callback`);
    assert.ok(location.searchParams.get('state'));
    const cookie = response.headers.get('set-cookie') || '';
    assert.match(cookie, new RegExp(`her9al_${provider}_state=`));
    assert.match(cookie, /Path=\//i);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=lax/i);

    const invalid = await fetch(`${enabled.origin}/api/auth/${provider}/callback?code=bad&state=bad`, { redirect: 'manual' });
    assert.equal(invalid.status, 307, `${provider} should reject an invalid state`);
    const invalidLocation = new URL(invalid.headers.get('location'), enabled.origin);
    assert.equal(invalidLocation.pathname, '/login');
    assert.equal(invalidLocation.searchParams.get('error'), `${provider}_state`);
    assert.match(invalid.headers.get('set-cookie') || '', /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
  }

  const crossSite = await fetch(`${enabled.origin}/api/auth/email/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://attacker.invalid' },
    body: JSON.stringify({ email: 'artist@example.com', password: 'not-a-real-password' }),
  });
  assert.equal(crossSite.status, 403);

  const badWebhook = await fetch(`${enabled.origin}/api/stripe/webhook`, {
    method: 'POST',
    headers: { 'stripe-signature': 't=1,v1=invalid' },
    body: '{}',
  });
  assert.equal(badWebhook.status, 400);

  const headers = await fetch(`${enabled.origin}/distribution`);
  assert.equal(headers.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.headers.get('x-frame-options'), 'DENY');
  assert.equal(headers.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

} finally {
  await stop(enabled.child);
}

// Regression for the reported localhost failure: the flag must work from a
// real .env.local in the project root, not only from a process environment
// variable. The file is temporarily installed and always restored.
const envPath = path.join(process.cwd(), '.env.local');
const backupPath = path.join(os.tmpdir(), `her9al-env-local-${process.pid}.bak`);
const hadEnvFile = fs.existsSync(envPath);
if (hadEnvFile) fs.copyFileSync(envPath, backupPath);
let fromEnvFile;
try {
  fs.writeFileSync(envPath, 'DISTRIBUTION_ENABLED=true\n');
  fromEnvFile = await startServer('', { useEnvFile: true });
  const config = await fetch(`${fromEnvFile.origin}/api/public-config`);
  assert.deepEqual(await config.json(), { distributionEnabled: true });
  const landing = await fetch(`${fromEnvFile.origin}/distribution`);
  assert.equal(landing.status, 200, '.env.local should make /distribution accessible');
  assert.match(await landing.text(), /GET YOUR RELEASE/);
  const studio = await fetch(`${fromEnvFile.origin}/distribution/studio`);
  assert.equal(studio.status, 200, '.env.local should make /distribution/studio accessible');
  const studioApi = await fetch(`${fromEnvFile.origin}/api/distribution/releases`, { redirect: 'manual' });
  assert.ok(studioApi.status === 401 || studioApi.status === 403, 'studio API must still require artist identity');
  const adminApi = await fetch(`${fromEnvFile.origin}/api/admin/releases`, { redirect: 'manual' });
  assert.ok(adminApi.status === 401 || adminApi.status === 403, 'staff API must still require authorization');
  const providers = await fetch(`${fromEnvFile.origin}/api/auth/providers`);
  assert.equal(providers.status, 200);
  const providerStatus = await providers.json();
  assert.equal(providerStatus.email.available, false, 'email auth must be unavailable without Supabase config');
  assert.ok(providerStatus.email.missing.includes('SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)'));
  assert.ok(providerStatus.email.missing.includes('SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)'));
  assert.equal(providerStatus.google.available, false, 'OAuth cannot be available without the user database');
  assert.equal(providerStatus.discord.available, false, 'OAuth cannot be available without the user database');

  for (const route of ['signup', 'login']) {
    const response = await fetch(`${fromEnvFile.origin}/api/auth/email/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ email: 'local-auth-test@example.invalid', password: 'password-123' }),
    });
    assert.equal(response.status, 503, `${route} must fail closed without Supabase config`);
    const body = await response.json();
    assert.equal(body.code, 'auth_not_configured');
    assert.ok(Array.isArray(body.missing));
    assert.ok(body.missing.includes('SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)'));
    assert.equal(JSON.stringify(body).includes('dummy-google-secret'), false, 'provider secrets must never be returned');
  }

  const invalid = await fetch(`${fromEnvFile.origin}/distribution/does-not-exist`, { redirect: 'manual' });
  assert.equal(invalid.status, 404, 'invalid Distribution routes must stay 404');
  for (const beatstorePage of ['/', '/beats', '/library', '/profile']) {
    const response = await fetch(`${fromEnvFile.origin}${beatstorePage}`, { redirect: 'manual' });
    assert.equal(response.status, 200, `${beatstorePage} must keep working with Distribution enabled from .env.local`);
  }
} finally {
  if (fromEnvFile) await stop(fromEnvFile.child);
  if (hadEnvFile) {
    fs.copyFileSync(backupPath, envPath);
    fs.unlinkSync(backupPath);
  } else if (fs.existsSync(envPath)) {
    fs.unlinkSync(envPath);
  }
}

console.log(`Integration smoke passed: default-off 404 gate, env.local enabled pages, protected APIs, OAuth state, CSRF, webhook, and headers.`);
