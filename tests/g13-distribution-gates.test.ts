import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  classifyIsrc, isValidIsrc, isValidIsrcFormat, normalizeIsrc, validateReleaseIsrcs,
} from '../lib/distribution.ts';
import {
  registerVerifiedAsset, verifyArtistImageBytes, verifyDistributionAssetBytes, verifyRegisteredAssets,
} from '../lib/distribution-assets.ts';
import {
  decideRightsClaim, hasVerifiedRightsEvidence, submitRightsEvidence,
} from '../lib/distribution-rights.ts';
import { fakeDb } from './fake-db.ts';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const STAFF = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function wav() {
  const bytes = Buffer.alloc(44);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36, 4);
  bytes.write('WAVE', 8, 'ascii');
  return new Uint8Array(bytes);
}

function flac() {
  return new Uint8Array(Buffer.from('fLaC' + '\0'.repeat(20), 'latin1'));
}

function mp3() {
  return new Uint8Array(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(16)]));
}

function png(width = 1400, height = 1400) {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return new Uint8Array(bytes);
}

test('G1.3 audio byte verification ignores browser MIME and rejects renamed non-audio files', () => {
  const wavCheck = verifyDistributionAssetBytes('audio', 'song.wav', wav());
  assert.equal(wavCheck.ok, true);
  assert.equal((wavCheck as any).contentType, 'audio/wav');

  const flacCheck = verifyDistributionAssetBytes('audio', 'song.flac', flac());
  assert.equal(flacCheck.ok, true);
  assert.equal((flacCheck as any).contentType, 'audio/flac');

  const mp3Check = verifyDistributionAssetBytes('audio', 'song.mp3', mp3());
  assert.equal(mp3Check.ok, true);
  assert.equal((mp3Check as any).contentType, 'audio/mpeg');

  const html = new Uint8Array(Buffer.from('<html>not audio</html>'));
  const renamed = verifyDistributionAssetBytes('audio', 'song.wav', html);
  assert.equal(renamed.ok, false);
  assert.match((renamed as any).message, /audio/i);

  const disallowed = verifyDistributionAssetBytes('audio', 'song.exe', wav());
  assert.equal(disallowed.ok, false);
});

test('G1.3 cover byte verification rejects HTML, non-square and oversized art before upload', () => {
  assert.equal(verifyDistributionAssetBytes('art', 'cover.png', png()).ok, true);

  const html = verifyDistributionAssetBytes('art', 'cover.png', new Uint8Array(Buffer.from('<script>alert(1)</script>')));
  assert.equal(html.ok, false);

  const rectangle = verifyDistributionAssetBytes('art', 'cover.jpg', png(1400, 1500));
  assert.equal(rectangle.ok, false);

  const oversized = verifyDistributionAssetBytes('art', 'cover.png', new Uint8Array(10 * 1024 * 1024 + 1));
  assert.equal(oversized.ok, false);
});

test('G1.3 artist images reject renamed HTML, SVG and GIF bytes before any storage write', () => {
  assert.equal(verifyArtistImageBytes('artist.png', png()).ok, true);
  assert.equal(verifyArtistImageBytes('artist.png', new Uint8Array(Buffer.from('<html/>'))).ok, false);
  assert.equal(verifyArtistImageBytes('artist.png', new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).ok, false);
  assert.equal(verifyArtistImageBytes('artist.png', new Uint8Array(Buffer.from('GIF89a' + 'x'.repeat(40)))).ok, false);

  const route = readFileSync(join(process.cwd(), 'app', 'api', 'distribution', 'artist', 'image', 'route.ts'), 'utf8');
  assert.match(route, /verifyArtistImageBytes/);
  assert.match(route, /hasImageSignature/);
  assert.ok(route.indexOf('verifyArtistImageBytes') < route.indexOf('.upload('));
});

test('G1.3 verified audio is registered once per owner and duplicate bytes reuse the row', async () => {
  const db: any = fakeDb({ dist_assets: [] }, { uploads: {} });
  const first = await registerVerifiedAsset(db, { ownerId: OWNER, kind: 'audio', fileName: 'song.wav', bytes: wav() });
  assert.equal(first.ok, true);
  assert.equal(db.tables.dist_assets.length, 1);
  assert.equal(db.tables.dist_assets[0].sha256, (first as any).sha256);
  assert.match((first as any).path, new RegExp(`^${OWNER}/audio-`));

  const duplicate = await registerVerifiedAsset(db, { ownerId: OWNER, kind: 'audio', fileName: 'copy.wav', bytes: wav() });
  assert.equal(duplicate.ok, true);
  assert.equal((duplicate as any).path, (first as any).path);
  assert.equal(db.tables.dist_assets.length, 1);

  const otherOwner = await registerVerifiedAsset(db, { ownerId: OTHER, kind: 'audio', fileName: 'song.wav', bytes: wav() });
  assert.equal(otherOwner.ok, true);
  assert.equal(db.tables.dist_assets.length, 2);
});

test('G1.3 a concurrent duplicate registry insert returns the existing row and registry failure removes the object', async () => {
  const bytes = wav();
  let failNext = false;
  const conflictDb: any = fakeDb({ dist_assets: [] }, {
    uploads: {},
    fail: (op, table) => {
      if (failNext && op === 'insert' && table === 'dist_assets') return { code: '23505' };
      return undefined;
    },
  });
  const seeded = await registerVerifiedAsset(conflictDb, { ownerId: OWNER, kind: 'audio', fileName: 'song.wav', bytes });
  assert.equal(seeded.ok, true);
  failNext = true;

  // Simulate two requests that both miss the pre-insert lookup: one insert wins,
  // the other sees 23505 and must return the winning registry row.
  const suppressHashLookup = true;
  let assetSelectCount = 0;
  const raceDb: any = {
    storage: conflictDb.storage,
    tables: conflictDb.tables,
    from(table: string) {
      const builder = (conflictDb as any).from(table);
      if (table !== 'dist_assets') return builder;
      return {
        select(...args: any[]) {
          const inner = builder.select(...args);
          const count = ++assetSelectCount;
          const wrapped: any = {
            eq(field: string, value: any) { inner.eq(field, value); return wrapped; },
            in(field: string, values: any[]) { inner.in(field, values); return wrapped; },
            maybeSingle: async () => count === 1 && suppressHashLookup ? { data: null, error: null } : await inner.maybeSingle(),
            then(onFulfilled: any, onRejected: any) { return inner.then(onFulfilled, onRejected); },
          };
          return wrapped;
        },
        insert(payload: any) { return builder.insert(payload); },
      };
    },
  };
  const duplicate = await registerVerifiedAsset(raceDb, { ownerId: OWNER, kind: 'audio', fileName: 'song-copy.wav', bytes });
  assert.equal(duplicate.ok, true);
  assert.equal((duplicate as any).path, (seeded as any).path);
  assert.equal(conflictDb.tables.dist_assets.length, 1);

  const brokenDb: any = fakeDb({ dist_assets: [] }, {
    uploads: {},
    fail: (op, table) => op === 'insert' && table === 'dist_assets' ? { code: '500' } : undefined,
  });
  const failed = await registerVerifiedAsset(brokenDb, { ownerId: OWNER, kind: 'audio', fileName: 'song.wav', bytes });
  assert.equal(failed.ok, false);
  assert.equal((failed as any).status, 503);
  assert.equal(brokenDb.tables.dist_assets.length, 0);
  assert.equal(Object.keys(brokenDb.uploads || {}).length, 0);
});

test('G1.3 release submission accepts only matching, owned, verified asset registry rows', async () => {
  const registered = await registerVerifiedAsset(
    fakeDb({ dist_assets: [] }, { uploads: {} }) as any,
    { ownerId: OWNER, kind: 'audio', fileName: 'song.wav', bytes: wav() },
  );
  const path = (registered as any).path;
  const db: any = fakeDb({ dist_assets: [{ ...dbRow(registered) }] });
  function dbRow(result: any) {
    return {
      owner_id: OWNER, storage_path: result.path, sha256: result.sha256,
      byte_size: result.byteSize, canonical_mime: result.contentType, kind: 'audio', verified_at: new Date().toISOString(),
    };
  }

  assert.equal(await verifyRegisteredAssets(db, OWNER, [path]), true);
  assert.equal(await verifyRegisteredAssets(db, OTHER, [path]), false);
  assert.equal(await verifyRegisteredAssets(db, OWNER, [`${OWNER}/audio-unknown.wav`]), false);

  const wrongMime: any = fakeDb({ dist_assets: [{ ...dbRow(registered), canonical_mime: 'text/html' }] });
  assert.equal(await verifyRegisteredAssets(wrongMime, OWNER, [path]), false);

  const failedQuery: any = fakeDb({ dist_assets: [{ ...dbRow(registered) }] }, {
    fail: (op, table) => op === 'select' && table === 'dist_assets' ? { code: '42P01' } : undefined,
  });
  assert.equal(await verifyRegisteredAssets(failedQuery, OWNER, [path]), false);
});

test('G1.3 ISRC accepts valid 12-character identifiers without a derived control digit', () => {
  assert.equal(normalizeIsrc(' us-aaa-77-00000 '), 'USAAA7700000');
  assert.equal(normalizeIsrc('us aaa 77 00001'), 'USAAA7700001');
  assert.equal(isValidIsrc('USAAA7700000'), true);
  assert.equal(isValidIsrc('USAAA7700001'), true);
  assert.equal(isValidIsrcFormat('USAAA7700001'), true);
  assert.equal(classifyIsrc('us-aaa-77-00001').allocation, 'UNVERIFIED');
});

test('G1.3 ISRC rejects invalid lengths and invalid characters at every position', () => {
  assert.equal(isValidIsrc('USAAA770000'), false);
  assert.equal(isValidIsrc('USAAA77000000'), false);
  assert.equal(isValidIsrc('123'), false);
  assert.equal(classifyIsrc('USAAA77000A0').reason, 'INVALID_FORMAT');
  const invalidAtEveryPosition = [
    '1SAAA7700000', 'U1AAA7700000',
    'US!AA7700000', 'USA!A7700000', 'USAA!7700000',
    'USAAA!700000', 'USAAA7!00000',
    'USAAA77!0000', 'USAAA770!000', 'USAAA7700!00', 'USAAA77000!0', 'USAAA770000!',
  ];
  for (const candidate of invalidAtEveryPosition) {
    assert.equal(isValidIsrc(candidate), false, candidate);
    assert.equal(classifyIsrc(candidate).ok, false, candidate);
  }
});

test('G1.3 structurally valid ISRCs with unknown prefixes remain UNVERIFIED', () => {
  const unknownPrefix = 'ZZAAA7700000';
  assert.equal(isValidIsrcFormat(unknownPrefix), true);
  assert.equal(isValidIsrc(unknownPrefix), true);
  const classification = classifyIsrc('zz-aaa-77-00000');
  assert.equal(classification.ok, true);
  assert.equal(classification.allocation, 'UNVERIFIED');
  assert.equal(validateReleaseIsrcs([{ isrc: unknownPrefix }], true), null);
});

test('G1.3 duplicate ISRC detection uses normalized identifiers', () => {
  assert.equal(validateReleaseIsrcs([{ isrc: 'USAAA7700000' }], true), null);
  assert.equal(validateReleaseIsrcs([{ isrc: 'USAAA7700000' }, { isrc: 'USAAA7700001' }], true), null);
  assert.equal(
    validateReleaseIsrcs([{ isrc: 'US-AAA-77-00000' }, { isrc: 'usaaa7700000' }], true),
    'Each track needs a unique ISRC.',
  );
});

test('G1.3 malformed ISRCs are rejected by the server submit guard', () => {
  const rejected = 'Every track needs a valid ISRC.';
  assert.equal(validateReleaseIsrcs([{ isrc: '' }], true), rejected);
  assert.equal(validateReleaseIsrcs([{ isrc: 'USAAA77000A0' }], true), rejected);
  assert.equal(validateReleaseIsrcs([{ isrc: 'USAAA770000' }], true), rejected);
  assert.equal(validateReleaseIsrcs([{ isrc: '' }], false), null);
  assert.equal(validateReleaseIsrcs([{ isrc: 'ZZAAA7700000' }], true), null);
  const route = readFileSync(join(process.cwd(), 'app', 'api', 'distribution', 'releases', 'route.ts'), 'utf8');
  assert.match(route, /validateReleaseIsrcs\(payload\.tracks as Track\[\], true\)/);
});

test('G1.3 ISRCs are artist-supplied and never auto-assigned or derived', () => {
  const studio = readFileSync(join(process.cwd(), 'app', 'distribution', 'studio', 'page.tsx'), 'utf8');
  assert.match(studio, /Track \$\{i \+ 1\} ISRC/);
  assert.match(studio, /HER9AL never generates ISRCs/);
  assert.equal(/isrc:\s*(randomUUID|crypto|generate)/i.test(studio), false);

  const lib = readFileSync(join(process.cwd(), 'lib', 'distribution.ts'), 'utf8');
  assert.equal(/checkDigit|check_digit|mod-10|weighted/i.test(lib), false);
  assert.equal(/ISRC_PREFIXES|isAllocatedIsrcPrefix/i.test(lib), false);
  const sql = readFileSync(join(process.cwd(), 'supabase', 'v15_g13_asset_rights.sql'), 'utf8');
  assert.equal(/check_digit|checksum|weighted|mod\s*10/i.test(sql), false);
  assert.equal(/substr\(normalized, 1, 2\)/i.test(sql), false);
  assert.match(sql, /normalized ~ '\^\[A-Z\]\{2\}\[A-Z0-9\]\{3\}\[0-9\]\{7\}\$'/);
});

test('G1.3 rights checkbox alone never passes the submit guard', async () => {
  assert.equal(await hasVerifiedRightsEvidence(fakeDb({ dist_rights_claims: [] }), OWNER), false);

  const submitted: any = fakeDb({ dist_rights_claims: [{ user_id: OWNER, state: 'submitted' }] });
  assert.equal(await hasVerifiedRightsEvidence(submitted, OWNER), false);

  const rejected: any = fakeDb({ dist_rights_claims: [{ user_id: OWNER, state: 'rejected' }] });
  assert.equal(await hasVerifiedRightsEvidence(rejected, OWNER), false);

  const verified: any = fakeDb({ dist_rights_claims: [{
    user_id: OWNER, state: 'verified', decided_by: STAFF, evidence_path: `${OWNER}/rights-master-a.pdf`,
    sha256: 'a'.repeat(64),
  }] });
  assert.equal(await hasVerifiedRightsEvidence(verified, OWNER), true);

  const failedQuery: any = fakeDb({ dist_rights_claims: [] }, {
    fail: (op, table) => op === 'select' && table === 'dist_rights_claims' ? { code: '42P01' } : undefined,
  });
  assert.equal(await hasVerifiedRightsEvidence(failedQuery, OWNER), false);

  const releaseRoute = readFileSync(join(process.cwd(), 'app', 'api', 'distribution', 'releases', 'route.ts'), 'utf8');
  assert.match(releaseRoute, /hasVerifiedRightsEvidence/);
  assert.match(releaseRoute, /verifyRegisteredAssets/);
});

test('G1.3 rights evidence submission is private, hash-bound and fail-closed without its RPC', async () => {
  const pdf = new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(32)]));
  const rpcCalls: any[] = [];
  const db: any = fakeDb({ dist_artist_documents: [], dist_rights_claims: [], dist_audit_events: [] }, {
    uploads: {},
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      db.tables.dist_artist_documents.push({
        id: 'doc-1', owner_id: args.p_owner_id, kind: args.p_kind, storage_path: args.p_storage_path,
        sha256: args.p_sha256, byte_size: args.p_byte_size, canonical_mime: args.p_canonical_mime,
      });
      db.tables.dist_rights_claims.push({
        id: 'claim-1', user_id: args.p_owner_id, state: 'submitted', evidence_path: args.p_storage_path,
        sha256: args.p_sha256,
      });
      db.tables.dist_audit_events.push({ claim_id: 'claim-1', actor_id: args.p_owner_id, decision: 'submitted' });
      return { data: { id: 'claim-1' }, error: null };
    },
  });

  const submitted = await submitRightsEvidence(db, { ownerId: OWNER, kind: 'master', fileName: 'proof.pdf', bytes: pdf });
  assert.equal(submitted.ok, true);
  assert.equal(rpcCalls[0].name, 'submit_rights_evidence');
  assert.equal(db.tables.dist_rights_claims.length, 1);
  assert.equal(db.tables.dist_audit_events.length, 1);
  assert.match(db.storageCalls[0].bucket, /release-rights/);

  const invalid = await submitRightsEvidence(db, { ownerId: OWNER, kind: 'master', fileName: 'proof.pdf', bytes: new Uint8Array(Buffer.from('<html/>')) });
  assert.equal(invalid.ok, false);
  assert.equal((invalid as any).status, 400);
  assert.equal(rpcCalls.length, 1);

  const noRpc: any = fakeDb({ dist_artist_documents: [], dist_rights_claims: [] }, { uploads: {} });
  const blocked = await submitRightsEvidence(noRpc, { ownerId: OWNER, kind: 'master', fileName: 'proof.pdf', bytes: pdf });
  assert.equal(blocked.ok, false);
  assert.equal((blocked as any).status, 503);
  assert.equal(Object.keys(noRpc.uploads || {}).length, 0);
});

test('G1.3 rights decisions require staff, forbid self-approval, reject invalid states and audit failure', async () => {
  const claimId = '11111111-1111-4111-8111-111111111111';
  const seed = () => ({ dist_rights_claims: [{ id: claimId, user_id: OWNER, state: 'submitted' }], dist_audit_events: [] });

  const customer = await decideRightsClaim(fakeDb(seed()), {
    actorId: STAFF, actorRole: 'customer', claimId, decision: 'verified', reason: '',
  });
  assert.equal(customer.ok, false);
  assert.equal((customer as any).status, 403);

  const self = await decideRightsClaim(fakeDb(seed()), {
    actorId: OWNER, actorRole: 'admin', claimId, decision: 'verified', reason: '',
  });
  assert.equal(self.ok, false);
  assert.equal((self as any).status, 403);

  const invalidDecision = await decideRightsClaim(fakeDb(seed()), {
    actorId: STAFF, actorRole: 'admin', claimId, decision: 'approved', reason: '',
  });
  assert.equal(invalidDecision.ok, false);
  assert.equal((invalidDecision as any).status, 400);

  const terminal: any = fakeDb({ dist_rights_claims: [{ id: claimId, user_id: OWNER, state: 'rejected' }], dist_audit_events: [] });
  const stale = await decideRightsClaim(terminal, {
    actorId: STAFF, actorRole: 'admin', claimId, decision: 'verified', reason: '',
  });
  assert.equal(stale.ok, false);
  assert.equal((stale as any).status, 409);

  const auditFailure: any = fakeDb(seed(), { rpc: async () => ({ data: null, error: { code: 'P0001' } }) });
  const failed = await decideRightsClaim(auditFailure, {
    actorId: STAFF, actorRole: 'admin', claimId, decision: 'verified', reason: '',
  });
  assert.equal(failed.ok, false);
  assert.equal((failed as any).status, 503);

  const db: any = fakeDb(seed(), {
    rpc: async (name, args) => {
      assert.equal(name, 'decide_rights_claim');
      assert.equal(args.p_actor_id, STAFF);
      assert.equal(args.p_decision, 'verified');
      db.tables.dist_rights_claims[0].state = 'verified';
      db.tables.dist_rights_claims[0].decided_by = STAFF;
      db.tables.dist_audit_events.push({ claim_id: claimId, actor_id: STAFF, decision: 'verified' });
      return { data: { id: claimId, state: 'verified' }, error: null };
    },
  });
  const decided = await decideRightsClaim(db, {
    actorId: STAFF, actorRole: 'admin', claimId, decision: 'verified', reason: '',
  });
  assert.equal(decided.ok, true);
  assert.equal(db.tables.dist_audit_events.length, 1);
});

test('G1.3 duplicate rights evidence reuses the existing claim instead of creating another', async () => {
  const pdf = new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(32)]));
  let submitted = false;
  const db: any = fakeDb({ dist_artist_documents: [], dist_rights_claims: [], dist_audit_events: [] }, {
    uploads: {},
    rpc: async (name, args) => {
      assert.equal(name, 'submit_rights_evidence');
      if (submitted) return { data: null, error: { code: '23505' } };
      submitted = true;
      db.tables.dist_rights_claims.push({
        id: 'claim-dup', user_id: args.p_owner_id, state: 'submitted',
        evidence_path: args.p_storage_path, sha256: args.p_sha256,
      });
      return { data: { id: 'claim-dup', state: 'submitted' }, error: null };
    },
  });

  const first = await submitRightsEvidence(db, { ownerId: OWNER, kind: 'master', fileName: 'proof.pdf', bytes: pdf });
  assert.equal(first.ok, true);
  const duplicate = await submitRightsEvidence(db, { ownerId: OWNER, kind: 'master', fileName: 'copy.pdf', bytes: pdf });
  assert.equal(duplicate.ok, true);
  assert.equal((duplicate as any).claimId, 'claim-dup');
  assert.equal(db.tables.dist_rights_claims.length, 1);
});

test('G1.3 upload and rights routes enforce server identity, staff review and byte receipt', () => {
  const uploadRoute = readFileSync(join(process.cwd(), 'app', 'api', 'distribution', 'upload', 'route.ts'), 'utf8');
  assert.match(uploadRoute, /formData\(\)/);
  assert.match(uploadRoute, /file\.arrayBuffer\(\)/);
  assert.match(uploadRoute, /ownerId: user\.id/);
  assert.equal(uploadRoute.includes('createSignedUploadUrl'), false);

  const ownerRights = readFileSync(join(process.cwd(), 'app', 'api', 'distribution', 'rights', 'route.ts'), 'utf8');
  assert.match(ownerRights, /currentUser\(\)/);
  assert.match(ownerRights, /\.eq\('user_id', user\.id\)/);
  assert.equal(ownerRights.includes('isStaff'), false);

  const adminRights = readFileSync(join(process.cwd(), 'app', 'api', 'admin', 'distribution', 'rights', 'route.ts'), 'utf8');
  assert.match(adminRights, /isStaff\(user\)/);
  assert.match(adminRights, /actorRole: user\.role/);
});

test('G1.3 every public bucket declares an additive MIME allowlist and rejected types cannot be canonicalised', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase', 'v15_g13_bucket_mime.sql'), 'utf8');
  for (const bucket of ['beat-covers', 'beat-previews', 'profile-avatars', 'release-art']) {
    const statement = sql.split(/update\s+storage\.buckets/i).find(block => block.includes(`'${bucket}'`));
    assert.ok(statement, `missing MIME declaration for ${bucket}`);
    assert.match(statement || '', /allowed_mime_types\s*=/, `missing MIME declaration for ${bucket}`);
  }
  assert.equal(/update\s+storage\.buckets/i.test(sql), true);
  assert.match(sql, /DRAFT \/ NOT APPLIED/);

  assert.equal(verifyDistributionAssetBytes('art', 'cover.html', png()).ok, false);
  assert.equal(verifyDistributionAssetBytes('audio', 'song.txt', wav()).ok, false);
});
