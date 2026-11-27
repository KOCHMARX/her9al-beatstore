import { NextRequest, NextResponse } from 'next/server';
import { sessionCookie } from '@/lib/auth-session';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { emailAuthConfigurationError } from '@/lib/auth-config';
import { loginEmailAccount } from '@/lib/email-auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
  const password = String(body.password || '');
  if (!email || !password) return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });

  // The rate limiter needs Supabase too. Report missing local configuration
  // before it can turn the real cause into a generic outage message.
  const config = emailAuthConfigurationError();
  if (config) {
    return NextResponse.json(
      { error: config.message, code: config.code, missing: config.missing },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const limited = await rateLimit(req, { action: 'auth-login', limit: 10, windowSeconds: 900, identifier: email });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  try {
    const result = await loginEmailAccount(adminDb(), { email, password });
    if (result.kind === 'invalid') {
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }
    if (result.kind === 'unverified') {
      return NextResponse.json({ error: 'Verify your email before signing in.' }, { status: 403 });
    }
    if (result.kind === 'error') {
      console.error('HER9AL LOGIN ERROR', { code: result.code });
      return NextResponse.json({ error: result.message }, { status: 503 });
    }

    const res = NextResponse.json({
      ok: true,
      user: {
        id: result.user.id,
        email: result.user.email,
        display_name: result.user.display_name,
        avatar_url: result.user.avatar_url,
        role: result.user.role,
      },
    });
    res.cookies.set(sessionCookie.name, result.session.token, sessionCookie.options);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (error) {
    console.error('HER9AL LOGIN ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503 });
  }
}
