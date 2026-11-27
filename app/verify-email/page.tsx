'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';

type Status = 'idle' | 'verifying' | 'success' | 'error';

export default function VerifyEmail() {
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');

  const verify = useCallback(async (value: string) => {
    const clean = value.trim();
    if (!clean) {
      setStatus('error');
      setMessage('Enter the verification token from your signup response or email.');
      return;
    }
    setToken(clean);
    setStatus('verifying');
    setMessage('');
    const response = await fetch('/api/auth/email/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: clean }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      setStatus('error');
      setMessage(body.error || 'Could not verify this email.');
      return;
    }
    setStatus('success');
    setMessage('Email verified. Your session is ready; redirecting to your profile…');
    window.setTimeout(() => { window.location.href = '/profile'; }, 900);
  }, []);

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('token') || '';
    if (initial) void verify(initial);
  }, [verify]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void verify(token);
  };

  return <main className="auth-wrap"><div className="auth-card auth-card-pro">
    <Link className="brand center" href="/"><img src="/her9al-logo.jpg" alt="HER9AL"/><span>HER9AL</span></Link>
    <h1>Verify email.</h1>
    <p>Confirm the address attached to your HER9AL account.</p>
    {message && <div className={status === 'error' ? 'error-box' : 'status-msg'}>{message}</div>}
    {status !== 'success' && <form className="auth-form" onSubmit={submit}>
      <label>Verification token<input value={token} onChange={e => setToken(e.target.value)} autoComplete="one-time-code" placeholder="Paste the one-time token"/></label>
      <button className="primary square" disabled={status === 'verifying'}>{status === 'verifying' ? 'Verifying…' : 'Verify email'}</button>
    </form>}
    <small>Already verified? <Link href="/login">Login</Link></small>
  </div></main>;
}
