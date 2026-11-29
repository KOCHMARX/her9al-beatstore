import type { AppUser } from './db.ts';

export type OwnerBootstrapInput = {
  existingRole: AppUser['role'] | null;
  ownerCount: number;
  ownerEmail: string;
  incomingEmail: string | null | undefined;
  // Broad string type on purpose: the runtime guard rejects anything that is
  // not exactly 'google' or 'discord' (schema-allowed), including 'email'.
  provider: string;
  providerUserId: string;
  bootstrapAlreadyUsed: boolean;
};

export type OwnerBootstrapDecision = {
  role: AppUser['role'];
  shouldPatchRole: boolean;
  shouldInsertLedger: boolean;
};

function normalized(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

// The owner email is only allowed to identify the very first bootstrap, never to
// re-promote an existing or previously demoted user. The immutable provider
// subject is the ledger key recorded when that first grant happens.
//
// Provider safety: dist_owner_bootstrap.provider (v13) allows ONLY 'google' /
// 'discord'. Email signup is unauthenticated and can never grant a privileged
// role (`newEmailAccountRole()` returns 'customer'); provider='email' must NOT
// claim owner and must NOT insert a bootstrap-ledger row, because the database
// would reject it. Rejecting `email` explicitly here matches the schema instead
// of requiring an additive migration to widen the check.
export const OWNER_BOOTSTRAP_PROVIDERS = ['google', 'discord'] as const;
export type OwnerBootstrapProvider = typeof OWNER_BOOTSTRAP_PROVIDERS[number];

function isOwnerBootstrapProvider(provider: unknown): provider is OwnerBootstrapProvider {
  return typeof provider === 'string' && (OWNER_BOOTSTRAP_PROVIDERS as readonly string[]).includes(provider);
}

export function decideOwnerBootstrap(input: OwnerBootstrapInput): OwnerBootstrapDecision {
  if (input.existingRole) {
    return { role: input.existingRole, shouldPatchRole: false, shouldInsertLedger: false };
  }

  const matchesOwnerEmail =
    !!normalized(input.ownerEmail) &&
    normalized(input.ownerEmail) === normalized(input.incomingEmail);
  const isFirstOwner = Number.isFinite(input.ownerCount) && input.ownerCount <= 0;
  const canBootstrap =
    isOwnerBootstrapProvider(input.provider) &&
    matchesOwnerEmail &&
    isFirstOwner &&
    !input.bootstrapAlreadyUsed &&
    !!input.providerUserId;

  return {
    role: canBootstrap ? 'owner' : 'customer',
    shouldPatchRole: false,
    shouldInsertLedger: canBootstrap,
  };
}

export function ownerBootstrapKey(provider: string, providerUserId: string): string {
  return `${provider}:${providerUserId}`;
}
