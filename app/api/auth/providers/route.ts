import { NextResponse } from 'next/server';
import { missingEmailAuthEnv } from '@/lib/auth-config';
import { oauthProviderStatus } from '@/lib/oauth-flow';

export const runtime = 'nodejs';

// Browser-safe provider availability. It contains booleans and missing variable
// names only; no client secret, service-role key, or token is ever returned.
export async function GET() {
  const emailMissing = missingEmailAuthEnv();
  const emailReady = emailMissing.length === 0;
  const google = oauthProviderStatus('google');
  const discord = oauthProviderStatus('discord');

  return NextResponse.json(
    {
      email: { available: emailReady, missing: emailMissing },
      google: { ...google, available: google.available && emailReady },
      discord: { ...discord, available: discord.available && emailReady },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
