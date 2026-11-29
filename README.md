# HER9AL Beat Store V4 — Complete

V4 fixes the missing post-login experience and turns the project into a real beat-store foundation:

- Direct Google + Discord OAuth (no Supabase Auth redirect dependency)
- Persistent HER9AL user account in `app_users`
- Login button becomes profile menu after login
- Editable display name/avatar
- `My Beats` library with permanent purchase history
- Paid master re-download using short-lived signed URLs
- Dynamic public beat catalog from database
- Admin beat upload: cover, preview, private master, BPM/key/mood/price/license
- Admin users/roles panel
- Private master storage; public cover/preview storage
- Stripe Checkout-ready card payment flow + webhook
- Responsive black / white / neon-red HER9AL design

## IMPORTANT: run the new SQL
Supabase → SQL Editor → New query → paste `supabase/schema.sql` → Run.
Expected: Success.

## Vercel environment variables
Keep your existing variables and add:

- `SUPABASE_SERVICE_ROLE_KEY` — Supabase Settings → API Keys → secret key. Accepts the new `sb_secret_...` format or a legacy `service_role` JWT. **Server-only. Never prefix with NEXT_PUBLIC.**
- `SUPABASE_SECRET_KEY` — optional new-name alias for the same server key. If both names are set, `SUPABASE_SERVICE_ROLE_KEY` wins.
- `OWNER_EMAIL` — the exact Google/Discord email that should automatically become Owner on first login.

Existing direct-login variables:
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — accepts the new `sb_publishable_...` format or a legacy `anon` JWT
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — optional new-name alias. If both browser names are set, `NEXT_PUBLIC_SUPABASE_ANON_KEY` wins.
- `SUPABASE_URL` — same Project URL, used by server-only database routes
- `AUTH_SECRET`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `DISCORD_CLIENT_ID`
- `DISCORD_CLIENT_SECRET`

The installed `@supabase/supabase-js` version recognizes `sb_publishable_...` and `sb_secret_...` keys. A legacy JWT is still accepted. A publishable/anon key in the server slot is rejected, and a secret/service-role key in any `NEXT_PUBLIC_` variable is rejected without echoing the value. Run `npm run check:supabase` to verify presence and format without printing key values.

OAuth buttons are hidden until the provider credentials exist **and** a real sign-in has succeeded, after which set `GOOGLE_OAUTH_VERIFIED=true` or `DISCORD_OAUTH_VERIFIED=true`. Credentials alone are not treated as tested.

Optional live card payments:
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `STORE_CURRENCY=usd`

If payment variables are missing, the rest of the website still works; checkout shows that payments are not configured instead of pretending a payment succeeded.

Optional Distribution preview (default off):
- `DISTRIBUTION_ENABLED=true` — exact server-only value; unset or any other value returns 404 for Distribution pages/APIs and hides all promotion.
- Never use a `NEXT_PUBLIC_DISTRIBUTION` flag. Browser code reads the resolved boolean from `/api/public-config` (`no-store`).
- Distribution remains manual-delivery only: no provider is contacted and no DSP/store placement is claimed. New G1.1–G1.6 drafts (`supabase/v13_*`–`v18_*`) were NOT APPLIED; the applied state of the pre-existing `v10`–`v12` files in any live environment is unknown (`O-04`) and must be confirmed before any migration work.

## Local startup and verification

```powershell
npm ci
npm test
npx tsc --noEmit
npx eslint .
npm run build
npm run test:smoke
npm run dev
```

`npm run dev` starts `http://localhost:3000`. Point `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_URL` and the server-only keys at an authorized isolated project; never run any `supabase/*.sql` draft against Production. The smoke test starts its own local Next server with dummy credentials, verifies the default-off 404 gate, a real `.env.local`, protected APIs, auth-configuration errors and Beatstore routes, and stops them automatically.

### Local authentication (`/signup`, `/login`)

Email/password registration uses Supabase Postgres plus a server-only service-role client, scrypt password hashes and a signed `her9al_session` cookie. Supabase Auth is not the email backend. The exact values, dashboard locations, schema order, verification flow and OAuth test rule are in [`AUTH_SETUP.txt`](AUTH_SETUP.txt).

The minimum server-only variables for email auth are:

```text
NEXT_PUBLIC_SUPABASE_URL=https://YOURPROJECT.supabase.co
SUPABASE_URL=https://YOURPROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sb_secret_YOUR_SECRET_KEY
AUTH_SECRET=YOUR_LONG_RANDOM_VALUE
```

`SUPABASE_SERVICE_ROLE_KEY` accepts either the new `sb_secret_...` secret key or a legacy `service_role` JWT. Add `NEXT_PUBLIC_SUPABASE_ANON_KEY` (new `sb_publishable_...` key or legacy anon JWT) for the browser Supabase client. Keep every secret/service-role key out of `NEXT_PUBLIC_` variables. After editing `.env.local`, stop and restart Next. `/api/auth/providers` reports which variables are missing without returning secret values; signup and login return the same actionable names instead of the old generic unavailable message.

In local development the signup response includes a one-time verification token and the page links to `/verify-email`; production intentionally omits that token and still requires an authorized email-delivery provider.

### Local Distribution (`/distribution`)

Run the server from the project directory that contains `package.json`, `middleware.ts` and `app/distribution/page.tsx`. If port 3000 is already owned by an older copy, stop it or use another port.

```powershell
cd C:\Users\user\Downloads\HER9AL-GITHUB
npm ci

# Create .env.local in this exact directory with this exact line:
#   DISTRIBUTION_ENABLED=true
notepad .env.local

npm run dev -- -p 3000
```

Then open `http://localhost:3000/distribution` and verify `http://localhost:3000/api/public-config` returns `{"distributionEnabled":true}`. `.env.local` is gitignored and is never included in the ZIP.

**RESTART REQUIRED:** Next reads `.env.local` when the server starts. If you create or edit it while `next dev` is running, `/api/public-config` may show the new value while middleware still returns 404. Stop the server with `Ctrl+C` and run `npm run dev -- -p 3000` again. To keep Beatstore-only behavior, delete the line or set it back to empty and restart. Never set `NEXT_PUBLIC_DISTRIBUTION` or change a remote deployment setting.

## Google redirect
`https://her9al-beatstore.vercel.app/api/auth/google/callback`

## Discord redirect
`https://her9al-beatstore.vercel.app/api/auth/discord/callback`

## First owner login
Set `OWNER_EMAIL` in Vercel to your login email, redeploy, then log out/log back in once. The account becomes `owner` automatically and can access `/admin`.

## Upload safety
Upload a shortened/watermarked MP3 as the preview. Upload the WAV/ZIP master separately. The master is stored in the private `beat-masters` bucket and is never exposed in the public catalog. Paid users receive a 60-second signed download URL.

No website can technically prevent someone from recording audio they can hear. Keeping masters private and only streaming a preview is the meaningful protection.
