import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DELIVERY_MACHINE_NAMES,
  REVIEW_MACHINE_NAMES,
  STATUS_MACHINE_NAMES,
  STATUS_MACHINE_TRANSITIONS,
  TAKEDOWN_MACHINE_NAMES,
  isAuthoritativeTransition,
  statusMachineName,
} from '../lib/status-machine.ts';
import { STATUS_LABEL } from '../lib/distribution.ts';
import { allowedAdminStatuses, canArtistEdit } from '../lib/release-workflow.ts';

test('legacy release codes map to the exact authoritative G0 status names', () => {
  assert.deepEqual(REVIEW_MACHINE_NAMES, [
    'Draft',
    'Submitted',
    'Under review',
    'Changes requested',
    'Rejected (HER9AL)',
    'Approved internally',
  ]);
  assert.deepEqual(DELIVERY_MACHINE_NAMES, [
    'Approved internally',
    'Awaiting provider',
    'Sent to provider',
    'Provider accepted',
    'Rejected by provider',
    'Failed',
    'Delivered',
    'Live',
  ]);
  assert.deepEqual(TAKEDOWN_MACHINE_NAMES, [
    'Live',
    'Takedown requested',
    'Processing',
    'Takedown confirmed',
    'Failed',
  ]);
  assert.equal(statusMachineName('draft'), 'Draft');
  assert.equal(statusMachineName('in_review'), 'Under review');
  assert.equal(statusMachineName('approved'), 'Approved internally');
  assert.equal(statusMachineName('rejected'), 'Rejected (HER9AL)');
  assert.equal(statusMachineName('delivered'), 'Awaiting provider');
  assert.equal(statusMachineName('live'), 'Live');
  assert.equal(statusMachineName('unknown'), null);
});

test('UI labels do not repurpose delivered or live as a provider-confirmed claim', () => {
  assert.equal(STATUS_LABEL.in_review, 'Under review');
  assert.equal(STATUS_LABEL.approved, 'Approved internally');
  assert.equal(STATUS_LABEL.rejected, 'Rejected (HER9AL)');
  assert.equal(STATUS_LABEL.delivered, 'Delivery package prepared');
  assert.equal(STATUS_LABEL.live, 'Live (confirmed)');
  assert.deepEqual(
    Object.values(STATUS_MACHINE_NAMES).some(name => name === 'Awaiting provider'),
    true,
  );
});

test('authoritative transitions reject direct approval and terminal resubmission', () => {
  assert.deepEqual(STATUS_MACHINE_TRANSITIONS.submitted, ['in_review']);
  assert.deepEqual(STATUS_MACHINE_TRANSITIONS.in_review, ['changes_requested', 'rejected', 'approved']);
  assert.deepEqual(STATUS_MACHINE_TRANSITIONS.rejected, []);
  assert.deepEqual(STATUS_MACHINE_TRANSITIONS.approved, ['delivered']);
  assert.deepEqual(STATUS_MACHINE_TRANSITIONS.delivered, ['live']);

  assert.equal(isAuthoritativeTransition('submitted', 'approved'), false);
  assert.equal(isAuthoritativeTransition('submitted', 'in_review'), true);
  assert.equal(isAuthoritativeTransition('in_review', 'approved'), true);
  assert.equal(isAuthoritativeTransition('changes_requested', 'submitted'), true);
  assert.equal(isAuthoritativeTransition('rejected', 'submitted'), false);
  assert.equal(isAuthoritativeTransition('delivered', 'live'), true);
  assert.equal(isAuthoritativeTransition('live', 'delivered'), false);
  assert.equal(isAuthoritativeTransition(undefined, 'submitted'), false);
});

test('review UI and artist edit gates follow the exact review machine', () => {
  assert.deepEqual(allowedAdminStatuses('submitted'), ['in_review']);
  assert.deepEqual(allowedAdminStatuses('in_review'), ['changes_requested', 'rejected', 'approved']);
  assert.deepEqual(allowedAdminStatuses('rejected'), []);
  assert.equal(canArtistEdit('draft'), true);
  assert.equal(canArtistEdit('changes_requested'), true);
  assert.equal(canArtistEdit('rejected'), false);
});

test('the unapplied migration carries the same transitions and DB guards', () => {
  const sql = readFileSync('supabase/v14_g12_workflow.sql', 'utf8');
  assert.match(sql, /NON-DESTRUCTIVE DESIGN DRAFT[\s\S]*NOT APPLIED/);
  assert.match(sql, /submitted'\s*,\s*'in_review/);
  assert.match(sql, /in_review'\s*,\s*'changes_requested/);
  assert.match(sql, /approved'\s*,\s*'delivered/);
  assert.match(sql, /delivered'\s*,\s*'live/);
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = public/);
  assert.match(sql, /for update/);
  assert.match(sql, /insert into public\.release_events/);
  assert.match(sql, /before update or delete on public\.release_events/);
  assert.match(sql, /revoke update, delete on table public\.release_events from service_role/);
  assert.equal(sql.includes('drop table'), false);
});
