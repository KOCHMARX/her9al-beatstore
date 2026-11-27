// G1.6 — inert, integer-only royalty mechanics for HYPOTHETICAL fixtures only.
// No rate, fee, threshold, currency fact, tax treatment, or payout rail is
// asserted here. Real results remain BLOCKED by O-12/O-14/O-17/O-20/O-21.
// All money is signed bigint minor units; floating-point amounts are rejected.

export const CURRENCY_SCALES: Readonly<Record<string, number>> = Object.freeze({ USD: 2, TND: 3 });
const HYPOTHETICAL = 'HYPOTHETICAL test fixture only — no real royalty rate or payout is asserted';

export type MoneyRow = { amountMinor: bigint; currency: string; currencyScale: number };

export function currencyScale(currency: unknown): number {
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  const scale = CURRENCY_SCALES[code];
  if (typeof scale !== 'number') throw new Error(`No authoritative minor-unit exponent for ${code || 'missing currency'}`);
  return scale;
}

export function assertMoney(row: MoneyRow): true {
  if (typeof row?.amountMinor !== 'bigint') throw new Error('Money must be signed bigint minor units');
  if (row.currencyScale !== currencyScale(row.currency)) throw new Error('Stored currency scale disagrees with the currency reference');
  return true;
}

function requireScale(value: unknown, label: string): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 9) {
    throw new Error(`Invalid ${label}`);
  }
  return value as number;
}

// Authoritative rounding policy from docs/her9al-g0/04-royalties.md §4A.0:
// ROUND_HALF_UP on the absolute value, sign restored. Never line by line.
function roundHalfUp(value: bigint, divisor: bigint): bigint {
  if (divisor <= 0n) throw new Error('Invalid conversion divisor');
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const rounded = divisor === 1n ? absolute : (absolute + divisor / 2n) / divisor;
  return negative ? -rounded : rounded;
}

// One conversion point: sum at source scale, then round once at statement total.
export function convertScaledSubtotal(scaledAmount: bigint, sourceScale: number, currencyScaleValue: number): bigint {
  if (typeof scaledAmount !== 'bigint') throw new Error('Scaled amount must be bigint');
  const from = requireScale(sourceScale, 'source scale');
  const to = requireScale(currencyScaleValue, 'currency scale');
  return from > to
    ? roundHalfUp(scaledAmount, 10n ** BigInt(from - to))
    : scaledAmount * 10n ** BigInt(to - from);
}

export type SplitParty = { partyId: string; basisPoints: number; validFrom: string };

export function allocateByBps(allocableMinor: bigint, parties: readonly SplitParty[]): Record<string, bigint> {
  if (typeof allocableMinor !== 'bigint' || allocableMinor < 0n) throw new Error('Allocable minor units must be a non-negative bigint');
  if (!Array.isArray(parties) || !parties.length) throw new Error('A split version requires at least one payee');
  const seen = new Set<string>();
  let total = 0n;
  for (const party of parties) {
    const id = String(party?.partyId ?? '');
    const bp = party?.basisPoints;
    if (!id || seen.has(id)) throw new Error('Split party IDs must be unique');
    if (!Number.isInteger(bp) || (bp as number) < 0 || (bp as number) > 10000) throw new Error('Basis points must be integers from 0 to 10000');
    if (typeof party.validFrom !== 'string' || !party.validFrom) throw new Error('Split party needs a valid effective date');
    seen.add(id);
    total += BigInt(bp as number);
  }
  if (total !== 10000n) throw new Error('Split version must sum to exactly 10000 basis points');

  const allocated: Record<string, bigint> = {};
  let floorTotal = 0n;
  for (const party of parties) {
    const share = (allocableMinor * BigInt(party.basisPoints)) / 10000n;
    allocated[party.partyId] = share;
    floorTotal += share;
  }
  const residual = allocableMinor - floorTotal;
  if (residual < 0n || residual >= BigInt(parties.length)) throw new Error('Allocation residual is outside the deterministic one-unit rule');

  const order = [...parties].sort((left, right) => {
    const byDate = String(left.validFrom).localeCompare(String(right.validFrom));
    if (byDate) return byDate;
    if (right.basisPoints !== left.basisPoints) return right.basisPoints - left.basisPoints;
    return String(left.partyId).localeCompare(String(right.partyId));
  });
  for (let index = 0; index < Number(residual); index += 1) {
    allocated[order[index].partyId] += 1n;
  }
  if (Object.values(allocated).reduce((sum, value) => sum + value, 0n) !== allocableMinor) {
    throw new Error('Allocation does not reconcile to the statement total');
  }
  return allocated;
}

export function applyFxRate(
  amountMinor: bigint,
  rate: { rateId: string; numerator: bigint; denominator: bigint },
): { minor: bigint; rateId: string } {
  if (typeof amountMinor !== 'bigint') throw new Error('FX input must be bigint minor units');
  if (!String(rate?.rateId || '').trim()) throw new Error('An FX rate ID is required');
  if (typeof rate.numerator !== 'bigint' || typeof rate.denominator !== 'bigint'
    || rate.numerator <= 0n || rate.denominator <= 0n) {
    throw new Error('FX rate must be positive integer minor-unit ratio');
  }
  return { minor: roundHalfUp(amountMinor * rate.numerator, rate.denominator), rateId: String(rate.rateId) };
}

export function reconcileStatement(input: {
  statementMinor: bigint;
  allocatedMinor: bigint;
  ledgerCreditsMinor: bigint;
  payoutsMinor: bigint;
}): boolean {
  const values = Object.values(input);
  if (values.some(value => typeof value !== 'bigint')) return false;
  return input.statementMinor === input.allocatedMinor
    && input.allocatedMinor === input.ledgerCreditsMinor
    && input.ledgerCreditsMinor === input.payoutsMinor;
}

export function payoutGate(input: { balanceMinor: bigint; thresholdMinor: bigint }): {
  status: 'payout' | 'Below threshold';
  amountMinor: bigint;
} {
  if (typeof input?.balanceMinor !== 'bigint' || typeof input?.thresholdMinor !== 'bigint') {
    throw new Error('Payout gate inputs must be bigint minor units');
  }
  if (input.balanceMinor < input.thresholdMinor) return { status: 'Below threshold', amountMinor: 0n };
  return { status: 'payout', amountMinor: input.balanceMinor };
}

export type LedgerEntry = { idempotencyKey: string; amountMinor: bigint };

export function appendLedgerEntry(entries: readonly LedgerEntry[], entry: LedgerEntry): LedgerEntry[] {
  if (typeof entry?.amountMinor !== 'bigint' || !String(entry?.idempotencyKey || '').trim()) {
    throw new Error('A ledger entry needs a bigint amount and idempotency key');
  }
  if (entries.some(existing => existing.idempotencyKey === entry.idempotencyKey)) {
    throw new Error('Duplicate ledger idempotency key');
  }
  return [...entries, { idempotencyKey: entry.idempotencyKey, amountMinor: entry.amountMinor }];
}

export function ledgerBalance(entries: readonly LedgerEntry[]): bigint {
  return entries.reduce((balance, entry) => {
    if (typeof entry?.amountMinor !== 'bigint') throw new Error('Ledger amount must be bigint');
    return balance + entry.amountMinor;
  }, 0n);
}

export const ROYALTY_FIXTURE_LABEL = HYPOTHETICAL;
