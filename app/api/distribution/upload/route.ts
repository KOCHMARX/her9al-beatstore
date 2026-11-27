import { NextRequest, NextResponse } from 'next/server';
import { currentUser } from '@/lib/current-user';
import { adminDb } from '@/lib/db';
import { registerVerifiedAsset } from '@/lib/distribution-assets';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';

export const runtime = 'nodejs';

// Distribution media is uploaded with its real bytes. The browser never receives
// a signed URL based only on declared name/MIME/size, and each accepted object is
// registered before a release is allowed to reference its path.
export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const form = await req.formData().catch(() => null);
  const kind = form?.get('kind') === 'art' ? 'art' : form?.get('kind') === 'audio' ? 'audio' : null;
  if (!kind) return NextResponse.json({ error: 'Invalid upload kind.' }, { status: 400 });

  const limited = await rateLimit(req, {
    action: `distribution-upload-${kind}`,
    limit: kind === 'art' ? 10 : 40,
    windowSeconds: 3600,
    identifier: user.id,
  });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'No file was provided.' }, { status: 400 });

  const db = adminDb();
  const { data: artist, error: artistError } = await db.from('artist_profiles').select('user_id').eq('user_id', user.id).maybeSingle();
  if (artistError) return NextResponse.json({ error: 'Could not verify artist profile.' }, { status: 503 });
  if (!artist) return NextResponse.json({ error: 'Create your artist profile before uploading a release.' }, { status: 400 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const registered = await registerVerifiedAsset(db, {
    ownerId: user.id,
    kind,
    fileName: file.name,
    bytes,
  });
  if (!registered.ok) {
    return NextResponse.json({ error: registered.message }, { status: registered.status });
  }
  return NextResponse.json({
    bucket: registered.bucket,
    path: registered.path,
    contentType: registered.contentType,
    sha256: registered.sha256,
    byteSize: registered.byteSize,
    publicUrl: registered.publicUrl,
  });
}
