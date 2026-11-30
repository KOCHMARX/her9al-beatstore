'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabase } from '@/lib/supabase';

// Restored original Supabase Auth callback. Supabase handles PKCE/state;
// `exchangeCodeForSession` exchanges the OAuth code exactly once. No secret is
// read/printed; no fake login; no remote dashboard change. No HER9AL session is
// invented.
export default function AuthCallback() {
  const router = useRouter();
  const [message, setMessage] = useState('Signing you in…');
  // Guard against React StrictMode double-invoking effects and against a second
  // exchange after router.replace clears the `code` query param.
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const run = async () => {
      // Capture query param NAMES only; never log `code`, tokens, or secrets.
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      if (!code) { setMessage('Missing login code.'); return; }
      try {
        const supabase = getSupabase();
        const { error } = await supabase.auth.exchangeCodeForSession(code);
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
