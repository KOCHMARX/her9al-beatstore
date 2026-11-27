import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  classifyIsrc, isValidIsrc, normalizeIsrc, validateReleaseIsrcs,
  type IsrcAllocationEvidence,
} from '../lib/distribution.ts';

const UNKNOWN_PREFIX = 'ZZAAA7700000';

function evidence(overrides: Partial<IsrcAllocationEvidence> = {}): IsrcAllocationEvidence {
  return {
    isrc: UNKNOWN_PREFIX,
    state: 'VERIFIED',
    authority: 'IFPI',
    source: 'authoritative allocation record',
    checkedAt: '2026-11-27T00:00:00.000Z',
    ...overrides,
  };
}

test('G1.3 ISRC allocation normalization keeps structural identity separate from allocation', () => {
  assert.equal(normalizeIsrc(' zz-aaa-77-00000 '), UNKNOWN_PREFIX);
  assert.equal(isValidIsrc(UNKNOWN_PREFIX), true);
});

test('G1.3 unknown ISRC prefixes are accepted as UNVERIFIED, not rejected', () => {
  const classification = classifyIsrc('zz aaa 77 00000');
  assert.equal(classification.ok, true);
  assert.equal(classification.isrc, UNKNOWN_PREFIX);
  assert.equal(classification.allocation, 'UNVERIFIED');
  assert.equal(classification.reason, undefined);
  assert.equal(validateReleaseIsrcs([{ isrc: UNKNOWN_PREFIX }], true), null);
});

test('G1.3 authoritative evidence marks a structurally valid ISRC as VERIFIED', () => {
  const trusted = evidence();
  const classification = classifyIsrc(UNKNOWN_PREFIX, trusted);
  assert.equal(classification.ok, true);
  assert.equal(classification.allocation, 'VERIFIED');
  assert.equal(validateReleaseIsrcs([{ isrc: UNKNOWN_PREFIX }], true, [trusted]), null);

  const mismatched = classifyIsrc(UNKNOWN_PREFIX, evidence({ isrc: 'USAAA7700000' }));
  assert.equal(mismatched.allocation, 'UNVERIFIED');
});

test('G1.3 confirmed invalid ISRC allocation with authoritative evidence is rejected', () => {
  const invalid = evidence({ state: 'INVALID' });
  const classification = classifyIsrc(UNKNOWN_PREFIX, invalid);
  assert.equal(classification.ok, false);
  assert.equal(classification.allocation, 'INVALID');
  assert.equal(classification.reason, 'CONFIRMED_INVALID_ALLOCATION');
  assert.equal(
    validateReleaseIsrcs([{ isrc: UNKNOWN_PREFIX }], true, [invalid]),
    'One or more ISRCs have confirmed invalid allocations.',
  );

  const malformed = classifyIsrc(UNKNOWN_PREFIX, evidence({ state: 'INVALID', source: '' }));
  assert.equal(malformed.allocation, 'UNVERIFIED');
  assert.equal(validateReleaseIsrcs([{ isrc: UNKNOWN_PREFIX }], true, [evidence({ state: 'INVALID', source: '' })]), null);
});

test('G1.3 invalid ISRC format is rejected even without allocation evidence', () => {
  const classification = classifyIsrc('USAAA770000');
  assert.equal(classification.ok, false);
  assert.equal(classification.allocation, null);
  assert.equal(classification.reason, 'INVALID_FORMAT');
  assert.equal(validateReleaseIsrcs([{ isrc: 'USAAA77000A0' }], true), 'Every track needs a valid ISRC.');
});

test('G1.3 duplicate ISRC detection remains normalized with allocation evidence present', () => {
  const trusted = evidence();
  assert.equal(
    validateReleaseIsrcs([{ isrc: 'ZZ-AAA-77-00000' }, { isrc: 'zz aaa 77 00000' }], true, [trusted]),
    'Each track needs a unique ISRC.',
  );
});

test('G1.3 no locally curated prefix allowlist gates ISRC allocation in code or SQL', () => {
  const lib = readFileSync(join(process.cwd(), 'lib', 'distribution.ts'), 'utf8');
  assert.equal(/ISRC_PREFIXES|isAllocatedIsrcPrefix/i.test(lib), false);
  assert.match(lib, /allocation: 'UNVERIFIED'/);

  const sql = readFileSync(join(process.cwd(), 'supabase', 'v15_g13_asset_rights.sql'), 'utf8');
  assert.equal(/any\(array\[/i.test(sql), false);
  assert.equal(/substr\(normalized, 1, 2\)/i.test(sql), false);
  assert.match(sql, /normalized ~ '\^\[A-Z\]\{2\}\[A-Z0-9\]\{3\}\[0-9\]\{7\}\$'/);
});
