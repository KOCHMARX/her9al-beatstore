import { createHash } from 'node:crypto';
import { canViewAdmin } from './role-policy.ts';
import { hasImageSignature } from './upload-policy.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_BYTES = 10 * 1024 * 1024;

export const RIGHTS_EVIDENCE_KINDS = ['master', 'beat', 'sample', 'feature', 'license'] as const;
export const RIGHTS_DECISIONS = ['verified', 'rejected', 'needs_info'] as const;

type ByteCheck =
  | { ok: true; contentType: string; sha256: string; byteSize: number; ext: string }
  | { ok: false; status: number; message: string };

type SubmitResult =
  | { ok: true; claimId: string; state: string; path: string; sha256: string }
  | { ok: false; status: number; message: string };

type DecisionResult =
  | { ok: true; claimId: string; state: string }
  | { ok: false; status: number; message: string };

export function normalizeRightsKind(value: unknown): typeof RIGHTS_EVIDENCE_KINDS[number] | null {
  const kind = String(value ?? '').trim().toLowerCase();
  return (RIGHTS_EVIDENCE_KINDS as readonly string[]).includes(kind)
    ? kind as typeof RIGHTS_EVIDENCE_KINDS[number]
    : null;
}

function bytesOf(input: unknown): Uint8Array | null {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return null;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]) {
  return prefix.every((value, index) => bytes[index] === value);
}

export function verifyRightsEvidenceBytes(fileName: unknown, input: unknown): ByteCheck {
  const bytes = bytesOf(input);
  if (!bytes) return { ok: false, status: 400, message: 'No evidence file was provided.' };
  const extension = String(fileName ?? '').trim().toLowerCase().split('.').pop() || '';
  const contentType = extension === 'pdf' ? 'application/pdf'
    : extension === 'png' ? 'image/png'
      : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : '';
  if (!contentType) return { ok: false, status: 400, message: 'Use a PDF, PNG or JPG/JPEG evidence file.' };
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
    return { ok: false, status: 400, message: 'Evidence must be between 1 byte and 10 MB.' };
  }

  const validBytes = contentType === 'application/pdf'
    ? startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])
    : hasImageSignature(contentType, bytes);
  if (!validBytes) return { ok: false, status: 400, message: 'Evidence bytes do not match the file type.' };

  const sha256 = createHash('sha256')
    .update(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)).digest('hex');
  return { ok: true, contentType, sha256, byteSize: bytes.byteLength, ext: extension === 'jpeg' ? 'jpg' : extension };
}

async function removeObject(db: any, path: string) {
  try { await db.storage.from('release-rights').remove([path]); } catch { /* best-effort cleanup */ }
}

export async function submitRightsEvidence(
  db: any,
  input: { ownerId: unknown; kind: unknown; fileName: unknown; bytes: unknown },
): Promise<SubmitResult> {
  const ownerId = String(input.ownerId ?? '');
  const kind = normalizeRightsKind(input.kind);
  if (!UUID.test(ownerId) || !kind) {
    return { ok: false, status: 400, message: 'Invalid rights evidence request.' };
  }

  const checked = verifyRightsEvidenceBytes(input.fileName, input.bytes);
  if (!checked.ok) return { ok: false, status: checked.status, message: checked.message };

  const path = `${ownerId}/rights-${kind}-${checked.sha256}.${checked.ext}`;
  try {
    const uploaded = await db.storage.from('release-rights').upload(path, input.bytes, {
      contentType: checked.contentType, upsert: true,
    });
    if (uploaded.error) {
      return { ok: false, status: 500, message: 'Could not store the evidence file.' };
    }
  } catch {
    return { ok: false, status: 500, message: 'Could not store the evidence file.' };
  }

  let data: any = null;
  let error: any = null;
  try {
    const result = await db.rpc('submit_rights_evidence', {
      p_owner_id: ownerId,
      p_kind: kind,
      p_storage_path: path,
      p_sha256: checked.sha256,
      p_byte_size: checked.byteSize,
      p_canonical_mime: checked.contentType,
    });
    data = result.data;
    error = result.error;
  } catch {
    error = { code: 'PGRST202' };
  }

  if (error) {
    const code = String(error.code || '');
    if (code === '23505') {
      let existing: any = null;
      try {
        existing = (await db.from('dist_rights_claims').select('*')
          .eq('user_id', ownerId).eq('evidence_path', path).maybeSingle()).data;
      } catch { /* handled as a conflict below */ }
      if (existing?.id) {
        return { ok: true, claimId: String(existing.id), state: String(existing.state || 'submitted'), path, sha256: checked.sha256 };
      }
      await removeObject(db, path);
      return { ok: false, status: 409, message: 'This evidence was already submitted.' };
    }
    await removeObject(db, path);
    return {
      ok: false,
      status: 503,
      message: 'The rights evidence migration is not applied on this project.',
    };
  }

  const claimId = String(data?.id || '');
  if (!claimId) {
    await removeObject(db, path);
    return { ok: false, status: 503, message: 'The rights evidence migration returned an incomplete result.' };
  }
  return { ok: true, claimId, state: String(data?.state || 'submitted'), path, sha256: checked.sha256 };
}

export async function hasVerifiedRightsEvidence(db: any, ownerId: unknown): Promise<boolean> {
  const owner = String(ownerId ?? '');
  if (!UUID.test(owner)) return false;
  try {
    const result = await db.from('dist_rights_claims').select('*').eq('user_id', owner).eq('state', 'verified');
    if (result.error) return false;
    const rows = Array.isArray(result.data) ? result.data : [];
    return rows.some((row: any) => !!row.decided_by && !!row.evidence_path && SHA256.test(String(row.sha256 || '')));
  } catch {
    return false;
  }
}

export async function decideRightsClaim(
  db: any,
  input: { actorId: unknown; actorRole: unknown; claimId: unknown; decision: unknown; reason?: unknown },
): Promise<DecisionResult> {
  const actorId = String(input.actorId ?? '');
  const claimId = String(input.claimId ?? '');
  const decision = String(input.decision ?? '');
  if (!UUID.test(actorId) || !UUID.test(claimId)) {
    return { ok: false, status: 400, message: 'Invalid rights decision request.' };
  }
  if (!canViewAdmin(input.actorRole)) {
    return { ok: false, status: 403, message: 'Only review staff can decide rights evidence.' };
  }
  if (!(RIGHTS_DECISIONS as readonly string[]).includes(decision)) {
    return { ok: false, status: 400, message: 'Invalid rights decision.' };
  }
  const reason = String(input.reason ?? '').trim().slice(0, 600);
  if (decision !== 'verified' && !reason) {
    return { ok: false, status: 400, message: 'A decision reason is required.' };
  }

  let claim: any = null;
  try {
    const result = await db.from('dist_rights_claims').select('id,user_id,state')
      .eq('id', claimId).maybeSingle();
    if (result.error) return { ok: false, status: 503, message: 'Could not load the rights claim.' };
    claim = result.data;
  } catch {
    return { ok: false, status: 503, message: 'Could not load the rights claim.' };
  }
  if (!claim) return { ok: false, status: 404, message: 'Rights claim not found.' };
  if (String(claim.user_id) === actorId) {
    return { ok: false, status: 403, message: 'A claimant cannot decide their own rights evidence.' };
  }
  if (!['submitted', 'needs_info'].includes(String(claim.state))) {
    return { ok: false, status: 409, message: 'This rights claim is no longer open.' };
  }

  let data: any = null;
  let error: any = null;
  try {
    const result = await db.rpc('decide_rights_claim', {
      p_claim_id: claimId,
      p_actor_id: actorId,
      p_decision: decision,
      p_reason: reason || null,
    });
    data = result.data;
    error = result.error;
  } catch {
    error = { code: 'PGRST202' };
  }
  if (error) {
    const code = String(error.code || '');
    if (code === '23505' || code === '23514') {
      return { ok: false, status: 409, message: 'This rights decision could not be recorded.' };
    }
    return { ok: false, status: 503, message: 'The rights evidence migration is not applied on this project.' };
  }
  const state = String(data?.state || decision);
  if (!state) return { ok: false, status: 503, message: 'The rights decision returned an incomplete result.' };
  return { ok: true, claimId, state };
}
