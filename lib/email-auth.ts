import { authTokenMatches, createAuthToken, hashAuthToken, type AuthTokenPurpose } from './auth-tokens.ts';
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

export type ResetPasswordResult =
  | { kind: 'ok' }
  | { kind: 'invalid' }
  | { kind: 'error'; code?: string; message: string; stage: 'claim' | 'password' | 'sessions' };

export type ClaimTokenResult =
  | { kind: 'ok'; userId: string }
  | { kind: 'invalid' }
  | { kind: 'error'; code?: string; message: string };

// Claims a one-time token by moving consumed_at from NULL. The conditional
// UPDATE is the single-use gate: PostgREST reports the affected rows through
// `.select()`, so a concurrent request that lost the race receives no row and
// must be rejected instead of issuing a second session or password change.
export async function claimAuthToken(
  db: AuthDb,
  input: { token: string; purpose: AuthTokenPurpose },
): Promise<ClaimTokenResult> {
  const tokenHash = hashAuthToken(input.token);
  const { data: record, error } = await db
    .from('dist_auth_tokens')
    .select('token_hash,user_id,purpose,expires_at,consumed_at')
    .eq('token_hash', tokenHash)
    .eq('purpose', input.purpose)
    .maybeSingle();
  if (error) return { kind: 'error', code: error.code, message: 'Could not read the token.' };
  if (!record || record.consumed_at || !authTokenMatches(input.token, record.token_hash, new Date(record.expires_at).getTime())) {
    return { kind: 'invalid' };
  }

  const { data: claimed, error: claimError } = await db
    .from('dist_auth_tokens')
    .update({ consumed_at: new Date().toISOString() })
    .eq('token_hash', tokenHash)
    .eq('purpose', input.purpose)
    .is('consumed_at', null)
    .select('user_id')
    .maybeSingle();
  if (claimError) return { kind: 'error', code: claimError.code, message: 'Could not consume the token.' };
  if (!claimed) return { kind: 'invalid' };

  return { kind: 'ok', userId: String(claimed.user_id ?? record.user_id) };
}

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
  const claim = await claimAuthToken(db, { token, purpose: 'email_verify' });
  if (claim.kind === 'invalid') return { kind: 'invalid' };
  if (claim.kind === 'error') return { kind: 'error', code: claim.code, message: claim.message };

  // The token is already consumed, so only the winning request reaches here.
  const verifiedAt = new Date().toISOString();
  const { error: userError } = await db
    .from('app_users')
    .update({ email_verified_at: verifiedAt })
    .eq('id', claim.userId);
  if (userError) return { kind: 'error', code: userError.code, message: 'Could not verify email.' };

  // Read the account so the issued session carries the same identity the login
  // path would carry. A failure here must not silently produce an empty session.
  const { data: user, error: readError } = await db
    .from('app_users')
    .select('id,email,display_name,avatar_url,role,provider')
    .eq('id', claim.userId)
    .maybeSingle();
  if (readError || !user) {
    return { kind: 'error', code: readError?.code, message: 'Email verified, but the account could not be read. Please log in.' };
  }

  await revokeAllUserSessions(db, claim.userId, 'login');
  const session = await issueSessionToken(db, {
    id: user.id,
    provider: 'email',
    email: user.email,
    name: user.display_name,
    avatar: user.avatar_url,
  }, { emailVerified: true });

  return { kind: 'ok', session };
}

// Claims the reset token before touching the password, so two concurrent
// submissions cannot both change it. A failure after the claim burns the token
// by design; the user must request a fresh reset link.
export async function resetPasswordWithToken(
  db: AuthDb,
  input: { token: string; password: string },
): Promise<ResetPasswordResult> {
  const claim = await claimAuthToken(db, { token: input.token, purpose: 'password_reset' });
  if (claim.kind === 'invalid') return { kind: 'invalid' };
  if (claim.kind === 'error') return { kind: 'error', code: claim.code, message: claim.message, stage: 'claim' };

  const { error } = await db
    .from('app_users')
    .update({ password_hash: hashPassword(input.password), updated_at: new Date().toISOString() })
    .eq('id', claim.userId);
  if (error) return { kind: 'error', code: error.code, message: 'Could not reset password.', stage: 'password' };

  try {
    await revokeAllUserSessions(db, claim.userId, 'password_change');
  } catch (error) {
    return {
      kind: 'error',
      code: error instanceof Error ? error.name : undefined,
      message: 'Password changed, but existing sessions could not be revoked.',
      stage: 'sessions',
    };
  }

  return { kind: 'ok' };
}
