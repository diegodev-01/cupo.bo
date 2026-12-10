-- cupo.bo initial schema for AWS Amplify (Gen 3): PostgreSQL 17 behind the PostgREST-compatible data API.
--
-- This is the consolidated final state of the Supabase migrations of phases 2 to 4 (including the
-- member-removal and receipt fixes), ported to Amplify. It is a fresh start: no data is migrated.
--
-- Amplify rules this file follows (docs: backend-data, backend-rls, backend-postgres):
--   * Never edit this file after it has been applied anywhere: the next deployment fails with
--     checksum_mismatch. Add a new file that sorts after it instead.
--   * Each file runs in its own transaction, so there is no BEGIN/COMMIT here.
--   * User ids are `text` (auth.uid() returns text) and reference auth."user"(id). A migration
--     cannot add triggers on auth."user", so the profile row is created by ensure_profile(), which
--     the app calls after sign-in.
--   * Nothing is granted by default: every table and function has explicit grants below.
--   * Every SECURITY DEFINER function sets `search_path = ''` and qualifies every name.
--   * Files (QR codes, receipts) live in a private Cloudflare R2 bucket, not here. Access to them is
--     decided by the app from the rows of group_services.qr_image_path and
--     payment_records.receipt_path, read through the caller's RLS. The database only enforces the
--     key layout (see the group_services check and enforce_payment_transition). See
--     docs/architecture.md.
--
-- Sections:
--    1. Enums
--    2. Tables
--    3. Helper functions
--    4. Triggers
--    5. Row-level security
--    6. RPCs
--    7. Privileges

-- ---------------------------------------------------------------------------
-- 1. Enums
-- ---------------------------------------------------------------------------
create type public.payment_status as enum ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED');
create type public.subscription_status as enum ('ACTIVE', 'CANCELLED');

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------
create table public.profiles (
  id text primary key references auth."user"(id) on delete cascade,
  email text not null default '',
  full_name text,
  avatar_url text,
  -- E.164, for the WhatsApp reminders the leader sends.
  whatsapp_phone text check (whatsapp_phone ~ '^\+[1-9][0-9]{7,14}$')
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id text not null default auth.uid() references auth."user"(id) on delete cascade,
  -- 12 random hex characters (48 bits). Keep in sync with isValidInviteCode() in lib/groups.ts.
  invite_code text not null unique default left(replace(gen_random_uuid()::text, '-', ''), 12),
  created_at timestamptz not null default now()
);
create index groups_owner_id_idx on public.groups (owner_id);

create table public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id text not null references auth."user"(id) on delete cascade,
  role text not null default 'MEMBER' check (role in ('LEADER', 'MEMBER')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_id_idx on public.group_members (user_id);

create table public.group_services (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null,
  price_per_seat_usd numeric(10,2) not null check (price_per_seat_usd > 0),
  max_seats int not null check (max_seats > 0),
  billing_day int not null,
  -- Object key of the payment QR in R2: qrs/{group_id}/{id}/{uuid}.{ext}
  qr_image_path text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint group_services_billing_day_range check (billing_day between 1 and 28),
  -- The key must sit under this very service, so a row can never point at another service's QR.
  -- The app uploads to the final key before the row exists (create_group_service takes the id).
  constraint group_services_qr_path_layout check (
    qr_image_path is null
    or qr_image_path ~ ('^qrs/' || group_id::text || '/' || id::text || '/[^/]+$')
  )
);
create index group_services_group_id_idx on public.group_services (group_id);

-- Plaintext on purpose for now (the vault only gates who can read it). Encrypting these columns is
-- tracked as a risk in planning.md.
create table public.service_credentials (
  service_id uuid primary key references public.group_services(id) on delete cascade,
  account_email text,
  account_password text,
  invite_link text,
  extra_instructions text
);

-- Daily USD->BOB cache. One row per (base, target, La Paz day); the cron upserts it.
create table public.exchange_rates (
  id bigint generated always as identity primary key,
  base text not null default 'USD',
  target text not null default 'BOB',
  rate numeric(12,4) not null check (rate > 0),
  fetched_at timestamptz not null default now(),
  rate_date date not null default (now() at time zone 'America/La_Paz')::date,
  effective_date date,
  source text,
  is_fallback boolean not null default false,
  constraint exchange_rates_base_target_rate_date_key unique (base, target, rate_date)
);

-- Claim of the daily provider call, one row per La Paz day (service role only).
create table public.fx_fetch_log (
  rate_date date primary key,
  attempted_at timestamptz not null default now(),
  success boolean,
  error text
);

create table public.service_subscriptions (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.group_services(id) on delete cascade,
  -- References profiles (not auth."user") so PostgREST can embed the member's profile.
  user_id text not null references public.profiles(id) on delete cascade,
  status public.subscription_status not null default 'ACTIVE',
  joined_at timestamptz not null default now(),
  cancelled_at timestamptz
);
create unique index service_subscriptions_active_unique
  on public.service_subscriptions (service_id, user_id) where status = 'ACTIVE';
create index service_subscriptions_user_id_idx on public.service_subscriptions (user_id);
create index service_subscriptions_service_id_idx on public.service_subscriptions (service_id);

create table public.payment_records (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.service_subscriptions(id) on delete cascade,
  period_start date not null,
  due_date date not null,
  amount_usd numeric(10,2) not null check (amount_usd > 0),
  exchange_rate_applied numeric(12,4) not null check (exchange_rate_applied > 0),
  amount_bob numeric(12,2) not null,
  rate_date date,
  status public.payment_status not null default 'PENDING',
  -- Object key of the receipt in R2: receipts/{group_id}/{payment_record_id}/{user_id}/{uuid}.{ext}
  receipt_path text,
  submitted_at timestamptz,
  reviewed_by text references auth."user"(id) on delete set null,
  reviewed_at timestamptz,
  rejection_reason text check (length(rejection_reason) <= 300),
  needs_reminder boolean not null default false,
  last_reminded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (subscription_id, period_start)
);
create index payment_records_status_idx on public.payment_records (status);
create index payment_records_subscription_id_idx on public.payment_records (subscription_id);
create index payment_records_reviewed_by_idx on public.payment_records (reviewed_by);

-- ---------------------------------------------------------------------------
-- 3. Helper functions
-- ---------------------------------------------------------------------------
create function public.la_paz_today()
returns date
language sql stable set search_path = ''
as $$
  select (now() at time zone 'America/La_Paz')::date;
$$;

-- Start date of the billing period that contains p_ref. If the day of p_ref is on or after the
-- billing day, the period started on the billing day of p_ref's month; otherwise on the billing
-- day of the previous month. The day is capped to the month length (defensive: the table only
-- allows 1..28).
create function public.current_period_start(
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
create function public.latest_usd_bob_rate()
returns numeric
language sql stable security definer set search_path = ''
as $$
  select e.rate
  from public.exchange_rates e
  where e.base = 'USD' and e.target = 'BOB'
  order by e.rate_date desc, e.fetched_at desc
  limit 1;
$$;

-- RLS helpers. SECURITY DEFINER avoids policy recursion on group_members.
create function public.is_group_member(p_group uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group and gm.user_id = (select auth.uid())
  );
$$;

create function public.is_group_leader(p_group uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group and gm.user_id = (select auth.uid()) and gm.role = 'LEADER'
  );
$$;

-- True when the caller and p_user are members of at least one common group.
create function public.shares_group_with(p_user text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members mine
    join public.group_members theirs on theirs.group_id = mine.group_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = p_user
  );
$$;

-- True when the caller has an ACTIVE subscription to the service whose record for the current
-- billing period is APPROVED. Drives the credentials vault.
create function public.has_approved_payment(p_service_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.service_subscriptions ss
    join public.group_services gs on gs.id = ss.service_id
    join public.payment_records pr on pr.subscription_id = ss.id
    where ss.service_id = p_service_id
      and ss.user_id = (select auth.uid())
      and ss.status = 'ACTIVE'
      and pr.status = 'APPROVED'
      and pr.period_start = public.current_period_start(gs.billing_day)
  );
$$;

-- ---------------------------------------------------------------------------
-- 4. Triggers
-- ---------------------------------------------------------------------------
-- The creator of a group becomes its LEADER.
create function public.handle_new_group()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.group_members (group_id, user_id, role)
  values (new.id, new.owner_id, 'LEADER')
  on conflict do nothing;
  return new;
end;
$$;

create trigger on_group_created
  after insert on public.groups
  for each row execute function public.handle_new_group();

-- Seat limit. Locking the service row serializes concurrent subscribers, so the count below
-- always sees the rows committed by the previous holder of the lock.
create function public.enforce_seat_limit()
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

create trigger enforce_seat_limit
  before insert on public.service_subscriptions
  for each row execute function public.enforce_seat_limit();

-- Allowed changes for end users (auth.uid() is not null):
--   subscriber:  PENDING|REJECTED -> UNDER_REVIEW with a receipt under their own folder.
--   leader:      UNDER_REVIEW -> APPROVED|REJECTED, PENDING -> APPROVED (cash payment), or
--                only needs_reminder / last_reminded_at without a status change.
-- A user who is both leader and subscriber is treated as the leader.
-- Everything is allowed without an end user: migrations (auth.uid() is null) and service_role
-- requests. A service_role request does NOT have a null auth.uid() on Amplify (the data API sets
-- a placeholder subject), so the role claim is checked as well.
-- The receipt prefix is receipts/{group_id}/{payment_record_id}/{user_id}/ and the file name has
-- no further slash. The app builds the key the same way before uploading to R2.
create function public.enforce_payment_transition()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid text := (select auth.uid());
  v_sub_user text;
  v_sub_status public.subscription_status;
  v_group_id uuid;
  v_prefix text;
  v_reason text;
begin
  if v_uid is null
     or coalesce(auth.jwt()->>'role', current_setting('role', true), '') = 'service_role'
  then
    return new;
  end if;

  select ss.user_id, ss.status, gs.group_id
    into v_sub_user, v_sub_status, v_group_id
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
    v_prefix := 'receipts/' || v_group_id::text || '/' || old.id::text || '/' || v_uid || '/';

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

create trigger enforce_payment_transition
  before update on public.payment_records
  for each row execute function public.enforce_payment_transition();

-- A new subscription gets its PENDING record for the current period, snapshotting the price and
-- the latest exchange rate.
create function public.handle_new_subscription()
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
    -- Last-resort fallback when the cache is empty (see FX_FALLBACK_RATE in .env.example).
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

create trigger on_subscription_created
  after insert on public.service_subscriptions
  for each row execute function public.handle_new_subscription();

-- A member who leaves (or is removed by the leader) loses their subscriptions in that group.
-- Same effect as cancel_service_subscription(): ACTIVE subscriptions of the group's services
-- become CANCELLED (history stays, the seat is freed) and receipt-less PENDING records go.
-- It also runs for the cascades of deleting a group or a user; there it finds nothing, or
-- cancels rows that the same cascade deletes right after.
create function public.handle_member_removed()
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

create trigger on_member_removed
  after delete on public.group_members
  for each row execute function public.handle_member_removed();

-- ---------------------------------------------------------------------------
-- 5. Row-level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_services enable row level security;
alter table public.service_credentials enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.fx_fetch_log enable row level security; -- no policies: service role only
alter table public.service_subscriptions enable row level security;
alter table public.payment_records enable row level security;

-- profiles: own row, or the rows of people who share a group. Rows are created by
-- ensure_profile(); there is no INSERT policy.
create policy "profiles select own or shared group" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or public.shares_group_with(id));

create policy "profiles update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- groups
create policy "groups select members" on public.groups
  for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_group_member(id));

create policy "groups insert own" on public.groups
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy "groups update leader" on public.groups
  for update to authenticated
  using (public.is_group_leader(id))
  with check (public.is_group_leader(id));

create policy "groups delete leader" on public.groups
  for delete to authenticated
  using (public.is_group_leader(id));

-- group_members: no client INSERT/UPDATE (joining goes through join_group_by_invite, leaders
-- come from the on_group_created trigger).
create policy "members select" on public.group_members
  for select to authenticated
  using (public.is_group_member(group_id));

-- A member leaves by deleting their own MEMBER row. A leader cannot leave.
create policy "members leave self" on public.group_members
  for delete to authenticated
  using (user_id = (select auth.uid()) and role = 'MEMBER');

-- The leader removes MEMBER rows of their group.
create policy "members removed by leader" on public.group_members
  for delete to authenticated
  using (role = 'MEMBER' and public.is_group_leader(group_id));

-- group_services
create policy "services select members" on public.group_services
  for select to authenticated
  using (public.is_group_member(group_id));

create policy "services insert leader" on public.group_services
  for insert to authenticated
  with check (public.is_group_leader(group_id));

create policy "services update leader" on public.group_services
  for update to authenticated
  using (public.is_group_leader(group_id))
  with check (public.is_group_leader(group_id));

create policy "services delete leader" on public.group_services
  for delete to authenticated
  using (public.is_group_leader(group_id));

-- service_credentials (vault): leader, or a subscriber whose record for the current period is
-- APPROVED. The service must be visible to the caller (group_services RLS requires membership),
-- so a user who left the group loses access even with an approved payment.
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

-- exchange_rates: public reference data (an official rate), readable by every signed-in user.
-- Writes: service role only (the cron), which bypasses RLS.
create policy "rates readable" on public.exchange_rates
  for select to authenticated
  using (true);

-- service_subscriptions: clients may read and insert only. Cancelling goes through
-- cancel_service_subscription().
create policy "subscriptions select own or leader" on public.service_subscriptions
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_group_leader(
      (select s.group_id from public.group_services s where s.id = service_subscriptions.service_id)
    )
  );

create policy "subscriptions insert own" on public.service_subscriptions
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'ACTIVE'
    and exists (
      select 1 from public.group_services s
      where s.id = service_subscriptions.service_id
        and s.is_active
        and public.is_group_member(s.group_id)
    )
  );

-- payment_records: clients may read and update only. Rows are created by the subscription
-- trigger and by generate_billing_records(); they are removed by cancel_service_subscription().
-- enforce_payment_transition decides what may actually change.
create policy "payment_records select own or leader" on public.payment_records
  for select to authenticated
  using (
    exists (
      select 1
      from public.service_subscriptions ss
      join public.group_services gs on gs.id = ss.service_id
      where ss.id = payment_records.subscription_id
        and (ss.user_id = (select auth.uid()) or public.is_group_leader(gs.group_id))
    )
  );

create policy "payment_records update own or leader" on public.payment_records
  for update to authenticated
  using (
    exists (
      select 1
      from public.service_subscriptions ss
      join public.group_services gs on gs.id = ss.service_id
      where ss.id = payment_records.subscription_id
        and (ss.user_id = (select auth.uid()) or public.is_group_leader(gs.group_id))
    )
  )
  with check (
    exists (
      select 1
      from public.service_subscriptions ss
      join public.group_services gs on gs.id = ss.service_id
      where ss.id = payment_records.subscription_id
        and (ss.user_id = (select auth.uid()) or public.is_group_leader(gs.group_id))
    )
  );

-- ---------------------------------------------------------------------------
-- 6. RPCs
-- ---------------------------------------------------------------------------
-- Creates the caller's profile row if it is missing. Idempotent. Called by the app right after
-- sign-in (a migration cannot add a trigger on auth."user"). The caller can only create or fill
-- their own row; name and email come from the verified JWT claims, never from arguments.
create function public.ensure_profile()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid text := (select auth.uid());
  v_email text;
  v_name text;
  v_avatar text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  v_email := coalesce(nullif(btrim(auth.jwt()->>'email'), ''), '');
  v_name := coalesce(
    nullif(btrim(auth.jwt()->>'name'), ''),
    nullif(split_part(v_email, '@', 1), ''),
    'Usuario'
  );
  v_avatar := coalesce(nullif(auth.jwt()->>'picture', ''), nullif(auth.jwt()->>'image', ''));

  insert into public.profiles (id, email, full_name, avatar_url)
  values (v_uid, v_email, v_name, v_avatar)
  on conflict (id) do update
    set email = coalesce(nullif(excluded.email, ''), public.profiles.email),
        full_name = coalesce(public.profiles.full_name, excluded.full_name),
        avatar_url = coalesce(public.profiles.avatar_url, excluded.avatar_url);
end;
$$;

-- Public preview of a group by invite code (pre-join). Nothing else about the group is exposed.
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

-- Join a group by invite code. Always inserts role MEMBER; ON CONFLICT DO NOTHING keeps an
-- existing row (for example a LEADER) untouched. Errors:
--   28000 not_authenticated, P0002 invalid_invite_code.
create function public.join_group_by_invite(p_invite_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user text := (select auth.uid());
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

-- Creates a service and, when any credential is provided, its credentials row, in one
-- transaction. SECURITY INVOKER: the caller's RLS policies decide whether it is allowed.
-- The caller generates p_service_id so that the QR can be uploaded to its final key
-- (qrs/{group_id}/{service_id}/...) before this call. An id that already exists is rejected
-- with SERVICE_ID_TAKEN (also when RLS hides the existing row from the caller).
create function public.create_group_service(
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

-- Cancel a subscription (keeps history). Errors: 28000 not_authenticated, P0002
-- SUBSCRIPTION_NOT_FOUND (also for someone else's subscription).
create function public.cancel_service_subscription(p_subscription_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid text := (select auth.uid());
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

-- Seats taken per service of a group (members only).
create function public.get_service_seat_counts(p_group_id uuid)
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

-- Billing cycle (service role only). Catch-up semantics: every ACTIVE subscription of an active
-- service gets a PENDING record for the period that contains p_today, if it has none yet. A
-- missed cron day is recovered by the next run. Amounts are snapshotted from the service price
-- and p_rate. Called by /api/cron/billing-cycle.
create function public.generate_billing_records(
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

-- Dashboard summary (SECURITY INVOKER: RLS limits what each caller sees).
--   * services_count counts active services only.
--   * pending_reviews (leader) counts UNDER_REVIEW records of any period, because a late receipt
--     for an older period still needs a decision.
--   * expected_*, collected_bob and unpaid_count (leader) cover current-period records of ACTIVE
--     subscriptions, plus APPROVED ones of cancelled subscriptions (that money was collected).
--     unpaid_count counts PENDING and REJECTED. These fields are 0 for members.
--   * my_pending_count: the caller's current-period PENDING/REJECTED records.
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

-- ---------------------------------------------------------------------------
-- 7. Privileges
-- ---------------------------------------------------------------------------
-- Tables. service_role bypasses RLS but still needs table privileges.
grant select, update (full_name, avatar_url, whatsapp_phone) on public.profiles to authenticated;
grant select, insert, delete, update (name) on public.groups to authenticated;
grant select, delete on public.group_members to authenticated;
grant select, insert, update, delete on public.group_services to authenticated;
grant select, insert, update, delete on public.service_credentials to authenticated;
grant select on public.exchange_rates to authenticated;
grant select, insert on public.service_subscriptions to authenticated;
grant select, update on public.payment_records to authenticated;

grant all on public.profiles, public.groups, public.group_members, public.group_services,
  public.service_credentials, public.exchange_rates, public.fx_fetch_log,
  public.service_subscriptions, public.payment_records
  to service_role;

-- Functions: revoke the PostgreSQL default (EXECUTE for PUBLIC) everywhere, then grant exactly
-- what each role needs.
revoke all on function
  public.la_paz_today(),
  public.current_period_start(int, date),
  public.latest_usd_bob_rate(),
  public.is_group_member(uuid),
  public.is_group_leader(uuid),
  public.shares_group_with(text),
  public.has_approved_payment(uuid),
  public.handle_new_group(),
  public.enforce_seat_limit(),
  public.enforce_payment_transition(),
  public.handle_new_subscription(),
  public.handle_member_removed(),
  public.ensure_profile(),
  public.get_group_by_invite(text),
  public.join_group_by_invite(text),
  public.create_group_service(uuid, uuid, text, numeric, int, int, text, text, text, text, text),
  public.cancel_service_subscription(uuid),
  public.get_service_seat_counts(uuid),
  public.generate_billing_records(date, numeric, date),
  public.get_my_dashboard_summary()
  from public, anon, authenticated, service_role;

-- Helpers evaluated inside policies and RPCs run with the caller's privileges, so the signed-in
-- role needs EXECUTE on them. Anonymous visitors never evaluate them.
grant execute on function
  public.la_paz_today(),
  public.current_period_start(int, date),
  public.latest_usd_bob_rate()
  to authenticated, service_role;

grant execute on function
  public.is_group_member(uuid),
  public.is_group_leader(uuid),
  public.shares_group_with(text),
  public.has_approved_payment(uuid)
  to authenticated;

-- RPCs called by the app (supabase-style `rpc(name, args)` over the data API).
grant execute on function public.get_group_by_invite(text) to anon, authenticated;
grant execute on function
  public.ensure_profile(),
  public.join_group_by_invite(text),
  public.create_group_service(uuid, uuid, text, numeric, int, int, text, text, text, text, text),
  public.cancel_service_subscription(uuid),
  public.get_service_seat_counts(uuid),
  public.get_my_dashboard_summary()
  to authenticated;

-- Billing cycle: only the cron (service role).
grant execute on function public.generate_billing_records(date, numeric, date) to service_role;

-- Trigger functions (handle_new_group, enforce_seat_limit, enforce_payment_transition,
-- handle_new_subscription, handle_member_removed) stay without EXECUTE for every API role:
-- PostgreSQL runs a trigger function without checking EXECUTE for the invoking role.
