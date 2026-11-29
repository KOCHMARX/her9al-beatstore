import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { hashAuthToken } from '@/lib/auth-tokens';
import { resetPasswordWithToken } from '@/lib/email-auth';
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
    const result = await resetPasswordWithToken(adminDb(), { token, password });
    if (result.kind === 'invalid') {
      return NextResponse.json({ error: 'Invalid or expired reset token.' }, { status: 400 });
    }
    if (result.kind === 'error') {
      console.error('HER9AL PASSWORD RESET ERROR', { code: result.code, stage: result.stage });
      return NextResponse.json(
        { error: result.stage === 'claim' ? 'Could not consume reset token.' : 'Could not reset password.' },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('HER9AL PASSWORD RESET ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'Password reset is temporarily unavailable.' }, { status: 503 });
  }
}
