import { NextRequest, NextResponse } from 'next/server';
import { currentUser } from '@/lib/current-user';
import { adminDb } from '@/lib/db';
import { rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { canonicalAdminUploadType, hasImageSignature } from '@/lib/upload-policy';
import { verifyArtistImageBytes } from '@/lib/distribution-assets';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const limited = await rateLimit(req, { action: 'distribution-artist-image', limit: 20, windowSeconds: 3600, identifier: user.id });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'No image selected.' }, { status: 400 });

  // Filename selects the canonical MIME; real bytes must match that MIME before
  // anything is written to the public release-art bucket.
  const contentType = canonicalAdminUploadType('cover', '', file.name);
  if (!contentType) return NextResponse.json({ error: 'Use a PNG or JPG/JPEG image.' }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasImageSignature(contentType, bytes)) {
    return NextResponse.json({ error: 'The image bytes do not match the file type.' }, { status: 400 });
  }
  const checked = verifyArtistImageBytes(file.name, bytes);
  if (!checked.ok) return NextResponse.json({ error: checked.message }, { status: checked.status });

  const db = adminDb();
  const { data: profile } = await db.from('artist_profiles').select('user_id').eq('user_id', user.id).maybeSingle();
  if (!profile) return NextResponse.json({ error: 'Create your artist profile first.' }, { status: 400 });

  const ext = checked.contentType === 'image/png' ? 'png' : 'jpg';
  const path = `${user.id}/artist-image.${ext}`;
  const { error: uploadError } = await db.storage.from('release-art').upload(path, bytes, {
    contentType: checked.contentType, upsert: true,
  });
  if (uploadError) return NextResponse.json({ error: 'Could not upload image.' }, { status: 500 });
  const url = db.storage.from('release-art').getPublicUrl(path).data.publicUrl;
  const { error: updateError } = await db.from('artist_profiles').update({ image_url: url, updated_at: new Date().toISOString() }).eq('user_id', user.id);
  if (updateError?.code === '42703') {
    return NextResponse.json({ error: 'Artist images require the v12 workflow schema on this project.' }, { status: 503 });
  }
  if (updateError) return NextResponse.json({ error: 'Could not save artist image.' }, { status: 400 });
  return NextResponse.json({ image_url: url });
}
