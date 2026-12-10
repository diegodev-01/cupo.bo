-- Phase 2 hardening: groups, invitations, services and service-qrs storage.
--
-- Builds on 20261123000000_phase2_groups_services.sql (which may already be applied
-- remotely, so it is NOT edited). This migration is idempotent and runs in one transaction.
--
-- What changes and why:
--   1. RLS helpers (is_group_member, is_group_leader, new shares_group_with) are recreated
--      with `search_path = ''` and fully qualified names. EXECUTE is revoked from
--      public/anon and granted to authenticated. Policies stop using is_any_leader().
--   2. group_members.role gets CHECK (role in ('LEADER','MEMBER')) when it is text and no
--      equivalent check exists (an enum column is left alone).
--   3. profiles: `using (true)` read policy is replaced by "own row or shares a group".
--      Updating one's own row is allowed (with check).
--   4. group_members: no direct INSERT/UPDATE for clients (joining goes through
--      join_group_by_invite). SELECT for group members; a member may delete their own
--      MEMBER row (a leader cannot leave); the leader may delete MEMBER rows of the group.
--   5. RPCs (security definer, search_path = ''):
--        get_group_by_invite(text)   -> id, name, owner_name, member_count (anon + authenticated)
--        join_group_by_invite(text)  -> group_id, always role MEMBER, never downgrades (authenticated)
--      and create_group_service(...) as SECURITY INVOKER so RLS still applies (authenticated).
--   6. group_services: CHECK price_per_seat_usd > 0 and max_seats > 0 are ensured;
--      billing_day moves from 1..31 to 1..28. The new range is added NOT VALID: it is
--      enforced for every new/updated row, but rows that already hold 29..31 do not break
--      the migration. Fix those rows, then run
--      `alter table public.group_services validate constraint group_services_billing_day_range;`
--   7. Storage bucket service-qrs: private, 5 MB, png/jpeg/webp only. Policies:
--      SELECT for members of the group that owns the QR (also covers legacy paths);
--      INSERT/UPDATE/DELETE only for the leader of the group in the first path segment.
--      Upload path convention: {group_id}/{uuid}.{ext}. Only service-qrs policies are touched.
--   8. Indexes on group_members(user_id) and group_services(group_id) if missing.
--
-- Out of scope (Phase 3): payments -> payment_records and the service_credentials SELECT policy.

begin;

-- ---------------------------------------------------------------------------
-- 1. RLS helper functions
-- ---------------------------------------------------------------------------
create or replace function public.is_group_member(p_group uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group and gm.user_id = auth.uid()
  );
$$;

create or replace function public.is_group_leader(p_group uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group and gm.user_id = auth.uid() and gm.role = 'LEADER'
  );
$$;

-- True when auth.uid() and p_user are members of at least one common group.
create or replace function public.shares_group_with(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members mine
    join public.group_members theirs on theirs.group_id = mine.group_id
    where mine.user_id = auth.uid() and theirs.user_id = p_user
  );
$$;

revoke all on function public.is_group_member(uuid) from public, anon;
revoke all on function public.is_group_leader(uuid) from public, anon;
revoke all on function public.shares_group_with(uuid) from public, anon;
grant execute on function public.is_group_member(uuid) to authenticated;
grant execute on function public.is_group_leader(uuid) to authenticated;
grant execute on function public.shares_group_with(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. group_members.role: keep text + CHECK (skip if it is already an enum)
-- ---------------------------------------------------------------------------
do $$
declare
  v_type text;
begin
  select c.data_type into v_type
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'group_members' and c.column_name = 'role';

  if v_type in ('text', 'character varying')
     and not exists (
       select 1 from pg_constraint k
       where k.conrelid = 'public.group_members'::regclass
         and k.contype = 'c'
         and pg_get_constraintdef(k.oid) like '%LEADER%'
         and pg_get_constraintdef(k.oid) like '%MEMBER%'
     )
  then
    alter table public.group_members
      add constraint group_members_role_check check (role in ('LEADER', 'MEMBER'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. profiles: own row, or rows of people who share a group
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;

-- Policies are permissive (OR-ed), so any leftover `using (true)` SELECT policy would
-- defeat the new one. Drop the known one and any other SELECT policy that is just `true`.
drop policy if exists "profiles readable" on public.profiles;
do $$
declare
  r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'profiles'
      and cmd = 'SELECT' and qual = 'true'
  loop
    execute format('drop policy %I on public.profiles', r.policyname);
  end loop;
end $$;

drop policy if exists "profiles select own or shared group" on public.profiles;
create policy "profiles select own or shared group" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.shares_group_with(id));

drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. group_members: no client-side INSERT/UPDATE, scoped DELETE
-- ---------------------------------------------------------------------------
alter table public.group_members enable row level security;

-- Drop every policy that could let a client write rows (e.g. "members join self"),
-- including FOR ALL policies. The wanted SELECT/DELETE policies are recreated below.
do $$
declare
  r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'group_members'
      and cmd in ('INSERT', 'UPDATE', 'ALL')
  loop
    execute format('drop policy %I on public.group_members', r.policyname);
  end loop;
end $$;

drop policy if exists "members join self" on public.group_members;

drop policy if exists "members select" on public.group_members;
create policy "members select" on public.group_members
  for select to authenticated
  using (public.is_group_member(group_id));

-- A member leaves by deleting their own MEMBER row. A leader cannot leave.
drop policy if exists "members leave self" on public.group_members;
create policy "members leave self" on public.group_members
  for delete to authenticated
  using (user_id = auth.uid() and role = 'MEMBER');

-- The leader removes MEMBER rows of their group.
drop policy if exists "members removed by leader" on public.group_members;
create policy "members removed by leader" on public.group_members
  for delete to authenticated
  using (role = 'MEMBER' and public.is_group_leader(group_id));

-- ---------------------------------------------------------------------------
-- 5. RPCs
-- ---------------------------------------------------------------------------
-- Invite code format, kept in sync with isValidInviteCode() in lib/groups.ts.

-- Public preview of a group. Nothing else about the group is exposed.
drop function if exists public.get_group_by_invite(text);
create function public.get_group_by_invite(p_invite_code text)
returns table (id uuid, name text, owner_name text, member_count bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_invite_code is null or p_invite_code !~ '^[A-Za-z0-9_-]{4,64}$' then
    return;
  end if;

  return query
    select g.id,
           g.name,
           p.full_name,
           (select count(*) from public.group_members gm where gm.group_id = g.id)
    from public.groups g
    left join public.profiles p on p.id = g.owner_id
    where g.invite_code = p_invite_code;
end;
$$;

revoke all on function public.get_group_by_invite(text) from public, anon, authenticated;
grant execute on function public.get_group_by_invite(text) to anon, authenticated;

-- Join a group by invite code. Always inserts role MEMBER; ON CONFLICT DO NOTHING keeps an
-- existing row (for example a LEADER) untouched. Errors:
--   28000 not_authenticated, P0002 invalid_invite_code.
create or replace function public.join_group_by_invite(p_invite_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group_id uuid;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_invite_code is null or p_invite_code !~ '^[A-Za-z0-9_-]{4,64}$' then
    raise exception 'invalid_invite_code' using errcode = 'P0002';
  end if;

  select g.id into v_group_id
  from public.groups g
  where g.invite_code = p_invite_code;

  if v_group_id is null then
    raise exception 'invalid_invite_code' using errcode = 'P0002';
  end if;

  insert into public.group_members (group_id, user_id, role)
  values (v_group_id, v_user, 'MEMBER')
  on conflict do nothing;

  return v_group_id;
end;
$$;

revoke all on function public.join_group_by_invite(text) from public, anon;
grant execute on function public.join_group_by_invite(text) to authenticated;

-- Creates a service and, when any credential is provided, its credentials row, in one
-- transaction. SECURITY INVOKER: the caller's RLS policies decide whether it is allowed.
create or replace function public.create_group_service(
  p_group_id uuid,
  p_name text,
  p_price_per_seat_usd numeric,
  p_max_seats int,
  p_billing_day int,
  p_qr_image_path text,
  p_account_email text,
  p_account_password text,
  p_invite_link text,
  p_extra_instructions text
)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_service_id uuid;
begin
  insert into public.group_services
    (group_id, name, price_per_seat_usd, max_seats, billing_day, qr_image_path)
  values
    (p_group_id, p_name, p_price_per_seat_usd, p_max_seats, p_billing_day,
     nullif(btrim(p_qr_image_path), ''))
  returning id into v_service_id;

  if coalesce(btrim(p_account_email), '') <> ''
     or coalesce(p_account_password, '') <> ''
     or coalesce(btrim(p_invite_link), '') <> ''
     or coalesce(btrim(p_extra_instructions), '') <> ''
  then
    insert into public.service_credentials
      (service_id, account_email, account_password, invite_link, extra_instructions)
    values
      (v_service_id,
       nullif(btrim(p_account_email), ''),
       nullif(p_account_password, ''),
       nullif(btrim(p_invite_link), ''),
       nullif(btrim(p_extra_instructions), ''));
  end if;

  return v_service_id;
end;
$$;

revoke all on function public.create_group_service(uuid, text, numeric, int, int, text, text, text, text, text)
  from public, anon;
grant execute on function public.create_group_service(uuid, text, numeric, int, int, text, text, text, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 6. group_services constraints
-- ---------------------------------------------------------------------------
do $$
declare
  c record;
  k record;
begin
  -- price > 0 and max_seats > 0: add only when no check on the column exists yet.
  for c in
    select * from (values
      ('price_per_seat_usd', 'price_per_seat_usd > 0', 'group_services_price_per_seat_usd_check'),
      ('max_seats',          'max_seats > 0',          'group_services_max_seats_check')
    ) as t(col, expr, cname)
  loop
    if not exists (
      select 1 from pg_constraint k2
      where k2.conrelid = 'public.group_services'::regclass
        and k2.contype = 'c'
        and pg_get_constraintdef(k2.oid) like '%' || c.col || '%'
    ) then
      execute format('alter table public.group_services add constraint %I check (%s)', c.cname, c.expr);
    end if;
  end loop;

  -- billing_day 1..28. Replace the old 1..31 check(s); NOT VALID so existing rows with
  -- 29..31 do not break the migration (new and updated rows are still checked).
  if not exists (
    select 1 from pg_constraint k2
    where k2.conrelid = 'public.group_services'::regclass
      and k2.contype = 'c'
      and pg_get_constraintdef(k2.oid) like '%billing_day%'
      and pg_get_constraintdef(k2.oid) like '%28%'
  ) then
    for k in
      select k2.conname from pg_constraint k2
      where k2.conrelid = 'public.group_services'::regclass
        and k2.contype = 'c'
        and pg_get_constraintdef(k2.oid) like '%billing_day%'
    loop
      execute format('alter table public.group_services drop constraint %I', k.conname);
    end loop;

    alter table public.group_services
      add constraint group_services_billing_day_range
      check (billing_day between 1 and 28) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Storage: service-qrs bucket and policies
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('service-qrs', 'service-qrs', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Drop only policies on storage.objects that belong to service-qrs (never other buckets).
do $$
declare
  r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) like '%service-qrs%'
      and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) not like '%payment-receipts%'
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
end $$;

-- Read: members of the group that owns a service whose qr_image_path is this object.
create policy "service-qrs select group members" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'service-qrs'
    and exists (
      select 1 from public.group_services s
      where s.qr_image_path = storage.objects.name
        and public.is_group_member(s.group_id)
    )
  );

-- Write: leader of the group named by the first path segment ({group_id}/{uuid}.{ext}).
-- CASE keeps the uuid cast from being evaluated for non-uuid folders (returns false instead
-- of raising invalid_text_representation).
create policy "service-qrs insert group leader" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'service-qrs'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_group_leader(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

create policy "service-qrs update group leader" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'service-qrs'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_group_leader(((storage.foldername(name))[1])::uuid)
      else false
    end
  )
  with check (
    bucket_id = 'service-qrs'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_group_leader(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

create policy "service-qrs delete group leader" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'service-qrs'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_group_leader(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

-- ---------------------------------------------------------------------------
-- 8. Indexes (skipped when an index already leads with the column)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.group_members'::regclass and a.attname = 'user_id'
  ) then
    create index group_members_user_id_idx on public.group_members (user_id);
  end if;

  if not exists (
    select 1 from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.group_services'::regclass and a.attname = 'group_id'
  ) then
    create index group_services_group_id_idx on public.group_services (group_id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Cleanup: is_any_leader() is no longer used by any policy here. Drop it only if nothing
-- else (for example a policy created outside this repo) depends on it.
-- ---------------------------------------------------------------------------
do $$
begin
  drop function if exists public.is_any_leader();
exception
  when dependent_objects_still_exist then
    raise notice 'public.is_any_leader() is still referenced by other objects; left in place';
end $$;

commit;
