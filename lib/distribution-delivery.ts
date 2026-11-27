// G1.5 — additive, inert delivery/version/store and claims mechanics.
// Nothing here contacts a provider, creates a DSP claim, or confirms delivery.
// A licensed provider contract, sandbox and written eligibility remain BLOCKED
// by O-17/O-18; manual fallback only prepares a record for staff operator use.

export const DELIVERY_STATES = [
  'Approved internally',
  'Awaiting provider',
  'Sent to provider',
  'Provider accepted',
  'Rejected by provider',
  'Failed',
  'Delivered',
  'Live',
] as const;

export type DeliveryState = typeof DELIVERY_STATES[number];

export const DELIVERY_TRANSITIONS: Record<DeliveryState, readonly DeliveryState[]> = {
  'Approved internally': ['Awaiting provider'],
  'Awaiting provider': ['Sent to provider'],
  'Sent to provider': ['Provider accepted', 'Rejected by provider', 'Failed'],
  'Provider accepted': ['Delivered'],
  'Rejected by provider': ['Awaiting provider'],
  Failed: ['Awaiting provider'],
  Delivered: ['Live'],
  Live: [],
};

export function canDeliveryTransition(from: unknown, to: unknown): boolean {
  if (typeof from !== 'string' || typeof to !== 'string') return false;
  return (DELIVERY_TRANSITIONS[from as DeliveryState] || []).includes(to as DeliveryState);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;

export type ManualDeliveryAttempt = {
  releaseId: string;
  actorId: string;
  version: number;
  store: string;
  state: 'Awaiting provider';
  manualFallback: true;
  providerContacted: false;
  deliveryConfirmed: false;
  liveConfirmed: false;
  packageHash: string;
  operatorReference: string | null;
};

export function buildManualDeliveryAttempt(input: {
  releaseId: unknown;
  actorId: unknown;
  version: unknown;
  store: unknown;
  packageHash: unknown;
  operatorReference?: unknown;
}): ManualDeliveryAttempt | null {
  const releaseId = String(input.releaseId ?? '');
  const actorId = String(input.actorId ?? '');
  const store = String(input.store ?? '').trim();
  const packageHash = String(input.packageHash ?? '').trim().toLowerCase();
  const version = Number(input.version);
  if (!UUID.test(releaseId) || !UUID.test(actorId)) return null;
  if (!Number.isInteger(version) || version < 1 || version > 1000) return null;
  if (!store || !SHA256.test(packageHash)) return null;
  const operatorReference = typeof input.operatorReference === 'string'
    ? input.operatorReference.trim().slice(0, 120) || null
    : null;
  return {
    releaseId,
    actorId,
    version,
    store,
    state: 'Awaiting provider',
    manualFallback: true,
    providerContacted: false,
    deliveryConfirmed: false,
    liveConfirmed: false,
    packageHash,
    operatorReference,
  };
}

export type ProviderEvent = {
  provider: string;
  providerEventId: string;
  payloadHash: string;
  signatureVerified: boolean;
  outcome: 'accepted' | 'rejected';
};

export type ProviderEventResult = {
  state: 'Provider accepted' | 'Rejected by provider';
  provider: string;
  providerEventId: string;
  payloadHash: string;
};

export function applyVerifiedProviderEvent(
  current: { state: DeliveryState | string; providerEventId?: string | null },
  event: ProviderEvent,
): ProviderEventResult | null {
  if (current.state !== 'Sent to provider') return null;
  if (!event.signatureVerified) return null;
  if (current.providerEventId && String(current.providerEventId) === String(event.providerEventId)) return null;
  if (!String(event.provider || '').trim() || !String(event.providerEventId || '').trim()) return null;
  if (!SHA256.test(String(event.payloadHash || '').trim().toLowerCase())) return null;
  if (event.outcome !== 'accepted' && event.outcome !== 'rejected') return null;
  return {
    state: event.outcome === 'accepted' ? 'Provider accepted' : 'Rejected by provider',
    provider: String(event.provider).trim().slice(0, 80),
    providerEventId: String(event.providerEventId).trim().slice(0, 200),
    payloadHash: String(event.payloadHash).trim().toLowerCase(),
  };
}

export type TakedownClaim = {
  releaseId: string;
  actorId: string;
  store: string;
  evidencePath: string;
  state: 'Takedown requested';
  confirmed: false;
};

export function buildTakedownClaim(input: {
  releaseId: unknown;
  actorId: unknown;
  store: unknown;
  evidencePath: unknown;
}): TakedownClaim | null {
  const releaseId = String(input.releaseId ?? '');
  const actorId = String(input.actorId ?? '');
  const store = String(input.store ?? '').trim();
  const evidencePath = String(input.evidencePath ?? '').trim();
  if (!UUID.test(releaseId) || !UUID.test(actorId) || !store || !evidencePath) return null;
  if (evidencePath.includes('..') || evidencePath.startsWith('/')) return null;
  return { releaseId, actorId, store, evidencePath, state: 'Takedown requested', confirmed: false };
}
