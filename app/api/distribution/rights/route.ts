import { NextRequest, NextResponse } from 'next/server';
import { currentUser } from '@/lib/current-user';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { submitRightsEvidence } from '@/lib/distribution-rights';

export const runtime = 'nodejs';

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const db = adminDb();
  const { data, error } = await db.from('dist_rights_claims')
    .select('id,kind,state,reason,evidence_path,sha256,created_at,updated_at')
    .eq('user_id', user.id).order('created_at', { ascending: false }).limit(50);
  if (error) {
    return NextResponse.json(
      { error: 'Rights evidence is not available on this project.' },
      { status: 503 },
    );
  }
  return NextResponse.json({ claims: data || [] }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const limited = await rateLimit(req, {
    action: 'distribution-rights-evidence', limit: 20, windowSeconds: 3600, identifier: user.id,
  });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'No evidence file was provided.' }, { status: 400 });

  const db = adminDb();
  const { data: artist, error: artistError } = await db.from('artist_profiles')
    .select('user_id').eq('user_id', user.id).maybeSingle();
  if (artistError) return NextResponse.json({ error: 'Could not verify artist profile.' }, { status: 503 });
  if (!artist) return NextResponse.json({ error: 'Create your artist profile first.' }, { status: 400 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const submitted = await submitRightsEvidence(db, {
    ownerId: user.id,
    kind: form?.get('kind'),
    fileName: file.name,
    bytes,
  });
  if (!submitted.ok) return NextResponse.json({ error: submitted.message }, { status: submitted.status });
  return NextResponse.json({ id: submitted.claimId, state: submitted.state, path: submitted.path }, { status: 201 });
}
