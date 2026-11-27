import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

function read(relativePath: string) {
  return readFileSync(join(process.cwd(), relativePath), 'utf8');
}

test('Distribution pages exist at the documented App Router URLs', () => {
  const landing = read('app/distribution/page.tsx');
  const studio = read('app/distribution/studio/page.tsx');
  const admin = read('app/admin/distribution/page.tsx');

  assert.match(landing, /title: 'HER9AL Distribution/);
  assert.match(landing, /href="\/distribution\/studio"/);
  assert.match(landing, /manual delivery through a licensed distributor/i);
  assert.match(landing, /royalty statements, rates, splits and payouts are not available here/i);
  assert.match(studio, /'use client'/);
  assert.match(studio, /href|fetch\('\/api\/distribution\/artist'/);
  assert.match(studio, /STATUS_LABEL\[r\.status\]/);
  assert.match(studio, /manual through a licensed distributor/i);
  assert.match(studio, /Royalty rates, statements, splits and payouts are not available or calculated here/i);
  assert.match(admin, /'use client'/);
  assert.match(admin, /\/api\/admin\/distribution\/rights/);
});

test('navigation links are flag-gated and never expose a disabled feature', () => {
  const header = read('components/SiteHeader.tsx');
  const home = read('app/page.tsx');
  const config = read('app/api/public-config/route.ts');

  assert.match(header, /fetch\('\/api\/public-config', \{ cache: 'no-store' \}\)/);
  assert.match(header, /\{distributionEnabled && <Link href="\/distribution">Distribution<\/Link>\}/);
  assert.match(header, /\{distributionEnabled && <Link href="\/distribution\/studio">/);
  assert.match(header, /\{distributionEnabled && \['owner', 'admin', 'editor'\]\.includes\(user\.role \|\| ''\) && <Link href="\/admin\/distribution">/);
  assert.match(home, /\{distributionEnabled && <section className="section dist-tight">/);
  assert.match(config, /distributionEnabled: isDistributionEnabled\(\)/);
  assert.equal(/NEXT_PUBLIC_DISTRIBUTION/.test(header + home + config), false);
});

test('artist dashboard explains a disabled flag and links to the studio when enabled', () => {
  const profile = read('app/profile/page.tsx');

  assert.match(profile, /fetch\('\/api\/public-config', \{ cache: 'no-store' \}\)/);
  assert.match(profile, /distributionEnabled/);
  assert.match(profile, /Distribution is currently unavailable/i);
  assert.match(profile, /href="\/distribution\/studio"/);
  assert.match(profile, /Open Distribution Studio/i);
  assert.match(profile, /href="\/library"/);
});

test('all Distribution surfaces remain behind the server-enforced flag', () => {
  const middleware = read('middleware.ts');
  const routes = [
    '/distribution/:path*',
    '/admin/distribution/:path*',
    '/api/distribution/:path*',
    '/api/admin/distribution/:path*',
    '/api/admin/releases',
  ];
  for (const route of routes) assert.ok(middleware.includes(route), `missing matcher: ${route}`);
  assert.match(middleware, /parseDistributionFlag\(process\.env\.DISTRIBUTION_ENABLED\)/);
  assert.match(middleware, /status: 404/);
});

test('Distribution APIs and artist routes use the shared authenticated identity', () => {
  for (const file of [
    'app/api/distribution/artist/route.ts',
    'app/api/distribution/releases/route.ts',
    'app/api/distribution/rights/route.ts',
    'app/api/distribution/upload/route.ts',
  ]) {
    const source = read(file);
    assert.match(source, /import \{ currentUser \}/, `${file} must use shared auth`);
    assert.match(source, /status: 401/, `${file} must reject anonymous users`);
  }
  const adminRights = read('app/api/admin/distribution/rights/route.ts');
  assert.match(adminRights, /isStaff\(user\)/);
  assert.match(adminRights, /status: 403/);
});

test('library and admin dashboards expose flag-and-role-aware Distribution entries', () => {
  const library = read('app/library/page.tsx');
  const admin = read('app/admin/page.tsx');

  assert.match(library, /fetch\('\/api\/public-config', \{ cache: 'no-store' \}\)/);
  assert.match(library, /\{distributionEnabled && <Link href="\/distribution\/studio"/);
  assert.match(admin, /fetch\('\/api\/public-config', \{ cache: 'no-store' \}\)/);
  assert.match(admin, /distributionEnabled && \['owner','admin','editor'\]\.includes\(viewerRole\)/);
  assert.match(admin, /<Link href="\/admin\/distribution" className="secondary small">Distribution queue<\/Link>/);
});

test('staff queue shows a 403 state instead of redirecting authenticated non-staff', () => {
  const source = read('app/admin/distribution/page.tsx');
  assert.match(source, /if \(r\.status === 401\) \{ location\.href = '\/login'/);
  assert.match(source, /if \(r\.status === 403\) \{ setForbidden\(true\)/);
  assert.match(source, /This account is not HER9AL staff/);
});

test('responsive Distribution and navigation styles are preserved', () => {
  const css = read('app/globals.css');
  assert.match(css, /\.dist-grid\{display:grid/);
  assert.match(css, /@media\(max-width:850px\)\{[^{}]*\.dist-grid/);
  assert.match(css, /@media\(max-width:600px\)\{[^{}]*\.dist-grid/);
  assert.match(css, /@media\(max-width:850px\)\{/);
  assert.match(css, /\.navlinks\{flex-wrap:wrap/);
  assert.equal(/align-items:end/.test(css), false, 'use flex-end to avoid mixed-support autoprefixer warnings');
});

test('Beatstore dashboard and library links are unchanged', () => {
  const profile = read('app/profile/page.tsx');
  const library = read('app/library/page.tsx');
  const header = read('components/SiteHeader.tsx');
  assert.match(profile, /Customize profile/);
  assert.match(profile, /Open My Beats/);
  assert.match(library, /api\/library/);
  assert.match(library, /api\/library\/download/);
  assert.match(header, /<Link href="\/beats">Beats<\/Link>/);
  assert.match(header, /<Link href="\/library"><Library size=\{15\} \/> My beats<\/Link>/);
});
