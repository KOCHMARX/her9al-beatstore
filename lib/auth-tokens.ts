import crypto from 'crypto';

export type AuthTokenPurpose = 'email_verify' | 'password_reset';

export function hashAuthToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createAuthToken(purpose: AuthTokenPurpose, ttlSeconds = 3_600, now = Date.now()) {
  const token = crypto.randomBytes(32).toString('base64url');
  return {
    purpose,
    token,
    tokenHash: hashAuthToken(token),
    createdAt: now,
    expiresAt: now + Math.max(60, Math.floor(ttlSeconds)) * 1_000,
  };
}

function safeHexEqual(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function authTokenMatches(token: string, tokenHash: string, expiresAt: number, now = Date.now()): boolean {
  if (!Number.isFinite(expiresAt) || now >= expiresAt) return false;
  return safeHexEqual(hashAuthToken(token), tokenHash);
}
