// G1.4 insert-first Beatstore idempotency helpers. All keys are derived or hashed
// server-side; client identity, role and entitlement claims are never trusted here.
import crypto from 'crypto';

export type IdempotencyClaim =
  | { claimed: true }
  | { claimed: false; result: any }
  | { error: 'schema_unavailable' | 'in_progress' | 'request_mismatch' | 'other'; code?: string };

export const FREE_CLAIM_SCOPE = 'free_claim';
export const CHECKOUT_SCOPE = 'checkout_create';

const KEY_RE = /^[A-Za-z0-9._:-]{12,160}$/;

export function normalizeIdempotencyKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim();
  return KEY_RE.test(key) ? key : null;
}

export function idempotencyKeyHash(scope: string, key: string): string {
  return crypto.createHash('sha256').update(`${scope}\n${key}`).digest('hex');
}

export function idempotencyRequestHash(...parts: string[]): string {
  return crypto.createHash('sha256').update(parts.join('\n')).digest('hex');
}

function isMissingSchema(error: any) {
  const code = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  return code === 'PGRST205' || code === '42P01' || /schema cache|relation .* does not exist|does not exist/i.test(message);
}

function isDuplicate(error: any) {
  return String(error?.code ?? '') === '23505' || /duplicate key|unique constraint/i.test(String(error?.message ?? ''));
}

// Claim before any order, entitlement, lock or provider effect. A duplicate with a
// completed result is replayed; an in-flight claim is never allowed a second effect.
export async function claimIdempotency(db: any, input: {
  scope: string;
  keyHash: string;
  requestHash: string;
}): Promise<IdempotencyClaim> {
  const { error } = await db.from('beatstore_idempotency_keys').insert({
    scope: input.scope,
    key_hash: input.keyHash,
    request_hash: input.requestHash,
    status: 'processing',
    created_at: new Date().toISOString(),
  }).select('scope,key_hash').maybeSingle();

  if (!error) return { claimed: true };
  if (isMissingSchema(error)) return { error: 'schema_unavailable', code: error.code };
  if (!isDuplicate(error)) return { error: 'other', code: error.code };

  const { data: existing, error: readError } = await db.from('beatstore_idempotency_keys')
    .select('request_hash,status,response_snapshot')
    .eq('scope', input.scope)
    .eq('key_hash', input.keyHash)
    .maybeSingle();
  if (readError || !existing) return { error: 'other', code: readError?.code };
  if (existing.request_hash && existing.request_hash !== input.requestHash) return { error: 'request_mismatch' };
  if (existing.status === 'processed' && existing.response_snapshot != null) {
    return { claimed: false, result: existing.response_snapshot };
  }
  return { error: 'in_progress' };
}

export async function recordIdempotency(db: any, input: {
  scope: string;
  keyHash: string;
  result: any;
}): Promise<{ error?: 'schema_unavailable' | 'other' }> {
  const { error } = await db.from('beatstore_idempotency_keys').update({
    status: 'processed',
    response_snapshot: input.result,
    processed_at: new Date().toISOString(),
  }).eq('scope', input.scope).eq('key_hash', input.keyHash).eq('status', 'processing');
  if (error) return { error: isMissingSchema(error) ? 'schema_unavailable' : 'other' };
  return {};
}

// Only an incomplete claim may be released. Processed snapshots remain immutable in
// the additive SQL draft; this lets a failed checkout be retried with the same key.
export async function releaseIdempotency(db: any, input: { scope: string; keyHash: string }): Promise<void> {
  await db.from('beatstore_idempotency_keys').delete()
    .eq('scope', input.scope).eq('key_hash', input.keyHash).eq('status', 'processing');
}

export async function claimExclusiveBeatLock(db: any, beatId: string): Promise<{
  claimed: boolean;
  lockId?: string;
  error?: 'schema_unavailable' | 'other';
}> {
  const lockId = crypto.randomUUID();
  const { error } = await db.from('beat_exclusive_locks').insert({
    beat_id: beatId,
    lock_id: lockId,
    created_at: new Date().toISOString(),
  }).select('beat_id').maybeSingle();
  if (!error) return { claimed: true, lockId };
  if (isMissingSchema(error)) return { claimed: false, error: 'schema_unavailable' };
  if (isDuplicate(error)) return { claimed: false };
  return { claimed: false, error: 'other' };
}

export async function attachExclusiveBeatLock(db: any, input: {
  beatId: string;
  licenseId: string;
  lockId: string;
  orderId: string;
}): Promise<{ error?: 'schema_unavailable' | 'other' }> {
  const lockUpdate = await db.from('beat_exclusive_locks').update({ order_id: input.orderId })
    .eq('beat_id', input.beatId).eq('lock_id', input.lockId);
  if (lockUpdate.error) {
    return { error: isMissingSchema(lockUpdate.error) ? 'schema_unavailable' : 'other' };
  }
  const licenseUpdate = await db.from('licenses').update({ exclusive_lock_order_id: input.orderId })
    .eq('id', input.licenseId);
  if (licenseUpdate.error) {
    return { error: isMissingSchema(licenseUpdate.error) ? 'schema_unavailable' : 'other' };
  }
  return {};
}

export async function releaseExclusiveBeatLock(db: any, input: {
  beatId: string;
  lockId: string;
}): Promise<void> {
  await db.from('beat_exclusive_locks').delete().eq('beat_id', input.beatId).eq('lock_id', input.lockId);
}
