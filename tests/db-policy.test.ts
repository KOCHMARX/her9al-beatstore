import assert from 'node:assert/strict';
import test from 'node:test';
import { upsertOAuthUser } from '../lib/db.ts';
import { fakeDb } from './fake-db.ts';

process.env.OWNER_EMAIL = 'owner@example.com';

const login = {
  provider: 'google' as const,
  providerUserId: 'google-owner-subject',
  email: ' OWNER@Example.com ',
  name: 'Owner',
};

test('first verified owner login claims the one-time provider-keyed bootstrap', async () => {
  const db = fakeDb({ app_users: [], dist_owner_bootstrap: [] });
  const user = await upsertOAuthUser(login, db);
  assert.equal(user.role, 'owner');
  assert.equal(db.tables.app_users.length, 1);
  assert.equal(db.tables.dist_owner_bootstrap.length, 1);
  assert.equal(db.tables.dist_owner_bootstrap[0].provider, 'google');
  assert.equal(db.tables.dist_owner_bootstrap[0].provider_user_id, 'google-owner-subject');
  assert.equal(db.calls.filter(call => call.op === 'insert' && call.table === 'app_users').length, 1);
});

test('a demoted owner is never re-promoted by a later verified login', async () => {
  const db = fakeDb({
    app_users: [{
      id: 'existing-owner',
      provider: 'google',
      provider_user_id: 'google-owner-subject',
      email: 'owner@example.com',
      display_name: null,
      avatar_url: null,
      role: 'customer',
    }],
    dist_owner_bootstrap: [{
      provider: 'google',
      provider_user_id: 'google-owner-subject',
      email_hash: 'used',
    }],
  });
  const user = await upsertOAuthUser(login, db);
  assert.equal(user.role, 'customer');
  const roleUpdates = db.calls.filter(call => call.op === 'update' && call.table === 'app_users' && 'role' in call.payload);
  assert.equal(roleUpdates.length, 0);
  assert.equal(db.tables.dist_owner_bootstrap.length, 1);
});

test('a replayed email without the original provider subject cannot claim owner', async () => {
  const db = fakeDb({
    app_users: [],
    dist_owner_bootstrap: [{
      provider: 'discord',
      provider_user_id: 'different-subject',
      email_hash: 'used',
    }],
  });
  const user = await upsertOAuthUser({ ...login, providerUserId: 'google-attacker' }, db);
  assert.equal(user.role, 'customer');
  assert.equal(db.tables.dist_owner_bootstrap.length, 1);
  assert.equal(db.calls.filter(call => call.op === 'insert' && call.table === 'dist_owner_bootstrap').length, 0);
});

test('an unreadable bootstrap ledger fails closed instead of granting owner', async () => {
  const db = fakeDb({ app_users: [], dist_owner_bootstrap: [] }, {
    fail: (op, table) => (op === 'select' && table === 'dist_owner_bootstrap' ? { code: 'ledger_unavailable' } : undefined),
  });
  const user = await upsertOAuthUser(login, db);
  assert.equal(user.role, 'customer');
  assert.equal(db.tables.dist_owner_bootstrap.length, 0);
});

test("provider='email' cannot claim owner bootstrap or insert a ledger row", async () => {
  // dist_owner_bootstrap.provider (v13) allows only google/discord, and email
  // signup can never grant a privileged role. provider='email' must be rejected
  // explicitly instead of producing a row the database would reject.
  const db = fakeDb({ app_users: [], dist_owner_bootstrap: [] });
  const user = await upsertOAuthUser({
    provider: 'email',
    providerUserId: 'email-owner-subject',
    email: 'owner@example.com', // matches OWNER_EMAIL and ownerCount is 0
    name: 'Owner',
  }, db);

  assert.equal(user.role, 'customer');
  assert.equal(db.tables.dist_owner_bootstrap.length, 0);
  assert.equal(db.calls.filter(call => call.op === 'insert' && call.table === 'dist_owner_bootstrap').length, 0);
});
