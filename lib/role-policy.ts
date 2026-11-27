// Server-side role rules. Roles from a session are verified against app_users in currentUser();
// client-supplied roles are never trusted.
export const ASSIGNABLE_ROLES = ['customer', 'editor', 'admin', 'owner'] as const;
export const STAFF_ROLES = ['owner', 'admin', 'editor'] as const;
export const MANAGER_ROLES = ['owner', 'admin'] as const;

export function canViewAdmin(role: unknown): boolean {
  return typeof role === 'string' && (STAFF_ROLES as readonly string[]).includes(role);
}

export function canConfirmDelivery(role: unknown): boolean {
  return typeof role === 'string' && (MANAGER_ROLES as readonly string[]).includes(role);
}

// Email signup is unauthenticated: it can never grant a privileged role, even when
// the submitted address matches OWNER_EMAIL. Owners come only from the one-time,
// provider-keyed bootstrap ledger or an existing owner's explicit role change.
export function newEmailAccountRole(): 'customer' {
  return 'customer';
}

export type RoleTransitionInput = {
  actorRole: unknown;
  targetRole: unknown;
  nextRole: unknown;
  targetIsLastOwner?: boolean;
  targetIsActor?: boolean;
};

export type RoleTransitionDecision = {
  allowed: boolean;
  reason?: 'invalid_role' | 'self_change' | 'owner_protected' | 'last_owner' | 'not_allowed';
};

// Single server-side gate for every role-changing route. The caller must re-read
// actor and target roles from app_users before calling this function; client role
// values are never trusted.
export function assertRoleTransition(input: RoleTransitionInput): RoleTransitionDecision {
  if (input.targetIsActor === true) return { allowed: false, reason: 'self_change' };
  if (typeof input.nextRole !== 'string' || !(ASSIGNABLE_ROLES as readonly string[]).includes(input.nextRole)) {
    return { allowed: false, reason: 'invalid_role' };
  }
  if (!canAssignRole(input.actorRole, input.nextRole)) return { allowed: false, reason: 'not_allowed' };

  if (input.targetRole === 'owner' && input.nextRole !== 'owner') {
    if (input.actorRole !== 'owner') return { allowed: false, reason: 'owner_protected' };
    if (input.targetIsLastOwner === true) return { allowed: false, reason: 'last_owner' };
  }

  return { allowed: true };
}

export function assignableRolesFor(actorRole: unknown): string[] {
  if (actorRole === 'owner') return [...ASSIGNABLE_ROLES];
  if (actorRole === 'admin') return ['customer', 'editor'];
  return [];
}

export function canAssignRole(actorRole: unknown, targetRole: unknown): boolean {
  if (typeof targetRole !== 'string' || !(ASSIGNABLE_ROLES as readonly string[]).includes(targetRole)) return false;
  if (actorRole === 'owner') return true;
  if (actorRole === 'admin') return targetRole === 'customer' || targetRole === 'editor';
  return false;
}
