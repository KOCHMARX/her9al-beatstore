import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createSessionToken, createStepUpToken, makeState, verifySessionToken, verifyStepUpToken } from '../lib/auth-session.ts';
import { authTokenMatches, createAuthToken, hashAuthToken } from '../lib/auth-tokens.ts';
import { makeTotpSecret, totpCode, verifyTotp } from '../lib/mfa.ts';
import { hashPassword, verifyPassword } from '../lib/password.ts';
import { newEmailAccountRole } from '../lib/role-policy.ts';
import { makePkceVerifier, pkceChallenge, pkceMatches } from '../lib/oauth-flow.ts';
import { requiresStepUp, stepUpAllowed } from '../lib/step-up.ts';
import { activeSession, issueSessionToken, revokeAllUserSessions, revokeSession } from '../lib/session-store.ts';
import { STRIPE_API_VERSION, validStripeSignature } from '../lib/stripe-security.ts';
import { classifyStripeEvent, handleStripeWebhook, webhookEventId, webhookPayloadHash } from '../lib/stripe-webhook.ts';
import { handleCheckout, downloadMaster } from '../lib/beatstore-routes.ts';
import { normalizeIdempotencyKey } from '../lib/beatstore-idempotency.ts';
import { fakeDb } from './fake-db.ts';

test('session tokens round-trip and reject tampering', () => {
  process.env.AUTH_SECRET = 'unit-test-secret-that-is-longer-than-thirty-two-bytes';
  const token = createSessionToken({ id: 'user-1', provider: 'email', email: 'artist@example.com' });
  const payload = verifySessionToken(token);
  assert.equal(payload?.id, 'user-1');
  assert.equal(payload?.provider, 'email');
  const [body, signature] = token.split('.');
  assert.equal(verifySessionToken(`${body}x.${signature}`), null);
  const flipped = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  assert.equal(verifySessionToken(`${body}.${flipped}`), null);
  assert.equal(verifySessionToken('not-a-session'), null);
});

test('unauthenticated email signup can never create a privileged role', () => {
  process.env.OWNER_EMAIL = 'owner@example.com';
  assert.equal(newEmailAccountRole(), 'customer');
});

test('OAuth state values are unique and URL-safe', () => {
  const first = makeState();
  const second = makeState();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9_-]{32}$/);
  assert.match(second, /^[A-Za-z0-9_-]{32}$/);
});

test('scrypt password hashes verify without storing plaintext', async () => {
  const password = 'correct horse battery staple';
  const stored = await hashPassword(password);
  assert.match(stored, /^scrypt\$[a-f0-9]+\$[a-f0-9]+$/);
  assert.equal(stored.includes(password), false);
  assert.equal(await verifyPassword(password, stored), true);
  assert.equal(await verifyPassword('wrong password', stored), false);
  assert.equal(await verifyPassword(password, 'invalid'), false);
});

test('Stripe signatures enforce payload integrity, timestamp, and any valid v1 value', () => {
  const raw = JSON.stringify({ id: 'evt_test', type: 'checkout.session.completed' });
  const secret = 'whsec_test_only';
  const timestamp = 1_800_000_000;
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  assert.equal(validStripeSignature(raw, `t=${timestamp},v1=${signature}`, secret, timestamp), true);
  assert.equal(validStripeSignature(raw, `t=${timestamp},v1=${'0'.repeat(64)},v1=${signature}`, secret, timestamp), true);
  assert.equal(validStripeSignature(`${raw}x`, `t=${timestamp},v1=${signature}`, secret, timestamp), false);
  assert.equal(validStripeSignature(raw, `t=${timestamp},v1=${signature}`, secret, timestamp + 301), false);
  assert.equal(validStripeSignature(raw, 'malformed', secret, timestamp), false);
});

test('email verification and reset tokens are hashed, expiring, and purpose-bound', () => {
  const issued = createAuthToken('email_verify', 3_600);
  assert.equal(issued.token.length >= 32, true);
  assert.equal(hashAuthToken(issued.token), issued.tokenHash);
  assert.equal(issued.tokenHash.includes(issued.token), false);
  assert.equal(authTokenMatches(issued.token, issued.tokenHash, issued.expiresAt, issued.expiresAt - 1), true);
  assert.equal(authTokenMatches(issued.token, issued.tokenHash, issued.expiresAt, issued.expiresAt + 1), false);
  assert.equal(authTokenMatches(issued.token, hashAuthToken('other-token'), issued.expiresAt, issued.expiresAt - 1), false);
});

test('TOTP step-up codes are time-bound and reject wrong or stale values', () => {
  const secret = makeTotpSecret();
  const now = 1_800_000_000_000;
  const code = totpCode(secret, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotp(secret, code, now), true);
  assert.equal(verifyTotp(secret, code === '000000' ? '111111' : '000000', now), false);
  assert.equal(verifyTotp(secret, code, now + 4 * 30_000), false);
  assert.equal(verifyTotp('invalid-base32!', code, now), false);
});

test('logout and role change invalidate previously issued server sessions', async () => {
  process.env.AUTH_SECRET = 'unit-test-secret-that-is-longer-than-thirty-two-bytes';
  const db = fakeDb({ app_users: [{ id: 'user-1' }], dist_sessions: [] });
  const first = await issueSessionToken(db, { id: 'user-1', provider: 'email' }, { emailVerified: true });
  const payload = verifySessionToken(first.token);
  assert.ok(payload);
  assert.ok(await activeSession(db, payload.sid, payload.ver));

  await revokeSession(db, payload.sid, 'logout');
  assert.equal(await activeSession(db, payload.sid, payload.ver), null);

  const second = await issueSessionToken(db, { id: 'user-1', provider: 'email' }, { emailVerified: true });
  const secondPayload = verifySessionToken(second.token);
  assert.ok(secondPayload);
  await revokeAllUserSessions(db, 'user-1', 'role_change');
  assert.equal(await activeSession(db, secondPayload.sid, secondPayload.ver), null);
});

test('privileged actions require a verified MFA factor and a fresh step-up claim', () => {
  const sid = 'session-1';
  const token = createStepUpToken(sid);
  assert.equal(requiresStepUp('owner', 'admin.role'), true);
  assert.equal(requiresStepUp('admin', 'admin.role'), true);
  assert.equal(requiresStepUp('customer', 'admin.role'), false);

  assert.equal(stepUpAllowed({
    role: 'owner',
    action: 'admin.role',
    factorVerified: true,
    stepUpTokenValid: verifyStepUpToken(token, sid),
  }), true);
  assert.equal(stepUpAllowed({
    role: 'owner',
    action: 'admin.role',
    factorVerified: false,
    stepUpTokenValid: verifyStepUpToken(token, sid),
  }), false);
  assert.equal(stepUpAllowed({
    role: 'admin',
    action: 'admin.role',
    factorVerified: true,
    stepUpTokenValid: verifyStepUpToken(token, 'different-session'),
  }), false);
});

test('OAuth PKCE verifiers are unique, challenge-bound, and never sent as the challenge', () => {
  const first = makePkceVerifier();
  const second = makePkceVerifier();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  const challenge = pkceChallenge(first);
  assert.equal(challenge.length, 43);
  assert.equal(challenge === first, false);
  assert.equal(pkceMatches(first, challenge), true);
  assert.equal(pkceMatches(second, challenge), false);
});

const G14_SECRET = 'whsec_g14_test_only';
const G14_NOW = 1_800_000_000;
const G14_ORDER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const G14_ITEM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const G14_LICENSE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const G14_BEAT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function signedG14Event(event: Record<string, unknown>) {
  const raw = JSON.stringify(event);
  const signature = crypto.createHmac('sha256', G14_SECRET).update(`${G14_NOW}.${raw}`).digest('hex');
  return { raw, signature: `t=${G14_NOW},v1=${signature}` };
}

function paidCheckoutEvent(eventId: string) {
  return {
    id: eventId,
    type: 'checkout.session.completed',
    data: { object: {
      id: 'cs_g14',
      payment_status: 'paid',
      amount_total: 2900,
      client_reference_id: G14_ORDER,
      metadata: { order_id: G14_ORDER },
    } },
  };
}

test('G1.4 webhook helper extracts event IDs, payload hashes, and paid/refund/expired kinds', () => {
  const paid = paidCheckoutEvent('evt_g14_1');
  assert.equal(webhookEventId(paid), 'evt_g14_1');
  assert.equal(webhookEventId({ id: 123 }), null);
  assert.equal(webhookEventId({ id: 'x'.repeat(256) }), null);
  const hash = webhookPayloadHash(JSON.stringify(paid));
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(webhookPayloadHash(JSON.stringify(paid)), hash);
  assert.notEqual(webhookPayloadHash(`${JSON.stringify(paid)}x`), hash);
  assert.deepEqual(classifyStripeEvent(paid), {
    kind: 'checkout_paid', orderId: G14_ORDER, amount: 2900, providerRef: 'cs_g14',
  });
  const refund = { id: 'evt_g14_r', type: 'charge.refunded', data: { object: {
    id: 'ch_g14', metadata: { order_id: G14_ORDER }, amount_refunded: 2900,
  } } };
  assert.equal(classifyStripeEvent(refund).kind, 'charge_refunded');
  assert.equal(classifyStripeEvent(refund).orderId, G14_ORDER);
  const expired = { id: 'evt_g14_e', type: 'checkout.session.expired', data: { object: {
    id: 'cs_g14', client_reference_id: G14_ORDER, metadata: { order_id: G14_ORDER },
  } } };
  assert.equal(classifyStripeEvent(expired).kind, 'checkout_expired');
  assert.equal(classifyStripeEvent(expired).orderId, G14_ORDER);
  assert.equal(classifyStripeEvent({ id: 'evt_x', type: 'customer.created' }).kind, 'ignored');
});

test('G1.4 replayed signed webhook creates one ledger row and one order transition', async () => {
  const db = fakeDb(
    { webhook_events: [], orders: [{ id: G14_ORDER, status: 'pending', total_cents: 2900 }] },
    { unique: { webhook_events: ['event_id'] } },
  );
  const signed = signedG14Event(paidCheckoutEvent('evt_g14_replay'));
  const first = await handleStripeWebhook({ db, ...signed, secret: G14_SECRET, nowSeconds: G14_NOW });
  const second = await handleStripeWebhook({ db, ...signed, secret: G14_SECRET, nowSeconds: G14_NOW });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.duplicate, true);
  assert.equal(db.tables.webhook_events.length, 1);
  assert.equal(db.tables.orders[0].status, 'paid');
  assert.equal(db.calls.filter(call => call.op === 'update' && call.table === 'orders').length, 1);
  assert.equal(db.tables.webhook_events[0].result_status, 200);
  assert.equal(db.tables.webhook_events[0].payload_sha256, webhookPayloadHash(signed.raw));

  const concurrentDb = fakeDb(
    { webhook_events: [], orders: [{ id: G14_ORDER, status: 'pending', total_cents: 2900 }] },
    { unique: { webhook_events: ['event_id'] } },
  );
  const results = await Promise.all([
    handleStripeWebhook({ db: concurrentDb, ...signed, secret: G14_SECRET, nowSeconds: G14_NOW }),
    handleStripeWebhook({ db: concurrentDb, ...signed, secret: G14_SECRET, nowSeconds: G14_NOW }),
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 202]);
  assert.equal(concurrentDb.tables.webhook_events.length, 1);
  assert.equal(concurrentDb.tables.orders[0].status, 'paid');
  assert.equal(concurrentDb.calls.filter(call => call.op === 'update' && call.table === 'orders').length, 1);
});

test('G1.4 signed refund revokes entitlement and expired checkout grants none', async () => {
  const signedRefund = signedG14Event({
    id: 'evt_g14_refund', type: 'charge.refunded', data: { object: {
      id: 'ch_g14', metadata: { order_id: G14_ORDER }, amount_refunded: 2900,
    } },
  });
  const refundDb = fakeDb(
    { webhook_events: [], orders: [{ id: G14_ORDER, status: 'paid', total_cents: 2900 }] },
    { unique: { webhook_events: ['event_id'] } },
  );
  assert.equal((await handleStripeWebhook({ db: refundDb, ...signedRefund, secret: G14_SECRET, nowSeconds: G14_NOW })).status, 200);
  assert.equal(refundDb.tables.orders[0].status, 'refunded');

  const revoked = fakeDb({ order_items: [{
    id: G14_ITEM,
    beat: { master_path: 'masters/owner.wav' },
    order: { user_id: 'buyer-g14', status: 'refunded' },
  }] });
  assert.equal((await downloadMaster({ db: revoked, user: { id: 'buyer-g14' }, itemId: G14_ITEM })).status, 404);
  assert.equal(revoked.storageCalls.length, 0);

  const signedExpired = signedG14Event({
    id: 'evt_g14_expired', type: 'checkout.session.expired', data: { object: {
      id: 'cs_g14', client_reference_id: G14_ORDER, metadata: { order_id: G14_ORDER },
    } },
  });
  const expiredDb = fakeDb(
    { webhook_events: [], orders: [{ id: G14_ORDER, status: 'pending', total_cents: 2900 }], order_items: [] },
    { unique: { webhook_events: ['event_id'] } },
  );
  assert.equal((await handleStripeWebhook({ db: expiredDb, ...signedExpired, secret: G14_SECRET, nowSeconds: G14_NOW })).status, 200);
  assert.equal(expiredDb.tables.orders[0].status, 'cancelled');
  assert.equal(expiredDb.tables.order_items.length, 0);
  assert.equal(expiredDb.storageCalls.length, 0);

  const unsigned = fakeDb(
    { webhook_events: [], orders: [{ id: G14_ORDER, status: 'paid', total_cents: 2900 }] },
    { unique: { webhook_events: ['event_id'] } },
  );
  const rejected = await handleStripeWebhook({
    db: unsigned,
    raw: signedRefund.raw,
    signature: `t=${G14_NOW},v1=${'0'.repeat(64)}`,
    secret: G14_SECRET,
    nowSeconds: G14_NOW,
  });
  assert.equal(rejected.status, 400);
  assert.equal(unsigned.tables.orders[0].status, 'paid');
  assert.equal(unsigned.tables.webhook_events.length, 0);
});

test('G1.4 webhook ledger fails closed when its table is missing or an event ID is reused', async () => {
  const missingDb = fakeDb(
    { orders: [{ id: G14_ORDER, status: 'pending', total_cents: 2900 }] },
    { missingTables: ['webhook_events'] },
  );
  const missing = await handleStripeWebhook({
    db: missingDb, ...signedG14Event(paidCheckoutEvent('evt_g14_missing')),
    secret: G14_SECRET, nowSeconds: G14_NOW,
  });
  assert.equal(missing.status, 503);
  assert.equal(missingDb.tables.orders[0].status, 'pending');
  assert.equal(missingDb.calls.filter(call => call.table === 'orders' && call.op === 'update').length, 0);

  const reusedDb = fakeDb({
    webhook_events: [{
      event_id: 'evt_g14_reuse',
      payload_sha256: 'a'.repeat(64),
      status: 'processed',
      result_status: 200,
      result_body: { received: true },
    }],
    orders: [],
  }, { unique: { webhook_events: ['event_id'] } });
  const reused = await handleStripeWebhook({
    db: reusedDb, ...signedG14Event(paidCheckoutEvent('evt_g14_reuse')),
    secret: G14_SECRET, nowSeconds: G14_NOW,
  });
  assert.equal(reused.status, 409);
  assert.equal(reusedDb.tables.orders.length, 0);
});

test('G1.4 Stripe helper rejects invalid inputs and checkout sends a pinned idempotency key', async () => {
  assert.equal(normalizeIdempotencyKey('g14-checkout-key-0001'), 'g14-checkout-key-0001');
  assert.equal(normalizeIdempotencyKey('x'), null);
  assert.equal(normalizeIdempotencyKey(' '.repeat(200)), null);

  const paidLicense = {
    id: G14_LICENSE, beat_id: G14_BEAT, name: 'Standard', price_cents: 2900,
    is_exclusive: false, active: true,
    beat: { id: G14_BEAT, title: 'Test', published: true, master_path: 'masters/owner.wav' },
  };
  const headers: any[] = [];
  const db = fakeDb({
    licenses: [paidLicense],
    beats: [{ id: G14_BEAT }],
    orders: [],
    order_items: [],
    beatstore_idempotency_keys: [],
    beat_exclusive_locks: [],
  }, { unique: { beatstore_idempotency_keys: ['scope', 'key_hash'], beat_exclusive_locks: ['beat_id'] } });
  const request = {
    db,
    user: { id: 'buyer-g14', email: 'buyer@example.invalid' },
    body: { license_id: G14_LICENSE },
    stripeKey: 'sk_test_mock',
    origin: 'https://preview.invalid',
    idempotencyKey: 'g14-checkout-key-0001',
    fetchImpl: async (_url: string, init: any) => {
      headers.push(init.headers);
      return { ok: true, status: 200, json: async () => ({ id: 'cs_g14', url: 'https://checkout.invalid/g14' }) };
    },
  };
  const first = await handleCheckout(request);
  const second = await handleCheckout(request);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.url, first.body.url);
  assert.equal(headers.length, 1);
  assert.equal(headers[0]['Idempotency-Key'], 'g14-checkout-key-0001');
  assert.equal(headers[0]['Stripe-Version'], STRIPE_API_VERSION);
  assert.equal(db.tables.orders.length, 1);
});

test('G1.4 additive SQL draft contains the named constraints, RLS and append-only guards', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase', 'v16_g14_beatstore_integrity.sql'), 'utf8');

  // Additive-only draft: no destructive migration operation and no live application.
  assert.match(sql, /DRAFT \/ NOT APPLIED/);
  assert.equal(/\b(drop\s+table|truncate|delete\s+from\s+public\.orders|update\s+public\.orders\s+set\s+status)/i.test(sql), false);
  assert.match(sql, /create table if not exists public\.webhook_events/i);
  assert.match(sql, /create table if not exists public\.beatstore_idempotency_keys/i);
  assert.match(sql, /create table if not exists public\.beat_exclusive_locks/i);
  assert.match(sql, /create table if not exists public\.order_status_events/i);

  // Exact G0-named duplicate-prevention objects.
  assert.match(sql, /create unique index if not exists uq_webhook_events_event_id\s+on public\.webhook_events\(event_id\)/i);
  assert.match(sql, /create unique index if not exists uq_exclusive_license_active_beat\s+on public\.licenses\(beat_id\)\s+where is_exclusive and active and exclusive_lock_order_id is not null/i);
  assert.match(sql, /create unique index if not exists uq_free_claim_user_license\s+on public\.order_items\(free_claim_key\)\s+where free_claim_key is not null/i);
  assert.match(sql, /create unique index if not exists uq_beatstore_idempotency_scope_key\s+on public\.beatstore_idempotency_keys\(scope, key_hash\)/i);

  // Server-owned tables: RLS on, no anon/authenticated grants, service_role only.
  for (const table of ['webhook_events', 'beatstore_idempotency_keys', 'beat_exclusive_locks', 'order_status_events']) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'i'), `${table} RLS`);
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon, authenticated`, 'i'), `${table} revoke`);
    assert.match(sql, new RegExp(`grant [a-z, ]+ on table public\\.${table} to service_role`, 'i'), `${table} service_role grant`);
  }

  // Append-only audit and immutable claim/ledger identity.
  assert.match(sql, /create trigger trg_webhook_events_no_delete\s+before delete on public\.webhook_events/i);
  assert.match(sql, /create trigger trg_beatstore_idempotency_delete_guard\s+before delete on public\.beatstore_idempotency_keys/i);
  assert.match(sql, /create trigger trg_order_status_events_append_only\s+before update or delete on public\.order_status_events/i);
  assert.match(sql, /create trigger trg_orders_status_audit\s+after update of status on public\.orders/i);
});
