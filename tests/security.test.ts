import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createSessionToken, createStepUpToken, makeState, verifySessionToken, verifyStepUpToken } from '../lib/auth-session.ts';
import { authTokenMatches, createAuthToken, hashAuthToken } from '../lib/auth-tokens.ts';
import { makeTotpSecret, totpCode, verifyTotp } from '../lib/mfa.ts';
import { hashPassword, verifyPassword } from '../lib/password.ts';
import { newEmailAccountRole } from '../lib/role-policy.ts';
import { makePkceVerifier, pkceChallenge, pkceMatches } from '../lib/oauth-flow.ts';
import { requiresStepUp, stepUpAllowed } from '../lib/step-up.ts';
import { activeSession, issueSessionToken, revokeAllUserSessions, revokeSession } from '../lib/session-store.ts';
import { validStripeSignature } from '../lib/stripe-security.ts';
import { fakeDb } from './fake-db.ts';

test('session tokens round-trip and reject tampering', () => {
  process.env.AUTH_SECRET = 'unit-test-secret-that-is-longer-than-thirty-two-bytes';
  const token = createSessionToken({ id: 'user-1', provider: 'email', email: 'artist@example.com' });
  const payload = verifySessionToken(token);
  assert.equal(payload?.id, 'user-1');
  assert.equal(payload?.provider, 'email');
  const [body, signature] = token.split('.');
  assert.equal(verifySessionToken(`${body}x.${signature}`), null);
  const flipped = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  assert.equal(verifySessionToken(`${body}.${flipped}`), null);
  assert.equal(verifySessionToken('not-a-session'), null);
});

test('unauthenticated email signup can never create a privileged role', () => {
  process.env.OWNER_EMAIL = 'owner@example.com';
  assert.equal(newEmailAccountRole(), 'customer');
});

test('OAuth state values are unique and URL-safe', () => {
  const first = makeState();
  const second = makeState();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9_-]{32}$/);
  assert.match(second, /^[A-Za-z0-9_-]{32}$/);
});

test('scrypt password hashes verify without storing plaintext', async () => {
  const password = 'correct horse battery staple';
  const stored = await hashPassword(password);
  assert.match(stored, /^scrypt\$[a-f0-9]+\$[a-f0-9]+$/);
  assert.equal(stored.includes(password), false);
  assert.equal(await verifyPassword(password, stored), true);
  assert.equal(await verifyPassword('wrong password', stored), false);
  assert.equal(await verifyPassword(password, 'invalid'), false);
});

test('Stripe signatures enforce payload integrity, timestamp, and any valid v1 value', () => {
  const raw = JSON.stringify({ id: 'evt_test', type: 'checkout.session.completed' });
  const secret = 'whsec_test_only';
  const timestamp = 1_800_000_000;
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  assert.equal(validStripeSignature(raw, `t=${timestamp},v1=${signature}`, secret, timestamp), true);
  assert.equal(validStripeSignature(raw, `t=${timestamp},v1=${'0'.repeat(64)},v1=${signature}`, secret, timestamp), true);
  assert.equal(validStripeSignature(`${raw}x`, `t=${timestamp},v1=${signature}`, secret, timestamp), false);
  assert.equal(validStripeSignature(raw, `t=${timestamp},v1=${signature}`, secret, timestamp + 301), false);
  assert.equal(validStripeSignature(raw, 'malformed', secret, timestamp), false);
});

test('email verification and reset tokens are hashed, expiring, and purpose-bound', () => {
  const issued = createAuthToken('email_verify', 3_600);
  assert.equal(issued.token.length >= 32, true);
  assert.equal(hashAuthToken(issued.token), issued.tokenHash);
  assert.equal(issued.tokenHash.includes(issued.token), false);
  assert.equal(authTokenMatches(issued.token, issued.tokenHash, issued.expiresAt, issued.expiresAt - 1), true);
  assert.equal(authTokenMatches(issued.token, issued.tokenHash, issued.expiresAt, issued.expiresAt + 1), false);
  assert.equal(authTokenMatches(issued.token, hashAuthToken('other-token'), issued.expiresAt, issued.expiresAt - 1), false);
});

test('TOTP step-up codes are time-bound and reject wrong or stale values', () => {
  const secret = makeTotpSecret();
  const now = 1_800_000_000_000;
  const code = totpCode(secret, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotp(secret, code, now), true);
  assert.equal(verifyTotp(secret, code === '000000' ? '111111' : '000000', now), false);
  assert.equal(verifyTotp(secret, code, now + 4 * 30_000), false);
  assert.equal(verifyTotp('invalid-base32!', code, now), false);
});

test('logout and role change invalidate previously issued server sessions', async () => {
  process.env.AUTH_SECRET = 'unit-test-secret-that-is-longer-than-thirty-two-bytes';
  const db = fakeDb({ app_users: [{ id: 'user-1' }], dist_sessions: [] });
  const first = await issueSessionToken(db, { id: 'user-1', provider: 'email' }, { emailVerified: true });
  const payload = verifySessionToken(first.token);
  assert.ok(payload);
  assert.ok(await activeSession(db, payload.sid, payload.ver));

  await revokeSession(db, payload.sid, 'logout');
  assert.equal(await activeSession(db, payload.sid, payload.ver), null);

  const second = await issueSessionToken(db, { id: 'user-1', provider: 'email' }, { emailVerified: true });
  const secondPayload = verifySessionToken(second.token);
  assert.ok(secondPayload);
  await revokeAllUserSessions(db, 'user-1', 'role_change');
  assert.equal(await activeSession(db, secondPayload.sid, secondPayload.ver), null);
});

test('privileged actions require a verified MFA factor and a fresh step-up claim', () => {
  const sid = 'session-1';
  const token = createStepUpToken(sid);
  assert.equal(requiresStepUp('owner', 'admin.role'), true);
  assert.equal(requiresStepUp('admin', 'admin.role'), true);
  assert.equal(requiresStepUp('customer', 'admin.role'), false);

  assert.equal(stepUpAllowed({
    role: 'owner',
    action: 'admin.role',
    factorVerified: true,
    stepUpTokenValid: verifyStepUpToken(token, sid),
  }), true);
  assert.equal(stepUpAllowed({
    role: 'owner',
    action: 'admin.role',
    factorVerified: false,
    stepUpTokenValid: verifyStepUpToken(token, sid),
  }), false);
  assert.equal(stepUpAllowed({
    role: 'admin',
    action: 'admin.role',
    factorVerified: true,
    stepUpTokenValid: verifyStepUpToken(token, 'different-session'),
  }), false);
});

test('OAuth PKCE verifiers are unique, challenge-bound, and never sent as the challenge', () => {
  const first = makePkceVerifier();
  const second = makePkceVerifier();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  const challenge = pkceChallenge(first);
  assert.equal(challenge.length, 43);
  assert.equal(challenge === first, false);
  assert.equal(pkceMatches(first, challenge), true);
  assert.equal(pkceMatches(second, challenge), false);
});
