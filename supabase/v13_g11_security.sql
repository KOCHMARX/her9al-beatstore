-- HER9AL V13 — G1.1 security controls. DRAFT / NOT APPLIED.
-- NON-DESTRUCTIVE DESIGN DRAFT: not strictly new-object-only; it adds columns to
-- existing objects and declares policies/functions. No row is rewritten here.
-- No row is rewritten. No existing table is dropped, renamed, or repurposed.
-- Apply only under a separately approved Staging/Production migration gate.

-- Email/password verification state. Existing rows are left untouched and are
-- treated as unverified by the application until an explicit verification occurs.
alter table public.app_users
  add column if not exists email_verified_at timestamptz;

create table if not exists public.dist_security_audit (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  actor_role text not null,
  action text not null,
  target_user_id uuid,
  from_role text,
  to_role text,
  decision text not null check (decision in ('allowed','denied')),
  reason text,
  created_at timestamptz not null default now()
);
alter table public.dist_security_audit enable row level security;
revoke all on table public.dist_security_audit from anon, authenticated;
grant select, insert on table public.dist_security_audit to service_role;

create table if not exists public.dist_owner_bootstrap (
  provider text not null check (provider in ('google','discord')),
  provider_user_id text not null,
  email_hash text not null,
  claimed_at timestamptz not null default now(),
  primary key (provider, provider_user_id)
);
alter table public.dist_owner_bootstrap enable row level security;
revoke all on table public.dist_owner_bootstrap from anon, authenticated;
grant select, insert on table public.dist_owner_bootstrap to service_role;

create table if not exists public.dist_auth_tokens (
  token_hash text primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  purpose text not null check (purpose in ('email_verify','password_reset')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);
alter table public.dist_auth_tokens enable row level security;
revoke all on table public.dist_auth_tokens from anon, authenticated;
grant select, insert, update, delete on table public.dist_auth_tokens to service_role;
create index if not exists dist_auth_tokens_user_purpose_idx
  on public.dist_auth_tokens(user_id, purpose);

create table if not exists public.dist_sessions (
  sid text primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  version integer not null default 1,
  status text not null default 'active' check (status in ('active','revoked')),
  email_verified boolean not null default false,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revocation_reason text
);
alter table public.dist_sessions enable row level security;
revoke all on table public.dist_sessions from anon, authenticated;
grant select, insert, update on table public.dist_sessions to service_role;
create index if not exists dist_sessions_user_status_idx
  on public.dist_sessions(user_id, status);

create table if not exists public.dist_mfa_factors (
  user_id uuid primary key references public.app_users(id) on delete cascade,
  secret text not null,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
alter table public.dist_mfa_factors enable row level security;
revoke all on table public.dist_mfa_factors from anon, authenticated;
grant select, insert, update on table public.dist_mfa_factors to service_role;

-- Append-only audit/trust ledgers. Service role must not silently rewrite history.
create or replace function public.reject_immutable_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'append-only table: %', tg_table_name;
end;
$$;
revoke all on function public.reject_immutable_update() from public, anon, authenticated;

drop trigger if exists trg_dist_security_audit_immutable on public.dist_security_audit;
create trigger trg_dist_security_audit_immutable
  before update or delete on public.dist_security_audit
  for each row execute function public.reject_immutable_update();

drop trigger if exists trg_dist_owner_bootstrap_immutable on public.dist_owner_bootstrap;
create trigger trg_dist_owner_bootstrap_immutable
  before update or delete on public.dist_owner_bootstrap
  for each row execute function public.reject_immutable_update();
