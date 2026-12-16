import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LeaderGroupDashboard } from "@/components/LeaderGroupDashboard";
import { BackLink } from "@/components/nav/back-link";
import { MemberGroupDashboard } from "@/components/MemberGroupDashboard";
import {
  GroupPageSkeleton,
  LeaderDashboardSkeleton,
  MemberDashboardSkeleton,
} from "@/components/GroupSkeletons";
import { requireUser } from "@/lib/auth";
import { GROUPS_HREF } from "@/lib/navigation";
import { isUuid } from "@/lib/validation";

type Group = {
  id: string;
  name: string;
  invite_code: string;
  owner_id: string;
  archived_at: string | null;
};

// Resolves the caller's role in the group, then streams the matching dashboard.
async function GroupView({ params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  if (!isUuid(groupId)) notFound();

  const { db, user } = await requireUser(`/dashboard/groups/${groupId}`);

  const [
    { data: group, error: groupError },
    { data: membership, error: membershipError },
  ] = await Promise.all([
    db
      .from("groups")
      .select("id, name, invite_code, owner_id, archived_at")
      .eq("id", groupId)
      .maybeSingle<Group>(),
    db
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", user.id)
      .maybeSingle<{ role: string }>(),
  ]);

  const failure = groupError ?? membershipError;
  if (failure) {
    console.error("group page: membership query failed", {
      code: failure.code,
      message: failure.message,
    });
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        No se pudo cargar el grupo. Inténtalo de nuevo.
      </p>
    );
  }

  // RLS hides the group from non-members.
  if (!group || !membership) notFound();

  if (membership.role === "LEADER") {
    return (
      <Suspense fallback={<LeaderDashboardSkeleton />}>
        <LeaderGroupDashboard
          groupId={group.id}
          groupName={group.name}
          inviteCode={group.invite_code}
          isOwner={group.owner_id === user.id}
          archived={group.archived_at !== null}
        />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<MemberDashboardSkeleton />}>
      <MemberGroupDashboard
        groupId={group.id}
        groupName={group.name}
        userId={user.id}
      />
    </Suspense>
  );
}

export default function GroupPage(props: {
  params: Promise<{ groupId: string }>;
}) {
  // The back link sits outside Suspense so it shows while the group loads and in the inline
  // error state. The 404 case renders ./not-found.tsx, which has its own back link.
  return (
    <div className="flex flex-col gap-2 mt-[-20px]">
      <BackLink href={GROUPS_HREF} label="Mis grupos" className="self-start" />
      <Suspense fallback={<GroupPageSkeleton />}>
        <GroupView params={props.params} />
      </Suspense>
    </div>
  );
}
