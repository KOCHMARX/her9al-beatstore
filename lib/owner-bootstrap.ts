import type { AppUser } from './db.ts';

export type OwnerBootstrapInput = {
  existingRole: AppUser['role'] | null;
  ownerCount: number;
  ownerEmail: string;
  incomingEmail: string | null | undefined;
  provider: AppUser['provider'];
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
export function decideOwnerBootstrap(input: OwnerBootstrapInput): OwnerBootstrapDecision {
  if (input.existingRole) {
    return { role: input.existingRole, shouldPatchRole: false, shouldInsertLedger: false };
  }

  const matchesOwnerEmail =
    !!normalized(input.ownerEmail) &&
    normalized(input.ownerEmail) === normalized(input.incomingEmail);
  const isFirstOwner = Number.isFinite(input.ownerCount) && input.ownerCount <= 0;
  const canBootstrap = matchesOwnerEmail && isFirstOwner && !input.bootstrapAlreadyUsed && !!input.providerUserId;

  return {
    role: canBootstrap ? 'owner' : 'customer',
    shouldPatchRole: false,
    shouldInsertLedger: canBootstrap,
  };
}

export function ownerBootstrapKey(provider: string, providerUserId: string): string {
  return `${provider}:${providerUserId}`;
}
