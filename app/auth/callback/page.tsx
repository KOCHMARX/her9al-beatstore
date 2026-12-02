'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { exchangeCodeForSession } from './actions';

// One Supabase SSR PKCE architecture + HER9AL server session. Browser
// `createBrowserClient` persists verifier in cookies; server action
// `exchangeCodeForSession` once + creates `her9al_session`. `startedRef`
// prevents React StrictMode double-invocation and a second exchange after
// `router.replace`. No OAuth code/token/cookie/secret is logged. `router.replace('/')`
// only after a successful exchange + HER9AL session. Clear error, never stuck
// on `Signing you in…`. No second OAuth implementation. Temporary diagnostics removed.
export default function AuthCallback() {
  const router = useRouter();
  const [message, setMessage] = useState('Signing you in…');
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const run = async () => {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code'); // never log `code`
      if (!code) { setMessage('Missing login code.'); return; }
      try {
        const { error } = await exchangeCodeForSession(code);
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
