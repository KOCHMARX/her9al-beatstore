import crypto from 'crypto';
import { createSessionToken, type Her9alUser } from './auth-session.ts';

type SessionDb = {
  from(table: string): any;
};

export type IssuedSession = { token: string; sid: string };

export async function issueSessionToken(
  db: SessionDb,
  user: Her9alUser,
  options: { emailVerified?: boolean } = {},
): Promise<IssuedSession> {
  const sid = crypto.randomUUID();
  const emailVerified = options.emailVerified ?? user.provider !== 'email';
  const token = createSessionToken(user, { sid, ver: 1, emailVerified });
  const { error } = await db.from('dist_sessions').insert({
    sid,
    user_id: user.id,
    version: 1,
    status: 'active',
    email_verified: emailVerified,
  });
  if (error) throw error;
  return { token, sid };
}

export async function activeSession(db: SessionDb, sid: string, ver: number) {
  const { data, error } = await db.from('dist_sessions')
    .select('sid,user_id,version,status,email_verified')
    .eq('sid', sid)
    .maybeSingle();
  if (error || !data || data.status !== 'active' || data.version !== ver) return null;
  return data as { sid: string; user_id: string; version: number; status: string; email_verified: boolean };
}

export async function revokeSession(db: SessionDb, sid: string, reason: 'logout' | 'password_change' | 'role_change') {
  const { error } = await db.from('dist_sessions')
    .update({ status: 'revoked', revoked_at: new Date().toISOString(), revocation_reason: reason })
    .eq('sid', sid)
    .eq('status', 'active');
  if (error) throw error;
}

export async function revokeAllUserSessions(db: SessionDb, userId: string, reason: 'login' | 'password_change' | 'role_change') {
  const { error } = await db.from('dist_sessions')
    .update({ status: 'revoked', revoked_at: new Date().toISOString(), revocation_reason: reason })
    .eq('user_id', userId)
    .eq('status', 'active');
  if (error) throw error;
}
