import { NextRequest, NextResponse } from 'next/server';
import { currentUser, isStaff } from '@/lib/current-user';
import { adminDb } from '@/lib/db';
import { isUuid, rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { decideRightsClaim } from '@/lib/distribution-rights';

export const runtime = 'nodejs';

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isStaff(user)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const db = adminDb();
  const { data, error } = await db.from('dist_rights_claims')
    .select('id,user_id,kind,state,reason,evidence_path,sha256,decided_by,created_at,updated_at')
    .order('created_at', { ascending: false }).limit(200);
  if (error) {
    return NextResponse.json({ error: 'Rights evidence is not available on this project.' }, { status: 503 });
  }
  return NextResponse.json({ claims: data || [] }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isStaff(user)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });

  const limited = await rateLimit(req, {
    action: 'admin-rights-decision', limit: 60, windowSeconds: 3600, identifier: user.id,
  });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  const body = await req.json().catch(() => ({}));
  if (!isUuid(body.claimId)) return NextResponse.json({ error: 'Invalid rights claim id.' }, { status: 400 });

  const decided = await decideRightsClaim(adminDb(), {
    actorId: user.id,
    actorRole: user.role,
    claimId: body.claimId,
    decision: body.decision,
    reason: body.reason,
  });
  if (!decided.ok) return NextResponse.json({ error: decided.message }, { status: decided.status });
  return NextResponse.json({ id: decided.claimId, state: decided.state });
}
