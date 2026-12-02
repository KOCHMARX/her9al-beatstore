# HER9AL PKCE forensic diagnostics (TEMPORARY; no values; NOT DEPLOYED)

## Safe diagnostic code added
- `lib/pkce-diagnostics.ts`: `pkceStorageKey`, `pkceVerifierCookieName`, `cookiePresent`, `diagId`. Names/flags only.
- `app/login/page.tsx`: `HER9AL_PKCE_DIAG` `{id, phase:'oauth_initiation_returned', verifierCookieName, verifierCookieExists}`; `signInWithOAuth(... skipBrowserRedirect:true)` then `window.location.assign(data.url)`. `diagId` in `sessionStorage`. No value.
- `app/auth/callback/page.tsx`: `phase:'callback_entered'`, `urlPath`, `queryHasCode`, `verifierCookieInBrowser`, `verifierCookieName`, `id`. No `code` logged.
- `app/auth/callback/actions.ts`: server action `phase:'server_action'`, `verifierCookieInCookieStore`, `verifierCookieInIncomingHeader`, `verifierCookieName`, `expectedStorageKey`, `exchangeStarting`, `phase:'exchange_result'` `ok`, `errorName`, `category`, `phase:'exchange_throw'`. No `code`, token, header value, secret.
- `id` correlates; not user id. No secret.

## Expected verifier name
`sb-<project-ref>-auth-token-code-verifier`, here `sb-kexsqnidatfbzcflilrn-auth-token-code-verifier` (+ `.N` chunks). Storage key `sb-kexsqnidatfbzcflilrn-auth-token`. Not a secret.

## Browser network evidence (DevTools; REDACT; do not save shared HAR)
1. `/login`, clear site cookies for `her9al-beatstore.vercel.app`, filter `code-verifier`. Click Google.
2. **Supabase OAuth response** `kexsqnidatfbzcflilrn.supabase.co/auth/v1/authorize...` → `Set-Cookie` on `her9al-beatstore.vercel.app`? Verifier is app-domain cookie set by `@supabase/ssr` **before** Google, not necessarily Supabase response. Check `Set-Cookie: sb-kexs...-auth-token-code-verifier=...; Path=/; SameSite=Lax`. **Do not share value.**
3. **Redirect back** `https://her9al-beatstore.vercel.app/auth/callback?code=...`. Check Cookie request header contains `sb-kexs...-auth-token-code-verifier` (not value). Check no middleware removal. `code` never shared.
4. **Subsequent server-action POST** `/auth/callback` `Next-Action`; check same-origin Cookie header includes verifier name. Server `verifierCookieInCookieStore` + `verifierCookieInIncomingHeader`.
5. **Set-Cookie responses** returned from server action; don't share values.

## Interpretation
- No verifier after `oauth_initiation_returned` → browser storage issue.
- Browser has, callback `verifierCookieInBrowser` true but `verifierCookieInIncomingHeader` false → domain/path/SameSite/browser restriction.
- Incoming true but `verifierCookieInCookieStore` false → Next server action `cookies()` parsing/order.
- `verifierCookieInCookieStore` true + `expectedStorageKey` matches `sb-kexsqnidatfbzcflilrn-auth-token` but Supabase `pkce` error → storage key/client config/cookie parsing inside `@supabase/ssr`.
- Multiple exchange `phase:'exchange_result'`/`exchange_throw` for same `id` → duplicate (`startedRef` should prevent).
- **No architecture change until evidence.** Real end-to-end test still required. Not deployed.
