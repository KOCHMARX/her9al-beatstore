'use server';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { adminDb, upsertOAuthUser } from '@/lib/db';

type Result = Awaited<ReturnType<ReturnType<typeof createServerClient>['auth']['exchangeCodeForSession']>>;

// One Supabase SSR PKCE architecture. `exchangeCodeForSession` once on incoming
// verifier cookie; `@supabase/ssr` `setAll` persists session cookies. Keep
// existing app_users linking via `upsertOAuthUser`. NO `issueSessionToken`,
// NO `public.dist_sessions`, NO `her9al_session`. `app/api/auth/session`
// `currentUser` reads `@supabase/ssr`. No second OAuth. No DB schema/data/
// migration change; runtime `app_users` linking only. No secret/code/token/
// cookie logged or returned. No Distribution. No admin change.
export async function exchangeCodeForSession(code: string): Promise<Result> {
  const cookieStore = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Supabase configuration is missing.');

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() { return cookieStore.getAll(); },
      setAll(cookiesToSet: any[]) {
        try { cookiesToSet.forEach((c: any) => cookieStore.set(c.name, c.value, c.options)); }
        catch { /* no credential logged */ }
      },
    },
  });

  const result = await supabase.auth.exchangeCodeForSession(code);
  if (result.error) return result;

  // Supabase OAuth exchange succeeded. Preserve existing app_users linking, but
  // do NOT require public.dist_sessions or issue a custom her9al_session.
  try {
    const user = result.data.user;
    if (!user || !user.id) throw new Error('Could not read your Google profile.');
    const meta = (user.user_metadata || {}) as Record<string, unknown>;
    const emailVerified = user.email_confirmed_at != null || meta.email_verified === true;
    if (!emailVerified) throw new Error('Your Google email is not verified.');

    await upsertOAuthUser({
      provider: 'google',
      providerUserId: user.id,
      email: user.email ?? null,
      name: (typeof meta.full_name === 'string' ? meta.full_name : typeof meta.name === 'string' ? meta.name : null),
      avatar: (typeof meta.avatar_url === 'string' ? meta.avatar_url : typeof meta.picture === 'string' ? meta.picture : null),
    }, adminDb());

    return result;
  } catch (e: any) {
    return {
      data: { user: null, session: null },
      error: { name: e?.name || 'Her9alSessionError', message: e?.message || 'Could not create your HER9AL session.', status: 503 },
    } as unknown as Result;
  }
}
