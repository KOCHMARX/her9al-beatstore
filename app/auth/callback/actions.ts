'use server';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

// Server half of Supabase SSR PKCE. The browser client persists the verifier
// in cookies; this server action reads those cookies and calls
// `exchangeCodeForSession` once, storing the resulting session in cookies.
// `code` is never logged or returned. No secret is read/printed here.
export async function exchangeCodeForSession(code: string) {
  const cookieStore = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Supabase configuration is missing.');

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() { return cookieStore.getAll(); },
      setAll(cookiesToSet: any[]) {
        try {
          cookiesToSet.forEach((c: any) => cookieStore.set(c.name, c.value, c.options));
        } catch {
          // Cookie setting can fail in contexts that cannot write cookies; the
          // browser client still holds the session. No credential is logged.
        }
      },
    },
  });

  return await supabase.auth.exchangeCodeForSession(code);
}
