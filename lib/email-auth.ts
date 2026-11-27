import { authTokenMatches, createAuthToken, hashAuthToken } from './auth-tokens.ts';
import { hashPassword, verifyPassword } from './password.ts';
import { newEmailAccountRole } from './role-policy.ts';
import { issueSessionToken, revokeAllUserSessions, type IssuedSession } from './session-store.ts';

type AuthDb = { from(table: string): any };

export type EmailAccount = {
  id: string;
  email: string | null;
  display_name: string | null;
  avatar_url: string | null;
  role: string;
  provider: string;
};

export type RegisterEmailResult =
  | { kind: 'created'; user: EmailAccount; verificationToken: string }
  | { kind: 'exists' }
  | { kind: 'error'; code?: string; message: string; stage: 'lookup' | 'account' | 'verification' };

export type LoginEmailResult =
  | { kind: 'ok'; user: EmailAccount; session: IssuedSession }
  | { kind: 'invalid' }
  | { kind: 'unverified' }
  | { kind: 'error'; code?: string; message: string };

export type VerifyEmailResult =
  | { kind: 'ok'; session: IssuedSession }
  | { kind: 'invalid' }
  | { kind: 'error'; code?: string; message: string };

function account(data: Record<string, any>): EmailAccount {
  return {
    id: String(data.id),
    email: typeof data.email === 'string' ? data.email : null,
    display_name: typeof data.display_name === 'string' ? data.display_name : null,
    avatar_url: typeof data.avatar_url === 'string' ? data.avatar_url : null,
    role: String(data.role || 'customer'),
    provider: String(data.provider || 'email'),
  };
}

// Creates the account and its one-time email-verification token. The caller is
// responsible for delivering the token. In local development the route returns
// it explicitly because no email provider is configured.
export async function registerEmailAccount(
  db: AuthDb,
  input: { email: string; password: string; displayName?: string },
): Promise<RegisterEmailResult> {
  const { data: existing, error: lookupError } = await db
    .from('app_users')
    .select('id')
    .eq('provider', 'email')
    .eq('email', input.email)
    .maybeSingle();
  if (lookupError) return { kind: 'error', stage: 'lookup', code: lookupError.code, message: 'Could not check the account.' };
  if (existing) return { kind: 'exists' };

  const { data: user, error } = await db
    .from('app_users')
    .insert({
      provider: 'email',
      provider_user_id: input.email,
      email: input.email,
      display_name: input.displayName || input.email.split('@')[0],
      password_hash: hashPassword(input.password),
      role: newEmailAccountRole(),
    })
    .select('id,email,display_name,avatar_url,role,provider')
    .single();

  if (error?.code === '23505') return { kind: 'exists' };
  if (error || !user) {
    return { kind: 'error', stage: 'account', code: error?.code, message: 'Could not create account. Please try again.' };
  }

  const issued = createAuthToken('email_verify', 24 * 3_600);
  const { error: tokenError } = await db.from('dist_auth_tokens').insert({
    token_hash: issued.tokenHash,
    user_id: user.id,
    purpose: issued.purpose,
    created_at: new Date(issued.createdAt).toISOString(),
    expires_at: new Date(issued.expiresAt).toISOString(),
    consumed_at: null,
  });
  if (tokenError) {
    return {
      kind: 'error',
      stage: 'verification',
      code: tokenError.code,
      message: 'Account created but email verification is unavailable.',
    };
  }

  return { kind: 'created', user: account(user), verificationToken: issued.token };
}

export async function loginEmailAccount(
  db: AuthDb,
  input: { email: string; password: string },
): Promise<LoginEmailResult> {
  const { data: user, error } = await db
    .from('app_users')
    .select('*')
    .eq('provider', 'email')
    .eq('email', input.email)
    .maybeSingle();
  if (error) return { kind: 'error', code: error.code, message: 'Could not read the account.' };
  if (!user || !verifyPassword(input.password, user.password_hash)) return { kind: 'invalid' };
  if (!user.email_verified_at) return { kind: 'unverified' };

  // Rotate sessions on login so an older credential cannot survive a new one.
  await revokeAllUserSessions(db, user.id, 'login');
  const session = await issueSessionToken(db, {
    id: user.id,
    provider: 'email',
    email: user.email,
    name: user.display_name,
    avatar: user.avatar_url,
  }, { emailVerified: true });

  return { kind: 'ok', user: account(user), session };
}

export async function verifyEmailAccount(db: AuthDb, token: string): Promise<VerifyEmailResult> {
  const tokenHash = hashAuthToken(token);
  const { data: record, error } = await db
    .from('dist_auth_tokens')
    .select('token_hash,user_id,purpose,expires_at,consumed_at')
    .eq('token_hash', tokenHash)
    .eq('purpose', 'email_verify')
    .maybeSingle();
  if (error) return { kind: 'error', code: error.code, message: 'Could not read the verification token.' };
  if (!record || record.consumed_at || !authTokenMatches(token, record.token_hash, new Date(record.expires_at).getTime())) {
    return { kind: 'invalid' };
  }

  const verifiedAt = new Date().toISOString();
  const { error: userError } = await db
    .from('app_users')
    .update({ email_verified_at: verifiedAt })
    .eq('id', record.user_id);
  if (userError) return { kind: 'error', code: userError.code, message: 'Could not verify email.' };

  const { error: consumeError } = await db
    .from('dist_auth_tokens')
    .update({ consumed_at: verifiedAt })
    .eq('token_hash', tokenHash)
    .eq('consumed_at', null);
  if (consumeError) return { kind: 'error', code: consumeError.code, message: 'Could not consume the verification token.' };

  // Read the account so the issued session carries the same identity the login
  // path would carry. A failure here must not silently produce an empty session.
  const { data: user, error: readError } = await db
    .from('app_users')
    .select('id,email,display_name,avatar_url,role,provider')
    .eq('id', record.user_id)
    .maybeSingle();
  if (readError || !user) {
    return { kind: 'error', code: readError?.code, message: 'Email verified, but the account could not be read. Please log in.' };
  }

  await revokeAllUserSessions(db, record.user_id, 'login');
  const session = await issueSessionToken(db, {
    id: user.id,
    provider: 'email',
    email: user.email,
    name: user.display_name,
    avatar: user.avatar_url,
  }, { emailVerified: true });

  return { kind: 'ok', session };
}
