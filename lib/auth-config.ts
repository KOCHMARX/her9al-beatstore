// Server-only authentication configuration checks. These helpers report variable
// names only. Secret values are never returned, logged, or sent to the browser.
type AuthEnv = Record<string, string | undefined>;

export type AuthConfigProblem = {
  code: 'auth_not_configured';
  missing: string[];
  message: string;
};

export function missingEmailAuthEnv(env: AuthEnv = process.env): string[] {
  const missing: string[] = [];
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  if (!url) missing.push('SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)');
  if (!(env.SUPABASE_SERVICE_ROLE_KEY || '').trim()) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!(env.AUTH_SECRET || '').trim()) missing.push('AUTH_SECRET');
  return missing;
}

export function emailAuthConfigurationError(env: AuthEnv = process.env): AuthConfigProblem | null {
  const missing = missingEmailAuthEnv(env);
  if (!missing.length) return null;
  const where = env.NODE_ENV === 'production'
    ? 'the server environment variables, then redeploy'
    : '.env.local in the project root, then stop and restart Next';
  return {
    code: 'auth_not_configured',
    missing,
    message: `Email authentication is not configured on this server. Add ${missing.join(', ')} to ${where}. Never put SUPABASE_SERVICE_ROLE_KEY in a NEXT_PUBLIC_ variable.`,
  };
}
