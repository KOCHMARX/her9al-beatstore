import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { verifySessionToken, sessionCookie } from '@/lib/auth-session';
import { adminDb, AppUser } from '@/lib/db';
import { canConfirmDelivery, canViewAdmin } from './role-policy';
import { activeSession } from './session-store';

// `app_users` read never grants authorization by itself. Authenticated identity
// comes from (1) existing verified `her9al_session` + server-side revocation,
// OR (2) a verified @supabase/ssr Supabase session. Role is re-read server-side
// from `app_users`. `public.dist_sessions` is NOT required for @supabase/ssr
// Google sessions; `activeSession` returns null (never grants) if unavailable.
export async function currentUser(): Promise<AppUser|null> {
  const jar = await cookies();
  const db = adminDb();

  // Existing HER9AL session path (email/password + revocation).
  const payload = verifySessionToken(jar.get(sessionCookie.name)?.value);
  if (payload && payload.emailVerified === true) {
    let sessionOk = false;
    try {
      const session = await activeSession(db, payload.sid, payload.ver);
      sessionOk = !!session && session.user_id === payload.id;
    } catch { sessionOk = false; }
    if (sessionOk) {
      const { data } = await db.from('app_users').select('*').eq('id', payload.id).maybeSingle();
      return data as AppUser | null;
    }
  }

  // Restored Supabase SSR Google path. Verified @supabase/ssr session + matching
  // app_users. No public.dist_sessions dependency; no fake admin; no fallback grant.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;

  try {
    const supabase = createServerClient(url, key, {
      cookies: { getAll() { return jar.getAll(); }, setAll() { /* read-only here */ } },
    });
    const { data, error } = await supabase.auth.getUser();
    const user = data?.user;
    if (error || !user || !user.id) return null;
    const meta = (user.user_metadata || {}) as Record<string, unknown>;
    const emailVerified = user.email_confirmed_at != null || meta.email_verified === true;
    if (!emailVerified) return null;

    const { data: appUser } = await db.from('app_users').select('*').eq('provider', 'google').eq('provider_user_id', user.id).maybeSingle();
    return appUser as AppUser | null;
  } catch { return null; }
}

export function isStaff(user: AppUser|null): user is AppUser {
  return !!user && canViewAdmin(user.role);
}
export function isManager(user: AppUser|null): user is AppUser {
  return !!user && canConfirmDelivery(user.role);
}
