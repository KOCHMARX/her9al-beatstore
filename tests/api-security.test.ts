import assert from 'node:assert/strict';
import test from 'node:test';
import { consumeRateLimit, trustedRequestIp } from '../lib/rate-limit-policy.ts';

function throwingBackend() {
  return {
    rpc: async () => { throw new Error('database unavailable'); },
  };
}

test('rate limiter fails closed everywhere when the shared backend is unavailable', async () => {
  const first = await consumeRateLimit({
    action: 'auth-login',
    limit: 10,
    windowSeconds: 900,
    ip: '203.0.113.10',
    identifier: 'artist@example.com',
  }, throwingBackend());
  const second = await consumeRateLimit({
    action: 'auth-login',
    limit: 10,
    windowSeconds: 900,
    ip: '203.0.113.10',
    identifier: 'artist@example.com',
  }, throwingBackend());

  assert.equal(first.allowed, false);
  assert.equal(second.allowed, false);
  assert.equal(first.unavailable, true);
  assert.equal(second.unavailable, true);
  assert.equal(first.distributed, false);
  assert.equal(second.distributed, false);
  assert.equal(first.retryAfter, 900);
});

test('rate limiter uses the shared backend result and retries only within a bounded count', async () => {
  let attempts = 0;
  const backend = {
    rpc: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('transient');
      return { data: true, error: null };
    },
  };
  const result = await consumeRateLimit({
    action: 'admin-role-update',
    limit: 60,
    windowSeconds: 3600,
    ip: '203.0.113.11',
    identifier: 'owner-1',
  }, backend);
  assert.equal(result.allowed, true);
  assert.equal(result.distributed, true);
  assert.equal(attempts, 2);

  let alwaysFails = 0;
  const failed = await consumeRateLimit({
    action: 'admin-role-update',
    limit: 60,
    windowSeconds: 3600,
    ip: '203.0.113.11',
    identifier: 'owner-1',
  }, {
    rpc: async () => { alwaysFails += 1; throw new Error('down'); },
  });
  assert.equal(failed.allowed, false);
  assert.equal(alwaysFails, 2, 'retry must be bounded');
});

test('rate-limit identity ignores client-supplied forwarding headers', () => {
  const headers = new Headers({
    'x-forwarded-for': '198.51.100.99',
    'x-real-ip': '198.51.100.99',
    'x-vercel-forwarded-for': '203.0.113.20, 198.51.100.99',
  });
  assert.equal(trustedRequestIp({ headers }), '203.0.113.20');
  assert.equal(trustedRequestIp({ headers: new Headers({ 'x-forwarded-for': '198.51.100.99' }) }), 'unknown');
});
