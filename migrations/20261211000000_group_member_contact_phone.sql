-- Group-scoped contact phone for payment reminders.
--
-- profiles.whatsapp_phone stays the member's own number and only the member edits it (policy
-- "profiles update own"). A leader must not overwrite another user's profile, so the leader
-- instead records a fallback number on the membership row. The app uses
--   effective phone = profiles.whatsapp_phone ?? group_members.contact_phone
--
-- Rules this file follows (see README and the header of the initial schema):
--   * It is a new file: the initial migration is never edited after it has been applied.
--   * No BEGIN/COMMIT: each file runs in its own transaction.
--   * User ids are text. The SECURITY DEFINER function sets `search_path = ''` and qualifies
--     every name. EXECUTE is revoked from everyone and granted to `authenticated` only.
--
-- Reads: nothing to change. The existing policy "members select" (is_group_member(group_id))
-- already lets a leader read every membership row of the group, including this column, and the
-- table-level `grant select ... to authenticated` covers columns added later. The same policy
-- lets the other members of the group read it too, as profiles.whatsapp_phone is already
-- readable by people who share a group.
--
-- Writes: there is deliberately NO UPDATE policy and no UPDATE grant on group_members. The only
-- way to change contact_phone is set_member_contact_phone() below.

alter table public.group_members
  add column contact_phone text;

-- E.164. Keep in sync with profiles.whatsapp_phone and E164_RE in lib/phone.ts.
alter table public.group_members
  add constraint group_members_contact_phone_e164
  check (contact_phone ~ '^\+[1-9][0-9]{7,14}$');

-- Sets (or clears, with NULL or an empty string) the contact phone of a member of a group the
-- caller leads. Errors: NOT_GROUP_LEADER (42501), INVALID_PHONE (P0001), MEMBER_NOT_FOUND (P0002).
create function public.set_member_contact_phone(
  p_group uuid,
  p_user text,
  p_phone text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text := nullif(btrim(p_phone), '');
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_group is null or p_user is null or not public.is_group_leader(p_group) then
    raise exception 'NOT_GROUP_LEADER' using errcode = '42501';
  end if;

  if v_phone is not null and v_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'INVALID_PHONE' using errcode = 'P0001';
  end if;

  update public.group_members gm
     set contact_phone = v_phone
   where gm.group_id = p_group
     and gm.user_id = p_user;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.set_member_contact_phone(uuid, text, text)
  from public, anon, authenticated, service_role;

grant execute on function public.set_member_contact_phone(uuid, text, text) to authenticated;
