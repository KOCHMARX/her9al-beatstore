// Temporary, non-secret PKCE diagnostics. Names/flags only; never values,
// codes, tokens, headers, or env. Nothing here changes auth behavior.
export function pkceStorageKey(supabaseUrl: string): string {
  try { return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`; }
  catch { return 'sb-unknown-auth-token'; }
}

export function pkceVerifierCookieName(supabaseUrl: string): string {
  return `${pkceStorageKey(supabaseUrl)}-code-verifier`;
}

// Cookie `value` is never read for output; only NAME presence.
export function cookiePresent(cookieHeaderOrDocumentCookie: string, name: string): boolean {
  return cookieHeaderOrDocumentCookie
    .split(';')
    .map(s => s.trim().split('=')[0])
    .some(n => n === name || n.startsWith(`${name}.`));
}

export function diagId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'diag-no-uuid';
}
