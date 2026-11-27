-- HER9AL V14 — G1.2 atomic release status/audit workflow. DRAFT / NOT APPLIED.
-- NON-DESTRUCTIVE DESIGN DRAFT: not strictly new-object-only; it replaces its own
-- workflow functions and guards existing audit tables. No row is rewritten.
-- DRAFT / NOT APPLIED. No row is rewritten. No existing table is dropped,
-- renamed or repurposed. Requires the v12 workflow columns and is intended only
-- for a separately approved dedicated Preview/Staging project.

-- Authoritative review/delivery transitions from docs/her9al-g0/07-ux.md §9.
-- Legacy codes stay as stored values: `in_review` means Under review,
-- `approved` means Approved internally, `delivered` means Awaiting provider.
create or replace function public.her9al_release_transition_allowed(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select exists (
    select 1
    from (values
      ('draft','submitted'),
      ('submitted','in_review'),
      ('in_review','changes_requested'),
      ('in_review','rejected'),
      ('in_review','approved'),
      ('changes_requested','submitted'),
      ('approved','delivered'),
      ('delivered','live')
    ) as transition(from_status, to_status)
    where transition.from_status = p_from and transition.to_status = p_to
  );
$$;
revoke all on function public.her9al_release_transition_allowed(text, text) from public, anon, authenticated;
grant execute on function public.her9al_release_transition_allowed(text, text) to service_role;

-- Append-only history: privileged actors must not rewrite or delete audit rows.
create or replace function public.her9al_reject_append_only_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'append-only table: %', tg_table_name;
end;
$$;
revoke all on function public.her9al_reject_append_only_mutation() from public, anon, authenticated;
grant execute on function public.her9al_reject_append_only_mutation() to service_role;

drop trigger if exists trg_release_events_append_only on public.release_events;
create trigger trg_release_events_append_only
  before update or delete on public.release_events
  for each row execute function public.her9al_reject_append_only_mutation();

revoke all on table public.release_events from anon, authenticated;
revoke update, delete on table public.release_events from service_role;
grant select, insert on table public.release_events to service_role;

-- One server-owned transaction: lock the release, re-check the expected status,
-- apply a whitelisted patch, and insert the audit event. Any failure rolls back
-- both writes; no route may insert a best-effort event afterwards.
create or replace function public.apply_release_status_transition(
  p_release_id uuid,
  p_actor_id uuid,
  p_from_status text,
  p_to_status text,
  p_note text default null,
  p_patch jsonb default '{}'::jsonb
)
returns table(id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current text;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_allowed_keys text[] := array[
    'status','title','release_type','featured_artists','genre','language','explicit',
    'release_date','label','copyright_line','cover_path','cover_url','tracks','platforms',
    'rights_confirmed','admin_note','reject_reason','private_note','upc','store_links',
    'reviewed_by','reviewed_at','updated_at','delivered_at'
  ];
begin
  if p_release_id is null or p_actor_id is null or p_from_status is null or p_to_status is null then
    raise exception 'invalid workflow request';
  end if;
  if exists (select 1 from jsonb_object_keys(v_patch) as key where key <> all(v_allowed_keys)) then
    raise exception 'unsupported workflow patch field';
  end if;

  select r.status into v_current from public.releases r where r.id = p_release_id for update;
  if not found then
    raise exception 'release not found';
  end if;
  if v_current <> p_from_status then
    raise exception 'release status changed concurrently';
  end if;
  if not public.her9al_release_transition_allowed(v_current, p_to_status) then
    raise exception 'status transition not allowed';
  end if;

  update public.releases r set
    status = p_to_status,
    title = case when v_patch ? 'title' then v_patch->>'title' else r.title end,
    release_type = case when v_patch ? 'release_type' then v_patch->>'release_type' else r.release_type end,
    featured_artists = case when v_patch ? 'featured_artists' then v_patch->>'featured_artists' else r.featured_artists end,
    genre = case when v_patch ? 'genre' then v_patch->>'genre' else r.genre end,
    language = case when v_patch ? 'language' then v_patch->>'language' else r.language end,
    explicit = case when v_patch ? 'explicit' then (v_patch->>'explicit')::boolean else r.explicit end,
    release_date = case when v_patch ? 'release_date' then nullif(v_patch->>'release_date', '')::date else r.release_date end,
    label = case when v_patch ? 'label' then v_patch->>'label' else r.label end,
    copyright_line = case when v_patch ? 'copyright_line' then v_patch->>'copyright_line' else r.copyright_line end,
    cover_path = case when v_patch ? 'cover_path' then nullif(v_patch->>'cover_path', '') else r.cover_path end,
    cover_url = case when v_patch ? 'cover_url' then nullif(v_patch->>'cover_url', '') else r.cover_url end,
    tracks = case when v_patch ? 'tracks' then coalesce(v_patch->'tracks', '[]'::jsonb) else r.tracks end,
    platforms = case when v_patch ? 'platforms' then array(select jsonb_array_elements_text(v_patch->'platforms')) else r.platforms end,
    rights_confirmed = case when v_patch ? 'rights_confirmed' then (v_patch->>'rights_confirmed')::boolean else r.rights_confirmed end,
    admin_note = case when v_patch ? 'admin_note' then nullif(v_patch->>'admin_note', '') else r.admin_note end,
    reject_reason = case when v_patch ? 'reject_reason' then nullif(v_patch->>'reject_reason', '') else r.reject_reason end,
    private_note = case when v_patch ? 'private_note' then nullif(v_patch->>'private_note', '') else r.private_note end,
    upc = case when v_patch ? 'upc' then nullif(v_patch->>'upc', '') else r.upc end,
    store_links = case when v_patch ? 'store_links' then coalesce(v_patch->'store_links', '{}'::jsonb) else r.store_links end,
    reviewed_by = case when v_patch ? 'reviewed_by' then nullif(v_patch->>'reviewed_by', '')::uuid else r.reviewed_by end,
    reviewed_at = case when v_patch ? 'reviewed_at' then nullif(v_patch->>'reviewed_at', '')::timestamptz else r.reviewed_at end,
    updated_at = case when v_patch ? 'updated_at' then nullif(v_patch->>'updated_at', '')::timestamptz else now() end,
    delivered_at = case when v_patch ? 'delivered_at' then nullif(v_patch->>'delivered_at', '')::timestamptz else r.delivered_at end
  where r.id = p_release_id;

  insert into public.release_events (release_id, actor_id, from_status, to_status, note)
  values (p_release_id, p_actor_id, v_current, p_to_status, nullif(p_note, ''));

  return query select p_release_id, p_to_status;
end;
$$;
revoke all on function public.apply_release_status_transition(uuid, uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.apply_release_status_transition(uuid, uuid, text, text, text, jsonb) to service_role;

-- Content-only save for Draft and Changes requested. The status is deliberately
-- unchanged: changes_requested -> draft is not an authoritative review event.
create or replace function public.save_release_content(
  p_release_id uuid,
  p_actor_id uuid,
  p_expected_status text,
  p_patch jsonb default '{}'::jsonb
)
returns table(id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current text;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_allowed_keys text[] := array[
    'title','release_type','featured_artists','genre','language','explicit',
    'release_date','label','copyright_line','cover_path','cover_url','tracks',
    'platforms','rights_confirmed','updated_at'
  ];
begin
  if p_release_id is null or p_actor_id is null
     or p_expected_status not in ('draft', 'changes_requested') then
    raise exception 'invalid content save request';
  end if;
  if v_patch ? 'status'
     or exists (select 1 from jsonb_object_keys(v_patch) as key where key <> all(v_allowed_keys)) then
    raise exception 'unsupported content save field';
  end if;

  select r.status into v_current from public.releases r where r.id = p_release_id for update;
  if not found then
    raise exception 'release not found';
  end if;
  if v_current <> p_expected_status then
    raise exception 'release status changed concurrently';
  end if;

  update public.releases r set
    title = case when v_patch ? 'title' then v_patch->>'title' else r.title end,
    release_type = case when v_patch ? 'release_type' then v_patch->>'release_type' else r.release_type end,
    featured_artists = case when v_patch ? 'featured_artists' then v_patch->>'featured_artists' else r.featured_artists end,
    genre = case when v_patch ? 'genre' then v_patch->>'genre' else r.genre end,
    language = case when v_patch ? 'language' then v_patch->>'language' else r.language end,
    explicit = case when v_patch ? 'explicit' then (v_patch->>'explicit')::boolean else r.explicit end,
    release_date = case when v_patch ? 'release_date' then nullif(v_patch->>'release_date', '')::date else r.release_date end,
    label = case when v_patch ? 'label' then v_patch->>'label' else r.label end,
    copyright_line = case when v_patch ? 'copyright_line' then v_patch->>'copyright_line' else r.copyright_line end,
    cover_path = case when v_patch ? 'cover_path' then nullif(v_patch->>'cover_path', '') else r.cover_path end,
    cover_url = case when v_patch ? 'cover_url' then nullif(v_patch->>'cover_url', '') else r.cover_url end,
    tracks = case when v_patch ? 'tracks' then coalesce(v_patch->'tracks', '[]'::jsonb) else r.tracks end,
    platforms = case when v_patch ? 'platforms' then array(select jsonb_array_elements_text(v_patch->'platforms')) else r.platforms end,
    rights_confirmed = case when v_patch ? 'rights_confirmed' then (v_patch->>'rights_confirmed')::boolean else r.rights_confirmed end,
    updated_at = case when v_patch ? 'updated_at' then nullif(v_patch->>'updated_at', '')::timestamptz else now() end
  where r.id = p_release_id;

  insert into public.release_events (release_id, actor_id, from_status, to_status, note)
  values (p_release_id, p_actor_id, v_current, v_current, 'Content saved.');

  return query select p_release_id, v_current;
end;
$$;
revoke all on function public.save_release_content(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_release_content(uuid, uuid, text, jsonb) to service_role;

-- A new release and its first history row must also succeed or fail together.
create or replace function public.create_release_with_audit(
  p_release jsonb,
  p_actor_id uuid,
  p_note text default null
)
returns table(id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_status text;
begin
  if p_release is null or p_release->>'id' is null or p_actor_id is null then
    raise exception 'invalid release request';
  end if;
  v_id := (p_release->>'id')::uuid;
  v_status := p_release->>'status';
  if v_status not in ('draft', 'submitted') then
    raise exception 'invalid initial release status';
  end if;
  if p_release->>'user_id' is distinct from p_actor_id::text then
    raise exception 'release owner mismatch';
  end if;

  insert into public.releases
  select (jsonb_populate_record(null::public.releases, p_release)).*;

  insert into public.release_events (release_id, actor_id, from_status, to_status, note)
  values (v_id, p_actor_id, null, v_status, nullif(p_note, ''));

  return query select v_id, v_status;
end;
$$;
revoke all on function public.create_release_with_audit(jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.create_release_with_audit(jsonb, uuid, text) to service_role;
