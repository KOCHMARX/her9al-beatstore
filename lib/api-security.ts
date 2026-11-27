import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/db';
import { isAllowedCsrfOrigin, preferredAppOrigin } from './origin-policy';
import {
  consumeRateLimit,
  trustedRequestIp,
  type RateLimitBackend,
  type RateLimitResult,
} from './rate-limit-policy';

export type { RateLimitBackend, RateLimitInput, RateLimitResult } from './rate-limit-policy';
export { consumeRateLimit, trustedRequestIp } from './rate-limit-policy';

type RateLimitOptions = {
  action: string;
  limit: number;
  windowSeconds: number;
  identifier?: string;
};

function defaultBackend(): RateLimitBackend {
  return {
    rpc: async (name, args) => {
      const db = adminDb();
      return await db.rpc(name, args) as { data: unknown; error?: { code?: string } | null };
    },
  };
}

export async function rateLimit(req: NextRequest, options: RateLimitOptions): Promise<RateLimitResult> {
  return consumeRateLimit({
    action: options.action,
    limit: options.limit,
    windowSeconds: options.windowSeconds,
    ip: trustedRequestIp(req),
    identifier: options.identifier,
  }, defaultBackend());
}

export function rateLimitResponse(retryAfter: number) {
  return NextResponse.json(
    { error: 'Too many requests. Please try again later.' },
    { status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfter))) } },
  );
}

export function rateLimitUnavailableResponse(retryAfter: number) {
  return NextResponse.json(
    { error: 'This service is temporarily unavailable. Please try again later.' },
    { status: 503, headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfter))) } },
  );
}

// A denied request is either a real rate limit (429) or a shared-backend outage
// (503). Both fail closed; the status tells the client which retry to expect.
export function rateLimitDeniedResponse(result: RateLimitResult) {
  return result.unavailable
    ? rateLimitUnavailableResponse(result.retryAfter)
    : rateLimitResponse(result.retryAfter);
}

function originPolicy(req: NextRequest) {
  return {
    requestOrigin: req.nextUrl.origin,
    host: req.headers.get('x-forwarded-host') || req.headers.get('host'),
    proto: req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', ''),
    appUrl: process.env.APP_URL,
    vercelUrl: process.env.VERCEL_URL,
    vercelBranchUrl: process.env.VERCEL_BRANCH_URL,
    isProduction: process.env.NODE_ENV === 'production',
  };
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// SameSite cookies block most cross-site writes. This additionally enforces an
// explicit configured-origin allowlist and requires an Origin or browser-provided
// same-origin fetch metadata on state-changing requests.
export function rejectCrossSite(req: NextRequest) {
  const fetchSite = req.headers.get('sec-fetch-site');
  if (fetchSite === 'cross-site') {
    return NextResponse.json({ error: 'Cross-site request rejected.' }, { status: 403 });
  }

  const origin = req.headers.get('origin');
  const policy = originPolicy(req);

  if (origin) {
    return isAllowedCsrfOrigin(origin, policy)
      ? null
      : NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }

  if (UNSAFE_METHODS.has(req.method.toUpperCase())) {
    if (fetchSite === 'same-origin' || fetchSite === 'same-site') return null;
    return NextResponse.json({ error: 'Missing request origin.' }, { status: 403 });
  }

  return null;
}

export function appOrigin(req: NextRequest) {
  return preferredAppOrigin(originPolicy(req)) || req.nextUrl.origin;
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
