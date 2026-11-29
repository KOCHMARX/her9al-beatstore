import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { authTokenMatches, hashAuthToken } from '@/lib/auth-tokens';
import { hashPassword } from '@/lib/password';
import { revokeAllUserSessions } from '@/lib/session-store';
import { emailAuthConfigurationError } from '@/lib/auth-config';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const body = await req.json().catch(() => ({}));
  const token = String(body.token || '').slice(0, 512);
  const password = String(body.password || '');
  if (!token) return NextResponse.json({ error: 'Reset token is required.' }, { status: 400 });
  if (password.length < 8 || password.length > 200) return NextResponse.json({ error: 'Password must be 8-200 characters.' }, { status: 400 });

  const config = emailAuthConfigurationError();
  if (config) {
    return NextResponse.json(
      { error: config.message, code: config.code, missing: config.missing },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const limited = await rateLimit(req, { action: 'password-reset', limit: 10, windowSeconds: 3600, identifier: hashAuthToken(token).slice(0, 32) });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  try {
    const db = adminDb();
    const tokenHash = hashAuthToken(token);
    const { data: record } = await db.from('dist_auth_tokens')
      .select('token_hash,user_id,purpose,expires_at,consumed_at')
      .eq('token_hash', tokenHash)
      .eq('purpose', 'password_reset')
      .maybeSingle();
    if (!record || record.consumed_at || !authTokenMatches(token, record.token_hash, new Date(record.expires_at).getTime())) {
      return NextResponse.json({ error: 'Invalid or expired reset token.' }, { status: 400 });
    }

    const consumedAt = new Date().toISOString();
    const { error: passwordError } = await db.from('app_users')
      .update({ password_hash: hashPassword(password), updated_at: consumedAt })
      .eq('id', record.user_id);
    if (passwordError) {
      console.error('HER9AL PASSWORD RESET ERROR', { code: passwordError.code });
      return NextResponse.json({ error: 'Could not reset password.' }, { status: 503 });
    }

    await revokeAllUserSessions(db, record.user_id, 'password_change');
    const { error: consumeError } = await db.from('dist_auth_tokens')
      .update({ consumed_at: consumedAt })
      .eq('token_hash', tokenHash)
      .is('consumed_at', null);
    if (consumeError) return NextResponse.json({ error: 'Could not consume reset token.' }, { status: 503 });

    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('HER9AL PASSWORD RESET ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'Password reset is temporarily unavailable.' }, { status: 503 });
  }
}
