import { isAuthoritativeTransition } from './status-machine.ts';

export const RELEASE_TRANSITION_RPC = 'apply_release_status_transition';
export const RELEASE_CREATE_RPC = 'create_release_with_audit';
export const RELEASE_SAVE_RPC = 'save_release_content';

type RpcDb = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data?: any; error?: any }>;
};

export type TransitionResult =
  | { ok: true; id: string; status: string }
  | { ok: false; status: number; message: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIGRATION_CODES = new Set(['PGRST202', '42883', '42P01', '42501']);
const CONFLICT_CODES = new Set(['P0001', '23514', '23505', '22023']);

function noteText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 600) : null;
}

function rpcFailure(error: any): TransitionResult {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (MIGRATION_CODES.has(code)) {
    return { ok: false, status: 503, message: 'The atomic workflow migration is not applied on this project.' };
  }
  if (CONFLICT_CODES.has(code)) {
    return { ok: false, status: 409, message: 'This workflow change could not be recorded.' };
  }
  return { ok: false, status: 400, message: 'Could not record this workflow change.' };
}

function rpcSuccess(data: any): TransitionResult {
  const id = typeof data?.id === 'string' ? data.id : '';
  const status = typeof data?.status === 'string' ? data.status : '';
  return UUID.test(id) && status
    ? { ok: true, id, status }
    : { ok: false, status: 503, message: 'The atomic workflow migration returned an incomplete result.' };
}

export async function applyReleaseTransition(
  db: RpcDb,
  input: {
    releaseId: unknown;
    actorId: unknown;
    fromStatus: unknown;
    toStatus: unknown;
    note?: unknown;
    patch?: unknown;
  },
): Promise<TransitionResult> {
  if (!UUID.test(String(input.releaseId ?? '')) || !UUID.test(String(input.actorId ?? ''))) {
    return { ok: false, status: 400, message: 'Invalid workflow request.' };
  }
  if (!isAuthoritativeTransition(input.fromStatus, input.toStatus)) {
    return { ok: false, status: 409, message: 'This status transition is not allowed by the review machine.' };
  }
  const patch = input.patch && typeof input.patch === 'object' && !Array.isArray(input.patch)
    ? input.patch as Record<string, unknown>
    : {};
  if ('status' in patch && patch.status !== input.toStatus) {
    return { ok: false, status: 400, message: 'Invalid workflow request.' };
  }

  const { data, error } = await db.rpc(RELEASE_TRANSITION_RPC, {
    p_release_id: input.releaseId,
    p_actor_id: input.actorId,
    p_from_status: input.fromStatus,
    p_to_status: input.toStatus,
    p_note: noteText(input.note),
    p_patch: patch,
  });
  return error ? rpcFailure(error) : rpcSuccess(data);
}

const CONTENT_SAVE_STATUSES = new Set(['draft', 'changes_requested']);
const CONTENT_SAVE_KEYS = new Set([
  'title', 'release_type', 'featured_artists', 'genre', 'language', 'explicit',
  'release_date', 'label', 'copyright_line', 'cover_path', 'cover_url', 'tracks',
  'platforms', 'rights_confirmed', 'updated_at',
]);

// A changes_requested release is editable, but returning it to Draft is not a
// legal review transition. Content saves therefore keep the current status and
// write an audit event through one server-owned RPC.
export async function saveReleaseContent(
  db: RpcDb,
  input: {
    releaseId: unknown;
    actorId: unknown;
    fromStatus: unknown;
    patch?: unknown;
  },
): Promise<TransitionResult> {
  if (!UUID.test(String(input.releaseId ?? '')) || !UUID.test(String(input.actorId ?? ''))) {
    return { ok: false, status: 400, message: 'Invalid release request.' };
  }
  if (!CONTENT_SAVE_STATUSES.has(String(input.fromStatus))) {
    return { ok: false, status: 409, message: 'This release cannot be saved in its current status.' };
  }
  const patch = input.patch && typeof input.patch === 'object' && !Array.isArray(input.patch)
    ? input.patch as Record<string, unknown>
    : null;
  if (!patch || 'status' in patch) {
    return { ok: false, status: 400, message: 'A content save cannot change release status.' };
  }
  if (Object.keys(patch).some(key => !CONTENT_SAVE_KEYS.has(key))) {
    return { ok: false, status: 400, message: 'Unsupported content save field.' };
  }

  const { data, error } = await db.rpc(RELEASE_SAVE_RPC, {
    p_release_id: input.releaseId,
    p_actor_id: input.actorId,
    p_expected_status: input.fromStatus,
    p_patch: patch,
  });
  return error ? rpcFailure(error) : rpcSuccess(data);
}

export async function createReleaseWithAudit(
  db: RpcDb,
  input: { release: Record<string, unknown>; actorId: unknown; note?: unknown },
): Promise<TransitionResult> {
  const release = input.release;
  const id = String(release.id ?? '');
  if (!UUID.test(id) || !UUID.test(String(input.actorId ?? ''))) {
    return { ok: false, status: 400, message: 'Invalid release request.' };
  }
  if (String(release.user_id ?? '') !== String(input.actorId)) {
    return { ok: false, status: 403, message: 'A release can only be created for the signed-in artist.' };
  }
  if (release.status !== 'draft' && release.status !== 'submitted') {
    return { ok: false, status: 400, message: 'Invalid initial release status.' };
  }

  const { data, error } = await db.rpc(RELEASE_CREATE_RPC, {
    p_release: release,
    p_actor_id: input.actorId,
    p_note: noteText(input.note),
  });
  return error ? rpcFailure(error) : rpcSuccess(data);
}
