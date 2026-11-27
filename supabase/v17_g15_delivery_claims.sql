-- HER9AL V17 — G1.5 delivery/version/store and claims mechanics.
-- STRICTLY ADDITIVE NEW-OBJECT-ONLY DRAFT / NOT APPLIED.
-- No existing table, policy, trigger, function or row is altered. Every object
-- below is new and inert. Manual fallback only: no provider is contacted, no
-- automatic delivery claim is made, and no DSP/store account is asserted.
-- Provider contract/sandbox and written eligibility remain BLOCKED (O-17/O-18).

create table if not exists public.dist_release_versions (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.releases(id) on delete restrict,
  version integer not null check (version between 1 and 1000),
  metadata_hash text not null check (metadata_hash ~ '^[a-f0-9]{64}$'),
  created_by uuid not null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint uq_dist_release_versions_release_version unique (release_id, version)
);

create table if not exists public.dist_release_stores (
  id uuid primary key default gen_random_uuid(),
  dist_release_version_id uuid not null references public.dist_release_versions(id) on delete restrict,
  store text not null check (length(trim(store)) between 1 and 80),
  requested_by uuid not null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.dist_deliveries (
  id uuid primary key default gen_random_uuid(),
  dist_release_version_id uuid not null references public.dist_release_versions(id) on delete restrict,
  dist_release_store_id uuid not null references public.dist_release_stores(id) on delete restrict,
  provider text not null check (length(trim(provider)) between 1 and 80),
  provider_delivery_id text not null check (length(trim(provider_delivery_id)) between 1 and 200),
  state text not null default 'Awaiting provider' check (state in (
    'Approved internally','Awaiting provider','Sent to provider','Provider accepted',
    'Rejected by provider','Failed','Delivered','Live'
  )),
  package_hash text not null check (package_hash ~ '^[a-f0-9]{64}$'),
  manual_fallback boolean not null default true,
  provider_contacted boolean not null default false,
  sent_at timestamptz null,
  created_by uuid not null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint uq_dist_deliveries_provider_ref unique (provider, provider_delivery_id)
);

create table if not exists public.dist_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (length(trim(provider)) between 1 and 80),
  provider_event_id text not null check (length(trim(provider_event_id)) between 1 and 200),
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  signature_verified boolean not null default false,
  outcome text not null check (outcome in ('accepted','rejected','failed')),
  processed_at timestamptz not null default now(),
  created_by uuid null references public.app_users(id) on delete restrict
);

create table if not exists public.dist_claims (
  id uuid primary key default gen_random_uuid(),
  external_claim_id text not null check (length(trim(external_claim_id)) between 1 and 200),
  release_id uuid null references public.releases(id) on delete restrict,
  store text not null check (length(trim(store)) between 1 and 80),
  state text not null default 'Takedown requested' check (state in (
    'Takedown requested','Processing','Takedown confirmed','Failed'
  )),
  evidence_path text not null check (length(trim(evidence_path)) between 1 and 500),
  created_by uuid not null references public.app_users(id) on delete restrict,
  decided_by uuid null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint uq_dist_claims_external_id unique (external_claim_id)
);

create table if not exists public.dist_claim_decisions (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.dist_claims(id) on delete restrict,
  actor_id uuid not null references public.app_users(id) on delete restrict,
  decision text not null check (decision in ('requested','processing','confirmed','failed')),
  reason text not null check (length(trim(reason)) between 1 and 600),
  created_at timestamptz not null default now()
);

create unique index if not exists uq_dist_release_stores_version_store on public.dist_release_stores(dist_release_version_id, store);
create unique index if not exists uq_dist_provider_events_provider_event_id on public.dist_provider_events(provider, provider_event_id);
create index if not exists idx_dist_deliveries_version_state on public.dist_deliveries(dist_release_version_id, state);
create index if not exists idx_dist_provider_events_processed_at on public.dist_provider_events(provider, processed_at);
create index if not exists idx_dist_claims_state on public.dist_claims(state);

create function public.her9al_v17_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'append-only object: %', tg_table_name;
end;
$$;
revoke all on function public.her9al_v17_reject_mutation() from public, anon, authenticated;
grant execute on function public.her9al_v17_reject_mutation() to service_role;

create trigger trg_dist_provider_events_append_only
  before update or delete on public.dist_provider_events
  for each row execute function public.her9al_v17_reject_mutation();
create trigger trg_dist_claim_decisions_append_only
  before update or delete on public.dist_claim_decisions
  for each row execute function public.her9al_v17_reject_mutation();

-- Insert-first manual fallback. The record stays at Awaiting provider; a human
-- operator must use the licensed distributor account outside this application.
create function public.create_manual_delivery_attempt(
  p_release_id uuid,
  p_actor_id uuid,
  p_version integer,
  p_store text,
  p_package_hash text,
  p_operator_reference text default null
)
returns table(id uuid, state text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version_id uuid;
  v_store_id uuid;
  v_delivery_id uuid;
begin
  if p_release_id is null or p_actor_id is null or p_version is null
     or p_version < 1 or p_version > 1000 then
    raise exception 'invalid manual delivery request';
  end if;
  if trim(coalesce(p_store, '')) = '' or coalesce(p_package_hash, '') !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid manual delivery package';
  end if;
  if not exists (select 1 from public.releases r where r.id = p_release_id and r.user_id = p_actor_id) then
    raise exception 'release not found for actor';
  end if;

  insert into public.dist_release_versions (release_id, version, metadata_hash, created_by)
  values (p_release_id, p_version, p_package_hash, p_actor_id)
  returning id into v_version_id;

  insert into public.dist_release_stores (dist_release_version_id, store, requested_by)
  values (v_version_id, trim(p_store), p_actor_id)
  returning id into v_store_id;

  insert into public.dist_deliveries (
    dist_release_version_id, dist_release_store_id, provider, provider_delivery_id,
    state, package_hash, manual_fallback, provider_contacted, created_by
  )
  values (
    v_version_id, v_store_id, 'manual-fallback',
    concat('manual:', p_release_id::text, ':', p_version::text, ':', trim(p_store)),
    'Awaiting provider', p_package_hash, true, false, p_actor_id
  )
  returning id into v_delivery_id;

  return query select v_delivery_id, 'Awaiting provider'::text;
end;
$$;
revoke all on function public.create_manual_delivery_attempt(uuid, uuid, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.create_manual_delivery_attempt(uuid, uuid, integer, text, text, text) to service_role;

-- Manual fallback only: no provider URL, credential, automatic delivery claim,
-- finalized statement, payout execution, tax rate or legal term is present.
alter table public.dist_release_versions enable row level security;
alter table public.dist_release_stores enable row level security;
alter table public.dist_deliveries enable row level security;
alter table public.dist_provider_events enable row level security;
alter table public.dist_claims enable row level security;
alter table public.dist_claim_decisions enable row level security;

revoke all on table public.dist_release_versions from anon, authenticated;
revoke all on table public.dist_release_stores from anon, authenticated;
revoke all on table public.dist_deliveries from anon, authenticated;
revoke all on table public.dist_provider_events from anon, authenticated;
revoke all on table public.dist_claims from anon, authenticated;
revoke all on table public.dist_claim_decisions from anon, authenticated;

grant select, insert on table public.dist_release_versions to service_role;
grant select, insert on table public.dist_release_stores to service_role;
grant select, insert on table public.dist_deliveries to service_role;
grant select, insert on table public.dist_provider_events to service_role;
grant select, insert, update on table public.dist_claims to service_role;
grant select, insert on table public.dist_claim_decisions to service_role;
