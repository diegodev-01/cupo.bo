-- The invite preview tells whether the group is archived.
--
-- Rules this file follows (see README and the header of the initial schema):
--   * It is a new file: files that have been applied are never edited.
--   * No BEGIN/COMMIT: each file runs in its own transaction.
--   * The function is SECURITY DEFINER with `search_path = ''` and qualifies every name. EXECUTE
--     is revoked from everyone and granted as before: `anon` and `authenticated`.
--
-- join_group_by_invite() rejects an archived group with GROUP_ARCHIVED, but the join page
-- needs to know it before it shows the join button. The preview gains one column,
-- `archived` (true when groups.archived_at is set). Nothing else about the group is exposed.
--
-- The return type changes, so CREATE OR REPLACE is not possible: the function is dropped and
-- created again, which also drops its privileges. They are granted again below.

drop function public.get_group_by_invite(text);

-- Public preview of a group by invite code (pre-join). Nothing else about the group is exposed.
create function public.get_group_by_invite(p_invite_code text)
returns table (id uuid, name text, owner_name text, member_count bigint, archived boolean)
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
           (select count(*) from public.group_members gm where gm.group_id = g.id),
           g.archived_at is not null
    from public.groups g
    left join public.profiles p on p.id = g.owner_id
    where g.invite_code = p_invite_code;
end;
$$;

revoke all on function public.get_group_by_invite(text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_group_by_invite(text) to anon, authenticated;
