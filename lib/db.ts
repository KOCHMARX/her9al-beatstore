import { createClient } from '@supabase/supabase-js';
import { hashAuthToken } from './auth-tokens.ts';
import { decideOwnerBootstrap } from './owner-bootstrap.ts';
import { resolveSupabaseServerKey } from './supabase-keys.ts';

export function adminDb() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const resolved = resolveSupabaseServerKey(process.env);
  const key = resolved?.value;

  if (!url || !key) {
    // Booleans and the variable name only. Never log the key itself.
    console.error('SUPABASE CONFIG MISSING', {
      hasUrl: !!url,
      hasKey: !!key,
      keyVariable: resolved?.name || null,
    });
    throw new Error('Supabase server configuration is missing');
  }

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type AppUser = {
  id: string;
  provider: 'google' | 'discord' | 'email';
  provider_user_id: string;
  email: string | null;
  display_name: string | null;
  avatar_url: string | null;
  role: 'owner' | 'admin' | 'editor' | 'customer';
};

export type MinimalDb = { from(table: string): any };

export async function upsertOAuthUser(input: {
  provider: 'google' | 'discord' | 'email';
  providerUserId: string;
  email?: string | null;
  name?: string | null;
  avatar?: string | null;
}, db: MinimalDb = adminDb()) {
  const ownerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
  const incomingEmail = (input.email || '').trim().toLowerCase();

  const { data: existing, error: lookupError } = await db
    .from('app_users')
    .select('*')
    .eq('provider', input.provider)
    .eq('provider_user_id', input.providerUserId)
    .maybeSingle();

  if (lookupError) {
    console.error('HER9AL USER LOOKUP ERROR:', lookupError);
    throw lookupError;
  }

  if (existing) {
    // Ordinary verified-provider logins never change role. A demoted owner stays
    // demoted; role changes require an explicit audited owner action.
    const patch: Record<string, unknown> = {
      email: input.email ?? existing.email,
      updated_at: new Date().toISOString(),
    };
    if (!existing.display_name && input.name) patch.display_name = input.name;
    if (!existing.avatar_url && input.avatar) patch.avatar_url = input.avatar;

    const { data, error } = await db
      .from('app_users')
      .update(patch)
      .eq('id', existing.id)
      .select('*')
      .single();

    if (error) {
      console.error('HER9AL USER UPDATE ERROR:', error);
      throw error;
    }
    return data as AppUser;
  }

  const { data: owners, error: ownerCountError } = await db
    .from('app_users')
    .select('id')
    .eq('role', 'owner');
  if (ownerCountError) {
    console.error('HER9AL OWNER COUNT ERROR:', { code: ownerCountError.code });
    throw ownerCountError;
  }
  const ownerCount = Array.isArray(owners) ? owners.length : 0;

  let bootstrapAlreadyUsed = true;
  if (ownerCount === 0 && ownerEmail && ownerEmail === incomingEmail) {
    const { data: ledgerRows, error: ledgerError } = await db
      .from('dist_owner_bootstrap')
      .select('provider,provider_user_id');
    // A missing/unreadable ledger must fail closed rather than grant owner.
    bootstrapAlreadyUsed = !!ledgerError || (Array.isArray(ledgerRows) && ledgerRows.length > 0);
  }

  const decision = decideOwnerBootstrap({
    existingRole: null,
    ownerCount,
    ownerEmail,
    incomingEmail,
    provider: input.provider,
    providerUserId: input.providerUserId,
    bootstrapAlreadyUsed,
  });

  if (decision.shouldInsertLedger) {
    const { error: ledgerInsertError } = await db.from('dist_owner_bootstrap').insert({
      provider: input.provider,
      provider_user_id: input.providerUserId,
      email_hash: hashAuthToken(incomingEmail),
      claimed_at: new Date().toISOString(),
    });
    if (ledgerInsertError) {
      console.error('HER9AL OWNER BOOTSTRAP LEDGER ERROR', { code: ledgerInsertError.code });
      throw ledgerInsertError;
    }
  }

  const { data, error } = await db
    .from('app_users')
    .insert({
      provider: input.provider,
      provider_user_id: input.providerUserId,
      email: input.email ?? null,
      display_name: input.name ?? null,
      avatar_url: input.avatar ?? null,
      role: decision.role,
    })
    .select('*')
    .single();

  if (error) {
    console.error('HER9AL USER INSERT ERROR:', error);
    throw error;
  }
  return data as AppUser;
}
