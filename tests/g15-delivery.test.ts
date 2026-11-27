import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  DELIVERY_STATES,
  DELIVERY_TRANSITIONS,
  applyVerifiedProviderEvent,
  buildManualDeliveryAttempt,
  buildTakedownClaim,
  canDeliveryTransition,
} from '../lib/distribution-delivery.ts';

const RELEASE = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const HASH = 'a'.repeat(64);

test('G1.5 encodes the exact delivery machine from 07-ux.md §9.2', () => {
  assert.deepEqual([...DELIVERY_STATES], [
    'Approved internally', 'Awaiting provider', 'Sent to provider', 'Provider accepted',
    'Rejected by provider', 'Failed', 'Delivered', 'Live',
  ]);
  assert.deepEqual(DELIVERY_TRANSITIONS['Awaiting provider'], ['Sent to provider']);
  assert.deepEqual(DELIVERY_TRANSITIONS['Provider accepted'], ['Delivered']);
  assert.deepEqual(DELIVERY_TRANSITIONS['Delivered'], ['Live']);
  assert.deepEqual(DELIVERY_TRANSITIONS['Live'], []);
  assert.equal(canDeliveryTransition('Approved internally', 'Awaiting provider'), true);
  assert.equal(canDeliveryTransition('Approved internally', 'Delivered'), false);
  assert.equal(canDeliveryTransition('Awaiting provider', 'Live'), false);
});

test('manual fallback records a package only and never claims provider delivery', () => {
  const attempt = buildManualDeliveryAttempt({
    releaseId: RELEASE,
    actorId: ACTOR,
    version: 1,
    store: 'Spotify',
    packageHash: HASH,
    operatorReference: 'MANUAL-QUEUE-1',
  });
  assert.ok(attempt);
  assert.equal(attempt.state, 'Awaiting provider');
  assert.equal(attempt.manualFallback, true);
  assert.equal(attempt.providerContacted, false);
  assert.equal(attempt.deliveryConfirmed, false);
  assert.equal(attempt.liveConfirmed, false);
  assert.equal(attempt.packageHash, HASH);

  assert.equal(buildManualDeliveryAttempt({
    releaseId: RELEASE, actorId: ACTOR, version: 0, store: 'Spotify', packageHash: HASH,
  }), null);
  assert.equal(buildManualDeliveryAttempt({
    releaseId: RELEASE, actorId: ACTOR, version: 1, store: '', packageHash: HASH,
  }), null);
  assert.equal(buildManualDeliveryAttempt({
    releaseId: RELEASE, actorId: ACTOR, version: 1, store: 'Spotify', packageHash: 'short',
  }), null);
});

test('provider events require a verified signature, unique ID and authoritative transition', () => {
  const sent = { state: 'Sent to provider' as const, providerEventId: '' };
  const accepted = applyVerifiedProviderEvent(sent, {
    provider: 'manual-test-provider',
    providerEventId: 'evt-g15-1',
    payloadHash: HASH,
    signatureVerified: true,
    outcome: 'accepted',
  });
  assert.equal(accepted?.state, 'Provider accepted');
  assert.equal(accepted?.providerEventId, 'evt-g15-1');

  const unsigned = applyVerifiedProviderEvent(sent, {
    provider: 'manual-test-provider', providerEventId: 'evt-g15-2', payloadHash: HASH,
    signatureVerified: false, outcome: 'accepted',
  });
  assert.equal(unsigned, null);

  const replay = applyVerifiedProviderEvent({ ...sent, providerEventId: 'evt-g15-1' }, {
    provider: 'manual-test-provider', providerEventId: 'evt-g15-1', payloadHash: HASH,
    signatureVerified: true, outcome: 'accepted',
  });
  assert.equal(replay, null);

  const rejected = applyVerifiedProviderEvent(sent, {
    provider: 'manual-test-provider', providerEventId: 'evt-g15-3', payloadHash: HASH,
    signatureVerified: true, outcome: 'rejected',
  });
  assert.equal(rejected?.state, 'Rejected by provider');
  assert.equal(applyVerifiedProviderEvent({ state: 'Live', providerEventId: '' }, {
    provider: 'manual-test-provider', providerEventId: 'evt-g15-4', payloadHash: HASH,
    signatureVerified: true, outcome: 'accepted',
  }), null);
});

test('takedown creates a claim request and cannot confirm itself', () => {
  const claim = buildTakedownClaim({
    releaseId: RELEASE, actorId: ACTOR, store: 'Spotify', evidencePath: `${ACTOR}/claim-1.pdf`,
  });
  assert.equal(claim?.state, 'Takedown requested');
  assert.equal(claim?.confirmed, false);
  assert.equal(buildTakedownClaim({
    releaseId: RELEASE, actorId: ACTOR, store: 'Spotify', evidencePath: '',
  }), null);
});

test('G1.5 SQL is strictly additive and fails closed without a provider', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase', 'v17_g15_delivery_claims.sql'), 'utf8');
  assert.match(sql, /STRICTLY ADDITIVE NEW-OBJECT-ONLY DRAFT \/ NOT APPLIED/i);
  assert.equal(/\b(drop\s+(table|trigger|policy|function)|truncate|delete\s+from|update\s+storage\.buckets|create\s+or\s+replace)/i.test(sql), false);
  for (const table of ['dist_release_versions', 'dist_release_stores', 'dist_deliveries', 'dist_provider_events', 'dist_claims', 'dist_claim_decisions']) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}\\b`, 'i'), `${table} missing`);
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'i'), `${table} RLS`);
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon, authenticated`, 'i'), `${table} revoke`);
  }
  assert.match(sql, /create unique index if not exists uq_dist_provider_events_provider_event_id/i);
  assert.match(sql, /create unique index if not exists uq_dist_release_stores_version_store/i);
  assert.match(sql, /create trigger trg_dist_provider_events_append_only/i);
  assert.equal(/https?:\/\/(api|ingest)\./i.test(sql), false);
  assert.match(sql, /manual fallback only/i);
});
