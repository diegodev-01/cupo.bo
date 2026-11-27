-- Phase 2: groups, invitations, services, QR storage.
-- ASSUMPTIONS (reconcile with Phase 1 if tables already exist; CREATE IF NOT EXISTS is used,
-- so existing tables are left untouched and must already have the columns used by the app):
--   groups(id, name, owner_id, invite_code), group_members(group_id,user_id,role),
--   group_services(..., qr_image_path), service_credentials, exchange_rates(base,target,rate,fetched_at),
--   payments(service_id,user_id,period,status) -- stub only used by credentials RLS.

create extension if not exists pgcrypto;

-- ---------- Tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text
);

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  invite_code text not null unique default encode(gen_random_bytes(6), 'hex'),
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'MEMBER' check (role in ('LEADER','MEMBER')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists public.group_services (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null,
  price_per_seat_usd numeric(10,2) not null check (price_per_seat_usd > 0),
  max_seats int not null check (max_seats > 0),
  billing_day int not null check (billing_day between 1 and 31),
  qr_image_path text,
  created_at timestamptz not null default now()
);

create table if not exists public.service_credentials (
  service_id uuid primary key references public.group_services(id) on delete cascade,
  account_email text,
  account_password text,
  invite_link text,
  extra_instructions text
);

create table if not exists public.exchange_rates (
  id bigint generated always as identity primary key,
  base text not null default 'USD',
  target text not null default 'BOB',
  rate numeric(12,4) not null check (rate > 0),
  fetched_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.group_services(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  period date not null default date_trunc('month', now())::date, -- first day of billed month
  status text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED')),
  created_at timestamptz not null default now()
);

-- ---------- Helper functions (SECURITY DEFINER avoids RLS recursion) ----------
create or replace function public.is_group_member(p_group uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = p_group and user_id = auth.uid());
$$;

create or replace function public.is_group_leader(p_group uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = p_group and user_id = auth.uid() and role = 'LEADER');
$$;

create or replace function public.is_any_leader()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where user_id = auth.uid() and role = 'LEADER');
$$;

-- ---------- Triggers ----------
create or replace function public.handle_new_group()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into group_members (group_id, user_id, role) values (new.id, new.owner_id, 'LEADER')
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_group_created on public.groups;
create trigger on_group_created after insert on public.groups
  for each row execute function public.handle_new_group();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)))
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- backfill profiles for existing users
insert into public.profiles (id, full_name, email)
select id, coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name', split_part(email,'@',1)), coalesce(email, raw_user_meta_data->>'email', '')
from auth.users on conflict do nothing;

-- ---------- RLS ----------
-- Drop ALL pre-existing policies on these tables (e.g. Phase 1 ones that query
-- group_members from inside a group_members policy => "infinite recursion detected").
-- The full policy set is re-created below.
do $$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('profiles','groups','group_members','group_services',
                        'service_credentials','exchange_rates','payments')
  loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_services enable row level security;
alter table public.service_credentials enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.payments enable row level security;

drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable" on public.profiles for select to authenticated using (true);

drop policy if exists "groups select members" on public.groups;
create policy "groups select members" on public.groups for select to authenticated
  using (owner_id = auth.uid() or public.is_group_member(id));
drop policy if exists "groups insert own" on public.groups;
create policy "groups insert own" on public.groups for insert to authenticated
  with check (owner_id = auth.uid());
drop policy if exists "groups update leader" on public.groups;
create policy "groups update leader" on public.groups for update to authenticated
  using (public.is_group_leader(id));
drop policy if exists "groups delete leader" on public.groups;
create policy "groups delete leader" on public.groups for delete to authenticated
  using (public.is_group_leader(id));

drop policy if exists "members select" on public.group_members;
create policy "members select" on public.group_members for select to authenticated
  using (public.is_group_member(group_id));
-- Joining: a user may only add THEMSELVES as MEMBER (leaders are created by trigger).
drop policy if exists "members join self" on public.group_members;
create policy "members join self" on public.group_members for insert to authenticated
  with check (user_id = auth.uid() and role = 'MEMBER');
drop policy if exists "members leave self" on public.group_members;
create policy "members leave self" on public.group_members for delete to authenticated
  using (user_id = auth.uid() and role = 'MEMBER');

drop policy if exists "services select members" on public.group_services;
create policy "services select members" on public.group_services for select to authenticated
  using (public.is_group_member(group_id));
drop policy if exists "services insert leader" on public.group_services;
create policy "services insert leader" on public.group_services for insert to authenticated
  with check (public.is_group_leader(group_id));
drop policy if exists "services update leader" on public.group_services;
create policy "services update leader" on public.group_services for update to authenticated
  using (public.is_group_leader(group_id));
drop policy if exists "services delete leader" on public.group_services;
create policy "services delete leader" on public.group_services for delete to authenticated
  using (public.is_group_leader(group_id));

-- Credentials: leader, or member whose payment for the current month is APPROVED.
drop policy if exists "credentials select" on public.service_credentials;
create policy "credentials select" on public.service_credentials for select to authenticated
using (
  exists (
    select 1 from public.group_services s
    where s.id = service_id and (
      public.is_group_leader(s.group_id)
      or exists (
        select 1 from public.payments p
        where p.service_id = s.id and p.user_id = auth.uid()
          and p.status = 'APPROVED'
          and p.period = date_trunc('month', now())::date
      )
    )
  )
);
drop policy if exists "credentials write leader" on public.service_credentials;
create policy "credentials write leader" on public.service_credentials for all to authenticated
  using (exists (select 1 from public.group_services s where s.id = service_id and public.is_group_leader(s.group_id)))
  with check (exists (select 1 from public.group_services s where s.id = service_id and public.is_group_leader(s.group_id)));

drop policy if exists "payments select own or leader" on public.payments;
create policy "payments select own or leader" on public.payments for select to authenticated
  using (user_id = auth.uid() or exists (
    select 1 from public.group_services s where s.id = service_id and public.is_group_leader(s.group_id)));

drop policy if exists "rates readable" on public.exchange_rates;
create policy "rates readable" on public.exchange_rates for select to authenticated using (true);

-- ---------- Storage: private bucket for payment QRs ----------
insert into storage.buckets (id, name, public)
values ('service-qrs', 'service-qrs', false)
on conflict (id) do update set public = false;

drop policy if exists "service-qrs read" on storage.objects;
create policy "service-qrs read" on storage.objects for select to authenticated
  using (bucket_id = 'service-qrs');

drop policy if exists "service-qrs leaders insert" on storage.objects;
create policy "service-qrs leaders insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'service-qrs' and (storage.foldername(name))[1] = auth.uid()::text and public.is_any_leader());

drop policy if exists "service-qrs leaders update" on storage.objects;
create policy "service-qrs leaders update" on storage.objects for update to authenticated
  using (bucket_id = 'service-qrs' and (storage.foldername(name))[1] = auth.uid()::text and public.is_any_leader());

drop policy if exists "service-qrs leaders delete" on storage.objects;
create policy "service-qrs leaders delete" on storage.objects for delete to authenticated
  using (bucket_id = 'service-qrs' and (storage.foldername(name))[1] = auth.uid()::text and public.is_any_leader());

-- ---------- RPC: group preview by invite code (pre-join) ----------
create or replace function public.get_group_by_invite(p_invite_code text)
returns table (id uuid, name text, owner_name text, member_count bigint)
language sql stable security definer set search_path = public as $$
  select g.id, g.name, p.full_name,
         (select count(*) from group_members gm where gm.group_id = g.id)
  from groups g
  left join profiles p on p.id = g.owner_id
  where g.invite_code = p_invite_code;
$$;

revoke all on function public.get_group_by_invite(text) from public;
grant execute on function public.get_group_by_invite(text) to anon, authenticated;
