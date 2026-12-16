-- Group archiving (soft delete) and owner-only permanent deletion.
--
-- Rules this file follows (see README and the header of the initial schema):
--   * It is a new file: files that have been applied are never edited.
--   * No BEGIN/COMMIT: each file runs in its own transaction.
--   * User ids are text. Every SECURITY DEFINER function sets `search_path = ''` and qualifies
--     every name. EXECUTE is revoked from everyone and granted to `authenticated` only (the
--     billing function stays with service_role only).
--
-- Model
--   * groups.archived_at is the soft delete. An archived group keeps all its data and its
--     history. It gets no new billing records and no reminders, accepts no new members, no new
--     services and no new subscriptions. Members and the leader can still pay and review the
--     records that already exist.
--   * Permanent deletion of a group is allowed to its OWNER only (policy "groups delete
--     owner"). The foreign keys cascade it to members, services, credentials, subscriptions and
--     payment records. The objects in R2 are not touched by the database: the app collects the
--     keys before the delete and removes the objects after it.
--
-- Writes to archived_at: authenticated has UPDATE only on groups(name) (see the initial
-- migration), so a client cannot change archived_at with a plain UPDATE, whatever the leader
-- update policy says. The only way is archive_group() / restore_group() below, which check the
-- caller leads the group. The table-wide INSERT grant does let a user create their own NEW
-- group with archived_at already set. That is harmless (the owner can restore it) and is left
-- as it is.

-- ---------------------------------------------------------------------------
-- 1. Column
-- ---------------------------------------------------------------------------
-- No index: groups are always reached by id or through group_members, never by this column.
alter table public.groups
  add column archived_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. Archive / restore
-- ---------------------------------------------------------------------------
-- Both are idempotent: archiving an archived group keeps the first archived_at, restoring an
-- active group does nothing. Errors: not_authenticated (28000), NOT_GROUP_LEADER (42501), also
-- for a group that does not exist or that the caller cannot see.
create function public.archive_group(p_group uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_group is null or not public.is_group_leader(p_group) then
    raise exception 'NOT_GROUP_LEADER' using errcode = '42501';
  end if;

  update public.groups g
     set archived_at = now()
   where g.id = p_group
     and g.archived_at is null;
end;
$$;

create function public.restore_group(p_group uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_group is null or not public.is_group_leader(p_group) then
    raise exception 'NOT_GROUP_LEADER' using errcode = '42501';
  end if;

  update public.groups g
     set archived_at = null
   where g.id = p_group
     and g.archived_at is not null;
end;
$$;

revoke all on function public.archive_group(uuid), public.restore_group(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.archive_group(uuid), public.restore_group(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Permanent deletion: owner only
-- ---------------------------------------------------------------------------
-- DELETE policies only accept USING. The cascades to members, services, subscriptions and
-- records run as referential-integrity actions, which do not go through RLS.
drop policy "groups delete leader" on public.groups;

create policy "groups delete owner" on public.groups
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- Deleting a group fires handle_member_removed (SECURITY DEFINER) for each cascaded member row.
-- It finds either no subscriptions (the service rows are already gone) or ACTIVE ones that it
-- turns into CANCELLED and whose receipt-less PENDING records it removes, which the same
-- cascade deletes right after. Both outcomes are valid, so the delete does not fail and no
-- change to the function is needed. enforce_payment_transition is a BEFORE UPDATE trigger on
-- payment_records and a cascaded delete never updates them.

-- ---------------------------------------------------------------------------
-- 4. Archived groups take nothing new
-- ---------------------------------------------------------------------------
-- Subscribing: the policy is the only insert path (there is no RPC), so it carries the check.
drop policy "subscriptions insert own" on public.service_subscriptions;

create policy "subscriptions insert own" on public.service_subscriptions
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'ACTIVE'
    and exists (
      select 1
      from public.group_services s
      join public.groups g on g.id = s.group_id
      where s.id = service_subscriptions.service_id
        and s.is_active
        and g.archived_at is null
        and public.is_group_member(s.group_id)
    )
  );

-- Creating a service: same rule for a direct insert. create_group_service (below) reports it
-- as GROUP_ARCHIVED before the policy gets a chance to answer with a generic 42501.
drop policy "services insert leader" on public.group_services;

create policy "services insert leader" on public.group_services
  for insert to authenticated
  with check (
    public.is_group_leader(group_id)
    and not exists (
      select 1 from public.groups g
      where g.id = group_services.group_id and g.archived_at is not null
    )
  );

-- Joining by invite code. Errors: 28000 not_authenticated, P0002 invalid_invite_code,
-- P0001 GROUP_ARCHIVED (also for someone who is already a member).
create or replace function public.join_group_by_invite(p_invite_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user text := (select auth.uid());
  v_group_id uuid;
  v_archived timestamptz;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_invite_code is null or p_invite_code !~ '^[A-Za-z0-9_-]{4,64}$' then
    raise exception 'invalid_invite_code' using errcode = 'P0002';
  end if;

  select g.id, g.archived_at into v_group_id, v_archived
  from public.groups g
  where g.invite_code = p_invite_code;

  if v_group_id is null then
    raise exception 'invalid_invite_code' using errcode = 'P0002';
  end if;

  if v_archived is not null then
    raise exception 'GROUP_ARCHIVED' using errcode = 'P0001';
  end if;

  insert into public.group_members (group_id, user_id, role)
  values (v_group_id, v_user, 'MEMBER')
  on conflict do nothing;

  return v_group_id;
end;
$$;

-- Same body as before plus the GROUP_ARCHIVED check. SECURITY INVOKER: the caller reads the
-- group through RLS (members and the leader can).
create or replace function public.create_group_service(
  p_group_id uuid,
  p_service_id uuid,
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
  if p_service_id is null then
    raise exception 'INVALID_SERVICE_ID' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.groups g
    where g.id = p_group_id and g.archived_at is not null
  ) then
    raise exception 'GROUP_ARCHIVED' using errcode = 'P0001';
  end if;

  begin
    insert into public.group_services
      (id, group_id, name, price_per_seat_usd, max_seats, billing_day, qr_image_path)
    values
      (p_service_id, p_group_id, p_name, p_price_per_seat_usd, p_max_seats, p_billing_day,
       nullif(btrim(p_qr_image_path), ''))
    returning id into v_service_id;
  exception when unique_violation then
    raise exception 'SERVICE_ID_TAKEN' using errcode = 'P0001';
  end;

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

-- Billing cycle (service role only). Same as before, except that services of archived groups
-- get no records and no reminder flags. A needs_reminder flag left on a record of a group that
-- was archived afterwards is cleared, so neither the leader's queue nor the push job sees it.
create or replace function public.generate_billing_records(
  p_today date,
  p_rate numeric,
  p_rate_date date
)
returns json
language plpgsql security definer set search_path = ''
as $$
declare
  v_rate numeric;
  v_created int;
  v_flagged int;
begin
  if p_today is null or p_rate is null or p_rate <= 0 then
    raise exception 'invalid_arguments' using errcode = '22023';
  end if;

  v_rate := round(p_rate, 4); -- same precision as payment_records.exchange_rate_applied

  with candidates as (
    select ss.id as subscription_id,
           public.current_period_start(gs.billing_day, p_today) as period_start,
           gs.price_per_seat_usd as amount_usd
    from public.service_subscriptions ss
    join public.group_services gs on gs.id = ss.service_id
    join public.groups g on g.id = gs.group_id
    where ss.status = 'ACTIVE' and gs.is_active and g.archived_at is null
  ),
  inserted as (
    insert into public.payment_records
      (subscription_id, period_start, due_date, amount_usd, exchange_rate_applied, amount_bob, rate_date)
    select c.subscription_id, c.period_start, c.period_start, c.amount_usd, v_rate,
           round(c.amount_usd * v_rate, 2), p_rate_date
    from candidates c
    where not exists (
      select 1 from public.payment_records pr
      where pr.subscription_id = c.subscription_id and pr.period_start = c.period_start
    )
    on conflict (subscription_id, period_start) do nothing
    returning 1
  )
  select count(*)::int into v_created from inserted;

  -- Reminder flags for the current-period records of ACTIVE subscriptions of live groups.
  update public.payment_records pr
  set needs_reminder = (pr.status in ('PENDING', 'REJECTED') and pr.due_date <= p_today + 3)
  from public.service_subscriptions ss
  join public.group_services gs on gs.id = ss.service_id
  join public.groups g on g.id = gs.group_id
  where ss.id = pr.subscription_id
    and ss.status = 'ACTIVE'
    and g.archived_at is null
    and pr.period_start = public.current_period_start(gs.billing_day, p_today)
    and pr.needs_reminder is distinct from
        (pr.status in ('PENDING', 'REJECTED') and pr.due_date <= p_today + 3);

  -- Archived groups send no reminders: drop the flags they still carry.
  update public.payment_records pr
  set needs_reminder = false
  from public.service_subscriptions ss
  join public.group_services gs on gs.id = ss.service_id
  join public.groups g on g.id = gs.group_id
  where ss.id = pr.subscription_id
    and g.archived_at is not null
    and pr.needs_reminder;

  select count(*)::int into v_flagged
  from public.payment_records pr
  join public.service_subscriptions ss on ss.id = pr.subscription_id
  join public.group_services gs on gs.id = ss.service_id
  join public.groups g on g.id = gs.group_id
  where ss.status = 'ACTIVE'
    and g.archived_at is null
    and pr.period_start = public.current_period_start(gs.billing_day, p_today)
    and pr.needs_reminder;

  return json_build_object('created', v_created, 'flagged', v_flagged);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Dashboard summary with archived_at
-- ---------------------------------------------------------------------------
-- A new output column changes the return type, which `create or replace` cannot do: the function
-- is dropped and created again, and its privileges are set again exactly as in the initial
-- migration (a new function would otherwise get EXECUTE for PUBLIC). Same body as before, plus
-- groups.archived_at as the last column. Rows of archived groups are still returned: the app
-- filters them, and shows them to leaders in a separate list.
drop function public.get_my_dashboard_summary();

create function public.get_my_dashboard_summary()
returns table (
  group_id uuid,
  group_name text,
  role text,
  services_count int,
  pending_reviews int,
  expected_usd numeric,
  expected_bob numeric,
  collected_bob numeric,
  unpaid_count int,
  my_pending_count int,
  archived_at timestamptz
)
language sql stable security invoker set search_path = ''
as $$
  select
    gm.group_id,
    g.name,
    gm.role::text,
    (select count(*)::int
       from public.group_services gs
       where gs.group_id = gm.group_id and gs.is_active),
    case when gm.role = 'LEADER' then agg.pending_reviews else 0 end,
    case when gm.role = 'LEADER' then agg.expected_usd else 0 end,
    case when gm.role = 'LEADER' then agg.expected_bob else 0 end,
    case when gm.role = 'LEADER' then agg.collected_bob else 0 end,
    case when gm.role = 'LEADER' then agg.unpaid_count else 0 end,
    agg.my_pending_count,
    g.archived_at
  from public.group_members gm
  join public.groups g on g.id = gm.group_id
  cross join lateral (
    select
      count(*) filter (where r.status = 'UNDER_REVIEW')::int as pending_reviews,
      coalesce(sum(r.amount_usd) filter (where r.counted), 0) as expected_usd,
      coalesce(sum(r.amount_bob) filter (where r.counted), 0) as expected_bob,
      coalesce(sum(r.amount_bob) filter (where r.counted and r.status = 'APPROVED'), 0) as collected_bob,
      count(*) filter (where r.counted and r.status in ('PENDING', 'REJECTED'))::int as unpaid_count,
      count(*) filter (
        where r.is_mine and r.is_current and r.sub_status = 'ACTIVE'
          and r.status in ('PENDING', 'REJECTED')
      )::int as my_pending_count
    from (
      select
        pr.status,
        pr.amount_usd,
        pr.amount_bob,
        ss.status as sub_status,
        (ss.user_id = (select auth.uid())) as is_mine,
        (pr.period_start = public.current_period_start(gs.billing_day)) as is_current,
        (pr.period_start = public.current_period_start(gs.billing_day)
          and (ss.status = 'ACTIVE' or pr.status = 'APPROVED')) as counted
      from public.payment_records pr
      join public.service_subscriptions ss on ss.id = pr.subscription_id
      join public.group_services gs on gs.id = ss.service_id
      where gs.group_id = gm.group_id
    ) r
  ) agg
  where gm.user_id = (select auth.uid())
  order by g.name, gm.group_id;
$$;

revoke all on function public.get_my_dashboard_summary()
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_dashboard_summary() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Privileges of the replaced functions
-- ---------------------------------------------------------------------------
-- `create or replace` keeps the privileges of the existing function; they are listed again so
-- that this file states the final result.
revoke all on function
  public.join_group_by_invite(text),
  public.create_group_service(uuid, uuid, text, numeric, int, int, text, text, text, text, text),
  public.generate_billing_records(date, numeric, date)
  from public, anon, authenticated, service_role;

grant execute on function
  public.join_group_by_invite(text),
  public.create_group_service(uuid, uuid, text, numeric, int, int, text, text, text, text, text)
  to authenticated;

grant execute on function public.generate_billing_records(date, numeric, date) to service_role;
