import { NextRequest, NextResponse } from 'next/server';
import { currentUser, isManager } from '@/lib/current-user';
import { adminDb } from '@/lib/db';
import { isUuid, rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { assertRoleTransition } from '@/lib/role-policy';
import { revokeAllUserSessions } from '@/lib/session-store';
import { stepUpAllowed } from '@/lib/step-up';
import { sessionCookie, stepUpCookie, verifySessionToken, verifyStepUpToken } from '@/lib/auth-session';

export const runtime = 'nodejs';

export async function GET() {
  const u = await currentUser();
  if (!isManager(u)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const db = adminDb();
  const { data, error } = await db.from('app_users').select('id,email,display_name,avatar_url,role,provider,created_at').order('created_at', { ascending: false }).limit(200);
  if (error) {
    console.error('HER9AL ADMIN USERS QUERY ERROR', { code: error.code });
    return NextResponse.json({ error: 'Could not load users.' }, { status: 500 });
  }
  return NextResponse.json({ users: data || [], viewerRole: u.role }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PATCH(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const u = await currentUser();
  if (!isManager(u)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const limited = await rateLimit(req, { action: 'admin-role-update', limit: 60, windowSeconds: 3600, identifier: u.id });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  const session = verifySessionToken(req.cookies.get(sessionCookie.name)?.value);
  const { data: factor, error: factorError } = await adminDb()
    .from('dist_mfa_factors')
    .select('user_id')
    .eq('user_id', u.id)
    .eq('enabled', true)
    .maybeSingle();
  const stepUpValid = !!session && verifyStepUpToken(req.cookies.get(stepUpCookie.name)?.value, session.sid);
  if (!stepUpAllowed({
    role: u.role,
    action: 'admin.role',
    factorVerified: !factorError && !!factor,
    stepUpTokenValid: stepUpValid,
  })) {
    return NextResponse.json({ error: 'Step-up verification required.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  if (!isUuid(body.id) || !['owner', 'admin', 'editor', 'customer'].includes(body.role)) {
    return NextResponse.json({ error: 'Invalid role change.' }, { status: 400 });
  }
  if (body.id === u.id) {
    return NextResponse.json({ error: 'You cannot change your own role.' }, { status: 400 });
  }

  const db = adminDb();
  const { data: target, error: targetError } = await db.from('app_users')
    .select('id,role')
    .eq('id', body.id)
    .maybeSingle();
  if (targetError || !target) return NextResponse.json({ error: 'User not found.' }, { status: 404 });

  const { data: owners, error: ownerCountError } = await db.from('app_users').select('id').eq('role', 'owner');
  if (ownerCountError) {
    console.error('HER9AL OWNER COUNT ERROR', { code: ownerCountError.code });
    return NextResponse.json({ error: 'Could not verify owner count.' }, { status: 503 });
  }

  const decision = assertRoleTransition({
    actorRole: u.role,
    targetRole: target.role,
    nextRole: body.role,
    targetIsLastOwner: target.role === 'owner' && Array.isArray(owners) && owners.length <= 1,
    targetIsActor: body.id === u.id,
  });

  const audit = async (decisionValue: 'allowed' | 'denied', reason?: string) => {
    const { error } = await db.from('dist_security_audit').insert({
      actor_user_id: u.id,
      actor_role: u.role,
      action: 'admin.role',
      target_user_id: body.id,
      from_role: target.role,
      to_role: body.role,
      decision: decisionValue,
      reason: reason || null,
      created_at: new Date().toISOString(),
    });
    return !error;
  };

  if (!decision.allowed) {
    const recorded = await audit('denied', decision.reason);
    if (!recorded) return NextResponse.json({ error: 'Could not record security audit.' }, { status: 503 });
    return NextResponse.json({ error: 'Role change denied.', reason: decision.reason }, { status: 403 });
  }

  const { error } = await db.from('app_users')
    .update({ role: body.role, updated_at: new Date().toISOString() })
    .eq('id', body.id);
  if (error) {
    console.error('HER9AL ADMIN ROLE UPDATE ERROR', { code: error.code });
    return NextResponse.json({ error: 'Could not update role.' }, { status: 500 });
  }

  try {
    await revokeAllUserSessions(db, body.id, 'role_change');
  } catch (sessionError) {
    console.error('HER9AL ROLE CHANGE SESSION REVOCATION ERROR', sessionError);
    return NextResponse.json({ error: 'Role changed but sessions could not be revoked.' }, { status: 503 });
  }

  const recorded = await audit('allowed');
  if (!recorded) return NextResponse.json({ error: 'Role changed but audit could not be recorded.' }, { status: 503 });
  return NextResponse.json({ ok: true });
}
