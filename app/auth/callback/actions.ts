'use server';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { adminDb, upsertOAuthUser } from '@/lib/db';
import { issueSessionToken } from '@/lib/session-store';
import { sessionCookie } from '@/lib/auth-session';

type Result = Awaited<ReturnType<ReturnType<typeof createServerClient>['auth']['exchangeCodeForSession']>>;

// Server half of Supabase SSR PKCE + HER9AL session creation.
// `exchangeCodeForSession` once on incoming verifier cookie. Then `upsertOAuthUser`
// + `issueSessionToken` + `her9al_session`. No second OAuth implementation.
// No `code`/token/cookie/secret logged or returned. No admin/db change beyond
// existing `app_users`/`dist_sessions` writes. No Distribution. No admin change.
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

  // Supabase OAuth exchange succeeded; establish HER9AL's own verified session
  // because app/api/auth/session reads `her9al_session`, app_users + dist_sessions.
  try {
    const user = result.data.user;
    if (!user || !user.id) throw new Error('Could not read your Google profile.');
    const meta = (user.user_metadata || {}) as Record<string, unknown>;
    const emailVerified = user.email_confirmed_at != null || meta.email_verified === true;
    if (!emailVerified) throw new Error('Your Google email is not verified.');

    const db = adminDb();
    const appUser = await upsertOAuthUser({
      provider: 'google',
      providerUserId: user.id,
      email: user.email ?? null,
      name: (typeof meta.full_name === 'string' ? meta.full_name : typeof meta.name === 'string' ? meta.name : null),
      avatar: (typeof meta.avatar_url === 'string' ? meta.avatar_url : typeof meta.picture === 'string' ? meta.picture : null),
    }, db);

    const session = await issueSessionToken(db, {
      id: appUser.id,
      provider: 'google',
      email: appUser.email,
      name: appUser.display_name,
      avatar: appUser.avatar_url,
    }, { emailVerified: true });

    cookieStore.set(sessionCookie.name, session.token, sessionCookie.options);
    return result;
  } catch (e: any) {
    return {
      data: { user: null, session: null },
      error: { name: e?.name || 'Her9alSessionError', message: e?.message || 'Could not create your HER9AL session.', status: 503 },
    } as unknown as Result;
  }
}
