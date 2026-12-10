import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LeaderGroupDashboard } from "@/components/LeaderGroupDashboard";
import { MemberGroupDashboard } from "@/components/MemberGroupDashboard";
import {
  GroupPageSkeleton,
  LeaderDashboardSkeleton,
  MemberDashboardSkeleton,
} from "@/components/GroupSkeletons";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/validation";

type Group = { id: string; name: string; invite_code: string };

// Resolves the caller's role in the group, then streams the matching dashboard.
async function GroupView({ params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  if (!isUuid(groupId)) notFound();

  const { supabase, user } = await requireUser(`/dashboard/groups/${groupId}`);

  const [
    { data: group, error: groupError },
    { data: membership, error: membershipError },
  ] = await Promise.all([
    supabase
      .from("groups")
      .select("id, name, invite_code")
      .eq("id", groupId)
      .maybeSingle<Group>(),
    supabase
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
      <p role="alert" className="text-sm text-red-500">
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
  return (
    <Suspense fallback={<GroupPageSkeleton />}>
      <GroupView params={props.params} />
    </Suspense>
  );
}
