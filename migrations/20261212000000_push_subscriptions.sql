-- Web Push subscriptions and the cron dedupe column for push reminders.
--
-- Rules this file follows (see README and the header of the initial schema):
--   * It is a new file: files that have been applied are never edited.
--   * No BEGIN/COMMIT: each file runs in its own transaction.
--   * User ids are text and reference auth."user"(id). Every SECURITY DEFINER function sets
--     `search_path = ''` and qualifies every name. EXECUTE is revoked from everyone and granted
--     to `authenticated` only.
--
-- Reads and deletes: the owner sees and removes their own rows through RLS. The table grants
-- allow nothing else to `authenticated`: there is no INSERT or UPDATE grant, so the only way
-- to store a subscription is upsert_push_subscription() below.
--
-- Sending: the server reads every subscription of a user, updates last_success_at and removes
-- expired endpoints with the service_role (admin) client, which bypasses RLS. See lib/push/send.ts.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default auth.uid() references auth."user"(id) on delete cascade,
  -- Push service URL of one browser profile. Unique: a browser has one subscription per endpoint.
  endpoint text not null unique,
  -- Public key and auth secret of the subscription (base64url), needed to encrypt the payload.
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_success_at timestamptz
);
create index push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

create policy "push_subscriptions select own" on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "push_subscriptions delete own" on public.push_subscriptions
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Stores the caller's subscription. If the endpoint already exists it is REASSIGNED to the
-- caller: on a shared device the previous user may not have signed out cleanly, and the new
-- user must not leave notifications flowing to the old account. Errors: not_authenticated
-- (28000), INVALID_SUBSCRIPTION (22023).
create function public.upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid text := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_endpoint is null or p_p256dh is null or p_auth is null
     or p_endpoint !~ '^https://[^[:space:]]+$'
     or length(p_endpoint) > 2048
     or p_p256dh !~ '^[A-Za-z0-9_-]+$' or length(p_p256dh) > 256
     or p_auth !~ '^[A-Za-z0-9_-]+$' or length(p_auth) > 64
  then
    raise exception 'INVALID_SUBSCRIPTION' using errcode = '22023';
  end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(nullif(btrim(p_user_agent), ''), 300))
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        created_at = now(),
        last_success_at = null;
end;
$$;

-- Removes the caller's own subscription for an endpoint. Idempotent: a missing row or one that
-- belongs to someone else deletes nothing and is not an error.
create function public.delete_push_subscription(p_endpoint text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid text := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  delete from public.push_subscriptions ps
  where ps.endpoint = p_endpoint
    and ps.user_id = v_uid;
end;
$$;

-- Last La Paz day on which the cron sent a push reminder for this record. The cron sends at
-- most one push per record per day, even if it runs twice.
--
-- enforce_payment_transition: it returns early for the service_role (the role claim is checked,
-- because the data API gives a service_role request a placeholder auth.uid()), so the cron can
-- write this column. It does not list the column among the immutable ones either, so a leader
-- or subscriber who updates their own record could change it, which at worst delays one
-- reminder push for that record. authenticated has a table-wide UPDATE grant, which a column
-- level revoke cannot narrow.
alter table public.payment_records
  add column last_push_reminded_on date;

revoke all on table public.push_subscriptions
  from public, anon, authenticated, service_role;
grant select, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;

revoke all on function
  public.upsert_push_subscription(text, text, text, text),
  public.delete_push_subscription(text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.upsert_push_subscription(text, text, text, text),
  public.delete_push_subscription(text)
  to authenticated;
