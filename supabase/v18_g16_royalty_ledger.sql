-- HER9AL V18 — G1.6 royalty/split/statement/ledger/payout schema.
-- STRICTLY ADDITIVE NEW-OBJECT-ONLY DRAFT / NOT APPLIED.
-- HYPOTHETICAL / NOT APPLIED / NO PAYOUT EXECUTION.
-- No rate, fee, threshold, FX value, tax treatment, filing position or payment
-- rail is asserted. No existing table, policy, trigger, function or row changes.
-- All money is signed bigint minor units with a server-resolved currency scale.

create table if not exists public.dist_currency_scales (
  currency char(3) primary key,
  minor_unit_exponent smallint not null check (minor_unit_exponent between 0 and 4),
  source_document text not null check (length(trim(source_document)) between 1 and 300),
  effective_from date not null,
  constraint uq_dist_currency_scales_currency_exponent unique (currency, minor_unit_exponent)
);

insert into public.dist_currency_scales (currency, minor_unit_exponent, source_document, effective_from)
values ('USD', 2, 'ISO 4217 published exponent', date '1970-01-01'),
       ('TND', 3, 'ISO 4217 published exponent', date '1970-01-01')
on conflict (currency) do nothing;

create table if not exists public.dist_splits (
  id uuid primary key default gen_random_uuid(),
  dist_release_id uuid not null references public.releases(id) on delete restrict,
  version integer not null check (version between 1 and 10000),
  party_id uuid not null references public.app_users(id) on delete restrict,
  basis_points integer not null check (basis_points between 0 and 10000),
  valid_from date not null,
  valid_to date null,
  created_by uuid not null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint uq_dist_splits_release_version_party unique (dist_release_id, version, party_id),
  constraint ck_dist_splits_date_order check (valid_to is null or valid_to >= valid_from)
);

create table if not exists public.dist_royalty_statements (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (length(trim(provider)) between 1 and 80),
  statement_id text not null check (length(trim(statement_id)) between 1 and 200),
  period_start date not null,
  period_end date not null,
  currency char(3) not null,
  currency_scale smallint not null,
  total_minor bigint not null,
  status text not null default 'open' check (status in ('open','finalized')),
  supersedes_statement_id uuid null references public.dist_royalty_statements(id) on delete restrict,
  created_by uuid not null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint ck_dist_royalty_statements_period check (period_end >= period_start),
  constraint fk_dist_royalty_statements_currency_scale
    foreign key (currency, currency_scale) references public.dist_currency_scales(currency, minor_unit_exponent) on delete restrict
);

create table if not exists public.dist_royalty_lines (
  id uuid primary key default gen_random_uuid(),
  statement_id uuid not null references public.dist_royalty_statements(id) on delete restrict,
  line_key text not null check (length(trim(line_key)) between 1 and 200),
  source_scale integer not null check (source_scale between 0 and 9),
  scaled_amount bigint not null,
  amount_minor bigint not null,
  currency char(3) not null,
  currency_scale smallint not null,
  category text not null check (length(trim(category)) between 1 and 80),
  unmatched boolean not null default false,
  created_at timestamptz not null default now(),
  constraint uq_dist_royalty_lines_statement_line_key unique (statement_id, line_key),
  constraint fk_dist_royalty_lines_currency_scale
    foreign key (currency, currency_scale) references public.dist_currency_scales(currency, minor_unit_exponent) on delete restrict
);

create table if not exists public.dist_royalty_ledger (
  id uuid primary key default gen_random_uuid(),
  payee_id uuid not null references public.app_users(id) on delete restrict,
  amount_minor bigint not null,
  balance_after_minor bigint not null,
  currency char(3) not null,
  currency_scale smallint not null,
  reason text not null check (length(trim(reason)) between 1 and 200),
  idempotency_key text not null check (length(trim(idempotency_key)) between 1 and 200),
  statement_id uuid null references public.dist_royalty_statements(id) on delete restrict,
  created_by uuid not null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint fk_dist_royalty_ledger_currency_scale
    foreign key (currency, currency_scale) references public.dist_currency_scales(currency, minor_unit_exponent) on delete restrict
);

create table if not exists public.dist_payouts (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (length(trim(provider)) between 1 and 80),
  payout_ref text not null check (length(trim(payout_ref)) between 1 and 200),
  payee_id uuid not null references public.app_users(id) on delete restrict,
  statement_id uuid not null references public.dist_royalty_statements(id) on delete restrict,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null,
  currency_scale smallint not null,
  status text not null default 'draft' check (status in ('draft','authorized','paid')),
  created_by uuid not null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint uq_dist_payouts_provider_ref unique (provider, payout_ref),
  constraint fk_dist_payouts_currency_scale
    foreign key (currency, currency_scale) references public.dist_currency_scales(currency, minor_unit_exponent) on delete restrict
);

create unique index if not exists uq_dist_royalty_statements_provider_statement_id on public.dist_royalty_statements(provider, statement_id);
create unique index if not exists uq_dist_ledger_idempotency_key on public.dist_royalty_ledger(idempotency_key);
create index if not exists idx_dist_splits_release_version on public.dist_splits(dist_release_id, version, valid_from);
create index if not exists idx_dist_royalty_lines_statement on public.dist_royalty_lines(statement_id);
create index if not exists idx_dist_royalty_ledger_payee_currency on public.dist_royalty_ledger(payee_id, currency, created_at);
create index if not exists idx_dist_payouts_payee_status on public.dist_payouts(payee_id, status);

create function public.her9al_v18_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'append-only object: %', tg_table_name;
end;
$$;
revoke all on function public.her9al_v18_reject_mutation() from public, anon, authenticated;
grant execute on function public.her9al_v18_reject_mutation() to service_role;

create trigger trg_dist_royalty_ledger_append_only
  before update or delete on public.dist_royalty_ledger
  for each row execute function public.her9al_v18_reject_mutation();

create function public.her9al_v18_reject_finalized_statement_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'finalized' then
    raise exception 'finalized statement is immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.her9al_v18_reject_finalized_statement_update() from public, anon, authenticated;
grant execute on function public.her9al_v18_reject_finalized_statement_update() to service_role;

create trigger trg_dist_finalized_statement_update_guard
  before update or delete on public.dist_royalty_statements
  for each row execute function public.her9al_v18_reject_finalized_statement_update();

create function public.her9al_v18_assert_split_version(p_release_id uuid, p_version integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sum bigint;
begin
  if p_release_id is null or p_version is null then
    raise exception 'invalid split version request';
  end if;
  perform 1 from public.dist_splits s
    where s.dist_release_id = p_release_id and s.version = p_version
    limit 1 for update;
  select coalesce(sum(s.basis_points), 0) into v_sum
    from public.dist_splits s
    where s.dist_release_id = p_release_id and s.version = p_version;
  if v_sum <> 10000 then
    raise exception 'split version must sum to 10000 basis points';
  end if;
  return true;
end;
$$;
revoke all on function public.her9al_v18_assert_split_version(uuid, integer) from public, anon, authenticated;
grant execute on function public.her9al_v18_assert_split_version(uuid, integer) to service_role;

alter table public.dist_currency_scales enable row level security;
alter table public.dist_splits enable row level security;
alter table public.dist_royalty_statements enable row level security;
alter table public.dist_royalty_lines enable row level security;
alter table public.dist_royalty_ledger enable row level security;
alter table public.dist_payouts enable row level security;

revoke all on table public.dist_currency_scales from anon, authenticated;
revoke all on table public.dist_splits from anon, authenticated;
revoke all on table public.dist_royalty_statements from anon, authenticated;
revoke all on table public.dist_royalty_lines from anon, authenticated;
revoke all on table public.dist_royalty_ledger from anon, authenticated;
revoke all on table public.dist_payouts from anon, authenticated;

grant select on table public.dist_currency_scales to service_role;
grant select, insert on table public.dist_splits to service_role;
grant select, insert, update on table public.dist_royalty_statements to service_role;
grant select, insert on table public.dist_royalty_lines to service_role;
grant select, insert on table public.dist_royalty_ledger to service_role;
grant select, insert, update on table public.dist_payouts to service_role;

-- No provider import job, statement finalization job, FX job, withholding
-- calculation, payout instruction, payment call, filing or customer-row change
-- is included. These objects store inert structure only until separate law,
-- money and provider gates supply reviewed inputs.
