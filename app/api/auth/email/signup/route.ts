import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { emailAuthConfigurationError } from '@/lib/auth-config';
import { registerEmailAccount } from '@/lib/email-auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
  const password = String(body.password || '');
  const displayName = String(body.display_name || '').trim().slice(0, 50);

  if (!/^\S+@\S+\.\S+$/.test(email)) return NextResponse.json({ error: 'Enter a valid email.' }, { status: 400 });
  if (password.length < 8) return NextResponse.json({ error: 'Password must be at least 8 characters.' }, { status: 400 });
  if (password.length > 200) return NextResponse.json({ error: 'Password is too long.' }, { status: 400 });

  // Check configuration before the rate limiter: the limiter also uses Supabase
  // and would otherwise turn a missing setup into a generic 503.
  const config = emailAuthConfigurationError();
  if (config) {
    return NextResponse.json(
      { error: config.message, code: config.code, missing: config.missing },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const limited = await rateLimit(req, { action: 'auth-signup', limit: 5, windowSeconds: 3600, identifier: email });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  try {
    const result = await registerEmailAccount(adminDb(), { email, password, displayName });
    if (result.kind === 'exists') {
      return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 });
    }
    if (result.kind === 'error') {
      console.error('HER9AL SIGNUP ERROR', { stage: result.stage, code: result.code });
      return NextResponse.json(
        { error: result.message },
        { status: result.stage === 'verification' ? 503 : 400 },
      );
    }

    // No session is issued here. Production must deliver the token through an
    // authorized email provider; local development may return it explicitly.
    const response: { ok: true; verificationRequired: true; verificationToken?: string } = {
      ok: true,
      verificationRequired: true,
    };
    if (process.env.NODE_ENV !== 'production') response.verificationToken = result.verificationToken;
    const res = NextResponse.json(response, { status: 202 });
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (error) {
    console.error('HER9AL SIGNUP ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'Sign-up is temporarily unavailable.' }, { status: 503 });
  }
}
