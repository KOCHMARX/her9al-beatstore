import { NextRequest, NextResponse } from 'next/server';
import { currentUser } from '@/lib/current-user';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { makeTotpSecret } from '@/lib/mfa';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const limited = await rateLimit(req, { action: 'mfa-enroll', limit: 5, windowSeconds: 3600, identifier: user.id });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  try {
    const secret = makeTotpSecret();
    const { error } = await adminDb().from('dist_mfa_factors').upsert({
      user_id: user.id,
      secret,
      enabled: false,
      created_at: new Date().toISOString(),
    });
    if (error) {
      console.error('HER9AL MFA ENROLL ERROR', { code: error.code });
      return NextResponse.json({ error: 'MFA enrolment is unavailable.' }, { status: 503 });
    }

    const label = encodeURIComponent(`HER9AL:${user.email || user.id}`);
    const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=HER9AL&algorithm=SHA1&digits=6&period=30`;
    const response: { ok: true; otpauthUrl: string; secret?: string } = { ok: true, otpauthUrl };
    if (process.env.NODE_ENV !== 'production') response.secret = secret;
    return NextResponse.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('HER9AL MFA ENROLL ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: 'MFA enrolment is temporarily unavailable.' }, { status: 503 });
  }
}
