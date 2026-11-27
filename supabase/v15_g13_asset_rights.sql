-- HER9AL V15 — G1.3 verified asset registry, rights evidence and ISRC draft.
-- ADDITIVE DRAFT / NOT APPLIED. This file must not be run against Production or
-- any existing project. No migration was applied during G1.3.

-- Conservative locally curated allocation prefixes. Completeness against the
-- current official IFPI list is BLOCKED under the no-remote constraint; this
-- deliberately rejects unallocated-looking prefixes such as ZZ and never proves
-- allocation or ownership of an individual identifier.
create or replace function public.her9al_valid_isrc(p_isrc text)
returns boolean language plpgsql immutable as $$
declare
  normalized text := upper(regexp_replace(coalesce(p_isrc, ''), '[\s-]', '', 'g'));
begin
  if normalized !~ '^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$' then return false; end if;
  return substr(normalized, 1, 2) = any(array[
    'AD','AE','AL','AM','AR','AT','AU','BE','BG','BR','CA','CH','CL','CN',
    'CO','CZ','DE','DK','DZ','EE','EG','ES','FI','FR','GB','GR','HK','HR',
    'HU','ID','IE','IL','IN','IS','IT','JP','KE','KR','LT','LU','LV','MX',
    'MY','NG','NL','NO','NZ','PH','PL','PT','RO','RU','SE','SG','SI','SK',
    'TH','TR','TW','UA','US','VN','ZA'
  ]);
end $$;

create table if not exists public.dist_assets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.app_users(id) on delete restrict,
  owner_id uuid not null references public.app_users(id) on delete restrict,
  storage_path text not null unique,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  byte_size bigint not null check (byte_size > 0),
  canonical_mime text not null,
  kind text not null check (kind in ('audio', 'art')),
  verified_at timestamptz not null default now(),
  unique (owner_id, sha256)
);

create table if not exists public.dist_tracks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.app_users(id) on delete restrict,
  dist_release_id uuid not null references public.releases(id) on delete restrict,
  track_number int not null check (track_number > 0),
  asset_id uuid not null references public.dist_assets(id) on delete restrict,
  isrc text null check (isrc is null or public.her9al_valid_isrc(isrc)),
  duration_ms int null check (duration_ms is null or duration_ms >= 0),
  explicit_flag boolean not null default false,
  unique (dist_release_id, track_number)
);
create index if not exists dist_tracks_asset_id_idx on public.dist_tracks (asset_id);

create table if not exists public.dist_artist_documents (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.app_users(id) on delete restrict,
  owner_id uuid not null references public.app_users(id) on delete restrict,
  kind text not null check (kind in ('master', 'beat', 'sample', 'feature', 'license')),
  storage_path text not null unique,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  byte_size bigint not null check (byte_size > 0),
  canonical_mime text not null check (canonical_mime in ('application/pdf', 'image/png', 'image/jpeg')),
  unique (owner_id, kind, sha256)
);

create table if not exists public.dist_rights_claims (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.app_users(id) on delete restrict,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.app_users(id) on delete restrict,
  user_id uuid not null references public.app_users(id) on delete restrict,
  kind text not null check (kind in ('master', 'beat', 'sample', 'feature', 'license')),
  state text not null default 'submitted' check (state in ('submitted', 'needs_info', 'verified', 'rejected')),
  evidence_path text not null unique,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  decided_by uuid null references public.app_users(id) on delete restrict,
  reason text null
);
create index if not exists dist_rights_claims_user_state_idx on public.dist_rights_claims (user_id, state);

create table if not exists public.dist_audit_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.app_users(id) on delete restrict,
  claim_id uuid not null references public.dist_rights_claims(id) on delete restrict,
  actor_id uuid not null references public.app_users(id) on delete restrict,
  from_state text null,
  to_state text not null,
  note text null
);

create or replace function public.her9al_reject_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'HER9AL append-only rows cannot be updated or deleted';
end $$;

drop trigger if exists trg_dist_assets_append_only on public.dist_assets;
create trigger trg_dist_assets_append_only
  before update or delete on public.dist_assets
  for each row execute function public.her9al_reject_mutation();

drop trigger if exists trg_dist_rights_audit_append_only on public.dist_audit_events;
create trigger trg_dist_rights_audit_append_only
  before update or delete on public.dist_audit_events
  for each row execute function public.her9al_reject_mutation();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('release-rights', 'release-rights', false, 10485760,
        array['application/pdf', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

create or replace function public.submit_rights_evidence(
  p_owner_id uuid,
  p_kind text,
  p_storage_path text,
  p_sha256 text,
  p_byte_size bigint,
  p_canonical_mime text
)
returns table (id uuid, state text)
language plpgsql security definer set search_path = public as $$
declare
  v_claim_id uuid;
  v_state text;
  v_doc_new boolean := false;
  v_claim_new boolean := false;
begin
  if p_owner_id is null or p_kind not in ('master','beat','sample','feature','license')
     or p_storage_path is null or p_sha256 !~ '^[a-f0-9]{64}$'
     or p_byte_size is null or p_byte_size <= 0
     or p_canonical_mime not in ('application/pdf','image/png','image/jpeg') then
    raise exception 'Invalid rights evidence request' using errcode = '22023';
  end if;
  perform 1 from public.app_users where id = p_owner_id;
  if not found then raise exception 'Unknown evidence owner' using errcode = '23503'; end if;

  insert into public.dist_artist_documents
    (created_by, owner_id, kind, storage_path, sha256, byte_size, canonical_mime)
  values
    (p_owner_id, p_owner_id, p_kind, p_storage_path, p_sha256, p_byte_size, p_canonical_mime)
  on conflict (owner_id, kind, sha256) do nothing;
  v_doc_new := found;

  insert into public.dist_rights_claims
    (created_by, user_id, kind, evidence_path, sha256, state)
  values
    (p_owner_id, p_owner_id, p_kind, p_storage_path, p_sha256, 'submitted')
  on conflict (evidence_path) do nothing;
  v_claim_new := found;

  select c.id, c.state into v_claim_id, v_state
  from public.dist_rights_claims c
  where c.evidence_path = p_storage_path and c.user_id = p_owner_id;

  if v_doc_new then
    insert into public.dist_audit_events (created_by, claim_id, actor_id, from_state, to_state, note)
    values (p_owner_id, v_claim_id, p_owner_id, null, 'evidence_submitted', 'Private evidence registered');
  end if;
  if v_claim_new then
    insert into public.dist_audit_events (created_by, claim_id, actor_id, from_state, to_state, note)
    values (p_owner_id, v_claim_id, p_owner_id, null, 'submitted', 'Rights claim created');
  end if;

  return query select v_claim_id, v_state;
end $$;

create or replace function public.decide_rights_claim(
  p_claim_id uuid,
  p_actor_id uuid,
  p_decision text,
  p_reason text
)
returns table (id uuid, state text)
language plpgsql security definer set search_path = public as $$
declare
  v_claim public.dist_rights_claims%rowtype;
  v_role text;
begin
  select role into v_role from public.app_users where id = p_actor_id;
  if v_role not in ('owner','admin','editor') then
    raise exception 'Only review staff can decide rights evidence' using errcode = '42501';
  end if;
  if p_decision not in ('verified','rejected','needs_info') then
    raise exception 'Invalid rights decision' using errcode = '22023';
  end if;
  if p_decision <> 'verified' and coalesce(trim(p_reason), '') = '' then
    raise exception 'A decision reason is required' using errcode = '22023';
  end if;

  select * into v_claim from public.dist_rights_claims where id = p_claim_id for update;
  if not found then raise exception 'Rights claim not found' using errcode = 'P0002'; end if;
  if v_claim.user_id = p_actor_id then
    raise exception 'A claimant cannot decide their own evidence' using errcode = '42501';
  end if;
  if v_claim.state not in ('submitted','needs_info') then
    raise exception 'This rights claim is no longer open' using errcode = '23514';
  end if;

  update public.dist_rights_claims
  set state = p_decision, decided_by = p_actor_id, reason = p_reason,
      updated_at = now(), updated_by = p_actor_id
  where id = p_claim_id;

  insert into public.dist_audit_events (created_by, claim_id, actor_id, from_state, to_state, note)
  values (p_actor_id, p_claim_id, p_actor_id, v_claim.state, p_decision, p_reason);

  return query select p_claim_id, p_decision;
end $$;

alter table public.dist_assets enable row level security;
alter table public.dist_tracks enable row level security;
alter table public.dist_artist_documents enable row level security;
alter table public.dist_rights_claims enable row level security;
alter table public.dist_audit_events enable row level security;

revoke all on public.dist_assets from anon, authenticated;
revoke all on public.dist_tracks from anon, authenticated;
revoke all on public.dist_artist_documents from anon, authenticated;
revoke all on public.dist_rights_claims from anon, authenticated;
revoke all on public.dist_audit_events from anon, authenticated;

grant select, insert on public.dist_assets to service_role;
grant select, insert, update, delete on public.dist_tracks to service_role;
grant select, insert on public.dist_artist_documents to service_role;
grant select, insert, update on public.dist_rights_claims to service_role;
grant select, insert on public.dist_audit_events to service_role;

revoke update, delete on public.dist_assets from service_role;
revoke update, delete on public.dist_audit_events from service_role;

revoke all on function public.submit_rights_evidence(uuid,text,text,text,bigint,text) from anon, authenticated;
revoke all on function public.decide_rights_claim(uuid,uuid,text,text) from anon, authenticated;
grant execute on function public.submit_rights_evidence(uuid,text,text,text,bigint,text) to service_role;
grant execute on function public.decide_rights_claim(uuid,uuid,text,text) to service_role;

-- Status: IMPLEMENTED — NOT VERIFIED as design only. No table, bucket, trigger,
-- constraint or RPC exists in any database as a result of this G1.3 work.
