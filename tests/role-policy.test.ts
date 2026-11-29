import assert from 'node:assert/strict';
import test from 'node:test';
import { assertRoleTransition } from '../lib/role-policy.ts';
import { decideOwnerBootstrap } from '../lib/owner-bootstrap.ts';

test('admin cannot demote an owner and the last owner cannot be demoted', () => {
  const adminDemotesOwner = assertRoleTransition({
    actorRole: 'admin',
    targetRole: 'owner',
    nextRole: 'customer',
    targetIsLastOwner: false,
    targetIsActor: false,
  });
  assert.equal(adminDemotesOwner.allowed, false);
  assert.equal(adminDemotesOwner.reason, 'owner_protected');

  const ownerDemotesLastOwner = assertRoleTransition({
    actorRole: 'owner',
    targetRole: 'owner',
    nextRole: 'customer',
    targetIsLastOwner: true,
    targetIsActor: false,
  });
  assert.equal(ownerDemotesLastOwner.allowed, false);
  assert.equal(ownerDemotesLastOwner.reason, 'last_owner');

  const ownerDemotesAnotherOwner = assertRoleTransition({
    actorRole: 'owner',
    targetRole: 'owner',
    nextRole: 'customer',
    targetIsLastOwner: false,
    targetIsActor: false,
  });
  assert.equal(ownerDemotesAnotherOwner.allowed, true);

  const adminDemotesEditor = assertRoleTransition({
    actorRole: 'admin',
    targetRole: 'editor',
    nextRole: 'customer',
    targetIsLastOwner: false,
    targetIsActor: false,
  });
  assert.equal(adminDemotesEditor.allowed, true);
});

test('self-role changes are always denied', () => {
  const result = assertRoleTransition({
    actorRole: 'owner',
    targetRole: 'owner',
    nextRole: 'customer',
    targetIsLastOwner: false,
    targetIsActor: true,
  });
  assert.equal(result.allowed, false);
  assert.equal(result.reason, 'self_change');
});

test('owner bootstrap is one-time, provider-keyed, and never re-promotes on ordinary login', () => {
  const demotedOwnerLogin = decideOwnerBootstrap({
    existingRole: 'customer',
    ownerCount: 1,
    ownerEmail: 'owner@example.com',
    incomingEmail: 'owner@example.com',
    provider: 'google',
    providerUserId: 'google-owner',
    bootstrapAlreadyUsed: false,
  });
  assert.equal(demotedOwnerLogin.role, 'customer');
  assert.equal(demotedOwnerLogin.shouldPatchRole, false);
  assert.equal(demotedOwnerLogin.shouldInsertLedger, false);

  const firstBootstrap = decideOwnerBootstrap({
    existingRole: null,
    ownerCount: 0,
    ownerEmail: 'owner@example.com',
    incomingEmail: ' OWNER@Example.com ',
    provider: 'google',
    providerUserId: 'google-owner',
    bootstrapAlreadyUsed: false,
  });
  assert.equal(firstBootstrap.role, 'owner');
  assert.equal(firstBootstrap.shouldInsertLedger, true);

  const replayedBootstrap = decideOwnerBootstrap({
    existingRole: null,
    ownerCount: 0,
    ownerEmail: 'owner@example.com',
    incomingEmail: 'owner@example.com',
    provider: 'discord',
    providerUserId: 'discord-attacker',
    bootstrapAlreadyUsed: true,
  });
  assert.equal(replayedBootstrap.role, 'customer');
  assert.equal(replayedBootstrap.shouldInsertLedger, false);

  const ordinaryNewUser = decideOwnerBootstrap({
    existingRole: null,
    ownerCount: 3,
    ownerEmail: 'owner@example.com',
    incomingEmail: 'owner@example.com',
    provider: 'google',
    providerUserId: 'google-other',
    bootstrapAlreadyUsed: false,
  });
  assert.equal(ordinaryNewUser.role, 'customer');
});

test("provider='email' (and any non google/discord provider) can never claim owner bootstrap", () => {
  // v13 dist_owner_bootstrap.provider allows only google/discord; email signup
  // can never grant a privileged role. Reject explicitly, no schema change.
  for (const provider of ['email', 'unknown', '', 'Google', 'google '] as const) {
    const decision = decideOwnerBootstrap({
      existingRole: null,
      ownerCount: 0,
      ownerEmail: 'owner@example.com',
      incomingEmail: 'owner@example.com',
      provider,
      providerUserId: 'subject',
      bootstrapAlreadyUsed: false,
    });
    assert.equal(decision.role, 'customer', `provider=${provider} must not claim owner`);
    assert.equal(decision.shouldInsertLedger, false, `provider=${provider} must not insert a ledger row`);
  }

  // Exact google/discord still bootstraps.
  const ok = decideOwnerBootstrap({
    existingRole: null,
    ownerCount: 0,
    ownerEmail: 'owner@example.com',
    incomingEmail: 'owner@example.com',
    provider: 'discord',
    providerUserId: 'subject',
    bootstrapAlreadyUsed: false,
  });
  assert.equal(ok.role, 'owner');
  assert.equal(ok.shouldInsertLedger, true);
});
