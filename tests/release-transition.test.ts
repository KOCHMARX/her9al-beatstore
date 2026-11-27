import assert from 'node:assert/strict';
import test from 'node:test';
import { applyReleaseTransition, createReleaseWithAudit } from '../lib/release-transition.ts';
import { fakeDb } from './fake-db.ts';

const RELEASE = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';

test('status and audit are written by one RPC, with no separate best-effort event', async () => {
  const db: any = fakeDb({ releases: [{ id: RELEASE, status: 'in_review' }], release_events: [] }, {
    rpc: async (name, args) => {
      assert.equal(name, 'apply_release_status_transition');
      assert.equal(args.p_release_id, RELEASE);
      assert.equal(args.p_actor_id, ACTOR);
      assert.equal(args.p_from_status, 'in_review');
      assert.equal(args.p_to_status, 'approved');
      const row = db.tables.releases.find((candidate: any) => candidate.id === RELEASE);
      row.status = 'approved';
      db.tables.release_events.push({
        release_id: RELEASE, actor_id: ACTOR, from_status: 'in_review', to_status: 'approved', note: null,
      });
      return { data: { id: RELEASE, status: 'approved' }, error: null };
    },
  });

  const result = await applyReleaseTransition(db, {
    releaseId: RELEASE,
    actorId: ACTOR,
    fromStatus: 'in_review',
    toStatus: 'approved',
    patch: { status: 'approved', reviewed_by: ACTOR },
  });

  assert.deepEqual(result, { ok: true, id: RELEASE, status: 'approved' });
  assert.equal(db.tables.releases[0].status, 'approved');
  assert.equal(db.tables.release_events.length, 1);
  assert.deepEqual(db.calls.map((call: any) => call.op), ['rpc']);
});

test('an audit failure aborts the status change and leaves no history row', async () => {
  const db = fakeDb({ releases: [{ id: RELEASE, status: 'in_review' }], release_events: [] }, {
    rpc: async () => ({ data: null, error: { code: 'P0001' } }),
  });

  const result = await applyReleaseTransition(db, {
    releaseId: RELEASE,
    actorId: ACTOR,
    fromStatus: 'in_review',
    toStatus: 'rejected',
    note: 'Artist-facing reason',
    patch: { status: 'rejected' },
  });

  assert.equal(result.ok, false);
  assert.equal((result as any).status, 409);
  assert.equal(db.tables.releases[0].status, 'in_review');
  assert.equal(db.tables.release_events.length, 0);
  assert.deepEqual(db.calls.map((call: any) => call.op), ['rpc']);
});

test('a missing atomic RPC fails closed with a migration-specific response', async () => {
  const db = fakeDb({ releases: [{ id: RELEASE, status: 'submitted' }], release_events: [] });
  const result = await applyReleaseTransition(db, {
    releaseId: RELEASE,
    actorId: ACTOR,
    fromStatus: 'submitted',
    toStatus: 'in_review',
    patch: { status: 'in_review' },
  });

  assert.equal(result.ok, false);
  assert.equal((result as any).status, 503);
  assert.match((result as any).message, /workflow migration/i);
  assert.equal(db.tables.releases[0].status, 'submitted');
  assert.deepEqual(db.calls.map((call: any) => call.op), ['rpc']);
});

test('unauthoritative transitions and stale reads never reach the database', async () => {
  const direct = fakeDb({ releases: [{ id: RELEASE, status: 'submitted' }], release_events: [] });
  const directResult = await applyReleaseTransition(direct, {
    releaseId: RELEASE,
    actorId: ACTOR,
    fromStatus: 'submitted',
    toStatus: 'approved',
    patch: { status: 'approved' },
  });
  assert.equal(directResult.ok, false);
  assert.equal((directResult as any).status, 409);
  assert.equal(direct.calls.length, 0);

  const stale = fakeDb({ releases: [{ id: RELEASE, status: 'draft' }], release_events: [] }, {
    rpc: async () => ({ data: null, error: { code: 'P0001' } }),
  });
  const staleResult = await applyReleaseTransition(stale, {
    releaseId: RELEASE,
    actorId: ACTOR,
    fromStatus: 'in_review',
    toStatus: 'approved',
    patch: { status: 'approved' },
  });
  assert.equal(staleResult.ok, false);
  assert.equal((staleResult as any).status, 409);
  assert.equal(stale.tables.releases[0].status, 'draft');
  assert.deepEqual(stale.calls.map((call: any) => call.op), ['rpc']);
});

test('new releases are created with their first history row in one RPC', async () => {
  const db: any = fakeDb({ releases: [], release_events: [] }, {
    rpc: async (name, args) => {
      assert.equal(name, 'create_release_with_audit');
      const release = args.p_release;
      assert.equal(release.id, RELEASE);
      assert.equal(release.user_id, ACTOR);
      assert.equal(release.status, 'submitted');
      db.tables.releases.push({ ...release });
      db.tables.release_events.push({
        release_id: RELEASE, actor_id: ACTOR, from_status: null, to_status: 'submitted', note: args.p_note,
      });
      return { data: { id: RELEASE, status: 'submitted' }, error: null };
    },
  });

  const result = await createReleaseWithAudit(db, {
    release: { id: RELEASE, user_id: ACTOR, title: 'Track', status: 'submitted' },
    actorId: ACTOR,
    note: 'Submitted for review.',
  });

  assert.deepEqual(result, { ok: true, id: RELEASE, status: 'submitted' });
  assert.equal(db.tables.releases.length, 1);
  assert.equal(db.tables.release_events.length, 1);
  assert.deepEqual(db.calls.map((call: any) => call.op), ['rpc']);
});

test('release creation rejects actor/owner mismatch, invalid status and missing RPC', async () => {
  const mismatch = await createReleaseWithAudit(fakeDb({}), {
    release: { id: RELEASE, user_id: ACTOR, status: 'submitted' },
    actorId: '33333333-3333-4333-8333-333333333333',
    note: 'Submitted for review.',
  });
  assert.equal(mismatch.ok, false);
  assert.equal((mismatch as any).status, 403);

  const invalid = await createReleaseWithAudit(fakeDb({}), {
    release: { id: RELEASE, user_id: ACTOR, status: 'live' },
    actorId: ACTOR,
    note: 'Submitted for review.',
  });
  assert.equal(invalid.ok, false);
  assert.equal((invalid as any).status, 400);

  const missing = await createReleaseWithAudit(fakeDb({}), {
    release: { id: RELEASE, user_id: ACTOR, status: 'draft' },
    actorId: ACTOR,
    note: 'Draft saved.',
  });
  assert.equal(missing.ok, false);
  assert.equal((missing as any).status, 503);
});
