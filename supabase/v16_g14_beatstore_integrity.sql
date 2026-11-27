-- HER9AL V16 — G1.4 Beatstore webhook/event integrity. DRAFT / NOT APPLIED.
-- NON-DESTRUCTIVE DESIGN DRAFT: not strictly new-object-only; it declares policies
-- and replaces its own event-claim functions. No row is rewritten here.
-- DRAFT / NOT APPLIED. No migration was run, no existing row is rewritten, and no
-- table/column is dropped, renamed or repurposed. Intended only for a separately
-- approved isolated Preview/Staging project with synthetic data.
--
-- The application claims each object before producing an effect and fails closed with
-- 503 when it is absent. Database uniqueness, RLS and trigger behaviour remain
-- IMPLEMENTED — NOT VERIFIED until an explicitly approved migration/test gate.

-- 1. Insert-first webhook event ledger: one row per provider event ID, with a raw
-- payload hash and the recorded result so a replay has no second business effect.
create table if not exists public.webhook_events (
  event_id text primary key,
  provider text not null check (provider = 'stripe'),
  event_type text,
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'processing' check (status in ('processing', 'processed', 'rejected')),
  result_status integer,
  result_body jsonb,
  order_id uuid references public.orders(id) on delete set null,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create unique index if not exists uq_webhook_events_event_id on public.webhook_events(event_id);
create index if not exists webhook_events_provider_processed_idx on public.webhook_events(provider, processed_at);
alter table public.webhook_events enable row level security;
revoke all on table public.webhook_events from anon, authenticated;
grant select, insert, update on table public.webhook_events to service_role;
revoke delete on table public.webhook_events from service_role;

-- 2. Claim keys: scope + hashed key is claimed before any order, entitlement, lock or
-- Stripe call. A processed snapshot is immutable; only an incomplete claim is released.
create table if not exists public.beatstore_idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('free_claim', 'checkout_create')),
  key_hash text not null check (key_hash ~ '^[a-f0-9]{64}$'),
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'processing' check (status in ('processing', 'processed')),
  response_snapshot jsonb,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create unique index if not exists uq_beatstore_idempotency_scope_key
  on public.beatstore_idempotency_keys(scope, key_hash);
alter table public.beatstore_idempotency_keys enable row level security;
revoke all on table public.beatstore_idempotency_keys from anon, authenticated;
grant select, insert, update, delete on table public.beatstore_idempotency_keys to service_role;

-- 3. Global exclusive-beat lock: one holder per beat; the partial index below makes
-- the license state the final authority. No customer row is rewritten.
create table if not exists public.beat_exclusive_locks (
  beat_id uuid primary key references public.beats(id) on delete cascade,
  lock_id uuid not null,
  order_id uuid references public.orders(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_beat_exclusive_lock_id on public.beat_exclusive_locks(lock_id);
alter table public.beat_exclusive_locks enable row level security;
revoke all on table public.beat_exclusive_locks from anon, authenticated;
grant select, insert, update, delete on table public.beat_exclusive_locks to service_role;

alter table public.licenses add column if not exists exclusive_lock_order_id uuid;
create unique index if not exists uq_exclusive_license_active_beat
  on public.licenses(beat_id)
  where is_exclusive and active and exclusive_lock_order_id is not null;

alter table public.order_items add column if not exists free_claim_key text;
create unique index if not exists uq_free_claim_user_license
  on public.order_items(free_claim_key)
  where free_claim_key is not null;

-- 4. Append-only status audit: every order status change writes one immutable row in
-- the same statement transaction as the update. No client-supplied status is trusted.
create table if not exists public.order_status_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  from_status text,
  to_status text not null,
  source text not null,
  event_id text,
  created_at timestamptz not null default now()
);
create index if not exists order_status_events_order_idx on public.order_status_events(order_id, created_at);
alter table public.order_status_events enable row level security;
revoke all on table public.order_status_events from anon, authenticated;
grant select, insert on table public.order_status_events to service_role;
revoke update, delete on table public.order_status_events from service_role;

-- 5. Trigger guards. Named separately so this draft is self-contained and does not
-- depend on an earlier G1.2 function having been applied.
create or replace function public.her9al_g14_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'append-only/immutable table: %', tg_table_name;
end;
$$;
revoke all on function public.her9al_g14_reject_mutation() from public, anon, authenticated;
grant execute on function public.her9al_g14_reject_mutation() to service_role;

drop trigger if exists trg_webhook_events_no_delete on public.webhook_events;
create trigger trg_webhook_events_no_delete
  before delete on public.webhook_events
  for each row execute function public.her9al_g14_reject_mutation();

create or replace function public.her9al_g14_webhook_identity_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.event_id is distinct from old.event_id
     or new.provider is distinct from old.provider
     or new.payload_sha256 is distinct from old.payload_sha256
     or new.created_at is distinct from old.created_at then
    raise exception 'webhook event identity is immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.her9al_g14_webhook_identity_immutable() from public, anon, authenticated;
grant execute on function public.her9al_g14_webhook_identity_immutable() to service_role;

drop trigger if exists trg_webhook_events_identity_immutable on public.webhook_events;
create trigger trg_webhook_events_identity_immutable
  before update on public.webhook_events
  for each row execute function public.her9al_g14_webhook_identity_immutable();

create or replace function public.her9al_g14_idempotency_identity_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.scope is distinct from old.scope
     or new.key_hash is distinct from old.key_hash
     or new.request_hash is distinct from old.request_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'idempotency claim identity is immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.her9al_g14_idempotency_identity_immutable() from public, anon, authenticated;
grant execute on function public.her9al_g14_idempotency_identity_immutable() to service_role;

drop trigger if exists trg_beatstore_idempotency_identity_immutable on public.beatstore_idempotency_keys;
create trigger trg_beatstore_idempotency_identity_immutable
  before update on public.beatstore_idempotency_keys
  for each row execute function public.her9al_g14_idempotency_identity_immutable();

create or replace function public.her9al_g14_idempotency_delete_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'processed' then
    raise exception 'processed idempotency keys are immutable';
  end if;
  return old;
end;
$$;
revoke all on function public.her9al_g14_idempotency_delete_guard() from public, anon, authenticated;
grant execute on function public.her9al_g14_idempotency_delete_guard() to service_role;

drop trigger if exists trg_beatstore_idempotency_delete_guard on public.beatstore_idempotency_keys;
create trigger trg_beatstore_idempotency_delete_guard
  before delete on public.beatstore_idempotency_keys
  for each row execute function public.her9al_g14_idempotency_delete_guard();

create or replace function public.her9al_g14_exclusive_lock_identity_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.beat_id is distinct from old.beat_id
     or new.lock_id is distinct from old.lock_id
     or new.created_at is distinct from old.created_at then
    raise exception 'exclusive lock identity is immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.her9al_g14_exclusive_lock_identity_immutable() from public, anon, authenticated;
grant execute on function public.her9al_g14_exclusive_lock_identity_immutable() to service_role;

drop trigger if exists trg_beat_exclusive_lock_identity_immutable on public.beat_exclusive_locks;
create trigger trg_beat_exclusive_lock_identity_immutable
  before update on public.beat_exclusive_locks
  for each row execute function public.her9al_g14_exclusive_lock_identity_immutable();

drop trigger if exists trg_order_status_events_append_only on public.order_status_events;
create trigger trg_order_status_events_append_only
  before update or delete on public.order_status_events
  for each row execute function public.her9al_g14_reject_mutation();

create or replace function public.her9al_g14_audit_order_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    insert into public.order_status_events (order_id, from_status, to_status, source, event_id)
    values (
      new.id,
      old.status,
      new.status,
      coalesce(current_setting('her9al.webhook_event_id', true), 'server'),
      nullif(current_setting('her9al.webhook_event_id', true), '')
    );
  end if;
  return new;
end;
$$;
revoke all on function public.her9al_g14_audit_order_status() from public, anon, authenticated;
grant execute on function public.her9al_g14_audit_order_status() to service_role;

drop trigger if exists trg_orders_status_audit on public.orders;
create trigger trg_orders_status_audit
  after update of status on public.orders
  for each row execute function public.her9al_g14_audit_order_status();
