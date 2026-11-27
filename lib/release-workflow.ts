import { DELIVERY_STATUSES, EDITABLE_STATUSES, cleanUrl } from './distribution.ts';
import { STATUS_MACHINE_TRANSITIONS } from './status-machine.ts';

const REVIEW_INPUT_STATUSES = ['submitted', 'in_review'] as const;
const DELIVERY_INPUT_STATUSES = ['approved', 'delivered'] as const;

export function canArtistEdit(status: unknown): boolean {
  return typeof status === 'string' && (EDITABLE_STATUSES as readonly string[]).includes(status);
}

// A release can only be reviewed from an artist-submitted state.
export function canAdminReview(status: unknown): boolean {
  return typeof status === 'string' && (REVIEW_INPUT_STATUSES as readonly string[]).includes(status);
}

// Delivery is a separate human-confirmed step after editorial approval.
export function canAdminDeliver(status: unknown): boolean {
  return typeof status === 'string' && (DELIVERY_INPUT_STATUSES as readonly string[]).includes(status);
}

export function allowedAdminStatuses(status: unknown): string[] {
  if (typeof status !== 'string') return [];
  return [...(STATUS_MACHINE_TRANSITIONS[status] || [])];
}

export function isDeliveryStatus(status: unknown): boolean {
  return typeof status === 'string' && (DELIVERY_STATUSES as readonly string[]).includes(status);
}

// A staff attestation alone is not platform evidence. Live requires at least
// one server-validated store URL; provider/webhook proof remains separately
// BLOCKED until O-17/O-18 are resolved and an adapter is tested.
export function hasLiveStoreEvidence(links: unknown): boolean {
  if (!links || typeof links !== 'object' || Array.isArray(links)) return false;
  const candidate = links as Record<string, unknown>;
  return ['spotify', 'apple', 'youtube'].some(key => !!cleanUrl(candidate[key]));
}

// A reason is artist-facing only for review outcomes that require one. Stale text
// left in the admin form must not become an audit note on approval or delivery.
export function reviewReason(status: unknown, reason: unknown): string {
  if (status !== 'rejected' && status !== 'changes_requested') return '';
  return typeof reason === 'string' ? reason.trim().slice(0, 600) : '';
}

// History is artist-visible. Only the artist-facing reason may be stored there;
// private staff notes stay in releases.private_note and must never be copied here.
export function artistVisibleAuditNote(reason: unknown): string | null {
  return typeof reason === 'string' && reason.trim() ? reason.slice(0, 600) : null;
}

export function buildAuditEvent(input: {
  releaseId: unknown;
  actorId: unknown;
  from: unknown;
  to: unknown;
  note?: unknown;
}) {
  if (typeof input.releaseId !== 'string' || !input.releaseId) return null;
  if (typeof input.actorId !== 'string' || !input.actorId) return null;
  if (typeof input.to !== 'string' || !input.to) return null;
  return {
    release_id: input.releaseId,
    actor_id: input.actorId,
    from_status: typeof input.from === 'string' ? input.from : null,
    to_status: input.to,
    note: typeof input.note === 'string' ? input.note.slice(0, 600) : null,
  };
}
