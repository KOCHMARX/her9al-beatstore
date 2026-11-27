import { NextRequest, NextResponse } from 'next/server';
import { sessionCookie, verifySessionToken } from '@/lib/auth-session';
import { adminDb } from '@/lib/db';
import { rejectCrossSite } from '@/lib/api-security';
import { revokeSession } from '@/lib/session-store';

export const runtime = 'nodejs';

function clear(res: NextResponse) {
  res.cookies.set(sessionCookie.name, '', { ...sessionCookie.options, maxAge: 0 });
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export async function GET() {
  return NextResponse.json({ error: 'Use POST to sign out.' }, { status: 405, headers: { Allow: 'POST' } });
}

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const payload = verifySessionToken(req.cookies.get(sessionCookie.name)?.value);
  if (!payload) return clear(NextResponse.json({ ok: true }));

  try {
    await revokeSession(adminDb(), payload.sid, 'logout');
    return clear(NextResponse.json({ ok: true }));
  } catch (error) {
    console.error('HER9AL LOGOUT REVOCATION ERROR', { message: error instanceof Error ? error.message : 'unknown' });
    return clear(NextResponse.json({ error: 'Could not revoke the server session.' }, { status: 503 }));
  }
}
