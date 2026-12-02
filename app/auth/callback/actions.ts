'use server';

import { createServerClient } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';
import { cookiePresent, pkceVerifierCookieName } from '@/lib/pkce-diagnostics';

// Server half of Supabase SSR PKCE. Browser client persists verifier in
// cookies; this server action reads incoming cookies + `cookieStore`, calls
// `exchangeCodeForSession` once, stores session cookies. `code` never logged;
// no secret printed. TEMPORARY non-secret diagnostics (names/flags only).
export async function exchangeCodeForSession(code: string, diagId = '') {
  const cookieStore = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Supabase configuration is missing.');

  const verifierName = pkceVerifierCookieName(url);
  const storeAll = cookieStore.getAll();
  const incomingCookieHeader = (await headers()).get('cookie') || '';

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() { return cookieStore.getAll(); },
      setAll(cookiesToSet: any[]) {
        try { cookiesToSet.forEach((c: any) => cookieStore.set(c.name, c.value, c.options)); }
        catch { /* no credential logged */ }
      },
    },
  });

  const storageKey = (supabase.auth as any).storageKey ?? null;

  // TEMPORARY PKCE DIAGNOSTICS (names/flags only; no values; no deploy).
  console.info('HER9AL_PKCE_DIAG', {
    id: diagId || 'diag-no-id', phase: 'server_action',
    verifierCookieInCookieStore: storeAll.some(c => c.name === verifierName || c.name.startsWith(`${verifierName}.`)),
    verifierCookieInIncomingHeader: cookiePresent(incomingCookieHeader, verifierName),
    verifierCookieName: verifierName,
    expectedStorageKey: storageKey,
    exchangeStarting: true,
  });

  try {
    const result = await supabase.auth.exchangeCodeForSession(code);
    console.info('HER9AL_PKCE_DIAG', {
      id: diagId || 'diag-no-id', phase: 'exchange_result',
      ok: !result.error, errorName: result.error ? (result.error.name || 'AuthError') : null,
      category: result.error ? (result.error.message?.includes('PKCE') ? 'pkce' : 'other') : 'ok',
    });
    return result;
  } catch (e: any) {
    console.info('HER9AL_PKCE_DIAG', { id: diagId || 'diag-no-id', phase: 'exchange_throw', errorName: e?.name || 'Error', category: e?.message?.includes('PKCE') ? 'pkce' : 'other' });
    throw e;
  }
}
