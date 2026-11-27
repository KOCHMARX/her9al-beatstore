import crypto from 'crypto';

export type Her9alUser = {
  id: string;
  provider: 'google' | 'discord' | 'email';
  email?: string | null;
  name?: string | null;
  avatar?: string | null;
};

type SessionPayload = Her9alUser & {
  exp: number;
  iat: number;
  sid: string;
  ver: number;
  emailVerified: boolean;
};

type SessionOptions = {
  sid?: string;
  ver?: number;
  emailVerified?: boolean;
};

type StepUpPayload = { sid: string; exp: number; iat: number; amr: 'mfa' };

const COOKIE_NAME = 'her9al_session';
const STEP_UP_TTL_SECONDS = 5 * 60;

function b64url(input: Buffer | string) {
  return Buffer.from(input).toString('base64url');
}

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error('AUTH_SECRET is missing');
  return value;
}

function signBody(body: string) {
  return crypto.createHmac('sha256', secret()).update(body).digest('base64url');
}

function readSignedToken<T>(token: string | null | undefined): T | null {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', secret()).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function createSessionToken(user: Her9alUser, options: SessionOptions = {}) {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    ...user,
    exp: now + 60 * 60 * 24 * 7,
    iat: now,
    sid: options.sid || crypto.randomUUID(),
    ver: options.ver ?? 1,
    emailVerified: options.emailVerified ?? user.provider !== 'email',
  };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${signBody(body)}`;
}

export function verifySessionToken(token?: string | null): SessionPayload | null {
  const payload = readSignedToken<SessionPayload>(token);
  if (!payload) return null;
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  if (typeof payload.sid !== 'string' || !payload.sid || !Number.isInteger(payload.ver)) return null;
  return payload;
}

export const sessionCookie = {
  name: COOKIE_NAME,
  options: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  },
};

export function makeState() {
  return crypto.randomBytes(24).toString('base64url');
}

export function stateMatches(saved: string | null | undefined, received: string | null | undefined) {
  if (typeof saved !== 'string' || typeof received !== 'string' || !saved || !received) return false;
  const expected = Buffer.from(saved);
  const actual = Buffer.from(received);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function makePkceVerifier() {
  return crypto.randomBytes(32).toString('base64url');
}

export function pkceChallenge(verifier: string) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

export function pkceMatches(verifier: string | null | undefined, challenge: string | null | undefined) {
  if (!verifier || !challenge) return false;
  const expected = Buffer.from(challenge);
  const actual = Buffer.from(pkceChallenge(verifier));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function createStepUpToken(sid: string, now = Math.floor(Date.now() / 1000)) {
  const payload: StepUpPayload = { sid, iat: now, exp: now + STEP_UP_TTL_SECONDS, amr: 'mfa' };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${signBody(body)}`;
}

export function verifyStepUpToken(token: string | null | undefined, sid: string) {
  const payload = readSignedToken<StepUpPayload>(token);
  if (!payload || payload.amr !== 'mfa' || payload.sid !== sid) return false;
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return false;
  return true;
}

export const stepUpCookie = {
  name: 'her9al_step_up',
  options: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: STEP_UP_TTL_SECONDS,
  },
};
