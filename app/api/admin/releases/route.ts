import { NextRequest, NextResponse } from 'next/server';
import { currentUser, isManager, isStaff } from '@/lib/current-user';
import { adminDb } from '@/lib/db';
import { ADMIN_REVIEW_STATUSES, DELIVERY_STATUSES, STATUS_LABEL, clean, cleanUrl, Track } from '@/lib/distribution';
import { buildDeliveryPackage } from '@/lib/distributor';
import { isUuid, rateLimit, rateLimitDeniedResponse, rejectCrossSite } from '@/lib/api-security';
import { allowedAdminStatuses, artistVisibleAuditNote, canAdminDeliver, hasLiveStoreEvidence, reviewReason } from '@/lib/release-workflow';
import { applyReleaseTransition } from '@/lib/release-transition';
import { DELIVERY_MACHINE_NAMES, REVIEW_MACHINE_NAMES, TAKEDOWN_MACHINE_NAMES } from '@/lib/status-machine';

export const runtime = 'nodejs';

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isStaff(user)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });

  const db = adminDb();
  const { data, error } = await db.from('releases').select('*').order('created_at', { ascending: false }).limit(200);
  if (error) return NextResponse.json({ error: 'Could not load distribution queue.' }, { status: 500 });

  const releases = data || [];
  const userIds = [...new Set(releases.map(release => release.user_id))];
  const { data: artists, error: artistError } = userIds.length
    ? await db.from('artist_profiles').select('*').in('user_id', userIds)
    : { data: [], error: null };
  if (artistError) return NextResponse.json({ error: 'Could not load artist profiles.' }, { status: 500 });
  const artistByUser = new Map((artists || []).map(artist => [artist.user_id, artist]));

  const audioPaths = [...new Set(releases.flatMap(release =>
    ((Array.isArray(release.tracks) ? release.tracks : []) as Track[]).map(track => track.audio_path).filter(Boolean),
  ))];
  const { data: signedFiles } = audioPaths.length
    ? await db.storage.from('release-audio').createSignedUrls(audioPaths, 3600)
    : { data: [] };
  const urlByPath = new Map((signedFiles || []).map(file => [file.path, file.signedUrl || null]));

  const { data: events } = releases.length
    ? await db.from('release_events').select('id,release_id,from_status,to_status,note,created_at')
      .in('release_id', releases.map(release => release.id)).order('created_at', { ascending: false }).limit(500)
    : { data: [] };
  const eventsByRelease = new Map<string, any[]>();
  for (const event of events || []) {
    const list = eventsByRelease.get(event.release_id) || [];
    list.push(event);
    eventsByRelease.set(event.release_id, list);
  }

  const output = releases.map(release => {
    const artist = artistByUser.get(release.user_id) || null;
    const tracks = (Array.isArray(release.tracks) ? release.tracks : []) as Track[];
    const files = tracks.map(track => ({ title: track.title, url: urlByPath.get(track.audio_path) || null }));
    return {
      ...release,
      artist,
      files,
      events: eventsByRelease.get(release.id) || [],
      package: buildDeliveryPackage(release, artist),
    };
  });
  return NextResponse.json({
    releases: output,
    viewerRole: user.role,
    statusLabels: STATUS_LABEL,
    statusMachines: {
      review: REVIEW_MACHINE_NAMES,
      delivery: DELIVERY_MACHINE_NAMES,
      takedown: TAKEDOWN_MACHINE_NAMES,
    },
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PATCH(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isStaff(user)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const limited = await rateLimit(req, { action: 'admin-release-update', limit: 120, windowSeconds: 3600, identifier: user.id });
  if (!limited.allowed) return rateLimitDeniedResponse(limited);

  const body = await req.json().catch(() => ({}));
  const validStatus = (ADMIN_REVIEW_STATUSES as readonly string[]).includes(body.status)
    || (DELIVERY_STATUSES as readonly string[]).includes(body.status);
  if (!isUuid(body.id) || !validStatus) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });

  const needsReason = body.status === 'rejected' || body.status === 'changes_requested';
  const reason = reviewReason(body.status, body.reject_reason);
  if (needsReason && !reason) return NextResponse.json({ error: 'A reason for the artist is required.' }, { status: 400 });
  if ((DELIVERY_STATUSES as readonly string[]).includes(body.status)) {
    if (!isManager(user)) return NextResponse.json({ error: 'Only an owner or admin can confirm delivery.' }, { status: 403 });
    if (body.delivery_confirmed !== true) {
      return NextResponse.json({ error: 'Confirm real licensed-distributor delivery before using this status.' }, { status: 400 });
    }
  }

  const db = adminDb();
  const { data: current } = await db.from('releases').select('status').eq('id', body.id).maybeSingle();
  if (!current) return NextResponse.json({ error: 'Release not found.' }, { status: 404 });
  const target = String(body.status);
  if (!allowedAdminStatuses(current.status).includes(target)) {
    return NextResponse.json({ error: 'This status transition is not allowed by the review machine.' }, { status: 409 });
  }
  if ((DELIVERY_STATUSES as readonly string[]).includes(target) && !canAdminDeliver(current.status)) {
    return NextResponse.json({ error: 'Delivery can only be recorded after approval.' }, { status: 409 });
  }
  if (target === 'live' && current.status !== 'delivered') {
    return NextResponse.json({ error: 'Confirm the delivery package before marking a release live.' }, { status: 409 });
  }

  const links = body.store_links && typeof body.store_links === 'object' ? body.store_links : {};
  if (target === 'live' && !hasLiveStoreEvidence(links)) {
    return NextResponse.json({ error: 'Verified store link evidence is required before marking a release live.' }, { status: 409 });
  }
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status: body.status,
    admin_note: clean(body.admin_note, 600),
    reject_reason: needsReason ? reason : null,
    private_note: clean(body.private_note, 600),
    upc: clean(body.upc, 20),
    store_links: {
      spotify: cleanUrl(links.spotify),
      apple: cleanUrl(links.apple),
      youtube: cleanUrl(links.youtube),
    },
    reviewed_by: user.id,
    reviewed_at: now,
    updated_at: now,
  };
  if ((DELIVERY_STATUSES as readonly string[]).includes(body.status)) patch.delivered_at = now;

  const transition = await applyReleaseTransition(db, {
    releaseId: body.id,
    actorId: user.id,
    fromStatus: current.status,
    toStatus: target,
    note: artistVisibleAuditNote(reason),
    patch,
  });
  if (!transition.ok) return NextResponse.json({ error: transition.message }, { status: transition.status });

  return NextResponse.json({ ok: true });
}
