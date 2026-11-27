import { NextRequest, NextResponse } from 'next/server';
import { sessionCookie } from '@/lib/auth-session';
import { adminDb, upsertOAuthUser } from '@/lib/db';
import {
  completeOAuthFlow,
  oauthPkceChallengeCookie,
  oauthPkceCookie,
  oauthRedirectUri,
  oauthRequestContext,
  oauthStateCookie,
} from '@/lib/oauth-flow';
import { issueSessionToken } from '@/lib/session-store';

export const runtime = 'nodejs';

function appRedirect(path: string) {
  return new NextResponse(null, { status: 307, headers: { location: path } });
}

export async function GET(req: NextRequest) {
  const context = oauthRequestContext(req);
  const outcome = await completeOAuthFlow({
    provider: 'discord',
    code: req.nextUrl.searchParams.get('code'),
    state: req.nextUrl.searchParams.get('state'),
    savedState: req.cookies.get(oauthStateCookie('discord'))?.value,
    savedCodeVerifier: req.cookies.get(oauthPkceCookie('discord'))?.value,
    savedCodeChallenge: req.cookies.get(oauthPkceChallengeCookie('discord'))?.value,
    providerError: req.nextUrl.searchParams.get('error'),
    redirectUri: oauthRedirectUri('discord', context),
    upsertUser: upsertOAuthUser,
    createSession: async user => issueSessionToken(adminDb(), user).then(issued => issued.token),
  });

  const res = outcome.kind === 'session' ? appRedirect('/profile') : appRedirect(outcome.path);
  if (outcome.kind === 'session') res.cookies.set(sessionCookie.name, outcome.token, sessionCookie.options);
  res.cookies.delete(outcome.stateCookie);
  res.cookies.delete(oauthPkceCookie('discord'));
  res.cookies.delete(oauthPkceChallengeCookie('discord'));
  return res;
}
