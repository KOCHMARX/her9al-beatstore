// Supabase key classification and resolution.
//
// This module never logs, returns, or throws key values. Callers receive only
// the variable name, a format label, and safe problem messages. It is safe to
// import from server code and from the local configuration checker.

export type SupabaseKeyKind =
  | 'publishable'
  | 'secret'
  | 'legacy_anon'
  | 'legacy_service_role'
  | 'legacy_jwt_unknown'
  | 'unknown';

type EnvLike = Record<string, string | undefined>;

export type ResolvedSupabaseKey = {
  name: string;
  value: string;
  kind: SupabaseKeyKind;
};

export type SupabaseKeyProblem = {
  code:
    | 'server_key_is_public'
    | 'secret_key_in_public_env'
    | 'unknown_server_key'
    | 'unknown_browser_key';
  severity: 'error' | 'warning';
  variable: string;
  message: string;
};

export const SUPABASE_SERVER_KEY_NAMES = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SECRET_KEY',
] as const;

export const SUPABASE_BROWSER_KEY_NAMES = [
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
] as const;

const JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function decodeBase64Url(value: string): string | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    if (typeof atob === 'function') return atob(padded);
    if (typeof Buffer !== 'undefined') return Buffer.from(padded, 'base64').toString('utf8');
    return null;
  } catch {
    return null;
  }
}

function jwtRole(token: string): string {
  try {
    const payload = token.split('.')[1];
    if (!payload) return '';
    const decoded = decodeBase64Url(payload);
    if (!decoded) return '';
    const parsed = JSON.parse(decoded) as { role?: unknown };
    return typeof parsed.role === 'string' ? parsed.role : '';
  } catch {
    return '';
  }
}

export function classifySupabaseKey(value: string | null | undefined): SupabaseKeyKind {
  const key = (value || '').trim();
  if (!key) return 'unknown';
  if (key.startsWith('sb_publishable_')) return 'publishable';
  if (key.startsWith('sb_secret_')) return 'secret';
  if (JWT_RE.test(key)) {
    const role = jwtRole(key);
    if (role === 'anon') return 'legacy_anon';
    if (role === 'service_role') return 'legacy_service_role';
    return 'legacy_jwt_unknown';
  }
  return 'unknown';
}

export function isSecretKeyKind(kind: SupabaseKeyKind): boolean {
  return kind === 'secret' || kind === 'legacy_service_role';
}

export function isPublicKeyKind(kind: SupabaseKeyKind): boolean {
  return kind === 'publishable' || kind === 'legacy_anon';
}

export function resolveSupabaseKey(
  env: EnvLike,
  names: readonly string[],
): ResolvedSupabaseKey | null {
  for (const name of names) {
    const value = (env[name] || '').trim();
    if (value) return { name, value, kind: classifySupabaseKey(value) };
  }
  return null;
}

export function resolveSupabaseServerKey(env: EnvLike): ResolvedSupabaseKey | null {
  return resolveSupabaseKey(env, SUPABASE_SERVER_KEY_NAMES);
}

export function resolveSupabaseBrowserKey(env: EnvLike): ResolvedSupabaseKey | null {
  return resolveSupabaseKey(env, SUPABASE_BROWSER_KEY_NAMES);
}

export function supabaseKeyProblems(env: EnvLike): SupabaseKeyProblem[] {
  const problems: SupabaseKeyProblem[] = [];
  const server = resolveSupabaseServerKey(env);
  const browser = resolveSupabaseBrowserKey(env);

  if (server && isPublicKeyKind(server.kind)) {
    problems.push({
      code: 'server_key_is_public',
      severity: 'error',
      variable: server.name,
      message: `${server.name} contains a publishable/anon key. Use SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY with an sb_secret_... key or a legacy service_role JWT.`,
    });
  } else if (server && server.kind === 'unknown') {
    problems.push({
      code: 'unknown_server_key',
      severity: 'warning',
      variable: server.name,
      message: `${server.name} does not match sb_secret_... or a legacy service_role JWT. The Supabase SDK may reject it.`,
    });
  } else if (server && server.kind === 'legacy_jwt_unknown') {
    problems.push({
      code: 'unknown_server_key',
      severity: 'warning',
      variable: server.name,
      message: `${server.name} is a legacy JWT whose role is not service_role. Use the service_role key or an sb_secret_... key.`,
    });
  }

  if (browser && browser.kind === 'unknown') {
    problems.push({
      code: 'unknown_browser_key',
      severity: 'warning',
      variable: browser.name,
      message: `${browser.name} does not match sb_publishable_... or a legacy anon JWT. The Supabase SDK may reject it.`,
    });
  } else if (browser && browser.kind === 'legacy_jwt_unknown') {
    problems.push({
      code: 'unknown_browser_key',
      severity: 'warning',
      variable: browser.name,
      message: `${browser.name} is a legacy JWT whose role is not anon. Use the anon/publishable key.`,
    });
  }

  // A secret key must never be exposed through any NEXT_PUBLIC_ variable,
  // including a custom name that the application does not read itself.
  for (const name of Object.keys(env)) {
    if (!name.startsWith('NEXT_PUBLIC_')) continue;
    if (isSecretKeyKind(classifySupabaseKey(env[name]))) {
      problems.push({
        code: 'secret_key_in_public_env',
        severity: 'error',
        variable: name,
        message: `${name} contains a secret/service-role key. Remove it from every NEXT_PUBLIC_ variable and keep it server-side only.`,
      });
    }
  }

  return problems;
}
