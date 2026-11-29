import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The minimum, ordered email-auth migration chain. Later v12/v14-v18 drafts are
// distribution/Beatstore features and are NOT part of this auth dry run.
export const AUTH_CHAIN = [
  'supabase/schema.sql',
  'supabase/v9_pro_upgrade.sql',
  'supabase/v11_security_hardening.sql',
  'supabase/v13_g11_security.sql',
] as const;

export const OUTPUT = 'supabase/preflight/staging_auth_dry_run.sql';

// Produces a single transactional dry run: begin; <chain in order>; rollback;.
// Deterministic; no database is contacted. Pure local text assembly.
export function buildDryRun(cwd: string = process.cwd()): string {
  const sections = AUTH_CHAIN.map(path => {
    const sql = readFileSync(join(cwd, path), 'utf8').replace(/\r\n/g, '\n').trimEnd();
    return `-- ============================================================\n-- ${path}\n-- ============================================================\n${sql}`;
  }).join('\n\n');

  return `-- HER9AL staging auth transactional dry run. GENERATED — do not edit by hand.
-- Regenerate with: node --experimental-strip-types scripts/build-auth-dry-run.ts
--
-- Purpose: prove the four auth migrations apply cleanly, in order, on a disposable
-- staging copy, then undo EVERYTHING. The final statement is ROLLBACK; there is no COMMIT.
--
-- NOTE: unlike the read-only preflight script, this script issues DDL and performs
-- writes INSIDE a transaction. ROLLBACK guarantees no persistent change, but it still
-- requires a staging project you can afford to lose AND a separately authorized run.
-- Run the read-only preflight first. Never run against production. Prints no secrets.
--
-- It verifies only that each statement succeeds in order with no missing dependency,
-- constraint conflict, duplicate, or type mismatch. It does not guarantee existing
-- data satisfies everything on a re-applied database; confirm via preflight output.

begin;

${sections}

-- Roll back every change. There is intentionally no COMMIT.
rollback;
`;
}

const invokedDirectly =
  !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const out = join(process.cwd(), OUTPUT);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buildDryRun(), 'utf8');
  console.log(`wrote ${OUTPUT}`);
}
