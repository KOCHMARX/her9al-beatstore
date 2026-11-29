import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEffect, type StripeEventKind } from '../lib/stripe-webhook.ts';
import { fakeDb } from './fake-db.ts';

const ORDER = '11111111-1111-4111-8111-111111111111';

function classified(kind: StripeEventKind, orderId = ORDER, amount: number | null = 1000) {
  return { kind, orderId, amount, providerRef: null };
}

// reads see `current`, but the conditional UPDATE affects zero rows.
function zeroUpdateDb(current: string, total = 1000): any {
  return {
    from() {
      return {
        select() {
          return {
            eq() {
              return { maybeSingle: async () => ({ data: { total_cents: total, status: current }, error: null }) };
            },
          };
        },
        update() {
          return {
            eq() {
              return {
                eq() {
                  return {
                    select() { return { maybeSingle: async () => ({ data: null, error: null }) }; },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
}

test('checkout_paid checks affected rows; concurrent second update cannot double-apply', async () => {
  const db = fakeDb({ orders: [{ id: ORDER, total_cents: 1000, status: 'pending' }] });
  const event1 = { data: { object: { id: 'cs_1' } } };
  const event2 = { data: { object: { id: 'cs_2' } } };

  const [a, b] = await Promise.all([
    applyEffect(db, classified('checkout_paid'), event1),
    applyEffect(db, classified('checkout_paid'), event2),
  ]);

  assert.equal(db.tables.orders[0].status, 'paid');
  // Exactly one request applies the effect; the other no-ops or is stale; never double.
  assert.equal([a, b].filter(r => r.status === 200 && !r.body.no_change).length, 1);
  assert.equal([a, b].filter(r => r.status === 200 && r.body.received && !r.body.no_change).length, 1);
});

test('zero affected rows on conditional update -> stale_order, not success', async () => {
  const result = await applyEffect(zeroUpdateDb('pending'), classified('checkout_paid'), { data: { object: { id: 'cs_x' } } });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'stale_order');
  assert.notEqual(result.status, 200);
});

test('stale updates rejected for refund and expiry too', async () => {
  const refund = await applyEffect(zeroUpdateDb('paid'), classified('charge_refunded', ORDER, null), {});
  assert.equal(refund.status, 409);
  assert.equal(refund.body.error, 'stale_order');

  const expired = await applyEffect(zeroUpdateDb('pending'), classified('checkout_expired', ORDER, null), {});
  assert.equal(expired.status, 409);
  assert.equal(expired.body.error, 'stale_order');
});
