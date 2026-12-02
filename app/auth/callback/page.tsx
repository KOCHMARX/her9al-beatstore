'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { exchangeCodeForSession } from './actions';

// Supabase SSR PKCE callback. The browser client (`@supabase/ssr`) persists
// the verifier in cookies; the server action exchanges `code` exactly once.
// No OAuth code, token, cookie, or secret is logged or printed. No fake login;
// no remote dashboard change. No second OAuth implementation. `startedRef`
// prevents React StrictMode double-invocation and a second exchange after
// `router.replace` clears the `code` query param. `router.replace('/')` only
// after a successful exchange.
export default function AuthCallback() {
  const router = useRouter();
  const [message, setMessage] = useState('Signing you in…');
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const run = async () => {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      let id = '';
      try { id = sessionStorage.getItem('her9al_pkce_diag') || ''; } catch { /* noop */ }

      const { cookiePresent, pkceVerifierCookieName } = await import('@/lib/pkce-diagnostics');
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
      const verifierName = pkceVerifierCookieName(supabaseUrl);

      // TEMPORARY PKCE DIAGNOSTICS (names/flags only; no values; no deploy).
      console.info('HER9AL_PKCE_DIAG', {
        id, phase: 'callback_entered',
        urlPath: window.location.pathname,
        queryHasCode: !!code, // never log `code`
        verifierCookieInBrowser: cookiePresent(document.cookie, verifierName),
        verifierCookieName: verifierName,
      });

      if (!code) { setMessage('Missing login code.'); return; }
      try {
        const { error } = await exchangeCodeForSession(code, id);
        if (error) throw error;
        router.replace('/');
      } catch (e: any) {
        setMessage(e?.message || 'Login failed.');
      }
    };
    run();
  }, [router]);

  return (
    <main className="auth-wrap">
      <div className="auth-card">
        <h1>{message}</h1>
        <p>You can close this page if it does not redirect automatically.</p>
        <Link className="oauth" href="/login">Back to login</Link>
      </div>
    </main>
  );
}
