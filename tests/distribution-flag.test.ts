import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { parseDistributionFlag } from '../lib/distribution-flag.ts';

function read(relativePath: string) {
  return readFileSync(join(process.cwd(), relativePath), 'utf8');
}

test('distribution flag is server-owned, exact-value and off by default', () => {
  assert.equal(parseDistributionFlag(undefined), false);
  assert.equal(parseDistributionFlag(''), false);
  assert.equal(parseDistributionFlag('1'), false);
  assert.equal(parseDistributionFlag('yes'), false);
  assert.equal(parseDistributionFlag('false'), false);
  assert.equal(parseDistributionFlag(' TRUE '), true);
  assert.equal(parseDistributionFlag('true'), true);
});

test('middleware fails closed for every distribution page and API', () => {
  const source = read('middleware.ts');
  for (const route of [
    '/distribution/:path*',
    '/admin/distribution/:path*',
    '/api/distribution/:path*',
    '/api/admin/distribution/:path*',
    '/api/admin/releases',
  ]) {
    assert.ok(source.includes(route), `missing middleware matcher for ${route}`);
  }
  assert.match(source, /parseDistributionFlag\(process\.env\.DISTRIBUTION_ENABLED\)/);
  assert.match(source, /new NextResponse\(['"]Not Found['"],[\s\S]{0,160}status:\s*404/);
  assert.equal(/NEXT_PUBLIC_DISTRIBUTION/.test(source), false);
});

test('navigation and homepage never advertise a disabled feature', () => {
  const header = read('components/SiteHeader.tsx');
  assert.match(header, /distributionEnabled/);
  assert.match(header, /\/api\/public-config/);
  assert.match(header, /\{distributionEnabled && [\s\S]*href=["']\/distribution["']/);

  const home = read('app/page.tsx');
  assert.match(home, /isDistributionEnabled\(\)/);
  assert.match(home, /\{distributionEnabled && [\s\S]*NEW · DISTRIBUTION/);

  const configRoute = read('app/api/public-config/route.ts');
  assert.match(configRoute, /isDistributionEnabled\(\)/);
  assert.match(configRoute, /no-store/i);
});

test('flag template documents default-off server-only configuration', () => {
  const example = read('.env.example');
  assert.match(example, /^DISTRIBUTION_ENABLED=\s*$/m);
  assert.match(example, /leave unset for default-off/i);
  assert.equal(example.includes('NEXT_PUBLIC_DISTRIBUTION'), false);
});

test('local setup documents the exact .env.local file, port check and restart rule', () => {
  const readme = read('README.md');
  const setup = read('DISTRIBUTION_SETUP.txt');
  const smoke = read('tests/integration-smoke.mjs');

  for (const source of [readme, setup]) {
    assert.ok(source.includes('DISTRIBUTION_ENABLED=true'));
    assert.match(source, /RESTART REQUIRED/i);
    assert.equal(source.includes('NEXT_PUBLIC_DISTRIBUTION=true'), false);
  }
  assert.match(setup, /netstat -ano \| findstr :3000/);
  assert.match(setup, /Create \.env\.local in the\s+active project directory/);
  assert.ok(readme.includes('cd C:\\Users\\user\\Downloads\\HER9AL-GITHUB'));
  assert.ok(smoke.includes('useEnvFile'));
  assert.ok(smoke.includes('.env.local should make /distribution accessible'));
});
