-- Fix: "Database error saving new user" on every sign-up (email and Google).
--
-- Cause:
--   The live public.profiles table has an `email` column (very likely NOT NULL)
--   that was created outside this repo. The previous handle_new_user() only
--   inserted (id, full_name), so the NOT NULL constraint on email made the
--   trigger on auth.users fail, which aborted the whole sign-up.
--
-- What this migration changes:
--   1. Adds profiles.email and profiles.avatar_url if missing (no constraints
--      are dropped or relaxed, no UNIQUE is added).
--   2. Replaces handle_new_user() so it always provides id, email, full_name
--      and avatar_url, with safe fallbacks. Errors are NOT swallowed: groups
--      depend on the profile row existing.
--   3. Revokes EXECUTE on the function from public, anon and authenticated
--      (the trigger does not need it).
--   4. Recreates the on_auth_user_created trigger.
--   5. Backfills profiles for auth.users rows without one, and fills empty
--      profiles.email values from auth.users.
--
-- Safe to re-run: every statement is idempotent. Paste as-is into the
-- Supabase SQL Editor.

begin;

-- 1. Columns (the live table may or may not already have them)
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists avatar_url text;

-- 2. Trigger function
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_email text;
  v_full_name text;
  v_avatar_url text;
begin
  v_email := coalesce(nullif(new.email, ''), nullif(v_meta->>'email', ''), '');
  v_full_name := coalesce(
    nullif(trim(v_meta->>'full_name'), ''),
    nullif(trim(v_meta->>'name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Usuario'
  );
  v_avatar_url := coalesce(nullif(v_meta->>'avatar_url', ''), nullif(v_meta->>'picture', ''));

  insert into public.profiles (id, email, full_name, avatar_url)
  values (new.id, v_email, v_full_name, v_avatar_url)
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(public.profiles.full_name, excluded.full_name),
        avatar_url = coalesce(public.profiles.avatar_url, excluded.avatar_url);

  return new;
end;
$$;

-- 3. The trigger does not need EXECUTE granted to the caller
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 4. Trigger
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 5. Backfill: users without a profile
insert into public.profiles (id, email, full_name, avatar_url)
select
  u.id,
  coalesce(nullif(u.email, ''), nullif(coalesce(u.raw_user_meta_data, '{}'::jsonb)->>'email', ''), ''),
  coalesce(
    nullif(trim(coalesce(u.raw_user_meta_data, '{}'::jsonb)->>'full_name'), ''),
    nullif(trim(coalesce(u.raw_user_meta_data, '{}'::jsonb)->>'name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'Usuario'
  ),
  coalesce(
    nullif(coalesce(u.raw_user_meta_data, '{}'::jsonb)->>'avatar_url', ''),
    nullif(coalesce(u.raw_user_meta_data, '{}'::jsonb)->>'picture', '')
  )
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- Backfill: fill empty profiles.email from auth.users
update public.profiles p
set email = u.email
from auth.users u
where u.id = p.id
  and (p.email is null or p.email = '')
  and nullif(u.email, '') is not null;

commit;

-- Verification (optional, run separately after the migration):
-- select
--   (select count(*) from pg_trigger
--     where tgname = 'on_auth_user_created' and tgrelid = 'auth.users'::regclass) as trigger_exists,
--   (select prosecdef from pg_proc
--     where oid = 'public.handle_new_user()'::regprocedure) as security_definer,
--   (select proconfig from pg_proc
--     where oid = 'public.handle_new_user()'::regprocedure) as function_config,
--   (select count(*) from auth.users u
--     where not exists (select 1 from public.profiles p where p.id = u.id)) as users_without_profile;
