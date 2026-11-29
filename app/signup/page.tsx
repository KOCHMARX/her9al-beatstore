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

type VerificationState = { email: string; token?: string };

export default function Signup() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [verification, setVerification] = useState<VerificationState | null>(null);

  useEffect(() => {
    fetch('/api/auth/providers', { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(j => setProviders(j))
      .catch(() => setProviders(null));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError('Passwords do not match.');
    setBusy(true); setError('');
    const r = await fetch('/api/auth/email/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ display_name: name, email, password }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) return setError(j.error || 'Could not create account.');
    setVerification({ email, token: typeof j.verificationToken === 'string' ? j.verificationToken : undefined });
  };

  const emailUnavailable = providers !== null && !providers.email.available;
  const oauthAvailable = !!(providers?.google.available || providers?.discord.available);
  const oauthNeedsVerification = !!(
    (providers?.google.configured && !providers.google.tested)
    || (providers?.discord.configured && !providers.discord.tested)
  );

  if (verification) {
    return <main className="auth-wrap"><div className="auth-card auth-card-pro">
      <Link className="brand center" href="/"><img src="/her9al-logo.jpg" alt="HER9AL"/><span>HER9AL</span></Link>
      <h1>Check your email.</h1>
      <p>Your account was created for <strong>{verification.email}</strong>. Verify the address before signing in.</p>
      {verification.token ? <>
        <div className="error-box">
          Local development has no email delivery provider, so this one-time verification link is shown here. It is never returned in production.
        </div>
        <Link className="primary square inline-btn" href={`/verify-email?token=${encodeURIComponent(verification.token)}`}>Verify email now</Link>
      </> : <p>Open the verification link sent to your inbox, then return to login.</p>}
      <small>Already verified? <Link href="/login">Login</Link></small>
    </div></main>;
  }

  return <main className="auth-wrap"><div className="auth-card auth-card-pro">
    <Link className="brand center" href="/"><img src="/her9al-logo.jpg" alt="HER9AL"/><span>HER9AL</span></Link>
    <h1>Create account.</h1>
    <p>Email & password, or create your account instantly with Google / Discord.</p>
    {providers && emailUnavailable && (
      <div className="error-box">
        {providers.email.error || `Email account creation is not configured on this server. Missing: ${providers.email.missing?.join(', ') || 'Supabase settings'}.`}
      </div>
    )}
    {error && <div className="error-box">{error}</div>}
    <form className="auth-form" onSubmit={submit}>
      <label>Display name<input value={name} onChange={e=>setName(e.target.value)} maxLength={50} placeholder="Your producer / artist name"/></label>
      <label>Email<input type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} required/></label>
      <label>Password<input type="password" autoComplete="new-password" minLength={8} value={password} onChange={e=>setPassword(e.target.value)} required/></label>
      <label>Confirm password<input type="password" autoComplete="new-password" minLength={8} value={confirm} onChange={e=>setConfirm(e.target.value)} required/></label>
      <button className="primary square" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
    </form>
    {oauthAvailable && <div className="auth-divider"><span>OR</span></div>}
    {providers?.google.available && <a href="/api/auth/google" className="oauth">Sign up with Google</a>}
    {providers?.discord.available && <a href="/api/auth/discord" className="oauth">Sign up with Discord</a>}
    {providers && !oauthAvailable && <p className="auth-note">Google and Discord sign-up are not enabled on this deployment.</p>}
    {oauthNeedsVerification && <p className="auth-note">OAuth credentials are present but not verified. Complete a real test sign-in, then set <code>GOOGLE_OAUTH_VERIFIED=true</code> or <code>DISCORD_OAUTH_VERIFIED=true</code> and restart.</p>}
    <small>Already have an account? <Link href="/login">Login</Link></small>
  </div></main>;
}
