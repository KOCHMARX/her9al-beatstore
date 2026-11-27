// Authoritative status names and transitions from docs/her9al-g0/07-ux.md §9.
// Legacy database strings remain the storage vocabulary; these names are the
// human-facing machine states. No legacy value is silently repurposed.

export const REVIEW_MACHINE_NAMES = [
  'Draft',
  'Submitted',
  'Under review',
  'Changes requested',
  'Rejected (HER9AL)',
  'Approved internally',
] as const;

export const DELIVERY_MACHINE_NAMES = [
  'Approved internally',
  'Awaiting provider',
  'Sent to provider',
  'Provider accepted',
  'Rejected by provider',
  'Failed',
  'Delivered',
  'Live',
] as const;

export const TAKEDOWN_MACHINE_NAMES = [
  'Live',
  'Takedown requested',
  'Processing',
  'Takedown confirmed',
  'Failed',
] as const;

export const STATUS_MACHINE_NAMES: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  in_review: 'Under review',
  changes_requested: 'Changes requested',
  approved: 'Approved internally',
  rejected: 'Rejected (HER9AL)',
  // Legacy `delivered` means the package was prepared, not provider delivery.
  delivered: 'Awaiting provider',
  // Legacy `live` is only valid with verified provider/platform evidence.
  live: 'Live',
};

export const STATUS_MACHINE_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ['submitted'],
  submitted: ['in_review'],
  in_review: ['changes_requested', 'rejected', 'approved'],
  changes_requested: ['submitted'],
  rejected: [],
  approved: ['delivered'],
  delivered: ['live'],
  live: [],
};

export function statusMachineName(status: unknown): string | null {
  return typeof status === 'string' ? STATUS_MACHINE_NAMES[status] || null : null;
}

export function isAuthoritativeTransition(from: unknown, to: unknown): boolean {
  if (typeof from !== 'string' || typeof to !== 'string') return false;
  return (STATUS_MACHINE_TRANSITIONS[from] || []).includes(to);
}
