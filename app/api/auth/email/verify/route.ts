import { NextRequest, NextResponse } from 'next/server';
import { sessionCookie } from '@/lib/auth-session';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { emailAuthConfigurationError } from '@/lib/auth-config';
import { hashAuthToken } from '@/lib/auth-tokens';
import { verifyEmailAccount } from '@/lib/email-auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const body = await req.json().catch(() => ({}));
  const token = String(body.token || '').slice(0, 512);
  if (!token) return NextResponse.json({ error: 'Verification token is required.' }, { status: 400 });

  const config = emailAuthConfigurationError();
  if (config) {
    return NextResponse.json(
      { error: config.message, code: config.code, missing: config.missing },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const limited = await rateLimit(req, { action: 'email-verify', limit: 10, windowSeconds: 3600, identifier: hashAuthToken(token).slice(0, 32) });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  try {
    const result = await verifyEmailAccount(adminDb(), token);
    if (result.kind === 'invalid') {
      return NextResponse.json({ error: 'Invalid or expired verification token.' }, { status: 400 });
    }
    if (result.kind === 'error') {
      console.error('HER9AL EMAIL VERIFY ERROR', { code: result.code });
      return NextResponse.json({ error: result.message }, { status: 503 });
    }

    const res = NextResponse.json({ ok: true });
    res.cookies.set(sessionCookie.name, result.session.token, sessionCookie.options);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (error) {
    console.error('HER9AL EMAIL VERIFY ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'Email verification is temporarily unavailable.' }, { status: 503 });
  }
}
