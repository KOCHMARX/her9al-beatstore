'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';

type ProviderStatus = {
  available: boolean;
  configured?: boolean;
  tested?: boolean;
  missing?: string[];
  code?: string | null;
  error?: string | null;
};

type AuthProviders = {
  email: ProviderStatus;
  google: ProviderStatus;
  discord: ProviderStatus;
};

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<AuthProviders | null>(null);

  useEffect(() => {
    fetch('/api/auth/providers', { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(j => setProviders(j))
      .catch(() => setProviders(null));
  }, []);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('error');
    const messages: Record<string, string> = {
      google_not_configured: 'Google sign-in is not configured for this deployment yet. Please use email login or contact HER9AL.',
      discord_not_configured: 'Discord sign-in is not configured for this deployment yet. Please use email login or contact HER9AL.',
      google_not_verified: 'Google sign-in credentials exist but have not been verified for this deployment. Please use email login or contact HER9AL.',
      discord_not_verified: 'Discord sign-in credentials exist but have not been verified for this deployment. Please use email login or contact HER9AL.',
      google_origin: 'Google sign-in could not resolve a safe callback address for this deployment. Please contact HER9AL.',
      discord_origin: 'Discord sign-in could not resolve a safe callback address for this deployment. Please contact HER9AL.',
      google_state: 'That Google sign-in request expired or did not match. Please try again.',
      discord_state: 'That Discord sign-in request expired or did not match. Please try again.',
      google_denied: 'Google sign-in was cancelled. You can try again whenever you are ready.',
      discord_denied: 'Discord sign-in was cancelled. You can try again whenever you are ready.',
      google_token: 'Google could not complete the sign-in request. Please try again.',
      discord_token: 'Discord could not complete the sign-in request. Please try again.',
      google_profile: 'HER9AL could not read your Google profile. Please try again.',
      discord_profile: 'HER9AL could not read your Discord profile. Please try again.',
      google_email_unverified: 'Your Google email is not verified. Verify it in Google, then try again.',
      discord_email_unverified: 'Your Discord email is not verified. Verify it in Discord, then try again.',
      google_config: 'Google sign-in is unavailable right now. Please try again later.',
      discord_config: 'Discord sign-in is unavailable right now. Please try again later.',
      auth_not_configured: 'Email authentication is not configured on this server. Add the missing Supabase variables to .env.local and restart Next.',
      database: 'We could not save your account right now. Please try again later.',
    };
    if (code && messages[code]) setError(messages[code]);
  }, []);

  const safeReturnPath = () => {
    const next = new URLSearchParams(window.location.search).get('next') || '';
    return next.startsWith('/') && !next.startsWith('//') ? next : '/profile';
  };

  const signInWithGoogle = async () => {
    // Restore the original Supabase Auth Google OAuth flow. Supabase handles
    // PKCE/state; no app-level GOOGLE_CLIENT_ID/SECRET is read; no fake login;
    // no secret is printed. Requires NEXT_PUBLIC_SUPABASE_URL +
    // NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
    // and a Supabase-configured Google provider. No remote settings changed.
    // TEMPORARY PKCE DIAGNOSTICS (names/flags only; no values; no deploy).
    const { cookiePresent, diagId, pkceVerifierCookieName } = await import('@/lib/pkce-diagnostics');
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const verifierName = pkceVerifierCookieName(supabaseUrl);
    const id = diagId();
    try { sessionStorage.setItem('her9al_pkce_diag', id); } catch { /* noop */ }

    try {
      const { getSupabase } = await import('@/lib/supabase');
      const supabase = getSupabase();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${location.origin}/auth/callback`, skipBrowserRedirect: true },
      });
      if (error) { setError(error.message || 'Google sign-in failed.'); return; }

      // Record only cookie NAME presence, never values.
      const verifierExists = cookiePresent(document.cookie, verifierName);
      console.info('HER9AL_PKCE_DIAG', {
        id, phase: 'oauth_initiation_returned',
        verifierCookieName: verifierName, verifierCookieExists: verifierExists,
        skipBrowserRedirect: true,
      });

      if (!data.url) { setError('Google sign-in failed.'); return; }
      window.location.assign(data.url);
    } catch (e: any) {
      setError(e?.message || 'Google sign-in is unavailable. Add Supabase keys in .env.local first.');
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    const r = await fetch('/api/auth/email/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) return setError(j.error || 'Login failed.');
    location.href = safeReturnPath();
  };

  const emailUnavailable = providers !== null && !providers.email.available;
  const oauthNeedsVerification = !!(
    (providers?.google.configured && !providers.google.tested)
    || (providers?.discord.configured && !providers.discord.tested)
  );

  return <main className="auth-wrap"><div className="auth-card auth-card-pro">
    <Link className="brand center" href="/"><img src="/her9al-logo.jpg" alt="HER9AL"/><span>HER9AL</span></Link>
    <h1>Welcome back.</h1>
    <p>Sign in with email, Google or Discord.</p>
    {providers && emailUnavailable && (
      <div className="error-box">
        {providers.email.error || `Email sign-in is not configured on this server. Missing: ${providers.email.missing?.join(', ') || 'Supabase settings'}.`}
      </div>
    )}
    {error && <div className="error-box">{error}</div>}
    <form className="auth-form" onSubmit={submit}>
      <label>Email<input type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} required/></label>
      <label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
      <button className="primary square" disabled={busy}>{busy ? 'Signing in…' : 'Login'}</button>
    </form>
    {/* Google button restored. Not shown as available until configured AND verified; clicking an unconfigured provider surfaces an honest error. */}
    <button type="button" className="oauth" onClick={signInWithGoogle}>Continue with Google</button>
    {providers?.google.available ? null : (
      <p className="auth-note">
        Using restored Supabase Google OAuth. Requires <code>NEXT_PUBLIC_SUPABASE_URL</code> + <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> (or <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>) and a Google provider configured in Supabase Auth. Separate HER9AL direct OAuth (<code>/api/auth/google</code>) needs <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, <code>GOOGLE_OAUTH_VERIFIED=true</code>; not required for this button.
      </p>
    )}
    {providers?.discord.available && <a href="/api/auth/discord" className="oauth">Continue with Discord</a>}
    {oauthNeedsVerification && <p className="auth-note">OAuth credentials are present but not verified. Complete a real test sign-in, then set <code>GOOGLE_OAUTH_VERIFIED=true</code> or <code>DISCORD_OAUTH_VERIFIED=true</code> and restart.</p>}
    <small>New to HER9AL? <Link href="/signup">Create an account</Link></small>
  </div></main>;
}
