-- HER9AL staging auth transactional dry run. GENERATED — do not edit by hand.
-- Regenerate with: node --experimental-strip-types scripts/build-auth-dry-run.ts
--
-- Purpose: prove the four auth migrations apply cleanly, in order, on a disposable
-- staging copy, then undo EVERYTHING. The final statement is ROLLBACK; there is no COMMIT.
--
-- NOTE: unlike the read-only preflight script, this script issues DDL and performs
-- writes INSIDE a transaction. ROLLBACK guarantees no persistent change, but it still
-- requires a staging project you can afford to lose AND a separately authorized run.
-- Run the read-only preflight first. Never run against production. Prints no secrets.
--
-- It verifies only that each statement succeeds in order with no missing dependency,
-- constraint conflict, duplicate, or type mismatch. It does not guarantee existing
-- data satisfies everything on a re-applied database; confirm via preflight output.

begin;

-- ============================================================
-- supabase/schema.sql
-- ============================================================
create extension if not exists "pgcrypto";

-- HER9AL V4 uses its own OAuth session and app_users table.
create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('google','discord')),
  provider_user_id text not null,
  email text,
  display_name text,
  avatar_url text,
  role text not null default 'customer' check (role in ('owner','admin','editor','customer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider, provider_user_id)
);
create index if not exists app_users_email_idx on public.app_users(lower(email));

create table if not exists public.albums (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  cover_url text,
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.beats (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  slug text unique not null,
  bpm int,
  musical_key text,
  mood text,
  cover_url text,
  preview_url text,
  master_path text,
  album_id uuid references public.albums(id) on delete set null,
  published boolean not null default false,
  created_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.licenses (
  id uuid primary key default gen_random_uuid(),
  beat_id uuid not null references public.beats(id) on delete cascade,
  name text not null,
  price_cents int not null check(price_cents >= 0),
  file_format text default 'WAV + MP3',
  is_exclusive boolean not null default false,
  terms text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  status text not null default 'pending' check(status in ('pending','paid','cancelled','refunded')),
  provider text,
  provider_ref text,
  total_cents int not null default 0,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  beat_id uuid not null references public.beats(id),
  license_id uuid not null references public.licenses(id),
  price_cents int not null,
  created_at timestamptz not null default now()
);

-- Storage buckets. Covers/previews are public; masters are private.
insert into storage.buckets (id,name,public,file_size_limit)
values ('beat-covers','beat-covers',true,8388608)
on conflict (id) do update set public=true;
insert into storage.buckets (id,name,public,file_size_limit)
values ('beat-previews','beat-previews',true,104857600)
on conflict (id) do update set public=true;
insert into storage.buckets (id,name,public,file_size_limit)
values ('beat-masters','beat-masters',false,104857600)
on conflict (id) do update set public=false;

-- All database and storage writes in V4 go through server-only service role routes.
-- Service role bypasses RLS. Browser clients do not need direct table access.
alter table public.app_users enable row level security;
alter table public.albums enable row level security;
alter table public.beats enable row level security;
alter table public.licenses enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

-- Optional read-only policies for public catalog if you ever query directly from browser.
drop policy if exists "public published beats" on public.beats;
create policy "public published beats" on public.beats for select using (published=true);
drop policy if exists "public active licenses" on public.licenses;
create policy "public active licenses" on public.licenses for select using (active=true);

-- V5 profile avatars: public user-uploaded PNG/JPG/JPEG/WEBP/GIF images.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values (
  'profile-avatars',
  'profile-avatars',
  true,
  8388608,
  array['image/png','image/jpeg','image/webp','image/gif']
)
on conflict (id) do update set
  public=true,
  file_size_limit=8388608,
  allowed_mime_types=array['image/png','image/jpeg','image/webp','image/gif'];

-- V7 catalog metadata (safe on new or upgraded projects)
alter table public.beats add column if not exists genre text;
alter table public.beats add column if not exists style text;
alter table public.beats add column if not exists description text;
create index if not exists beats_genre_idx on public.beats(genre);
create index if not exists beats_style_idx on public.beats(style);
create index if not exists beats_album_idx on public.beats(album_id);
drop policy if exists "public published albums" on public.albums;
create policy "public published albums" on public.albums for select using (published=true);

-- ============================================================
-- supabase/v9_pro_upgrade.sql
-- ============================================================
-- HER9AL V9: email/password accounts + larger beat masters.
alter table public.app_users add column if not exists password_hash text;
alter table public.app_users drop constraint if exists app_users_provider_check;
alter table public.app_users add constraint app_users_provider_check check (provider in ('google','discord','email'));
create unique index if not exists app_users_email_credentials_unique on public.app_users(lower(email)) where provider='email';

update storage.buckets
set file_size_limit = 524288000
where id = 'beat-masters';

update storage.buckets
set file_size_limit = 104857600
where id = 'beat-previews';

-- ============================================================
-- supabase/v11_security_hardening.sql
-- ============================================================
-- HER9AL V11: additive, database-backed API rate limiting.
-- This does not alter users, beats, purchases, releases, or Storage objects.
create table if not exists public.api_rate_limits (
  key_hash text not null,
  action text not null,
  window_start timestamptz not null default now(),
  hits integer not null default 1 check (hits > 0),
  primary key (key_hash, action)
);

alter table public.api_rate_limits enable row level security;
revoke all on table public.api_rate_limits from anon, authenticated;
create index if not exists api_rate_limits_window_idx on public.api_rate_limits(window_start);

create or replace function public.consume_rate_limit(
  p_key_hash text,
  p_action text,
  p_window_seconds integer,
  p_max_hits integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_hits integer;
begin
  if length(p_key_hash) <> 64 or p_action !~ '^[A-Za-z0-9_-]{1,60}$' then
    raise exception 'invalid rate-limit key';
  end if;
  if p_window_seconds < 1 or p_window_seconds > 86400 or p_max_hits < 1 or p_max_hits > 10000 then
    raise exception 'invalid rate-limit settings';
  end if;

  if random() < 0.01 then
    delete from public.api_rate_limits where window_start < now() - interval '7 days';
  end if;

  insert into public.api_rate_limits as limits (key_hash, action, window_start, hits)
  values (p_key_hash, p_action, now(), 1)
  on conflict (key_hash, action) do update set
    hits = case
      when limits.window_start <= now() - make_interval(secs => p_window_seconds) then 1
      else limits.hits + 1
    end,
    window_start = case
      when limits.window_start <= now() - make_interval(secs => p_window_seconds) then now()
      else limits.window_start
    end
  returning hits into current_hits;

  return current_hits <= p_max_hits;
end;
$$;

revoke all on function public.consume_rate_limit(text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text,text,integer,integer) to service_role;

-- ============================================================
-- supabase/v13_g11_security.sql
-- ============================================================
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

-- Roll back every change. There is intentionally no COMMIT.
rollback;
