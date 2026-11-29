import { NextResponse } from 'next/server';
import { emailAuthConfigurationError } from '@/lib/auth-config';
import { oauthProviderStatus } from '@/lib/oauth-flow';

export const runtime = 'nodejs';

// Browser-safe provider availability. It contains booleans, missing variable
// names and safe problem messages only; no client secret, service-role key, or
// token is ever returned.
export async function GET() {
  const emailProblem = emailAuthConfigurationError();
  const emailReady = !emailProblem;
  const google = oauthProviderStatus('google');
  const discord = oauthProviderStatus('discord');

  return NextResponse.json(
    {
      email: {
        available: emailReady,
        missing: emailProblem?.missing ?? [],
        code: emailProblem?.code ?? null,
        error: emailProblem?.message ?? null,
      },
      google: { ...google, available: google.available && emailReady },
      discord: { ...discord, available: discord.available && emailReady },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
