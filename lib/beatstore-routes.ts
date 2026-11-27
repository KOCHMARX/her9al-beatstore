// Testable route cores for the beat-store free-download path.
// These functions accept injected DB/session/fetch dependencies so route behaviour can be
// proven with mocks; the Next.js route files only adapt the result to NextResponse.

import crypto from 'crypto';
import { checkoutLicenseRejection } from './beatstore-policy.ts';
import { canViewAdmin } from './role-policy.ts';
import { STRIPE_API_VERSION } from './stripe-security.ts';
import {
  CHECKOUT_SCOPE, FREE_CLAIM_SCOPE, attachExclusiveBeatLock, claimExclusiveBeatLock,
  claimIdempotency, idempotencyKeyHash, idempotencyRequestHash, normalizeIdempotencyKey,
  recordIdempotency, releaseExclusiveBeatLock, releaseIdempotency,
} from './beatstore-idempotency.ts';

export type RouteResult = { status: number; body: any };
export type RouteUser = { id: string; role?: unknown; email?: string | null } | null;
export type FetchLike = (input: string, init?: any) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidLike(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function text(value: unknown, max: number) {
  return String(value ?? '').trim().slice(0, max);
}

// Empty price fields stay license-free. A present numeric 0 is an intentional free license.
export function enteredPriceCents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '') return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.max(0, Math.min(100_000_000, Math.round(amount * 100)));
}

function beatFromLicense(license: any) {
  return Array.isArray(license?.beat) ? license.beat[0] : license?.beat;
}

export async function claimFreeLicense(input: {
  db: any;
  user: RouteUser;
  body: unknown;
}): Promise<RouteResult> {
  if (!input.user) return { status: 401, body: { error: 'login_required' } };

  const licenseId = (input.body as any)?.license_id;
  if (!isUuidLike(licenseId)) return { status: 400, body: { error: 'Invalid license.' } };

  const { data: license, error } = await input.db.from('licenses')
    .select('id,beat_id,price_cents,active,beat:beats(id,published,master_path)')
    .eq('id', licenseId)
    .eq('active', true)
    .maybeSingle();
  if (error) return { status: 500, body: { error: 'Could not start the free download.' } };
  if (!license) return { status: 404, body: { error: 'license_not_found' } };

  const price = Number((license as any).price_cents);
  if (!Number.isInteger(price) || price < 0) return { status: 400, body: { error: 'Invalid license.' } };
  if (price !== 0) return { status: 403, body: { error: 'not_free' } };

  const beat = beatFromLicense(license);
  if (!beat || beat.published !== true) return { status: 409, body: { error: 'beat_unavailable' } };
  if (!text((beat as any).master_path, 500)) return { status: 409, body: { error: 'master_unavailable' } };

  // Insert-first claim: the key is derived from server identity and the server-loaded
  // license, never from a client-supplied key or price.
  const claimKey = `${input.user.id}:${licenseId}`;
  const keyHash = idempotencyKeyHash(FREE_CLAIM_SCOPE, claimKey);
  const claim = await claimIdempotency(input.db, {
    scope: FREE_CLAIM_SCOPE,
    keyHash,
    requestHash: idempotencyRequestHash(licenseId, String((license as any).beat_id)),
  });
  if ('error' in claim) {
    if (claim.error === 'schema_unavailable') return { status: 503, body: { error: 'idempotency_unavailable' } };
    if (claim.error === 'in_progress' || claim.error === 'request_mismatch') {
      return { status: 409, body: { error: 'claim_in_progress' } };
    }
    return { status: 500, body: { error: 'Could not start the free download.' } };
  }
  if (!claim.claimed) return { status: 200, body: claim.result };

  // Idempotency: a paid-order item already owned by this user is the delivery entitlement.
  const { data: owned, error: ownedError } = await input.db.from('order_items')
    .select('id,order:orders!inner(user_id,status)')
    .eq('license_id', licenseId)
    .eq('order.user_id', input.user.id)
    .eq('order.status', 'paid')
    .limit(1);
  if (ownedError) {
    await releaseIdempotency(input.db, { scope: FREE_CLAIM_SCOPE, keyHash });
    return { status: 500, body: { error: 'Could not check your library.' } };
  }
  if (owned?.length) {
    const existing = { status: 200, body: { item_id: owned[0].id, existing: true } };
    await recordIdempotency(input.db, { scope: FREE_CLAIM_SCOPE, keyHash, result: existing.body });
    return existing;
  }

  const { data: order, error: orderError } = await input.db.from('orders').insert({
    user_id: input.user.id,
    status: 'paid',
    provider: 'free',
    total_cents: 0,
  }).select('*').single();
  if (orderError || !order) {
    await releaseIdempotency(input.db, { scope: FREE_CLAIM_SCOPE, keyHash });
    return { status: 500, body: { error: 'Could not start the free download.' } };
  }

  const { data: item, error: itemError } = await input.db.from('order_items').insert({
    order_id: order.id,
    beat_id: (license as any).beat_id,
    license_id: (license as any).id,
    price_cents: 0,
    free_claim_key: claimKey,
  }).select('id').single();
  if (itemError || !item) {
    await input.db.from('orders').delete().eq('id', order.id);
    await releaseIdempotency(input.db, { scope: FREE_CLAIM_SCOPE, keyHash });
    return { status: 500, body: { error: 'Could not start the free download.' } };
  }

  const result = { status: 200, body: { item_id: item.id } };
  await recordIdempotency(input.db, { scope: FREE_CLAIM_SCOPE, keyHash, result: result.body });
  return result;
}

export async function createStaffLicense(input: {
  db: any;
  user: RouteUser;
  body: unknown;
}): Promise<RouteResult> {
  if (!input.user) return { status: 401, body: { error: 'unauthorized' } };
  if (!canViewAdmin(input.user.role)) return { status: 403, body: { error: 'forbidden' } };

  const b = (input.body || {}) as any;
  if (!isUuidLike(b.beat_id)) return { status: 400, body: { error: 'Invalid beat.' } };
  const name = text(b.name, 80);
  const fileFormat = text(b.file_format, 80);
  if (!name || !fileFormat) return { status: 400, body: { error: 'Name and file format are required.' } };
  const price = b.price;
  if (!Number.isInteger(price) || price < 0 || price > 100_000_000) {
    return { status: 400, body: { error: 'Price must be an integer amount in cents, zero or more.' } };
  }

  const { data: beat, error: beatError } = await input.db.from('beats')
    .select('id').eq('id', b.beat_id).maybeSingle();
  if (beatError) return { status: 500, body: { error: 'Could not load beat.' } };
  if (!beat) return { status: 404, body: { error: 'Beat not found.' } };

  const { data: existing, error: existingError } = await input.db.from('licenses')
    .select('id,name').eq('beat_id', b.beat_id).eq('active', true);
  if (existingError) return { status: 500, body: { error: 'Could not check licenses.' } };
  const duplicate = (existing || []).some((row: any) => text(row.name, 80).toLowerCase() === name.toLowerCase());
  if (duplicate) return { status: 409, body: { error: 'An active license with that name already exists.' } };

  const { data, error } = await input.db.from('licenses').insert({
    beat_id: b.beat_id,
    name,
    price_cents: price,
    file_format: fileFormat,
    active: true,
  }).select('*').single();
  if (error || !data) return { status: 500, body: { error: 'Could not create license.' } };
  return { status: 201, body: { license: data } };
}

async function resolveCheckoutLicense(db: any, licenseId: unknown): Promise<RouteResult> {
  if (!isUuidLike(licenseId)) return { status: 400, body: { error: 'Invalid license.' } };

  const { data: license, error } = await db.from('licenses')
    .select('id,name,price_cents,beat_id,is_exclusive,active,beat:beats(title,published,master_path)')
    .eq('id', licenseId)
    .eq('active', true)
    .maybeSingle();
  if (error) return { status: 500, body: { error: 'Could not prepare checkout.' } };

  const rejection = checkoutLicenseRejection(license);
  if (rejection) {
    if (rejection === 'license_not_found') return { status: 404, body: { error: rejection } };
    if (rejection === 'beat_unavailable') return { status: 409, body: { error: 'This beat is not available for purchase.' } };
    return { status: 400, body: { error: 'Invalid license.' } };
  }
  if (Number((license as any).price_cents) <= 0) {
    return { status: 400, body: { error: 'free_license_use_claim' } };
  }
  return { status: 200, body: { license } };
}

async function releaseCheckoutGuards(
  db: any,
  keyHash: string,
  lock: { beatId: string; lockId: string } | null,
) {
  await releaseIdempotency(db, { scope: CHECKOUT_SCOPE, keyHash });
  if (lock) await releaseExclusiveBeatLock(db, lock);
}

export async function handleCheckout(input: {
  db: any;
  user: RouteUser;
  body: unknown;
  stripeKey?: string | null;
  fetchImpl?: FetchLike;
  origin: string;
  storeCurrency?: string | null;
  idempotencyKey?: string | null;
}): Promise<RouteResult> {
  if (!input.user) return { status: 401, body: { error: 'login_required' } };

  const resolved = await resolveCheckoutLicense(input.db, (input.body as any)?.license_id);
  if (resolved.status !== 200) return resolved;
  const license = resolved.body.license as any;

  if (!String(input.stripeKey || '').trim()) {
    return { status: 503, body: { error: 'payments_not_configured' } };
  }

  let exclusiveLock: { beatId: string; lockId: string } | null = null;
  if (license.is_exclusive) {
    const { data: owned, error: ownedError } = await input.db.from('order_items')
      .select('id,order:orders!inner(user_id,status)')
      .eq('license_id', license.id)
      .eq('order.user_id', input.user.id)
      .eq('order.status', 'paid')
      .limit(1);
    if (ownedError) return { status: 500, body: { error: 'Could not check exclusive availability.' } };
    if (owned?.length) return { status: 409, body: { error: 'You already own this exclusive license.' } };

    // Global conflict check: any pending or paid exclusive licence on this beat blocks a sale.
    const { data: exclusiveLicenses, error: licenseLookupError } = await input.db.from('licenses')
      .select('id').eq('beat_id', license.beat_id).eq('is_exclusive', true).eq('active', true);
    if (licenseLookupError) return { status: 500, body: { error: 'Could not check exclusive availability.' } };
    const exclusiveIds = (exclusiveLicenses || []).map((row: any) => row.id)
      .filter((id: unknown) => typeof id === 'string');
    if (!exclusiveIds.length) return { status: 409, body: { error: 'exclusive_license_taken' } };
    const { data: conflicts, error: conflictError } = await input.db.from('order_items')
      .select('id,order:orders!inner(user_id,status)')
      .in('license_id', exclusiveIds)
      .in('order.status', ['pending', 'paid'])
      .limit(1);
    if (conflictError) return { status: 500, body: { error: 'Could not check exclusive availability.' } };
    if (conflicts?.length) return { status: 409, body: { error: 'exclusive_license_taken' } };

    const claimedLock = await claimExclusiveBeatLock(input.db, String(license.beat_id));
    if (claimedLock.error) {
      return {
        status: claimedLock.error === 'schema_unavailable' ? 503 : 500,
        body: { error: 'exclusive_lock_unavailable' },
      };
    }
    if (!claimedLock.claimed || !claimedLock.lockId) {
      return { status: 409, body: { error: 'exclusive_license_taken' } };
    }
    exclusiveLock = { beatId: String(license.beat_id), lockId: claimedLock.lockId };
  }

  // Insert-first checkout claim: a supplied key is a request correlation token only;
  // identity, price and license all come from the server. Missing key still yields a
  // server-generated key so every Stripe call carries a stable idempotency key.
  const requestKey = normalizeIdempotencyKey(input.idempotencyKey) || crypto.randomUUID();
  const keyHash = idempotencyKeyHash(CHECKOUT_SCOPE, requestKey);
  const claim = await claimIdempotency(input.db, {
    scope: CHECKOUT_SCOPE,
    keyHash,
    requestHash: idempotencyRequestHash(String(license.id), String(license.price_cents), input.origin),
  });
  if ('error' in claim) {
    await releaseCheckoutGuards(input.db, keyHash, exclusiveLock);
    if (claim.error === 'schema_unavailable') return { status: 503, body: { error: 'idempotency_unavailable' } };
    if (claim.error === 'in_progress' || claim.error === 'request_mismatch') {
      return { status: 409, body: { error: 'checkout_in_progress' } };
    }
    return { status: 500, body: { error: 'Could not start checkout.' } };
  }
  if (!claim.claimed) {
    if (exclusiveLock) await releaseExclusiveBeatLock(input.db, exclusiveLock);
    return { status: 200, body: claim.result };
  }

  const { data: order, error } = await input.db.from('orders').insert({
    user_id: input.user.id,
    status: 'pending',
    provider: 'stripe',
    total_cents: license.price_cents,
  }).select('*').single();
  if (error || !order) {
    await releaseCheckoutGuards(input.db, keyHash, exclusiveLock);
    return { status: 500, body: { error: 'Could not start checkout.' } };
  }

  const { error: itemError } = await input.db.from('order_items').insert({
    order_id: order.id,
    beat_id: license.beat_id,
    license_id: license.id,
    price_cents: license.price_cents,
  });
  if (itemError) {
    await input.db.from('orders').update({ status: 'cancelled' }).eq('id', order.id);
    await releaseCheckoutGuards(input.db, keyHash, exclusiveLock);
    return { status: 500, body: { error: 'Could not start checkout.' } };
  }

  const relatedBeat = beatFromLicense(license);
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('success_url', `${input.origin}/library?paid=1`);
  params.set('cancel_url', `${input.origin}/beats?cancelled=1`);
  params.set('client_reference_id', order.id);
  params.set('customer_email', input.user.email || '');
  params.set('line_items[0][quantity]', '1');
  params.set('line_items[0][price_data][currency]', input.storeCurrency || 'usd');
  params.set('line_items[0][price_data][unit_amount]', String(license.price_cents));
  params.set('line_items[0][price_data][product_data][name]', `${relatedBeat?.title || 'HER9AL Beat'} — ${license.name}`);
  params.set('metadata[order_id]', order.id);

  const fetchImpl = input.fetchImpl || fetch;
  const sr = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${String(input.stripeKey)}`,
      'content-type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': requestKey,
      'Stripe-Version': STRIPE_API_VERSION,
    },
    body: params,
    cache: 'no-store',
  });
  const s = await sr.json();
  if (!sr.ok || !s.url) {
    await input.db.from('order_items').delete().eq('order_id', order.id);
    await input.db.from('orders').update({ status: 'cancelled' }).eq('id', order.id);
    await releaseCheckoutGuards(input.db, keyHash, exclusiveLock);
    return { status: 502, body: { error: 'Payment could not be started.' } };
  }
  await input.db.from('orders').update({ provider_ref: s.id }).eq('id', order.id);

  if (exclusiveLock) {
    const attached = await attachExclusiveBeatLock(input.db, {
      ...exclusiveLock,
      licenseId: String(license.id),
      orderId: String(order.id),
    });
    if (attached.error) {
      await input.db.from('order_items').delete().eq('order_id', order.id);
      await input.db.from('orders').update({ status: 'cancelled' }).eq('id', order.id);
      await releaseCheckoutGuards(input.db, keyHash, exclusiveLock);
      return { status: 500, body: { error: 'Could not finalise checkout.' } };
    }
  }

  const result = { status: 200, body: { url: s.url } };
  const recorded = await recordIdempotency(input.db, { scope: CHECKOUT_SCOPE, keyHash, result: result.body });
  if (recorded.error) {
    await input.db.from('order_items').delete().eq('order_id', order.id);
    await input.db.from('orders').update({ status: 'cancelled' }).eq('id', order.id);
    await releaseCheckoutGuards(input.db, keyHash, exclusiveLock);
    return { status: 500, body: { error: 'Could not finalise checkout.' } };
  }
  return result;
}

export async function downloadMaster(input: {
  db: any;
  user: RouteUser;
  itemId: unknown;
}): Promise<RouteResult> {
  if (!input.user) return { status: 401, body: { error: 'unauthorized' } };
  if (!isUuidLike(input.itemId)) return { status: 400, body: { error: 'invalid item' } };

  const { data, error } = await input.db.from('order_items')
    .select('id,beat:beats(master_path),order:orders!inner(user_id,status)')
    .eq('id', input.itemId)
    .eq('order.user_id', input.user.id)
    .eq('order.status', 'paid')
    .single();
  if (error || !data) return { status: 404, body: { error: 'not found' } };

  const beat = beatFromLicense(data);
  const path = text((beat as any)?.master_path, 500);
  if (!path) return { status: 404, body: { error: 'master unavailable' } };

  const { data: signed, error: signedError } = await input.db.storage
    .from('beat-masters').createSignedUrl(path, 60);
  if (signedError || !signed?.signedUrl) return { status: 500, body: { error: 'download unavailable' } };
  return { status: 302, body: { signedUrl: signed.signedUrl } };
}
