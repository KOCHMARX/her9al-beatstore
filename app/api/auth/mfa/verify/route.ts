import { NextRequest, NextResponse } from 'next/server';
import { createStepUpToken, sessionCookie, stepUpCookie, verifySessionToken } from '@/lib/auth-session';
import { currentUser } from '@/lib/current-user';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { verifyTotp } from '@/lib/mfa';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const limited = await rateLimit(req, { action: 'mfa-verify', limit: 10, windowSeconds: 900, identifier: user.id });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  const body = await req.json().catch(() => ({}));
  const code = String(body.code || '').trim();
  if (!/^\d{6}$/.test(code)) return NextResponse.json({ error: 'Enter a six-digit code.' }, { status: 400 });

  try {
    const db = adminDb();
    const { data: factor } = await db.from('dist_mfa_factors')
      .select('user_id,secret,enabled')
      .eq('user_id', user.id)
      .maybeSingle();
    if (!factor || !verifyTotp(factor.secret, code)) {
      return NextResponse.json({ error: 'Invalid authentication code.' }, { status: 400 });
    }

    const { error } = await db.from('dist_mfa_factors')
      .update({ enabled: true, confirmed_at: new Date().toISOString() })
      .eq('user_id', user.id);
    if (error) return NextResponse.json({ error: 'Could not enable MFA.' }, { status: 503 });

    const session = verifySessionToken(req.cookies.get(sessionCookie.name)?.value);
    if (!session) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

    const res = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
    res.cookies.set(stepUpCookie.name, createStepUpToken(session.sid), stepUpCookie.options);
    return res;
  } catch (error) {
    console.error('HER9AL MFA VERIFY ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'MFA verification is temporarily unavailable.' }, { status: 503 });
  }
}
