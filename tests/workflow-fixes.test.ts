import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { saveReleaseContent } from '../lib/release-transition.ts';
import { hasLiveStoreEvidence } from '../lib/release-workflow.ts';
import { fakeDb } from './fake-db.ts';

function read(relativePath: string) {
  return readFileSync(join(process.cwd(), relativePath), 'utf8');
}

const RELEASE = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';

test('saving changes_requested content preserves status through one audited RPC', async () => {
  const db: any = fakeDb({ releases: [{ id: RELEASE, status: 'changes_requested' }], release_events: [] }, {
    rpc: async (name, args) => {
      assert.equal(name, 'save_release_content');
      assert.equal(args.p_expected_status, 'changes_requested');
      assert.equal('status' in args.p_patch, false);
      return { data: { id: RELEASE, status: 'changes_requested' }, error: null };
    },
  });
  const result = await saveReleaseContent(db, {
    releaseId: RELEASE,
    actorId: ACTOR,
    fromStatus: 'changes_requested',
    patch: { title: 'Corrected title', updated_at: '2026-11-27T00:00:00.000Z' },
  });
  assert.deepEqual(result, { ok: true, id: RELEASE, status: 'changes_requested' });
  assert.deepEqual(db.calls.map((call: any) => call.op), ['rpc']);
});

test('content-save helper rejects status writes and an absent migration', async () => {
  const withStatus = fakeDb({});
  const rejected = await saveReleaseContent(withStatus, {
    releaseId: RELEASE, actorId: ACTOR, fromStatus: 'changes_requested',
    patch: { status: 'draft' },
  });
  assert.equal(rejected.ok, false);
  assert.equal((rejected as any).status, 400);
  assert.equal(withStatus.calls.length, 0);

  const missing = await saveReleaseContent(fakeDb({}), {
    releaseId: RELEASE, actorId: ACTOR, fromStatus: 'draft', patch: { title: 'Draft' },
  });
  assert.equal(missing.ok, false);
  assert.equal((missing as any).status, 503);
});

test('live requires platform evidence and a bare delivery attestation is insufficient', () => {
  assert.equal(hasLiveStoreEvidence({ spotify: 'https://open.spotify.com/track/example' }), true);
  assert.equal(hasLiveStoreEvidence({ apple: 'https://music.apple.com/album/example' }), true);
  assert.equal(hasLiveStoreEvidence({ spotify: 'javascript:alert(1)' }), false);
  assert.equal(hasLiveStoreEvidence({}), false);
  assert.equal(hasLiveStoreEvidence(null), false);

  const route = read('app/api/admin/releases/route.ts');
  assert.match(route, /hasLiveStoreEvidence\(links\)/);
  assert.match(route, /delivery_confirmed !== true/);
  assert.match(route, /Verified store link evidence is required before marking a release live/);
});

test('staff rights decisions are reachable from the existing admin distribution UI', () => {
  const page = read('app/admin/distribution/page.tsx');
  assert.match(page, /\/api\/admin\/distribution\/rights/);
  assert.match(page, /claimId/);
  assert.match(page, /decision:\s*['"]verified['"]/);
  assert.match(page, /decision:\s*['"]needs_info['"]/);
  assert.match(page, /decision:\s*['"]rejected['"]/);
  assert.match(page, /legal acceptance remains blocked/i);
});

test('existing additive SQL drafts are honestly labelled as non-destructive, not new-object-only', () => {
  const drafts = [
    'supabase/v13_g11_security.sql',
    'supabase/v14_g12_workflow.sql',
    'supabase/v14_g12_storage_policies.sql',
    'supabase/v15_g13_asset_rights.sql',
    'supabase/v15_g13_bucket_mime.sql',
    'supabase/v16_g14_beatstore_integrity.sql',
  ];
  for (const path of drafts) {
    const sql = read(path);
    assert.match(sql, /NOT APPLIED/i, `${path} must state NOT APPLIED`);
    assert.match(sql, /NON-DESTRUCTIVE DESIGN DRAFT/i, `${path} must state the accurate draft class`);
  }
  assert.match(read('supabase/v14_g12_workflow.sql'), /create or replace function public\.save_release_content/i);
});
