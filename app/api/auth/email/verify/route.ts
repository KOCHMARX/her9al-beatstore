import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { authTokenMatches, hashAuthToken } from '@/lib/auth-tokens';
import { issueSessionToken, revokeAllUserSessions } from '@/lib/session-store';
import { sessionCookie } from '@/lib/auth-session';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const body = await req.json().catch(() => ({}));
  const token = String(body.token || '').slice(0, 512);
  if (!token) return NextResponse.json({ error: 'Verification token is required.' }, { status: 400 });

  const limited = await rateLimit(req, { action: 'email-verify', limit: 10, windowSeconds: 3600, identifier: hashAuthToken(token).slice(0, 32) });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  try {
    const db = adminDb();
    const tokenHash = hashAuthToken(token);
    const { data: record } = await db.from('dist_auth_tokens')
      .select('token_hash,user_id,purpose,expires_at,consumed_at')
      .eq('token_hash', tokenHash)
      .eq('purpose', 'email_verify')
      .maybeSingle();
    if (!record || record.consumed_at || !authTokenMatches(token, record.token_hash, new Date(record.expires_at).getTime())) {
      return NextResponse.json({ error: 'Invalid or expired verification token.' }, { status: 400 });
    }

    const verifiedAt = new Date().toISOString();
    const { error: userError } = await db.from('app_users')
      .update({ email_verified_at: verifiedAt })
      .eq('id', record.user_id);
    if (userError) {
      console.error('HER9AL EMAIL VERIFY ERROR', { code: userError.code });
      return NextResponse.json({ error: 'Could not verify email.' }, { status: 503 });
    }

    const { error: consumeError } = await db.from('dist_auth_tokens')
      .update({ consumed_at: verifiedAt })
      .eq('token_hash', tokenHash)
      .eq('consumed_at', null);
    if (consumeError) return NextResponse.json({ error: 'Could not consume verification token.' }, { status: 503 });

    await revokeAllUserSessions(db, record.user_id, 'login');
    const issued = await issueSessionToken(db, {
      id: record.user_id,
      provider: 'email',
      email: null,
    }, { emailVerified: true });

    const res = NextResponse.json({ ok: true });
    res.cookies.set(sessionCookie.name, issued.token, sessionCookie.options);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (error) {
    console.error('HER9AL EMAIL VERIFY ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'Email verification is temporarily unavailable.' }, { status: 503 });
  }
}
