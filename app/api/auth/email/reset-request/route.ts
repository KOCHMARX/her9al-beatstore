import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { createAuthToken } from '@/lib/auth-tokens';
import { emailAuthConfigurationError } from '@/lib/auth-config';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
  if (!/^\S+@\S+\.\S+$/.test(email)) return NextResponse.json({ error: 'Enter a valid email.' }, { status: 400 });

  const config = emailAuthConfigurationError();
  if (config) {
    return NextResponse.json(
      { error: config.message, code: config.code, missing: config.missing },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const limited = await rateLimit(req, { action: 'password-reset-request', limit: 5, windowSeconds: 3600, identifier: email });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  try {
    const db = adminDb();
    const { data: user } = await db.from('app_users').select('id').eq('provider', 'email').eq('email', email).maybeSingle();
    // Always return the same response: an unknown address must not be disclosed.
    if (!user) return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });

    const issued = createAuthToken('password_reset', 1_800);
    const { error } = await db.from('dist_auth_tokens').insert({
      token_hash: issued.tokenHash,
      user_id: user.id,
      purpose: issued.purpose,
      created_at: new Date(issued.createdAt).toISOString(),
      expires_at: new Date(issued.expiresAt).toISOString(),
    });
    if (error) {
      console.error('HER9AL RESET TOKEN ERROR', { code: error.code });
      return NextResponse.json({ error: 'Password reset is temporarily unavailable.' }, { status: 503 });
    }

    const response: { ok: true; resetToken?: string } = { ok: true };
    if (process.env.NODE_ENV !== 'production') response.resetToken = issued.token;
    return NextResponse.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('HER9AL RESET REQUEST ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'Password reset is temporarily unavailable.' }, { status: 503 });
  }
}
