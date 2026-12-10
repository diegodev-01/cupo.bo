-- Phase 3-4: subscriptions, payment records, receipts bucket, credentials vault and FX cache.
--
-- Builds on 20261123000000_phase2_groups_services.sql, 20261124000000_phase2_rls_hardening.sql
-- and 20261124000001_fix_handle_new_user_trigger.sql. Idempotent, runs in one transaction and
-- is safe to paste into the Supabase SQL Editor. Nothing here touches existing user data
-- except the exchange_rates de-duplication described in section 4 (cache rows only).
--
-- What changes and why:
--    1. Enums payment_status and subscription_status.
--    2. profiles.whatsapp_phone (E.164, nullable).
--    3. group_services.is_active.
--    4. exchange_rates: rate_date, effective_date, source, is_fallback and a unique index
--       (base, target, rate_date) so the daily cron can upsert.
--    5. fx_fetch_log: one row per La Paz day, used by the server to claim the daily API call
--       (service role only: RLS enabled, no policies).
--    6. Helpers la_paz_today(), current_period_start(billing_day, ref) and latest_usd_bob_rate().
--    7. service_subscriptions with a partial unique index per ACTIVE (service, user) and the
--       enforce_seat_limit trigger (locks the service row, raises SEATS_FULL).
--    8. payment_records with RLS and the enforce_payment_transition trigger. Clients cannot
--       insert or delete; they can only move a record along the allowed transitions.
--    9. handle_new_subscription: every new subscription gets its PENDING record for the
--       current period, snapshotting price and exchange rate.
--   10. RPC cancel_service_subscription (keeps history, drops receipt-less PENDING records) and
--       the AFTER DELETE trigger on group_members that does the same for every ACTIVE
--       subscription of a member who leaves or is removed, which frees their seats.
--   11. RPC get_service_seat_counts.
--   12. has_approved_payment(service_id): true when the caller's ACTIVE subscription has an
--       APPROVED record for the current billing period.
--   13. service_credentials: SELECT is leader OR has_approved_payment; leader-only writes.
--       The old SELECT policy that read the provisional `payments` table is dropped. The
--       `payments` table stays in place and is marked DEPRECATED.
--   14. RPC generate_billing_records (service role only): set-based, catches up on missed
--       days and flags records that need a reminder. Called by /api/cron/billing-cycle.
--   15. RPC get_my_dashboard_summary (SECURITY INVOKER, RLS applies).
--       - services_count counts active services only.
--       - pending_reviews (leader) counts UNDER_REVIEW records of any period, because a late
--         receipt for an older period still needs a decision.
--       - expected_*, collected_bob and unpaid_count (leader) cover current-period records of
--         ACTIVE subscriptions, plus APPROVED ones of cancelled subscriptions (that money was
--         collected). unpaid_count counts PENDING and REJECTED. These fields are 0 for members.
--       - my_pending_count: the caller's current-period PENDING/REJECTED records.
--   16. Storage bucket payment-receipts (private, 5 MB, png/jpeg/webp) and its policies. Path:
--       {group_id}/{service_id}/{user_id}/{file}. Members can upload into their own folder and
--       read (owner or leader); nobody can update or delete through the API. The server removes
--       replaced or failed uploads with the service role.
--
-- Roles that may call each SECURITY DEFINER function are listed next to its grant.

begin;

-- ---------------------------------------------------------------------------
-- 1. Enums
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'payment_status'
  ) then
    create type public.payment_status as enum ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED');
  end if;

  if not exists (
    select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'subscription_status'
  ) then
    create type public.subscription_status as enum ('ACTIVE', 'CANCELLED');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. profiles.whatsapp_phone (E.164)
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists whatsapp_phone text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass and conname = 'profiles_whatsapp_phone_check'
  ) then
    alter table public.profiles
      add constraint profiles_whatsapp_phone_check
      check (whatsapp_phone ~ '^\+[1-9][0-9]{7,14}$');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. group_services.is_active
-- ---------------------------------------------------------------------------
alter table public.group_services add column if not exists is_active boolean not null default true;

-- ---------------------------------------------------------------------------
-- 4. exchange_rates: one row per (base, target, rate_date)
-- ---------------------------------------------------------------------------
alter table public.exchange_rates add column if not exists rate_date date;
alter table public.exchange_rates add column if not exists effective_date date;
alter table public.exchange_rates add column if not exists source text;
alter table public.exchange_rates add column if not exists is_fallback boolean not null default false;

update public.exchange_rates
set rate_date = (fetched_at at time zone 'America/La_Paz')::date
where rate_date is null;

-- exchange_rates is a cache that the cron refills daily, so dropping older duplicates is safe.
-- Per (base, target, rate_date) only the row with the latest fetched_at is kept; ctid breaks
-- ties. This must run before the unique index below can be created.
delete from public.exchange_rates
where ctid in (
  select d.ctid
  from (
    select e.ctid,
           row_number() over (
             partition by e.base, e.target, e.rate_date
             order by e.fetched_at desc, e.ctid desc
           ) as rn
    from public.exchange_rates e
  ) d
  where d.rn > 1
);

create unique index if not exists exchange_rates_base_target_rate_date_key
  on public.exchange_rates (base, target, rate_date);

alter table public.exchange_rates alter column rate_date set not null;
alter table public.exchange_rates
  alter column rate_date set default (now() at time zone 'America/La_Paz')::date;

-- ---------------------------------------------------------------------------
-- 5. fx_fetch_log: claim of the daily API call (service role only)
-- ---------------------------------------------------------------------------
create table if not exists public.fx_fetch_log (
  rate_date date primary key,
  attempted_at timestamptz not null default now(),
  success boolean,
  error text
);

alter table public.fx_fetch_log enable row level security;
revoke all on public.fx_fetch_log from public, anon, authenticated;
grant all on public.fx_fetch_log to service_role;

-- ---------------------------------------------------------------------------
-- 6. Helpers
-- ---------------------------------------------------------------------------
create or replace function public.la_paz_today()
returns date
language sql stable set search_path = ''
as $$
  select (now() at time zone 'America/La_Paz')::date;
$$;

-- Start date of the billing period that contains p_ref. If the day of p_ref is on or after
-- the billing day, the period started on the billing day of p_ref's month; otherwise on the
-- billing day of the previous month. The day is capped to the month length, which only
-- matters for legacy rows with billing_day 29..31.
create or replace function public.current_period_start(
  p_billing_day int,
  p_ref date default public.la_paz_today()
)
returns date
language sql immutable set search_path = ''
as $$
  select m.first_day
         + (least(
              p_billing_day,
              extract(day from (m.first_day + interval '1 month' - interval '1 day'))::int
            ) - 1)
  from (
    select case
             when extract(day from p_ref)::int >= p_billing_day
               then p_ref - (extract(day from p_ref)::int - 1)
             else ((p_ref - (extract(day from p_ref)::int - 1)) - interval '1 month')::date
           end as first_day
  ) m;
$$;

-- Today's USD->BOB rate, otherwise the most recent one. NULL when the cache is empty.
create or replace function public.latest_usd_bob_rate()
returns numeric
language sql stable security definer set search_path = ''
as $$
  select e.rate
  from public.exchange_rates e
  where e.base = 'USD' and e.target = 'BOB'
  order by e.rate_date desc, e.fetched_at desc
  limit 1;
$$;

revoke all on function public.la_paz_today() from public, anon;
revoke all on function public.current_period_start(int, date) from public, anon;
revoke all on function public.latest_usd_bob_rate() from public, anon;
grant execute on function public.la_paz_today() to authenticated, service_role;
grant execute on function public.current_period_start(int, date) to authenticated, service_role;
grant execute on function public.latest_usd_bob_rate() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. service_subscriptions
-- ---------------------------------------------------------------------------
create table if not exists public.service_subscriptions (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.group_services(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status public.subscription_status not null default 'ACTIVE',
  joined_at timestamptz not null default now(),
  cancelled_at timestamptz
);

create unique index if not exists service_subscriptions_active_unique
  on public.service_subscriptions (service_id, user_id) where status = 'ACTIVE';
create index if not exists service_subscriptions_user_id_idx
  on public.service_subscriptions (user_id);
create index if not exists service_subscriptions_service_id_idx
  on public.service_subscriptions (service_id);

alter table public.service_subscriptions enable row level security;

-- Clients may read and insert only. Cancellation goes through cancel_service_subscription().
revoke all on public.service_subscriptions from anon;
revoke update, delete on public.service_subscriptions from authenticated;
grant select, insert on public.service_subscriptions to authenticated;
grant all on public.service_subscriptions to service_role;

drop policy if exists "subscriptions select own or leader" on public.service_subscriptions;
create policy "subscriptions select own or leader" on public.service_subscriptions
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_group_leader(
      (select s.group_id from public.group_services s where s.id = service_subscriptions.service_id)
    )
  );

drop policy if exists "subscriptions insert own" on public.service_subscriptions;
create policy "subscriptions insert own" on public.service_subscriptions
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and status = 'ACTIVE'
    and exists (
      select 1 from public.group_services s
      where s.id = service_subscriptions.service_id
        and s.is_active
        and public.is_group_member(s.group_id)
    )
  );

-- Seat limit. Locking the service row serializes concurrent subscribers, so the count below
-- always sees the rows committed by the previous holder of the lock.
create or replace function public.enforce_seat_limit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_max_seats int;
  v_active int;
begin
  if new.status <> 'ACTIVE' then
    return new;
  end if;

  select gs.max_seats into v_max_seats
  from public.group_services gs
  where gs.id = new.service_id
  for update;

  if not found then
    return new; -- the foreign key reports the missing service
  end if;

  select count(*)::int into v_active
  from public.service_subscriptions ss
  where ss.service_id = new.service_id and ss.status = 'ACTIVE';

  if v_active >= v_max_seats then
    raise exception 'SEATS_FULL' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_seat_limit() from public, anon, authenticated;

drop trigger if exists enforce_seat_limit on public.service_subscriptions;
create trigger enforce_seat_limit
  before insert on public.service_subscriptions
  for each row execute function public.enforce_seat_limit();

-- ---------------------------------------------------------------------------
-- 8. payment_records
-- ---------------------------------------------------------------------------
create table if not exists public.payment_records (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.service_subscriptions(id) on delete cascade,
  period_start date not null,
  due_date date not null,
  amount_usd numeric(10,2) not null check (amount_usd > 0),
  exchange_rate_applied numeric(12,4) not null check (exchange_rate_applied > 0),
  amount_bob numeric(12,2) not null,
  rate_date date,
  status public.payment_status not null default 'PENDING',
  receipt_path text,
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  rejection_reason text check (length(rejection_reason) <= 300),
  needs_reminder boolean not null default false,
  last_reminded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (subscription_id, period_start)
);

create index if not exists payment_records_status_idx on public.payment_records (status);
create index if not exists payment_records_subscription_id_idx
  on public.payment_records (subscription_id);

alter table public.payment_records enable row level security;

-- Clients may read and update only. Rows are created by the subscription trigger and by
-- generate_billing_records(); they are removed by cancel_service_subscription().
revoke all on public.payment_records from anon;
revoke insert, delete on public.payment_records from authenticated;
grant select, update on public.payment_records to authenticated;
grant all on public.payment_records to service_role;

drop policy if exists "payment_records select own or leader" on public.payment_records;
create policy "payment_records select own or leader" on public.payment_records
  for select to authenticated
  using (
    exists (
      select 1
      from public.service_subscriptions ss
      join public.group_services gs on gs.id = ss.service_id
      where ss.id = payment_records.subscription_id
        and (ss.user_id = auth.uid() or public.is_group_leader(gs.group_id))
    )
  );

-- Same condition as SELECT. enforce_payment_transition decides what may actually change.
drop policy if exists "payment_records update own or leader" on public.payment_records;
create policy "payment_records update own or leader" on public.payment_records
  for update to authenticated
  using (
    exists (
      select 1
      from public.service_subscriptions ss
      join public.group_services gs on gs.id = ss.service_id
      where ss.id = payment_records.subscription_id
        and (ss.user_id = auth.uid() or public.is_group_leader(gs.group_id))
    )
  )
  with check (
    exists (
      select 1
      from public.service_subscriptions ss
      join public.group_services gs on gs.id = ss.service_id
      where ss.id = payment_records.subscription_id
        and (ss.user_id = auth.uid() or public.is_group_leader(gs.group_id))
    )
  );

-- Allowed changes for end users (auth.uid() is not null):
--   subscriber:  PENDING|REJECTED -> UNDER_REVIEW with a receipt under their own folder.
--   leader:      UNDER_REVIEW -> APPROVED|REJECTED, PENDING -> APPROVED (cash payment), or
--                only needs_reminder / last_reminded_at without a status change.
-- A user who is both leader and subscriber is treated as the leader.
-- With auth.uid() null (service role, cron, SQL editor) everything is allowed.
create or replace function public.enforce_payment_transition()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sub_user uuid;
  v_sub_status public.subscription_status;
  v_service_id uuid;
  v_group_id uuid;
  v_prefix text;
  v_reason text;
begin
  if v_uid is null then
    return new;
  end if;

  select ss.user_id, ss.status, ss.service_id, gs.group_id
    into v_sub_user, v_sub_status, v_service_id, v_group_id
  from public.service_subscriptions ss
  join public.group_services gs on gs.id = ss.service_id
  where ss.id = old.subscription_id;

  if new.amount_usd is distinct from old.amount_usd
     or new.exchange_rate_applied is distinct from old.exchange_rate_applied
     or new.amount_bob is distinct from old.amount_bob
     or new.rate_date is distinct from old.rate_date
     or new.period_start is distinct from old.period_start
     or new.due_date is distinct from old.due_date
     or new.subscription_id is distinct from old.subscription_id
     or new.created_at is distinct from old.created_at
  then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001', hint = 'immutable column';
  end if;

  -- Leader rules (also for a leader who subscribed to their own service).
  if public.is_group_leader(v_group_id) then
    if new.receipt_path is distinct from old.receipt_path
       or new.submitted_at is distinct from old.submitted_at
    then
      raise exception 'INVALID_TRANSITION' using errcode = 'P0001', hint = 'receipt is read-only for the leader';
    end if;

    if new.status = old.status then
      -- Only the reminder bookkeeping may change.
      if new.reviewed_by is distinct from old.reviewed_by
         or new.reviewed_at is distinct from old.reviewed_at
         or new.rejection_reason is distinct from old.rejection_reason
      then
        raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
      end if;
      return new;
    end if;

    if not (
      (old.status = 'UNDER_REVIEW' and new.status in ('APPROVED', 'REJECTED'))
      or (old.status = 'PENDING' and new.status = 'APPROVED')
    ) then
      raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
    end if;

    if new.status = 'REJECTED' then
      v_reason := btrim(new.rejection_reason);
      if v_reason is null or length(v_reason) < 1 or length(v_reason) > 300 then
        raise exception 'INVALID_TRANSITION' using errcode = 'P0001', hint = 'rejection_reason must have 1 to 300 characters';
      end if;
      new.rejection_reason := v_reason;
    else
      new.rejection_reason := null;
    end if;

    new.reviewed_by := v_uid;
    new.reviewed_at := now();
    return new;
  end if;

  -- Subscriber rules.
  if v_sub_user = v_uid
     and v_sub_status = 'ACTIVE'
     and old.status in ('PENDING', 'REJECTED')
     and new.status = 'UNDER_REVIEW'
  then
    v_prefix := v_group_id::text || '/' || v_service_id::text || '/' || v_uid::text || '/';

    if new.receipt_path is null
       or left(new.receipt_path, length(v_prefix)) <> v_prefix
       or substr(new.receipt_path, length(v_prefix) + 1) !~ '^[^/]+$'
    then
      raise exception 'INVALID_TRANSITION' using errcode = 'P0001', hint = 'receipt_path outside the owner folder';
    end if;

    if new.reviewed_by is distinct from old.reviewed_by
       or new.reviewed_at is distinct from old.reviewed_at
       or new.needs_reminder is distinct from old.needs_reminder
       or new.last_reminded_at is distinct from old.last_reminded_at
    then
      raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
    end if;

    new.submitted_at := now();
    new.rejection_reason := null;
    return new;
  end if;

  raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
end;
$$;

revoke all on function public.enforce_payment_transition() from public, anon, authenticated;

drop trigger if exists enforce_payment_transition on public.payment_records;
create trigger enforce_payment_transition
  before update on public.payment_records
  for each row execute function public.enforce_payment_transition();

-- ---------------------------------------------------------------------------
-- 9. New subscription -> PENDING record for the current period
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_subscription()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_price numeric;
  v_billing_day int;
  v_period date;
  v_rate numeric;
  v_rate_date date;
begin
  if new.status <> 'ACTIVE' then
    return new;
  end if;

  select gs.price_per_seat_usd, gs.billing_day
    into v_price, v_billing_day
  from public.group_services gs
  where gs.id = new.service_id;

  -- Same ordering as latest_usd_bob_rate(): today's rate, otherwise the latest one.
  select e.rate, e.rate_date into v_rate, v_rate_date
  from public.exchange_rates e
  where e.base = 'USD' and e.target = 'BOB'
  order by e.rate_date desc, e.fetched_at desc
  limit 1;

  if v_rate is null then
    -- Last-resort fallback when the cache is empty (see docs: FX_FALLBACK_RATE).
    v_rate := 6.96;
    v_rate_date := null;
  end if;

  v_period := public.current_period_start(v_billing_day);

  insert into public.payment_records
    (subscription_id, period_start, due_date, amount_usd, exchange_rate_applied, amount_bob, rate_date)
  values
    (new.id, v_period, greatest(v_period, public.la_paz_today()), v_price, v_rate,
     round(v_price * v_rate, 2), v_rate_date)
  on conflict (subscription_id, period_start) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_subscription() from public, anon, authenticated;

drop trigger if exists on_subscription_created on public.service_subscriptions;
create trigger on_subscription_created
  after insert on public.service_subscriptions
  for each row execute function public.handle_new_subscription();

-- ---------------------------------------------------------------------------
-- 10. RPC: cancel a subscription (keeps history)
-- ---------------------------------------------------------------------------
-- Errors: 28000 not_authenticated, P0002 SUBSCRIPTION_NOT_FOUND (also for someone else's).
create or replace function public.cancel_service_subscription(p_subscription_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_status public.subscription_status;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select ss.status into v_status
  from public.service_subscriptions ss
  where ss.id = p_subscription_id and ss.user_id = v_uid
  for update;

  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_status = 'CANCELLED' then
    return;
  end if;

  update public.service_subscriptions
  set status = 'CANCELLED', cancelled_at = now()
  where id = p_subscription_id;

  delete from public.payment_records
  where subscription_id = p_subscription_id
    and status = 'PENDING'
    and receipt_path is null;
end;
$$;

revoke all on function public.cancel_service_subscription(uuid) from public, anon;
grant execute on function public.cancel_service_subscription(uuid) to authenticated;

-- A member who leaves (or is removed by the leader) loses their subscriptions in that group.
-- Same effect as cancel_service_subscription(): ACTIVE subscriptions of the group's services
-- become CANCELLED (history stays, the seat is freed) and receipt-less PENDING records go.
-- It also runs for the cascades of deleting a group or a user; there it finds nothing, or
-- cancels rows that the same cascade deletes right after.
create or replace function public.handle_member_removed()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  with cancelled as (
    update public.service_subscriptions ss
    set status = 'CANCELLED', cancelled_at = now()
    from public.group_services gs
    where gs.id = ss.service_id
      and gs.group_id = old.group_id
      and ss.user_id = old.user_id
      and ss.status = 'ACTIVE'
    returning ss.id
  )
  delete from public.payment_records pr
  using cancelled c
  where pr.subscription_id = c.id
    and pr.status = 'PENDING'
    and pr.receipt_path is null;

  return null;
end;
$$;

revoke all on function public.handle_member_removed() from public, anon, authenticated;

drop trigger if exists on_member_removed on public.group_members;
create trigger on_member_removed
  after delete on public.group_members
  for each row execute function public.handle_member_removed();

-- ---------------------------------------------------------------------------
-- 11. RPC: seats taken per service of a group (members only)
-- ---------------------------------------------------------------------------
create or replace function public.get_service_seat_counts(p_group_id uuid)
returns table (service_id uuid, active_seats int)
language sql stable security definer set search_path = ''
as $$
  select gs.id, count(ss.id)::int
  from public.group_services gs
  left join public.service_subscriptions ss
    on ss.service_id = gs.id and ss.status = 'ACTIVE'
  where gs.group_id = p_group_id
    and public.is_group_member(p_group_id)
  group by gs.id;
$$;

revoke all on function public.get_service_seat_counts(uuid) from public, anon;
grant execute on function public.get_service_seat_counts(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. has_approved_payment
-- ---------------------------------------------------------------------------
create or replace function public.has_approved_payment(p_service_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.service_subscriptions ss
    join public.group_services gs on gs.id = ss.service_id
    join public.payment_records pr on pr.subscription_id = ss.id
    where ss.service_id = p_service_id
      and ss.user_id = auth.uid()
      and ss.status = 'ACTIVE'
      and pr.status = 'APPROVED'
      and pr.period_start = public.current_period_start(gs.billing_day)
  );
$$;

revoke all on function public.has_approved_payment(uuid) from public, anon;
grant execute on function public.has_approved_payment(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 13. service_credentials policies
-- ---------------------------------------------------------------------------
alter table public.service_credentials enable row level security;

-- Drop every SELECT/ALL policy that reads the provisional `payments` table (found through
-- pg_policies, not only by name). `\mpayments\M` does not match `payment_records`.
do $$
declare
  r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'service_credentials'
      and cmd in ('SELECT', 'ALL')
      and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '\mpayments\M'
  loop
    execute format('drop policy %I on public.service_credentials', r.policyname);
  end loop;
end $$;

drop policy if exists "credentials select" on public.service_credentials;
drop policy if exists "credentials write leader" on public.service_credentials;
drop policy if exists "credentials select leader or approved" on public.service_credentials;
drop policy if exists "credentials insert leader" on public.service_credentials;
drop policy if exists "credentials update leader" on public.service_credentials;
drop policy if exists "credentials delete leader" on public.service_credentials;

-- The service must be visible to the caller (group_services RLS requires membership), so a
-- user who left the group loses access even with an approved payment.
create policy "credentials select leader or approved" on public.service_credentials
  for select to authenticated
  using (
    exists (
      select 1 from public.group_services s
      where s.id = service_credentials.service_id
        and (public.is_group_leader(s.group_id) or public.has_approved_payment(s.id))
    )
  );

create policy "credentials insert leader" on public.service_credentials
  for insert to authenticated
  with check (
    exists (
      select 1 from public.group_services s
      where s.id = service_credentials.service_id and public.is_group_leader(s.group_id)
    )
  );

create policy "credentials update leader" on public.service_credentials
  for update to authenticated
  using (
    exists (
      select 1 from public.group_services s
      where s.id = service_credentials.service_id and public.is_group_leader(s.group_id)
    )
  )
  with check (
    exists (
      select 1 from public.group_services s
      where s.id = service_credentials.service_id and public.is_group_leader(s.group_id)
    )
  );

-- DELETE policies only accept USING (PostgreSQL has no WITH CHECK for DELETE).
create policy "credentials delete leader" on public.service_credentials
  for delete to authenticated
  using (
    exists (
      select 1 from public.group_services s
      where s.id = service_credentials.service_id and public.is_group_leader(s.group_id)
    )
  );

do $$
begin
  if to_regclass('public.payments') is not null then
    comment on table public.payments is 'DEPRECATED: replaced by payment_records';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 14. RPC: billing cycle (service role only)
-- ---------------------------------------------------------------------------
-- Catch-up semantics: every ACTIVE subscription of an active service gets a PENDING record
-- for the period that contains p_today, if it has none yet. A missed cron day is recovered
-- by the next run. Amounts are snapshotted from the service price and p_rate.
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
    where ss.status = 'ACTIVE' and gs.is_active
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

  -- Reminder flags for the current-period records of ACTIVE subscriptions.
  update public.payment_records pr
  set needs_reminder = (pr.status in ('PENDING', 'REJECTED') and pr.due_date <= p_today + 3)
  from public.service_subscriptions ss
  join public.group_services gs on gs.id = ss.service_id
  where ss.id = pr.subscription_id
    and ss.status = 'ACTIVE'
    and pr.period_start = public.current_period_start(gs.billing_day, p_today)
    and pr.needs_reminder is distinct from
        (pr.status in ('PENDING', 'REJECTED') and pr.due_date <= p_today + 3);

  select count(*)::int into v_flagged
  from public.payment_records pr
  join public.service_subscriptions ss on ss.id = pr.subscription_id
  join public.group_services gs on gs.id = ss.service_id
  where ss.status = 'ACTIVE'
    and pr.period_start = public.current_period_start(gs.billing_day, p_today)
    and pr.needs_reminder;

  return json_build_object('created', v_created, 'flagged', v_flagged);
end;
$$;

revoke all on function public.generate_billing_records(date, numeric, date)
  from public, anon, authenticated;
grant execute on function public.generate_billing_records(date, numeric, date) to service_role;

-- ---------------------------------------------------------------------------
-- 15. RPC: dashboard summary (SECURITY INVOKER: RLS limits what each caller sees)
-- ---------------------------------------------------------------------------
create or replace function public.get_my_dashboard_summary()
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
  my_pending_count int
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
    agg.my_pending_count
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
        (ss.user_id = auth.uid()) as is_mine,
        (pr.period_start = public.current_period_start(gs.billing_day)) as is_current,
        (pr.period_start = public.current_period_start(gs.billing_day)
          and (ss.status = 'ACTIVE' or pr.status = 'APPROVED')) as counted
      from public.payment_records pr
      join public.service_subscriptions ss on ss.id = pr.subscription_id
      join public.group_services gs on gs.id = ss.service_id
      where gs.group_id = gm.group_id
    ) r
  ) agg
  where gm.user_id = auth.uid()
  order by g.name, gm.group_id;
$$;

revoke all on function public.get_my_dashboard_summary() from public, anon;
grant execute on function public.get_my_dashboard_summary() to authenticated;

-- ---------------------------------------------------------------------------
-- 16. Storage: payment-receipts bucket and policies
-- ---------------------------------------------------------------------------
-- Path convention: {group_id}/{service_id}/{user_id}/{file}. Only payment-receipts policies
-- are touched. CASE keeps the uuid cast from running on a malformed first folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-receipts', 'payment-receipts', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "payment-receipts insert own member" on storage.objects;
create policy "payment-receipts insert own member" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[3] = auth.uid()::text
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_group_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

drop policy if exists "payment-receipts select owner or leader" on storage.objects;
create policy "payment-receipts select owner or leader" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-receipts'
    and (
      (storage.foldername(name))[3] = auth.uid()::text
      or case
        when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then public.is_group_leader(((storage.foldername(name))[1])::uuid)
        else false
      end
    )
  );

-- No UPDATE or DELETE policy: members cannot remove receipts they uploaded (a deleted receipt
-- would erase the evidence of a payment). The server removes obsolete uploads with the
-- service role. The drop below also cleans up a database where an earlier draft was applied.
drop policy if exists "payment-receipts delete own" on storage.objects;

commit;
