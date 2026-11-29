# HER9AL Distribution implementation progress (v2 authorization)

This is the live resume record for the v2 software-development authorization. It is intentionally kept outside `docs/her9al-g0/`; the ten G0 reports remain uncommitted and read-only.

## 0. Baseline and resume state

| Item | Value |
|---|---|
| Baseline branch | `feature/distribution-room` |
| Baseline HEAD | `5617d18f96b7333e2e3a17f509b3608232c5a62b` (`fix: keep stale reasons out of release audit notes`) |
| Baseline Git status | `## feature/distribution-room`; `?? docs/` only; no tracked or staged changes |
| Local branches | `checkpoint/restored-no-dj c90bec5`; `distribution-preview ca865df` (behind origin by 1); `feature/distribution-room 5617d18`; `main 917f506` |
| Remote | `https://github.com/KOCHMARX/her9al-beatstore.git` (no fetch/push/merge/deletion performed) |
| Hooks | No active Git hooks; `core.hooksPath` empty |
| Environment files in repository | `.env.example` only; no `.env*` value was read, printed, copied, or stored |
| G0 SHA-256 backup | `C:\Users\user\Documents\HER9AL-G0-Backups\g0-20261127-043619` with `_SHA256_MANIFEST.txt`; `BACKUP_VERIFIED_MISMATCHES=0` at creation |
| Isolated test copy | `C:\Users\user\AppData\Local\Temp\opencode\her9al-v2-baseline-20261127-043917` (excluding `.git`, `.vercel`, `.next`, `.env*`; `ENV_FILES=0`, `VERCEL_DIRS=0`) |
| Finding-ID confirmation | All 26 IDs confirmed in `02-security.md`: `2.1–2.7`, `3.1–3.11`, `3A.1–3A.8`; no missing, duplicate, or renamed ID; descriptions match `00-summary.md` §2B |

## 1. Conflicts handled

| Conflict | Handling |
|---|---|
| `00-summary.md` §6.7 says no commits; v2 master authorization explicitly supersedes the NO COMMITS rule and permits local commits on `feature/distribution-room`. | v2 governs commits. To retain the addendum safeguard, a patch including new files and its SHA-256 is also written to a new folder outside the repository after each increment. No push, force-push, merge, branch deletion, history rewrite, `reset --hard`, `clean`, stash, or destructive checkout/restore is used. |
| §6.7 names findings `3.4` and `3.9` out of scope; v2 says cover all findings. | Stricter external gates govern: `3.4` (lawyer-reviewed legal/process documents) and `3.9` (real royalty/payout results) remain `BLOCKED` for real acceptance. Inert, non-live mechanics and tests may be added, but no real split, rate, tax position, payout, filing, or legal claim is asserted. |
| v2 allows dependency installs from the configured registry when necessary; §6.7 forbids new/updated dependencies. | Stricter rule governs: no dependency is added, removed, upgraded, or downgraded without fresh approval. No install is performed. |
| G0 proposed G1.1–G1.4 only; v2 authorizes G1.1–G1.6. | v2 governs scope. G1.5/G1.6 are additive, inert, server-flag-gated, and fail closed; they do not claim provider delivery, DSP agreements, real royalties, or payouts. |
| §6.7 says no database may receive a migration; v2 allows additive-only migrations on a new disposable local DB. | Stricter rule governs: no migration is applied to any database. New session/bootstrap/token paths fail closed when their additive objects are absent; deployment is not authorized. DB-dependent proofs (RLS, atomicity, concurrency, constraints) are `IMPLEMENTED — NOT VERIFIED`, never `FIXED`. Mocks do not prove database behaviour. |
| §6.7 says no code should break the current schema before its migration; G1.1 requires server-side session revocation tables. | No migration was applied and no deployment is authorized. The new `dist_sessions` lookup rejects tokens closed if the table is absent rather than granting access; full runtime acceptance is deferred to the separately approved G2 migration gate. |
| §6.7 says no code should break the current schema before its migration; G1.2 requires atomic status+audit RPCs. | No migration was applied and no deployment is authorized. Release create/status routes fail closed with a 503 when `v14_g12_workflow.sql` is absent; they do not fall back to best-effort audit writes. Full runtime acceptance is deferred to the separately approved G2 migration gate. |
| §6.7 says no code should break the current schema before its migration; G1.3 requires a verified asset registry, private rights-evidence claims and ISRC format constraints. | No migration was applied and no deployment is authorized. Upload, submit, rights-submission and rights-decision paths fail closed with a 503 when their additive objects/RPCs are absent. ISRC allocation state is separated from structural format and is never inferred from a curated prefix list. `supabase/v15_g13_asset_rights.sql` and `supabase/v15_g13_bucket_mime.sql` are unapplied drafts; database/storage/concurrency proofs remain `IMPLEMENTED — NOT VERIFIED`. |

## 2. Environment/service preflight

Inspected in the isolated copy before any test or build:

- `package.json` scripts: `dev`, `build`, `start`, `test`, `test:smoke`; no root `preinstall`, `install`, or `postinstall` hook. A lockfile-only transitive package named `napi-postinstall` is present; no install command was run.
- `npm test`: Node built-in test runner with TypeScript stripping; tests use in-memory `tests/fake-db.ts`; no `.env*`, no `.vercel`, no remote database, no Stripe live mode, no storage, and no provider call. **RUN**.
- `npx tsc --noEmit` and `npx eslint .`: local compiler/linter only, no service loading. **RUN**.
- `npm run build`: Next.js production build. All DB-backed pages are `force-dynamic`; no `.env*` was present, and DB/Stripe/distributor variables were explicitly cleared in the shell process only. No secret value was printed or stored. **RUN** (no external service contacted).
- `npm run test:smoke`: starts a local `next start` server on `127.0.0.1` with empty DB variables and fake non-secret auth/OAuth/webhook values; it checks local pages/APIs and rejects invalid OAuth/webhook requests. No external service is required. **RUN**.

## 3. Baseline verification results

| Check | Result |
|---|---|
| `npm test` | PASS — 44 tests, 44 pass, 0 fail, 0 skipped, 2719.108 ms |
| `npx tsc --noEmit` | PASS — exit 0 |
| `npx eslint .` | PASS — exit 0 |
| `npm run build` | PASS — exit 0; 40 static/dynamic routes; two pre-existing `autoprefixer` warnings for `end` value in `app/globals.css` |
| `npm run test:smoke` | PASS — 10 pages, protected APIs, OAuth state, CSRF, webhook, headers |
| Beatstore 44-test baseline | PASS and preserved before changes |
| Design-token guard | PASS (`tests/design-policy.test.ts`) |

## 3A. G1.1 verification results

| Check | Result |
|---|---|
| `npm test` | PASS — 64 tests, 64 pass, 0 fail, 0 skipped (baseline 44 preserved) |
| `npx tsc --noEmit` | PASS — exit 0 |
| `npx eslint .` | PASS — exit 0 |
| `npm run build` | PASS — exit 0; 45 static/dynamic routes; 0 warnings after replacing the two pre-existing `end` values with `flex-end` in `app/globals.css` |
| `npm run test:smoke` | PASS — “Integration smoke passed: 10 pages, protected APIs, OAuth state, CSRF, webhook, and headers.” |
| Beatstore regression | PASS — new `tests/beatstore-routes.test.ts` case proves an owner role cannot bypass paid/refunded entitlement rules; all prior Beatstore tests pass |
| Named G1.1 tests | PASS — `tests/role-policy.test.ts`, `tests/db-policy.test.ts`, `tests/api-security.test.ts`, `tests/api-contracts.test.ts`, `tests/security.test.ts`, `tests/oauth.test.ts` |
| DB-dependent proof | `IMPLEMENTED — NOT VERIFIED` — `supabase/v13_g11_security.sql` is an unapplied draft; no migration ran on any database |
| Generated build artefact | `next-env.d.ts` was restored byte-for-byte after `next build`; it is not part of the G1.1 patch |

## 3B. G1.2 verification results

| Check | Result |
|---|---|
| `npm test` | PASS — 77 tests, 77 pass, 0 fail, 0 skipped (G1.1's 64 tests preserved) |
| `npx tsc --noEmit` | PASS — exit 0 |
| `npx eslint .` | PASS — exit 0 |
| `npm run build` | PASS — exit 0; 45 static/dynamic routes; 0 warnings after environment variables were cleared in the shell only |
| `npm run test:smoke` | PASS — “Integration smoke passed: 10 pages, protected APIs, OAuth state, CSRF, webhook, and headers.” |
| Named G1.2 tests | PASS — `tests/release-transition.test.ts`, `tests/status-machine.test.ts`, `tests/distribution-routes.test.ts`, `tests/design-policy.test.ts` |
| Atomicity proof scope | `IMPLEMENTED — NOT VERIFIED` — fake-DB RPC tests prove routes make one call and fail closed; they do not prove PostgreSQL transaction rollback or trigger behaviour |
| Append-only proof scope | `IMPLEMENTED — NOT VERIFIED` — `supabase/v14_g12_workflow.sql` is an unapplied draft; no trigger was exercised against a real database |
| Storage policy proof scope | `IMPLEMENTED — NOT VERIFIED` for SQL/static probes only; live `storage.objects` RLS probes are `BLOCKED` until the separately authorized G2 gate |
| Status machines | PASS locally — exact review/delivery/takedown names and transitions from `07-ux.md` §9 are encoded in `lib/status-machine.ts` and reflected in `STATUS_LABEL`, admin options, and the admin queue response |
| Beatstore regression | PASS — all Beatstore and design-token tests remain green |

## 3C. G1.3 verification results

| Check | Result |
|---|---|
| `npm test` | PASS — 90 tests, 90 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, 3167.6414 ms (G1.2's 77 tests preserved; 13 named G1.3 tests added) |
| `npx tsc --noEmit` | PASS — exit 0 |
| `npx eslint .` | PASS — exit 0 |
| `npm run build` | PASS — exit 0; 47 static/dynamic routes; 0 warnings in the final environment-cleared run; `next-env.d.ts` was regenerated by `next build` and restored byte-for-byte to SHA-256 `42F2417A1CF85D03A10379DF6333E1E7C49A62D7100FD03E9035E091AF25ADFE` |
| `npm run test:smoke` | PASS — “Integration smoke passed: 10 pages, protected APIs, OAuth state, CSRF, webhook, and headers.” |
| Named G1.3 tests | PASS — `tests/g13-distribution-gates.test.ts`: audio/cover/artist byte signatures, renamed HTML/SVG/GIF rejection, canonical MIME and size, owner-scoped duplicate/concurrent registry writes, registry mismatch and query failure, ISRC 12-character format/allocation-state/duplicate detection, checkbox-only submit denial, private rights evidence and fail-closed RPC, duplicate evidence, staff/self-approval/invalid-state/audit-failure decisions, route identity guards, and additive public-bucket MIME declarations; `tests/isrc-allocation.test.ts` adds seven allocation-state regressions |
| Beatstore regression | PASS — all Beatstore, design-token and G1.1/G1.2 tests remain green; no existing test was removed or weakened |
| Verified upload proof scope | `IMPLEMENTED — NOT VERIFIED` — local byte/MIME/registry tests pass; no live storage, RLS, real database transaction or concurrent two-request race against PostgreSQL was exercised |
| Artist image proof scope | `IMPLEMENTED — NOT VERIFIED` — local magic-byte/dimension tests pass; live public-bucket behaviour was not read, changed or probed |
| Rights mechanics proof scope | `IMPLEMENTED — NOT VERIFIED` — fake-DB decision and fail-closed tests pass; real staff roles, row locks, append-only audit trigger and policy are not proven. Legal wording acceptance remains `BLOCKED` |
| ISRC proof scope | `IMPLEMENTED — NOT VERIFIED` — 12-character format, normalization, duplicate detection and allocation-state classification tests pass locally; no authoritative allocation source is available locally, so `VERIFIED`/`INVALID` evidence paths are mechanics only, and the submit guard depends on the unapplied registry/rights schema |
| Storage draft proof scope | `IMPLEMENTED — NOT VERIFIED` for additive SQL/static declarations only; live application and verification remain `BLOCKED` until the separately authorised G2 gate |
| Migration state | No migration was applied to any database; all `v13_*`, `v14_*` and `v15_*` SQL files remain unapplied drafts |

G1.3 changed files (explicit paths only; `next-env.d.ts` and `docs/her9al-g0/` were not changed or staged):

- `app/api/distribution/upload/route.ts` — replaces declaration-only signed uploads with server-side `File` byte receipt, canonical type/size checks and registry write.
- `app/api/distribution/artist/image/route.ts` — checks canonical MIME, real image signature and square dimensions before any public `release-art` write.
- `app/api/distribution/releases/route.ts` — normalises/validates ISRC on drafts, requires valid unique ISRCs, registered owned assets and staff-verified rights evidence before submit.
- `app/api/distribution/rights/route.ts` — owner-scoped evidence history and private evidence upload with rate limiting.
- `app/api/admin/distribution/rights/route.ts` — staff-only claim queue and decision endpoint.
- `app/distribution/studio/page.tsx` — multipart byte uploads, per-track ISRC input, rights-evidence upload/status and verified-rights submit gate.
- `lib/distribution.ts` — ISRC normalisation, ISO 3901 / IFPI 12-character structural validation, allocation-state classification from trusted evidence, and release-level duplicate check.
- `lib/distribution-assets.ts` — byte signatures, SHA-256 content addressing, registry registration, duplicate/concurrency handling, cleanup and ownership gate.
- `lib/distribution-rights.ts` — evidence byte checks, private hash-bound submission, staff/self-approval decision guard and verified-evidence lookup.
- `lib/storage-object.ts` — exports existing image dimension helper for the new byte verifier.
- `tests/fake-db.ts` — adds `in()` filters and in-memory upload/remove/download support for local regressions only.
- `tests/g13-distribution-gates.test.ts` — first 13 named G1.3 regressions, expanded to 18 by the earlier ISRC checksum correction.
- `tests/isrc-allocation.test.ts` — seven named allocation-state regressions added by the prefix-gate correction.
- `supabase/v15_g13_asset_rights.sql` — additive draft for assets, tracks, rights claims/audit, format-only ISRC constraint with no curated prefix gate, and fail-closed RPCs; NOT APPLIED.
- `supabase/v15_g13_bucket_mime.sql` — additive draft MIME/size declarations for every public bucket; NOT APPLIED.
- `docs/her9al-impl/storage-policy.md` — records the two unapplied G1.3 drafts.
- `docs/her9al-impl/PROGRESS.md` — this live v2 record.

## 3D. G1.3 ISRC corrective review

The original G1.3 claim of an ISO 3901 weighted mod-10 control character was wrong. ISRCs have exactly 12 positional characters and no derived control character. The correction keeps lowercase/space/hyphen normalisation, enforces positions 1–2 `A-Z`, 3–5 `A-Z` or `0-9`, 6–12 `0-9`, preserves identifier duplicate detection and keeps server-side submit enforcement. The conservative allocated-prefix gate initially added by this correction was itself corrected in section 3E and is no longer a rejection rule. No ISRC is generated or auto-assigned.

| Check | Result |
|---|---|
| `npm test` | PASS — 95 tests, 95 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, 7305.4017 ms in the final run (an earlier post-change run also passed in 2950.3715 ms; the prior 90-test G1.3 suite was preserved and one obsolete checksum test was replaced by six corrected named cases) |
| `npx tsc --noEmit` | PASS — exit 0 |
| `npx eslint .` | PASS — exit 0 |
| `npm run build` | PASS — exit 0; 47 static/dynamic routes; 0 warnings in the environment-cleared run; `next-env.d.ts` was regenerated and restored byte-for-byte to SHA-256 `42F2417A1CF85D03A10379DF6333E1E7C49A62D7100FD03E9035E091AF25ADFE` |
| `npm run test:smoke` | PASS — “Integration smoke passed: 10 pages, protected APIs, OAuth state, CSRF, webhook, and headers.” |
| Beatstore regression | PASS — all prior Beatstore, design-token, G1.1, G1.2 and non-ISRC G1.3 tests remain green; no unrelated test was weakened |
| Derived-control removal | PASS — named static tests reject `checkDigit`, `check_digit`, `checksum`, `weighted` and `mod-10` in the TypeScript validator and SQL draft |
| Prefix evidence | Superseded by section 3E — the locally curated prefix list is no longer used as a rejection gate. Current official IFPI allocation evidence remains `BLOCKED` without remote access, so no live `VERIFIED`/`INVALID` decision is claimed |

Corrective files: `lib/distribution.ts`, `supabase/v15_g13_asset_rights.sql`, `app/distribution/studio/page.tsx`, `tests/g13-distribution-gates.test.ts`, `docs/her9al-impl/PROGRESS.md`. Reviewed without change: `app/api/distribution/releases/route.ts` and `lib/distributor.ts`, because they consume the corrected validator and do not generate identifiers.

## 3E. G1.3 ISRC allocation-state correction

The locally curated prefix allowlist was not authoritative and must not reject a structurally valid ISRC. It has been removed from `lib/distribution.ts` and from the unapplied `supabase/v15_g13_asset_rights.sql` constraint. Structural validation remains exactly 12 characters with positions 1–2 `A-Z`, 3–5 `A-Z` or `0-9`, and 6–12 `0-9`, after uppercase and space/hyphen normalisation. Allocation state is now a separate classification:

- Invalid format → rejected as `INVALID_FORMAT`.
- Valid format without authoritative evidence → accepted as `UNVERIFIED`.
- Valid format with authoritative server-side evidence → marked `VERIFIED`.
- Valid format with authoritative evidence confirming invalidity → rejected as `CONFIRMED_INVALID_ALLOCATION`.

Evidence must identify the same normalized ISRC and include authority, source and ISO timestamp fields; arbitrary request-body evidence is not accepted by the release routes. No prefix, checksum or local list is used to infer allocation, and no ISRC is invented or auto-assigned.

| Check | Result |
|---|---|
| `npm test` | PASS — 102 tests, 102 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, 3710.8916 ms in the final run (an earlier post-change run also passed in 5069.696 ms; the prior 95-test suite was preserved and seven named allocation-state tests were added) |
| `npx tsc --noEmit` | PASS — exit 0 |
| `npx eslint .` | PASS — exit 0 |
| `npm run build` | PASS — exit 0; 47 static/dynamic routes; 0 warnings in the environment-cleared run; `next-env.d.ts` was regenerated and restored byte-for-byte to SHA-256 `42F2417A1CF85D03A10379DF6333E1E7C49A62D7100FD03E9035E091AF25ADFE` |
| `npm run test:smoke` | PASS — “Integration smoke passed: 10 pages, protected APIs, OAuth state, CSRF, webhook, and headers.” |
| Allocation mechanics | `IMPLEMENTED — NOT VERIFIED` — evidence-based `VERIFIED`/`INVALID` states are proven by local named tests only; no official allocation lookup was contacted and no evidence is generated by HER9AL |
| Duplicate and submit guards | PASS locally — normalized duplicate detection and server submit guard remain enforced; the submit path itself remains DB-dependent with the registry/rights schema unapplied |

Corrective files: `lib/distribution.ts`, `supabase/v15_g13_asset_rights.sql`, `app/distribution/studio/page.tsx`, `tests/g13-distribution-gates.test.ts`, `tests/isrc-allocation.test.ts`, `docs/her9al-impl/PROGRESS.md`. Reviewed without change: `app/api/distribution/releases/route.ts` and `lib/distributor.ts`, because they consume the corrected validator, do not accept client-supplied allocation evidence and do not generate identifiers.

## 3F. G1.4 pre-coding scope record

| Item | Recorded value |
|---|---|
| Authorization | Fresh owner authorization for G1.4 only. G1.5/G1.6 are not started. Local commits on `feature/distribution-room` are allowed; no push, merge, deployment, remote-setting change, migration application, secret read, dependency change, provider contact, live money, payout, filing, or Production access. |
| Pre-coding Git state | Branch `feature/distribution-room`; HEAD `55a42501de7b8bd5c49701bdd8ec8170b83f08e4`; status `## feature/distribution-room` plus untracked `docs/her9al-g0.zip` and `docs/her9al-g0/`; local branches `checkpoint/restored-no-dj`, `distribution-preview`, `feature/distribution-room`, `main`. |
| G0 integrity | 10/10 authoritative report SHA-256 hashes match `C:\Users\user\Documents\HER9AL-G0-Backups\g0-20261127-043619\_SHA256_MANIFEST.txt`; 0 mismatches. G0 ZIP and reports were not changed or staged. |
| Finding IDs | `2.7` webhook event-ID dedupe; `3.6` and `3A.3` refund/expired entitlement revocation; `3.7` global exclusive-license lock; `3.10` free-claim idempotency; `3A.7` Stripe signature/idempotency-key coverage. Scope comes from `02-security.md` §3B/§3C, `03-database.md` §8, and `08-test-release.md` §8A/§9. Findings `3.4` and `3.9` stay deferred; `3A.8` stays partial/G2. |
| Objectives | Insert-first `webhook_events(event_id)` claim with payload hash and recorded result; replay-safe fulfilment with amount/status guards; signed `charge.refunded` and `checkout.session.expired` handling that removes paid entitlement; global exclusive-beat conflict check with an additive DB constraint design; insert-first free-claim idempotency with an additive DB constraint design; Stripe helper/idempotency-key coverage without changing dependencies. |
| Dependencies preserved | G1.1 auth/CSRF/rate-limit/error policy, G1.2 atomic status+audit and fail-closed RPC pattern, G1.3 upload/rights/ISRC gates, the 102-test baseline, Beatstore paid entitlement rules, and the single-app/single-auth invariant. |
| Expected files | `lib/webhook-events.ts`, new `lib/stripe-webhook.ts`, new `lib/beatstore-idempotency.ts`, `app/api/stripe/webhook/route.ts`, `app/api/checkout/route.ts`, `lib/beatstore-routes.ts`, `tests/fake-db.ts`, `tests/security.test.ts`, `tests/beatstore-routes.test.ts`, new `supabase/v16_g14_beatstore_integrity.sql`, `docs/her9al-impl/PROGRESS.md`. |
| Named tests | `tests/security.test.ts`: replayed event yields one ledger row and zero second order effects; refund sets `refunded` and blocks master download; expired checkout grants no entitlement; signatures accept valid/reject invalid; duplicate event IDs are rejected; checkout sends an idempotency key. `tests/beatstore-routes.test.ts`: concurrent exclusive claims yield one winner; concurrent free claims yield one entitlement and one ledger effect. |
| External/DB blockers | No live Stripe, Supabase, storage, provider, or email access. No migration is applied; RLS, unique constraints, triggers, and atomicity are `IMPLEMENTED — NOT VERIFIED`. Official Stripe SDK migration remains `BLOCKED` without dependency approval, so coverage is limited to the existing hand-rolled signature helper plus server idempotency keys and pinned API version. Live-money behaviour, payouts, legal terms, and tax filings remain out of scope. |
| Status policy | Only `FIXED — IMPLEMENTED AND VERIFIED`, `IMPLEMENTED — NOT VERIFIED`, `BLOCKED`, and `NOT IMPLEMENTED` are used. Local mocks never claim DB or provider verification. |

## 3G. G1.4 implementation evidence

| Check | Result |
|---|---|
| Failing-first proof | Before implementation, `npm test` failed with `ERR_MODULE_NOT_FOUND` for the new webhook/idempotency modules plus four named failures. Implementation was written only after those regressions existed; no test was weakened to obtain a pass. |
| `npm test` | PASS — 110 tests, 110 pass, 0 fail in the final run (the 102-test G1.3 baseline was preserved and eight named G1.4 regressions were added). |
| `npx tsc --noEmit` | PASS — exit 0. |
| `npx eslint .` | PASS — exit 0. |
| `npm run build` | PASS — exit 0; 47 static/dynamic routes; 0 warnings in the environment-cleared run; `next-env.d.ts` was regenerated by `next build` and restored byte-for-byte to SHA-256 `42F2417A1CF85D03A10379DF6333E1E7C49A62D7100FD03E9035E091AF25ADFE`. |
| `npm run test:smoke` | PASS — “Integration smoke passed: 10 pages, protected APIs, OAuth state, CSRF, webhook, and headers.” The first smoke run exposed a regression: the new route constructed the privileged DB client before checking the signature and returned 500 instead of 400. Signature-first ordering was restored in the route; the shared helper still re-verifies every signed event. |
| Replay / refund / expiry | `IMPLEMENTED — NOT VERIFIED` — named fake-DB tests prove one ledger row and one order transition for a replay, `refunded` status with master download blocked, and an expired checkout that leaves no entitlement. Real unique-constraint, RLS and atomic audit behaviour is unverified because V16 is unapplied. |
| Exclusive / free claims | `IMPLEMENTED — NOT VERIFIED` — named concurrent fake-DB tests prove one exclusive winner plus a global beat conflict, and one free-claim entitlement plus one ledger effect. Real DB-level serialization and uniqueness are unverified. |
| Stripe helper / keys | `IMPLEMENTED — NOT VERIFIED` — local tests prove valid/invalid signature handling, duplicate event-ID rejection, payload hashing, one provider call for a repeated checkout key, a pinned `Stripe-Version`, and server-derived claim keys. Live Stripe TEST behaviour is unavailable; the official SDK/webhook helper is `BLOCKED` without dependency approval. |
| SQL draft | `supabase/v16_g14_beatstore_integrity.sql` is an ADDITIVE, NOT APPLIED draft containing `uq_webhook_events_event_id`, `uq_exclusive_license_active_beat`, `uq_free_claim_user_license`, claim-key uniqueness, RLS/GRANTs and append-only audit triggers. A named static test asserts those objects and rejects destructive migration operations in the draft. |
| Boundaries | No push, merge, deployment or remote-setting change; no migration applied; no secret, live provider, storage, database, payment, payout, dependency or environment change. G0 reports and ZIP remain untouched and unstaged. Distribution remains flag-gated and unpriced; G1.1–G1.3 behaviour is preserved. |

Changed files (explicit paths only): `app/api/checkout/route.ts`, `app/api/stripe/webhook/route.ts`, `lib/beatstore-idempotency.ts` (new), `lib/beatstore-routes.ts`, `lib/stripe-security.ts`, `lib/stripe-webhook.ts` (new), `supabase/v16_g14_beatstore_integrity.sql` (new), `tests/beatstore-routes.test.ts`, `tests/fake-db.ts`, `tests/security.test.ts`, `docs/her9al-impl/PROGRESS.md`. Reviewed without change: `lib/webhook-events.ts`, `app/api/library/claim-free/route.ts`, `app/api/library/download/route.ts` and `lib/distributor.ts`, which already enforce server identity/paid-status rules or consume the hardened helpers without generating entitlements.

## 3H. Final packaging: G1.5, G1.6 and independently fixable G0 gaps

This increment makes the single existing Distribution surface genuinely default-off, completes inert G1.5/G1.6 mechanics, and fixes independently verifiable workflow/docs gaps. All checks ran in the isolated copy `C:\Users\user\AppData\Local\Temp\opencode\her9al-final-20261127-181500` with all service/secret environment variables explicitly cleared in the shell process only.

| Check | Result |
|---|---|
| Failing-first proof | `C:\Users\user\AppData\Local\Temp\opencode\her9al-failing-first-test.txt` — `npm test` exited 1 with `ERR_MODULE_NOT_FOUND` for the new flag/delivery/royalty modules and named assertion failures before implementation. No test was removed or weakened to obtain a pass. |
| `npm test` | PASS — 134 tests, 134 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (the 110-test G1.4 baseline was preserved; 24 named regressions added); 4247.3967 ms in the isolated working copy and 7596.636 ms in the fresh committed-tree export. |
| `npx tsc --noEmit` | PASS — exit 0. `tsconfig.json` target moved from ES2017 to ES2020 so the integer-minor-unit `bigint` helpers compile under the project's own compiler settings. |
| `npx eslint .` | PASS — exit 0. |
| `npm run build` | PASS — exit 0; 48 static/dynamic routes; 0 warnings in the final environment-cleared run. |
| `npm run test:smoke` | PASS — “Integration smoke passed: default-off 404 gate, enabled 10 pages, protected APIs, OAuth state, CSRF, webhook, and headers.” Two local servers are exercised: one with the flag unset, one with `DISTRIBUTION_ENABLED=true`. |
| Default-off flag | `FIXED — IMPLEMENTED AND VERIFIED` for local routing/UI behavior — `middleware.ts` is the single server-enforced chokepoint for every Distribution page and API; absent/malformed values return an identical 404; `/api/public-config` exposes only a resolved boolean; navigation and homepage promotion are hidden. |
| G1.5 mechanics | `IMPLEMENTED — NOT VERIFIED` — `lib/distribution-delivery.ts` encodes the exact delivery state machine, validates manual package attempts, keeps them at `Awaiting provider`, accepts only signature-verified provider events, and never contacts a provider or asserts a DSP claim. `supabase/v17_g15_delivery_claims.sql` is an additive, NOT APPLIED draft. Real delivery is `BLOCKED` by `O-17`/`O-18`. |
| G1.6 mechanics | `IMPLEMENTED — NOT VERIFIED` — `lib/royalty-ledger.ts` uses signed bigint minor units, ROUND_HALF_UP once at the statement total, deterministic residual allocation, input-recorded FX IDs and idempotent ledger entries. `supabase/v18_g16_royalty_ledger.sql` is an additive, NOT APPLIED structure draft with no payout execution. Real royalty results, rates, FX, tax, thresholds and payouts remain `BLOCKED` by `O-12`/`O-14`/`O-17`/`O-20`/`O-21`. |
| Workflow bug fixes | `FIXED — IMPLEMENTED AND VERIFIED` for local behavior — `saveReleaseContent` preserves `changes_requested` through the one-RPC path instead of silently clearing status; `hasLiveStoreEvidence` requires real platform store evidence so a delivery attestation alone cannot mark a release `live`; staff rights decisions are reachable from the existing admin distribution queue. Each fix has a named regression in `tests/workflow-fixes.test.ts`. |
| SQL draft accuracy | `FIXED — IMPLEMENTED AND VERIFIED` for static text — `v13_*`–`v16_*` drafts are labelled `NON-DESTRUCTIVE DESIGN DRAFT` because they add objects and also alter existing policies/triggers; a named regression rejects the older inaccurate `NEW-OBJECT-ONLY` label. |
| Migration state | No migration was applied to any database. `v13_*`–`v18_*` are NOT APPLIED drafts; the applied state of pre-existing `v10`–`v12` files in a live environment is unknown (`O-04`) and must be confirmed before any future migration. |
| Beatstore preservation | PASS — all earlier Beatstore, auth, payment, refund, download, design-token and G1.1–G1.4 tests remain green; the smoke test still covers Beatstore pages, protected APIs, OAuth state, CSRF, webhook and headers. No Beatstore route, entitlement rule, file, dependency or storage behavior was changed. |
| Committed-tree verification | PASS — a fresh `git archive HEAD` export at `8df1f979` was rebuilt with copied `node_modules` and all five checks re-run with env cleared: `npm test` 134/134, `tsc`, `eslint`, `build`, `test:smoke` all exit 0. This proves the committed tree contains every required module, including `lib/distribution-flag.ts`. |
| Independent G0 gap review | A read-only re-audit of all 26 finding IDs found no further independently implementable code/docs/test gap available without live DB, provider, legal/tax, dependency or deployment access. Frozen G0 reports still say `DRAFT / NOT IMPLEMENTED`; they are the baseline, not current implementation status. |
| Boundaries | No push, merge, deployment or remote-setting change; no provider contact, legal/tax filing, real money movement, payout, dependency change, secret read or service access. G0 reports and ZIP were re-hashed: 10/10 match the manifest, 0 mismatches; `docs/her9al-g0.zip` remains `42FF7796A5BC8BF7E001648AD6BD1B32EE1347A777A6F3F52DD751A8E4FB8EDD`, untouched and unstaged. |

Changed files (explicit paths only): `.env.example`, `README.md`, `DISTRIBUTION_SETUP.txt`, `PRODUCTION_RELEASE.md`, `middleware.ts` (new), `tsconfig.json`, `app/api/public-config/route.ts` (new), `app/api/admin/releases/route.ts`, `app/api/distribution/releases/route.ts`, `app/admin/distribution/page.tsx`, `app/page.tsx`, `components/SiteHeader.tsx`, `lib/distribution-delivery.ts` (new), `lib/distribution-flag.ts` (new), `lib/royalty-ledger.ts` (new), `lib/release-transition.ts`, `lib/release-workflow.ts`, `supabase/v13_g11_security.sql`, `supabase/v14_g12_storage_policies.sql`, `supabase/v14_g12_workflow.sql`, `supabase/v15_g13_asset_rights.sql`, `supabase/v15_g13_bucket_mime.sql`, `supabase/v16_g14_beatstore_integrity.sql`, `supabase/v17_g15_delivery_claims.sql` (new), `supabase/v18_g16_royalty_ledger.sql` (new), `tests/distribution-flag.test.ts` (new), `tests/g15-delivery.test.ts` (new), `tests/g16-royalty-ledger.test.ts` (new), `tests/workflow-fixes.test.ts` (new), `tests/integration-smoke.mjs`, `tests/status-machine.test.ts`, `docs/her9al-impl/PROGRESS.md`.

## 3I. Distribution discoverability audit and navigation fix

This increment answers the follow-up report that the Distribution page could not be found. The App Router pages `/distribution`, `/distribution/studio` and `/admin/distribution` already existed at `e4d07345ad40aeb9ce7ea2ddafc49c02d9a62285`, with real components and APIs. They were intentionally hidden from the public website by the server-enforced `DISTRIBUTION_ENABLED` default-off 404 gate required by G0 `O-22`. The independently fixable defect was discoverability inside the signed-in shells: `/profile`, `/library` and `/admin` had no in-page Distribution entry when the flag was explicitly enabled. There was no wrong route, missing component, missing artist role, or authorization rule blocking a legitimate artist.

| Check | Result |
|---|---|
| Root cause | `FIXED — IMPLEMENTED AND VERIFIED` for discoverability — flag-hidden routes are unchanged; flag-aware links were added to the artist profile, library and admin dashboard. Disabled deployments still show no dead link. |
| Failing-first proof | `C:\Users\user\AppData\Local\Temp\opencode\her9al-nav-failing-first.txt` — `npm test` exited 1 before the fix with named assertion failures for the missing profile public-config integration and responsive navigation guard. No existing test was removed or weakened. |
| `npm test` | PASS — 143 tests, 143 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo; 5460.4403 ms in the final fresh export. The earlier 134-test baseline and all G1.1–G1.6 tests remain green; 9 named navigation/regression tests were added. |
| `npx tsc --noEmit` | PASS — exit 0. |
| `npx eslint .` | PASS — exit 0. |
| `npm run build` | PASS — exit 0, 48/48 static pages generated, 0 warnings. Two pre-existing `align-items:end` declarations were changed to the equivalent `flex-end` value to remove fresh-cache autoprefixer warnings without changing layout. |
| `npm run test:smoke` | PASS — “Integration smoke passed: default-off 404 gate, enabled 10 pages, protected APIs, OAuth state, CSRF, webhook, and headers.” |
| Navigation visibility | `FIXED — IMPLEMENTED AND VERIFIED` locally — `SiteHeader` keeps the public `/distribution`, artist `/distribution/studio` and staff `/admin/distribution` links flag-gated; role gating for the staff link is unchanged. Artist profile shows “Open Distribution Studio” only when enabled and an explicit “Distribution is currently unavailable” explanation when disabled. Library and admin dashboard links are flag-aware, and the admin link is also role-gated. |
| Disabled flag | PASS — flag unset/malformed continues to return one identical 404 for every Distribution page and API; `/api/public-config` reports `distributionEnabled: false`; homepage and navigation advertise nothing; `/profile` explains that submissions and store delivery are disabled. |
| Enabled local development | PASS — smoke starts a second local server with `DISTRIBUTION_ENABLED=true` only. All ten pages render, `/distribution` shows the release landing and honest manual-delivery/royalty wording, and unknown nested Distribution routes still 404. No remote deployment setting was changed. |
| Unauthorized users | PASS — protected Distribution/Beatstore APIs still return 401/403; the staff queue now shows a local 403 state for authenticated non-staff instead of redirecting them to `/login`. No API authorization was loosened. |
| Invalid routes | PASS — `/distribution/does-not-exist` is 404 with the flag both disabled and enabled. |
| Beatstore preservation | PASS — Beatstore pages, library downloads, profile, admin, checkout/refund tests, design-token guards and all earlier auth/payment regressions remain green. No Beatstore route, entitlement rule, dependency or storage behavior changed. |
| Exact URLs | Public landing: `/distribution`; artist workspace and status: `/distribution/studio`; staff queue: `/admin/distribution`. In this repository/deployment the flag remains **disabled**; the URLs resolve only when a safe local/Preview environment explicitly sets server-only `DISTRIBUTION_ENABLED=true`. |
| Provider/royalty honesty | Landing, studio and queue text state that delivery is manual through a licensed distributor, that no automatic DSP upload exists, and that royalty rates, statements, splits and payouts are not available or calculated here. No production readiness is claimed. |
| Commit evidence | Explicit-path commits: `172e6f878792bc200b66067c7491cb` (navigation, page copy, 403 state, regressions, smoke) and `c5bb7e062d366aa5fc717116daecdd12b60d0644` (warning-free CSS and static guard). Patches saved outside the repository with SHA-256 `6a9e6c8a3f5e5b766446756ebcb0fab0d68b8fc0eac03d956a66a6eff8ebcc5b` and `12e4ee81819358ba6bd5e1407b6d7d2da3c123850ebea1f57d5af01590cb78a4`. |
| Boundaries | No flag bypass, auth removal, API exposure, provider contact, production enablement, push, merge, deployment, remote-setting change, migration application, payment, payout, dependency change or secret access. G0 reports and ZIP were not modified or staged. |

Changed files (explicit paths only): `app/admin/distribution/page.tsx`, `app/admin/page.tsx`, `app/distribution/page.tsx`, `app/distribution/studio/page.tsx`, `app/globals.css`, `app/library/page.tsx`, `app/profile/page.tsx`, `tests/distribution-navigation.test.ts` (new), `tests/integration-smoke.mjs`, `docs/her9al-impl/PROGRESS.md`.

## 3J. Localhost / Distribution 404 diagnosis and local-config fix

The reported 404 was reproduced before any code change. The authoritative project is `C:\Users\user\Downloads\HER9AL-GITHUB` (`package.json`: `her9al-beatstore`, `next` dependency `^15.2.4`, installed runtime `15.5.29`, `dev: next dev`). The route files for `/`, `/distribution`, `/distribution/studio` and `/admin/distribution` all exist, and middleware matches every Distribution page/API.

The live `localhost:3000` server was **not** running from the authoritative project: PID 588 (child of PID 24276 / npm PID 17076) was started from the stale `C:\Users\user\Downloads\HER9AL-TEST` copy. That copy reported final HEAD `e4d07345...`, lacked `tests/distribution-navigation.test.ts`, and differed from the current repository in middleware and Distribution pages. It had no `.env.local`; `/api/public-config` returned `{"distributionEnabled":false}` and `/distribution` returned 404.

A second, independent cause was reproduced in an isolated copy of the delivered ZIP: after starting `next dev` with no flag, `/distribution` was 404; creating `.env.local` with `DISTRIBUTION_ENABLED=true` while the server was running changed `/api/public-config` to `true` but left `/distribution` at 404; only after stopping and restarting the server did `/distribution`, `/distribution/studio` and `/admin/distribution` return 200. Next takes a startup snapshot of the flag for middleware, so local config changes require a restart. A trial change to read the flag through the shared dynamic-key helper did not remove that snapshot; no gate was bypassed.

| Check | Result |
|---|---|
| Local config fix | `FIXED — IMPLEMENTED AND VERIFIED` locally — README and `DISTRIBUTION_SETUP.txt` now give the exact project directory, `.env.local` line, port check, restart rule and verification URLs. `.env.example` points to `.env.local` and restart. |
| Regression proof | `tests/integration-smoke.mjs` now starts an additional server from a real `.env.local` with the inherited process flag removed. It asserts `/api/public-config=true`, `/distribution` and `/distribution/studio` 200, studio/staff APIs 401/403, invalid routes 404, and Beatstore `/`, `/beats`, `/library`, `/profile` still 200. The temporary file is restored/deleted in `finally`. |
| Failing-first / reproduction | `C:\Users\user\Documents\HER9AL-FINAL-Evidence\localhost-reproduction.txt` records the stale PID, stale copy hashes, HTTP matrix and the no-restart vs restart behavior. The first new static test run failed until the docs said `RESTART REQUIRED` and used the exact setup wording; no existing test was weakened. |
| `npm test` | PASS — 144 tests, 144 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo; 3232.2397 ms in the final fresh export. |
| `npx tsc --noEmit` | PASS — exit 0. |
| `npx eslint .` | PASS — exit 0. |
| `npm run build` | PASS — exit 0, 0 warnings. |
| `npm run test:smoke` | PASS — “Integration smoke passed: default-off 404 gate, env.local enabled pages, protected APIs, OAuth state, CSRF, webhook, and headers.” |
| Disabled behavior | PASS — no `.env.local` still means 404 for every matched Distribution page/API and a hidden UI. |
| Security | PASS — middleware matcher, 404 response, protected APIs, owner/artist identity and staff authorization are unchanged. The fix does not expose Distribution when the flag is off. |
| Exact local commands | `cd C:\Users\user\Downloads\HER9AL-GITHUB`; create `.env.local` with `DISTRIBUTION_ENABLED=true`; `npm run dev -- -p 3000`; open `http://localhost:3000/distribution`. If `.env.local` was created or edited while the server was running, press `Ctrl+C` and rerun the dev command. |
| Boundaries | Production remains default-off. No remote setting, deployment, push, merge, migration, provider contact, dependency, secret or payment was changed. |

Changed files (explicit paths only): `.env.example`, `README.md`, `DISTRIBUTION_SETUP.txt`, `tests/distribution-flag.test.ts`, `tests/integration-smoke.mjs`, `docs/her9al-impl/PROGRESS.md`. Implementation commit: `c51981573926c74a3b8b8aa4d8ccd987158c956e`; patch SHA-256 `6bb4eb21e1c219de4e849b9b57f526545cdf20b32e59e0df7877376127420e23`.

## 4. Status vocabulary

Only these statuses are used: `FIXED — IMPLEMENTED AND VERIFIED`, `IMPLEMENTED — NOT VERIFIED`, `BLOCKED`, `NOT IMPLEMENTED`. A finding is never `FIXED` until its named regression test is executed and passes locally. A mock does not prove database behavior.

## 5. Finding plan and current status

| Finding | Increment | Planned work | Current status |
|---|---|---|---|
| 2.1 | G1.1 | Central role-transition policy; deny admin demotion of owner; last-owner invariant; role audit hook | `IMPLEMENTED — NOT VERIFIED` — `tests/role-policy.test.ts` passes; DB audit/write atomicity not verified |
| 2.2 | G1.1 | One-time owner bootstrap keyed by immutable provider identity; never re-promote on ordinary OAuth login | `IMPLEMENTED — NOT VERIFIED` — `tests/db-policy.test.ts` passes on fake DB; real ledger not applied |
| 2.3 | G1.1 | Fail-closed shared rate limiter for privileged actions; bounded retry; trust only platform forwarding headers | `IMPLEMENTED — NOT VERIFIED` — `tests/api-security.test.ts` passes; exact-environment distributed RPC not verified |
| 2.4 | G1.3 | Verify actual upload bytes, canonical MIME/size, asset registry gate before submit | `IMPLEMENTED — NOT VERIFIED` — local byte/MIME/registry tests pass; no live storage or applied registry schema was exercised |
| 2.5 | G1.3 | Magic-byte validation for artist images before public upload | `IMPLEMENTED — NOT VERIFIED` — local signature/dimension tests pass; live public bucket behaviour is unverified |
| 2.6 | G1.1 | Explicit-origin CSRF allowlist; hostile Host cannot add an origin; reject missing Origin on unsafe methods without `Sec-Fetch-Site` | `IMPLEMENTED — NOT VERIFIED` — `tests/api-contracts.test.ts` passes; live Host/forwarded-header behaviour not verified |
| 2.7 | G1.4 | Insert-first webhook event ledger; replay-safe effect; refund/expired handling | `IMPLEMENTED — NOT VERIFIED` — replay, duplicate-ID, missing-ledger and signature tests pass locally; V16 ledger constraint/RLS/atomicity unapplied and unverified |
| 3.1 | G1.1 | Email verification/reset token policy; no session before verification | `IMPLEMENTED — NOT VERIFIED` — token-policy tests pass; real token rows/email delivery not verified |
| 3.2 | G1.1 | MFA/step-up policy hook for owner/admin/payout actions | `IMPLEMENTED — NOT VERIFIED` — policy tests pass; real MFA factor storage not verified |
| 3.3 / 3A.2 | G1.1 | Session version/revocation policy; logout/role change invalidates old token | `IMPLEMENTED — NOT VERIFIED` — fake-DB revocation test passes; real session table not applied |
| 3.4 | External | Legal/process documents and counsel sign-off | `BLOCKED` — lawyer required; conflict recorded |
| 3.5 | G1.3 | Rights-evidence mechanics; checkbox alone never authorizes submit; legal wording remains blocked | `IMPLEMENTED — NOT VERIFIED` for mechanics only — private evidence, staff-only decisions and submit guard pass locally; legal acceptance `BLOCKED` |
| 3.6 / 3A.3 | G1.4 | Refund/expired webhook policy; paid entitlement revoked from refunded order | `IMPLEMENTED — NOT VERIFIED` — signed refund/cancel and blocked-download tests pass locally; real order-status trigger and paid-order rollback unverified with V16 unapplied |
| 3.7 | G1.4 | Global exclusive-license conflict check plus additive DB constraint design | `IMPLEMENTED — NOT VERIFIED` — one-winner/global-conflict and fail-closed lock tests pass locally; DB partial index and real concurrency unverified |
| 3.8 | G1.3 | ISRC 12-character format, allocation-state capture and submit guard | `IMPLEMENTED — NOT VERIFIED` — format, normalization, duplicate and allocation-state tests pass locally; unknown prefixes are accepted as `UNVERIFIED`; official allocation verification is `BLOCKED` without authoritative evidence; submit path is DB-dependent and the schema is unapplied |
| 3.9 | G1.6 | Integer-minor-unit royalty mechanics and HYPOTHETICAL reconciliation only | `BLOCKED` for real results; inert mechanics `IMPLEMENTED — NOT VERIFIED` — signed bigint, ROUND_HALF_UP, split residual and idempotent ledger helpers pass locally; v18 draft NOT APPLIED; no rate, tax, FX fact or payout asserted |
| 3.10 | G1.4 | Insert-first free-claim idempotency plus additive DB constraint design | `IMPLEMENTED — NOT VERIFIED` — one entitlement/one ledger-effect and fail-closed claim tests pass locally; DB unique constraint and real concurrency unverified |
| 3.11 / 3A.4 | G1.2 | Atomic status+event helper; audit failure aborts status change; append-only trigger design | `IMPLEMENTED — NOT VERIFIED` — `tests/release-transition.test.ts` and route static guards pass locally; no migration applied, so real rollback and trigger rejection remain unverified |
| 3A.1 | G1.3 | Public bucket MIME allowlist declarations in additive draft SQL (not applied) | `IMPLEMENTED — NOT VERIFIED` for declarations only; live application `BLOCKED` until G2 |
| 3A.5 | G1.1 | Generic public beat-detail error response | `FIXED — IMPLEMENTED AND VERIFIED` — `tests/api-contracts.test.ts` passes; no DB dependency |
| 3A.6 | G1.1 | POST-only logout with CSRF; session `Cache-Control: no-store`; OAuth PKCE policy | `IMPLEMENTED — NOT VERIFIED` — local route/PKCE tests pass; live provider PKCE support and cookie behaviour not verified |
| 3A.7 | G1.4 | Stripe helper/idempotency-key coverage without changing dependencies | `IMPLEMENTED — NOT VERIFIED` — signature, duplicate-event-ID and pinned-key/version tests pass locally with unchanged dependencies; live Stripe TEST behaviour and official SDK helper `BLOCKED` without credentials/dependency approval |
| 3A.8 | G1.2 | Storage policy design/probe definitions only; live application deferred | `IMPLEMENTED — NOT VERIFIED` for draft SQL, matrix and static probes; live application/verification `BLOCKED` by `O-04`/`O-27` until G2 |

## 6. Work log

- 2026-11-27: Section 2 baseline verified against Git; all ten G0 reports read; 26 finding IDs confirmed; conflicts recorded above.
- 2026-11-27: Isolated copy created; environment/service preflight completed; baseline tests, typecheck, lint, build, and smoke all PASS.
- 2026-11-27: G1.1 implemented with failing-first named regressions: owner role protection, one-time provider-keyed bootstrap, fail-closed shared rate limiting with 503 on backend outage, explicit CSRF origins, hashed expiring verification/reset tokens, TOTP step-up, server session revocation, POST-only logout, no-store session response, OAuth PKCE, and generic beat-detail errors. Beatstore paid-entitlement preservation test added and passing.
- 2026-11-27: Additive draft `supabase/v13_g11_security.sql` written but NOT APPLIED. No dependency, env, remote setting, storage, or database change was made.
- 2026-11-27: G1.1 patch saved outside the repository at `C:\Users\user\Documents\HER9AL-G1-Patches\g1.1-20261127-051747\g1.1.patch`; SHA-256 `1527d125ee25235cf7085c61c95f0c03b8a893f3563f21062a3651157bff5f79`; 55 file diffs; 0 `docs/her9al-g0/` diff paths. Local commit `65367c992e8e4de2aca0e099583fd2b00c80036a` created with explicit paths only.
- 2026-11-27: G1.2 implemented with failing-first named tests: one-RPC release creation and status transitions, fail-closed 503 when the atomic migration is absent, authoritative status names/transitions, append-only trigger draft, and storage policy matrix/probes. `supabase/v14_g12_workflow.sql` and `supabase/v14_g12_storage_policies.sql` are NOT APPLIED drafts. No dependency, env, remote setting, live storage, or database change was made.
- 2026-11-27: G1.2 patch saved outside the repository at `C:\Users\user\Documents\HER9AL-G1-Patches\g1.2-20261127-053314\g1.2.patch`; SHA-256 `94890fcec180d14376946f8211e75e22b5fff7e47d66c37b69c90b0cbf470b13`; 16 file diffs; 0 `docs/her9al-g0/` or `next-env.d.ts` diff paths. Local commit `185be7be65644dc261364278f510470f9cbe2e52` created with explicit paths only.
- 2026-11-27: G1.3 implemented with failing-first named regressions: real byte/MIME/size verification, SHA-256 content-addressed asset registry with duplicate/concurrency cleanup and ownership gate, artist image magic-byte rejection before public upload, private rights evidence with staff-only decisions and checkbox-alone denial, ISRC 12-character format/duplicate submit guard (original checksum claim corrected in section 3D), and additive public-bucket MIME declarations. Final original `npm test` 90/90, `tsc`, `eslint`, env-cleared `build` and `test:smoke` all PASS. `supabase/v15_g13_asset_rights.sql` and `supabase/v15_g13_bucket_mime.sql` are NOT APPLIED drafts. No dependency, env, remote setting, live storage, database, provider, legal or payment change was made. Patch saved outside the repository at `C:\Users\user\Documents\HER9AL-G1-Patches\g1.3-20261127-140546\g1.3.patch`; SHA-256 `17c59add9cfe6e9940d7d8940dfa11cb10ed44ac01d48b17af90e7df6334883f`; 16 file diffs; 0 `docs/her9al-g0/`, `next-env.d.ts` or dependency path headers. Local implementation commit `b54079ccec95d151e2dce91babc712876bc84d96` created with explicit paths only; this evidence-only docs update follows it.
- 2026-11-27: Corrective ISRC review removed the invented derived control character, enforced exact 12-character ISO 3901 / IFPI positional format, added lowercase/space/hyphen normalisation tests, invalid-character-at-every-position tests, duplicate-normalisation tests, unallocated-prefix rejection and server submit-guard checks. Added explicit artist-facing wording that format/prefix checks do not prove allocation or ownership and that HER9AL never generates ISRCs. Full suite PASS at 95/95 with `tsc`, `eslint`, env-cleared `build` and `test:smoke` also PASS. Both G1.3 commits were preserved; this is a separate corrective commit. No migration, remote service, dependency, env or G0 change was made.
- 2026-11-27: Follow-up ISRC allocation-state correction removed the locally curated prefix rejection gate, kept structural format/normalisation/duplicate detection, and added `UNVERIFIED`, `VERIFIED` and confirmed-invalid allocation classification from trusted server-side evidence. Added seven named regressions in `tests/isrc-allocation.test.ts` and updated the G1.3 suite, studio wording and unapplied SQL draft. Full suite PASS at 102/102 with `tsc`, `eslint`, env-cleared `build` and `test:smoke` also PASS. All existing commits and G0 files were preserved; no migration, remote service, dependency, env or G0 change was made.
- 2026-11-27: G1.4 implemented with failing-first named regressions: insert-first webhook event ledger with payload hash and recorded result, replay-safe paid/refund/expired effects with amount/status guards, server-owned exclusive-beat lock with global conflict check, insert-first free-claim and checkout idempotency keys, pinned Stripe API version, signature-first route ordering (found by the smoke test), and an additive NOT APPLIED SQL draft with the named constraints, RLS/GRANTs and append-only audit triggers. Final original `npm test` 110/110, `tsc`, `eslint`, env-cleared `build` and `test:smoke` all PASS. `supabase/v16_g14_beatstore_integrity.sql` is NOT APPLIED. No migration, remote setting, dependency, env, secret, live payment, provider, database, storage or G0 change was made; G1.1–G1.3 behaviour remains intact. Patch and commit evidence are recorded in the G1.4 commit message and final report.

- 2026-11-27: Final packaging implemented with failing-first named regressions: one server-enforced default-off flag (404 for every Distribution page/API, resolved boolean in `/api/public-config`, hidden nav/promo), inert G1.5 delivery/claims mechanics and inert G1.6 integer-minor-unit royalty helpers, staff rights decisions, `changes_requested` content preservation, live-store-evidence gate, and honest SQL draft labels. Final environment-cleared `npm test` 134/134, `tsc`, `eslint`, `build` and `test:smoke` all PASS. New commits on `feature/distribution-room`: `62afa6dfd62f5ac69ddc7a8aa82dca6f1477b1cb` (flag/docs/smoke), `9de6ff0587a8487228278d7dae326b759e361341` (G1.5), `ca4fbffc19284b8ff26a69a8b1f0e2afb306b7fa` (G1.6). No existing commit, G0 report or G0 ZIP was changed.
- 2026-11-27: Workflow/docs commit `47dc4bb1fada3b4a0cd6d5be65b285cd4cfd1d83` added status preservation, live-evidence gate, staff rights decisions, honest SQL labels and named regressions. A follow-up explicit-path commit `8df1f979ab15a07415adfcb1c732b36921066ded` added the previously unstaged `lib/distribution-flag.ts` so a fresh clone builds. A fresh `git archive HEAD` export at `8df1f979` passed all five checks again.
- 2026-11-27: Final evidence saved outside the repository under `C:\Users\user\Documents\HER9AL-FINAL-Evidence`; G0 hashes re-verified 10/10 with 0 mismatches; no migration, deployment, remote-setting change, provider contact, payment, payout, dependency or secret access occurred.
- 2026-11-27: Distribution discoverability audit confirmed the page and studio routes already existed and were hidden by the intentional server-enforced default-off flag. Added flag-aware artist/library/admin entry points, explicit disabled-state wording, a non-staff 403 state, honest manual-delivery/royalty copy and nine named regressions. Final fresh-export checks: `npm test` 143/143, `tsc`, `eslint`, `build` (48/48 pages, 0 warnings) and `test:smoke` all PASS. Implementation commit `172e6f878792bc200b66067c7491cb`; follow-up warning-free CSS commit `c5bb7e062d366aa5fc717116daecdd12b60d0644`. No flag, authorization, G0 file or production setting was changed.
- 2026-11-27: Localhost 404 was reproduced before changing code. The active port-3000 server was a stale `HER9AL-TEST` copy with no `.env.local`, and a fresh server kept middleware disabled until restart after `.env.local` was added. Documented the exact project directory, `.env.local` value, port check and restart requirement; added a real-`.env.local` smoke server with auth and Beatstore assertions. Final fresh-export checks: `npm test` 144/144, `tsc`, `eslint`, `build` and `test:smoke` all PASS. Commit `c51981573926c74a3b8b8aa4d8ccd987158c956e`. No security gate or production setting changed.
- 2026-11-27: Local email registration/login failure reproduced before changing code. `POST /api/auth/email/signup` and `/login` returned the generic `503 This service is temporarily unavailable.` because both routes called `rateLimit()` before their `try` blocks; the fail-closed limiter calls `adminDb()`, which logged `SUPABASE CONFIG MISSING { hasUrl: false, hasKey: false }` and converted the missing setup into an outage. Added `lib/auth-config.ts` (variable names only, no values), moved the configuration check ahead of rate limiting in signup/login/verify/reset, added `lib/email-auth.ts` for testable registration/login/verification, added `/api/auth/providers`, added `/verify-email`, and gated Google/Discord controls on credentials **plus** an explicit `GOOGLE_OAUTH_VERIFIED`/`DISCORD_OAUTH_VERIFIED=true` after a real test. `AUTH_SETUP.txt` and the README document the exact dashboard values, schema order, `.env.local` keys and restart rule. Local runtime proof on port 3100: `/api/auth/providers` returned the three missing names, both email endpoints returned `503` with `code: "auth_not_configured"` and the same names instead of the generic message, and OAuth start routes redirected to `*_not_configured`. Final checks: `npm test` 152/152, `tsc`, `eslint`, `build` and `test:smoke` all PASS. Email registration, verification and login were exercised only against the in-memory fake DB; live Supabase auth remains `IMPLEMENTED - NOT VERIFIED` because no isolated project/credentials were available. No production database, remote setting, secret or real account was accessed.
- 2026-11-29: Supabase new API-key format support added without schema, SQL or remote changes. The installed `@supabase/supabase-js` 2.119.2 recognizes `sb_publishable_...` and `sb_secret_...`; the dependency floor is now `^2.119.2`. Added `lib/supabase-keys.ts` for format classification, alias resolution and key-slot validation, updated `lib/db.ts` and `lib/supabase.ts`, and added `npm run check:supabase` to report presence/format labels only. The checker and tests never print key values; a publishable key in the server slot or a secret key in any `NEXT_PUBLIC_` variable is rejected. Checks: `npm test` 160/160, `tsc`, `eslint`, `build`, `test:smoke` and the checker with synthetic keys all PASS. No live staging request was made and no secret was written to the repository or `.env.local`.

- 2026-11-29: G1.1 atomic token + staging migration audit. Fixed a concurrency/replay defect in one-time token consumption: `lib/email-auth.ts` previously issued a session / changed the password before consuming the token, and the consume UPDATE checked neither the PostgREST affected-row count nor re-checked `consumed_at`, so two concurrent requests with the same `email_verify` or `password_reset` token could both succeed. Added shared `claimAuthToken(db,{token,purpose})`: read+expiry+constant-time hash check, then an atomic conditional `UPDATE dist_auth_tokens SET consumed_at=now WHERE token_hash=? AND purpose=? AND consumed_at IS NULL RETURNING user_id`; **zero returned rows is rejected**. `verifyEmailAccount` claims before writing `app_users.email_verified_at` / issuing a session; new `resetPasswordWithToken` claims `password_reset` before updating `password_hash` and revoking sessions; `app/api/auth/email/reset/route.ts` now delegates to it. `tests/fake-db.ts` mirrors PostgREST (`.eq(col,null)` matches nothing; `.is(col,null)` matches NULL) and supports `.select()` after `.update()`. New concurrent-double-submit regressions: `concurrent verification double-submit consumes the token once`, `concurrent password-reset double-submit changes the password once`; schema-contract test strengthened. Tradeoff documented: a DB error after a successful claim burns the token. **No SQL executed, no migration applied, no remote setting changed, no secret read.** Migration audit of `supabase/schema.sql`, `v9_pro_upgrade.sql`, `v11_security_hardening.sql`, `v13_g11_security.sql`: minimum order confirmed; `v11` required; `v12`/`v14`-`v18` not auth dependencies; classified every `DROP`/`CREATE OR REPLACE`/`ON CONFLICT DO UPDATE`; no `DROP TABLE`/`TRUNCATE`/`DROP COLUMN`/app-row `DELETE`; only deletes are v11 expired rate-limit cleanup. Possible overwrites catalogued. Created `supabase/preflight/staging_auth_preflight.sql` (strictly read-only checks: identity, migration history, existing data, duplicate emails case-insensitive, provider constraint name/definition + values, RLS, policies, grants, indexes, triggers, `consume_rate_limit`/`reject_immutable_update`, bucket config, already-applied columns) and generated `supabase/preflight/staging_auth_dry_run.sql` via `scripts/build-auth-dry-run.ts` (`begin;` + 4 files verbatim in order + `rollback;`, no commit; regenerate `node --experimental-strip-types scripts/build-auth-dry-run.ts`; test enforces sync + structure). `supabase/preflight/README.md` documents both. Latent finding (not changed): v13 `dist_owner_bootstrap.provider` CHECK allows only `google`/`discord`, while `decideOwnerBootstrap`/`upsertOAuthUser` accept `provider='email'` and don't exclude it; currently no caller passes `email`, but a latent constraint violation exists. Staging isolation + backup are NOT verified (no staging access); preflight safe only if its read-only checks come back clean on a disposable staging project; a prior staging secret key was exposed in chat and must be rotated. Real staging signup->verify->login remains `IMPLEMENTED - NOT VERIFIED`. Final `npm test` 174/174, `npx tsc --noEmit`, `npx eslint .`, `npm run build`, `npm run test:smoke` PASS. No G0 file or unrelated path changed; no commit yet.\n\n- 2026-11-29: Closed the `dist_owner_bootstrap.provider` mismatch. Reviewed all callers: `decideOwnerBootstrap` is called only by `lib/db.ts upsertOAuthUser`; `upsertOAuthUser` is called only by Google/Discord callbacks (`provider` hardcoded `google`/`discord`) + tests; `ownerBootstrapKey` is used only internally; email registration (`registerEmailAccount`) inserts `provider='email'` directly with `newEmailAccountRole()='customer'` and never touches `upsertOAuthUser` or `dist_owner_bootstrap`. Safest consistent behavior = **reject `email` explicitly**, no additive migration. v13 `dist_owner_bootstrap.provider` CHECK allows only `google`/`discord`; added `OWNER_BOOTSTRAP_PROVIDERS=['google','discord']` + `isOwnerBootstrapProvider`; `canBootstrap` now requires exact `google`/`discord`. `OwnerBootstrapInput.provider` widened to `string`; runtime rejects `email`, unknown, empty, case/space variants. App `app_users.provider` still allows `email` (v9) separately. Added regressions: `provider='email' cannot claim owner bootstrap or insert a ledger row`, `provider='email' (and any non google/discord provider) can never claim owner bootstrap`. **No SQL/schema change; no migration edit.** Also re-reviewed `claimAuthToken`. Remaining code-level observations (not changed): expiry is checked at read time but not re-checked inside the conditional UPDATE; token claim is atomic but claim->user-update->session is not one DB transaction; `resetPasswordWithToken` may change password yet report `stage='sessions'` if revocation fails; `verifyEmailAccount` burns a claimed token if the later `app_users` update/read/session insert fails. No live Postgres concurrency proof.\n\n- 2026-11-29: Hardened supabase/preflight/staging_auth_preflight.sql strictly read-only AND safe as one complete script on empty/partial DBs; guarded DO + dynamic EXECUTE SELECT; missing objects -> SKIPPED/MISSING never aborts; no DML/DDL/SET; no email values; duplicate emails counts only; no SQL executed; no migration; no remote; no secret. tests 177/177, tsc, eslint, build, smoke PASS.

## 7. Final state

G1.1–G1.6 are complete locally and committed on `feature/distribution-room`. The distribution discoverability fix is committed as `172e6f878792bc200b66067c7491cb` with the warning-free CSS follow-up `c5bb7e062d366aa5fc717116daecdd12b60d0644`; the localhost `.env.local` reliability fix is `c51981573926c74a3b8b8aa4d8ccd987158c956e`. Distribution is inert, default-off and server-flag-gated in one app/auth/navigation/dashboard; no DSP/store placement, royalty rate, payout or legal/tax claim is made. With the flag disabled, `/distribution` and its nested surfaces intentionally 404; when a safe local environment explicitly enables the server-only flag, `/distribution`, `/distribution/studio` and `/admin/distribution` are reachable through consistent HER9AL navigation and dashboards. `v13_*`–`v18_*` additive SQL drafts remain NOT APPLIED; applied state of `v10`–`v12` remains unknown (`O-04`). Real provider delivery, royalty results, live DB/RLS/storage/Stripe proofs and legal acceptance for `3.4`/`3.9` remain `BLOCKED`. Local email auth now fails with actionable missing-variable names instead of a generic 503, and OAuth controls stay hidden until credentials exist and a real test is recorded; live email auth remains `IMPLEMENTED - NOT VERIFIED` without an isolated Supabase project. Official Stripe SDK adoption remains blocked without dependency approval. No push, merge, deployment or remote change was performed; the pre-existing G0 reports under `docs/her9al-g0/` remain untouched and unstaged.

## G1 autonomous local completion checklist (prioritized; current repository state)

Statuses use `docs/her9al-impl/PROGRESS.md` vocabulary. "Locally verified" = named regression tests pass on isolated fixtures/mocks; not live DB/provider. **No SQL executed, no migration applied, no remote/secrets.**

### Implemented + locally verified (NOT externally verified)
- Beatstore catalog + paid/free checkout + claim-free idempotency + exclusive-beat lock; Stripe signature/amount/status; insert-first webhook ledger; refund revokes entitlement; expired closes; pinned Stripe API; **`applyEffect` update is conditional but affected-row count is not re-checked**; no real Stripe. `app/api/checkout`, `app/api/stripe/webhook`, `lib/stripe-webhook.ts`, `lib/beatstore-routes.ts`, `lib/beatstore-idempotency.ts`.
- Auth: email signup/verify/login/reset (scrypt, no session before verify, one-time SHA-256 tokens, **atomic `claimAuthToken` + affected-row check + concurrency tests**, session revocation, fail-closed config, PostgREST `.is(null)`), OAuth PKCE gated, MFA/TOTP step-up, rate limiting (fail-closed; `consume_rate_limit` unapplied), owner bootstrap (google/discord only; **`provider='email'` rejected**), role transitions + audit + last-owner. **No live DB; no email delivery.**
- Artist accounts: `dist_artist` profile + image (magic bytes, square/size, owned path). Not verified on live storage/schema.
- Distribution (default-off `DISTRIBUTION_ENABLED`, server-only; 404 off): releases + status machine + append-only audit + atomic RPC fail-closed (`v14` unapplied); verified asset registry + rights evidence + staff review + **checkbox-alone denied**; ISRC 12-char format + duplicate + allocation `UNVERIFIED` (official verification BLOCKED); inert delivery + **manual package** (`distributor.ts` **`deliverToDistributor` closed TODO; no provider; `providerContacted=false`**) + verified provider-event helper + takedown claims (`confirmed=false`); integer-minor-unit royalty ledger + reconciliation **inert, no payout** (`v18` unapplied). 
- Admin: role/owner protection; beats/albums/licenses/users; distribution rights; storage policy matrix draft. 
- Uploads: byte/MIME/size verification; canonical type; owned path; private master; signed URL; artist image magic-byte; **`v14` storage policies unapplied**.
- Navigation: flag-gated; disabled state; no advertising when off.
- Read-only staging preflight + transactional dry-run artifacts (`e939074`); **not executed**.

### Externally blocked / NOT verified (not faked)
- Real Supabase staging: schema/migrations unapplied; RLS/storage/concurrency/atomicity unproven; no remote; `O-04`. Real signup/verify/login + **email delivery** externally blocked; reset in prod needs email provider. 
- Real Stripe payments/refunds/webhooks; no live financial action. 
- DSP/provider delivery + provider signed callbacks + takedown confirmation + licensed provider contract `O-17/O-18`; `deliverToDistributor` inert. 
- Royalty results + payouts + legal/tax `3.4/3.9`; official ISRC allocation; legal acceptance. 
- OAuth google/discord real provider test + `*_OAUTH_VERIFIED`. 
- MFA live factor storage (`dist_mfa_factors` unapplied). 

### Prioritized highest-impact locally testable gaps (remaining)
1. `applyEffect` (`lib/stripe-webhook.ts`): re-check affected-row count on conditional `orders` updates; add concurrency regression. (code-level; not inventing payment proof)
2. Reset-request (`app/api/auth/email/reset-request`): no email delivery; cannot prove production reset; honest status field; externally blocked provider. 
3. `v14`-`v18` additive SQL + `v13` remain unapplied; no live DB proof. 
4. Real staging acceptance + real local flows on isolated DB once separately authorized.

- 2026-11-29: Final local security pass. applyEffect (lib/stripe-webhook.ts): conditional orders UPDATE + .select(id).maybeSingle(); affected-row count checked; zero rows -> 409 stale_order, never success; applies to checkout_paid/charge_refunded/checkout_expired; preserve ledger idempotency; applyEffect exported; added concurrent + stale regressions (tests/stripe-webhook-stale.test.ts). Beatstore/Auth/Artist/Admin/Distribution/UI audited; no remote; no SQL; no secrets. npm test 182/182, npx tsc --noEmit, npx eslint ., npm run build, npm run test:smoke PASS.

- 2026-11-29: 10-min website readiness sprint. Started `npm run dev -- -p 3100` on HER9AL-GITHUB (local http://localhost:3100); not production/staging; no remote Supabase/SQL; no secrets. Verified running repo. HTTP: /=200, /beats=200, /login=200, /signup=200, /distribution=200, /distribution/studio=200, /admin/distribution=200. Protected APIs 401 unauth: /api/admin/distribution/rights, /api/admin/releases, /api/distribution/artist, /api/distribution/releases, /api/library, /api/profile. Feature flag respected. No fake success. Remaining honest note: /admin/distribution page shell renders 200 but data APIs are server-protected (401); no live DB/provider. No code change.

- 2026-11-29: 5-min emergency release. Google login investigated; original Supabase signInWithOAuth restored in git history analysis; current secure direct OAuth preserved. Button restored always; honest unconfigured note + exact missing names (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET; optional GOOGLE_OAUTH_VERIFIED). Currently /api/auth/providers google available=false tested=false (credentials not configured/verified); no fake login; no secrets. Server running localhost:3100. /=200 /beats=200 /login=200 /signup=200 /distribution=200 /distribution/studio=200. npm test 182/182 + eslint PASS.

- 2026-11-29: Restore previously working Google OAuth. Original history uses Supabase Auth signInWithOAuth + exchangeCodeForSession. Restored button -> signInWithOAuth(provider:google, redirectTo /auth/callback); restored /auth/callback exchangeCodeForSession; no app-level GOOGLE_CLIENT_ID/SECRET required; uses NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY + Supabase Google provider (remote unverifiable); env names only; no overwrite .env.local; no remote Supabase; no dashboard; no secrets; no fake login; keep direct /api/auth/google + PKCE/state + email + Discord. Local .env.local names: APP_URL, AUTH_SECRET, DISTRIBUTION_ENABLED, NEXT_PUBLIC_SUPABASE_ANON_KEY, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL; no GOOGLE_* names. npm test 182/182, tsc, eslint PASS.
