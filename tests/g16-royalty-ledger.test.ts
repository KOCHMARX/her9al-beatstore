import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  allocateByBps,
  appendLedgerEntry,
  applyFxRate,
  assertMoney,
  convertScaledSubtotal,
  currencyScale,
  ledgerBalance,
  payoutGate,
  reconcileStatement,
} from '../lib/royalty-ledger.ts';

const A = { partyId: 'party-a', basisPoints: 7000, validFrom: '2026-01-01' };
const B = { partyId: 'party-b', basisPoints: 3000, validFrom: '2026-01-01' };

test('currency scale lookup is authoritative and rejects a mismatched stored exponent', () => {
  assert.equal(currencyScale('USD'), 2);
  assert.equal(currencyScale('TND'), 3);
  assert.throws(() => currencyScale('XXX'));
  assert.doesNotThrow(() => assertMoney({ amountMinor: 10000n, currency: 'USD', currencyScale: 2 }));
  assert.throws(() => assertMoney({ amountMinor: 10000n, currency: 'USD', currencyScale: 3 }));
  assert.throws(() => assertMoney({ amountMinor: 10000, currency: 'USD', currencyScale: 2 } as any));
});

test('Example A — HYPOTHETICAL normal split reconciles exactly', () => {
  const allocated = allocateByBps(10000n, [A, B]);
  assert.equal(allocated['party-a'], 7000n);
  assert.equal(allocated['party-b'], 3000n);
  assert.equal(reconcileStatement({ statementMinor: 10000n, allocatedMinor: 10000n, ledgerCreditsMinor: 10000n, payoutsMinor: 10000n }), true);
});

test('Example B — HYPOTHETICAL residual is assigned once in deterministic order', () => {
  const allocated = allocateByBps(10001n, [
    { partyId: 'party-a', basisPoints: 3333, validFrom: '2026-01-01' },
    { partyId: 'party-b', basisPoints: 6667, validFrom: '2026-01-01' },
  ]);
  assert.equal(allocated['party-a'], 3333n);
  assert.equal(allocated['party-b'], 6668n);
  assert.equal(allocated['party-a'] + allocated['party-b'], 10001n);
});

test('Example C — HYPOTHETICAL sub-minor lines round once at the statement total', () => {
  const converted = convertScaledSubtotal(200100n, 4, 2);
  assert.equal(converted, 2001n);
  const allocated = allocateByBps(converted, [
    { partyId: 'party-a', basisPoints: 5000, validFrom: '2026-02-01' },
    { partyId: 'party-b', basisPoints: 5000, validFrom: '2026-01-01' },
  ]);
  assert.equal(allocated['party-a'], 1000n);
  assert.equal(allocated['party-b'], 1001n);
  assert.equal(convertScaledSubtotal(100050n, 4, 2) + convertScaledSubtotal(100050n, 4, 2), 2002n);
});

test('Example D — HYPOTHETICAL FX rate is input-driven and recorded by ID', () => {
  const converted = applyFxRate(1000n, { rateId: 'FX-TEST-1', numerator: 3275n, denominator: 1000n });
  assert.equal(converted.minor, 3275n);
  assert.equal(converted.rateId, 'FX-TEST-1');
  assert.equal(converted.minor * 2n, 6550n);
});

test('Example E — HYPOTHETICAL below-threshold balance creates no payout', () => {
  const gate = payoutGate({ balanceMinor: 2000n, thresholdMinor: 5000n });
  assert.equal(gate.status, 'Below threshold');
  assert.equal(gate.amountMinor, 0n);
  assert.equal(payoutGate({ balanceMinor: 5000n, thresholdMinor: 5000n }).status, 'payout');
});

test('Example F — HYPOTHETICAL restatement uses reversal rows and never edits paid history', () => {
  let entries: Array<{ idempotencyKey: string; amountMinor: bigint }> = [];
  entries = appendLedgerEntry(entries, { idempotencyKey: 'credit-a', amountMinor: 7000n });
  entries = appendLedgerEntry(entries, { idempotencyKey: 'credit-b', amountMinor: 3000n });
  entries = appendLedgerEntry(entries, { idempotencyKey: 'payout-a', amountMinor: -7000n });
  entries = appendLedgerEntry(entries, { idempotencyKey: 'payout-b', amountMinor: -3000n });
  assert.equal(ledgerBalance(entries), 0n);
  entries = appendLedgerEntry(entries, { idempotencyKey: 'reverse-a', amountMinor: -7000n });
  entries = appendLedgerEntry(entries, { idempotencyKey: 'reverse-b', amountMinor: -3000n });
  entries = appendLedgerEntry(entries, { idempotencyKey: 'restated-a', amountMinor: 5600n });
  entries = appendLedgerEntry(entries, { idempotencyKey: 'restated-b', amountMinor: 2400n });
  assert.equal(ledgerBalance(entries), -2000n);
  assert.equal(entries.length, 8);
  assert.throws(() => appendLedgerEntry(entries, { idempotencyKey: 'credit-a', amountMinor: 7000n }));
});

test('invalid split versions and incomplete reconciliation fail closed', () => {
  assert.throws(() => allocateByBps(10000n, [
    { partyId: 'party-a', basisPoints: 6000, validFrom: '2026-01-01' },
    { partyId: 'party-b', basisPoints: 3000, validFrom: '2026-01-01' },
  ]));
  assert.throws(() => allocateByBps(10000n, [
    { partyId: 'party-a', basisPoints: 10001, validFrom: '2026-01-01' },
  ]));
  assert.equal(reconcileStatement({ statementMinor: 10000n, allocatedMinor: 9999n, ledgerCreditsMinor: 10000n, payoutsMinor: 10000n }), false);
});

test('G1.6 SQL is strictly additive, integer-only and contains no payout execution', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase', 'v18_g16_royalty_ledger.sql'), 'utf8');
  assert.match(sql, /STRICTLY ADDITIVE NEW-OBJECT-ONLY DRAFT \/ NOT APPLIED/i);
  assert.equal(/\b(drop\s+(table|trigger|policy|function)|truncate|delete\s+from|create\s+or\s+replace)/i.test(sql), false);
  assert.equal(/\b(float|real|double precision)\b/i.test(sql), false);
  for (const table of [
    'dist_currency_scales', 'dist_splits', 'dist_royalty_statements', 'dist_royalty_lines',
    'dist_royalty_ledger', 'dist_payouts',
  ]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}\\b`, 'i'), `${table} missing`);
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'i'), `${table} RLS`);
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon, authenticated`, 'i'), `${table} revoke`);
  }
  assert.match(sql, /create unique index if not exists uq_dist_ledger_idempotency_key/i);
  assert.match(sql, /create unique index if not exists uq_dist_royalty_statements_provider_statement_id/i);
  assert.match(sql, /create trigger trg_dist_royalty_ledger_append_only/i);
  assert.match(sql, /HYPOTHETICAL \/ NOT APPLIED \/ NO PAYOUT EXECUTION/i);
  assert.equal(/fetch\(|https?:\/\/|stripe\.|connect/i.test(sql), false);
});

test('royalty implementation uses signed bigint minor units only', () => {
  const source = readFileSync(join(process.cwd(), 'lib', 'royalty-ledger.ts'), 'utf8');
  assert.match(source, /bigint/);
  assert.match(source, /ROUND_HALF_UP/i);
  assert.equal(/Math\.(round|floor|ceil)/.test(source), false);
  assert.match(source, /HYPOTHETICAL/);
});
