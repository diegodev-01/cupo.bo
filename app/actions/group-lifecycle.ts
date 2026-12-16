"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { logError } from "@/lib/action-utils";
import { requireUser } from "@/lib/auth";
import type { createClient } from "@/lib/backend/server";
import { friendlyGroupError } from "@/lib/db-errors";
import { setFlashSuccess } from "@/lib/flash";
import type { ActionState } from "@/lib/groups";
import { collectObjectKeys, deleteGroupObjects } from "@/lib/storage/access";
import { isUuid } from "@/lib/validation";

type Db = Awaited<ReturnType<typeof createClient>>;

function revalidateGroupViews(groupId: string) {
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/groups");
  revalidatePath(`/dashboard/groups/${groupId}`);
  revalidatePath("/dashboard/payments");
}

// 1. Archive a group (soft delete). Only its leader: the RPC checks it and is the only way to
// change groups.archived_at. Idempotent.
export async function archiveGroupAction(groupId: string): Promise<ActionState> {
  if (!isUuid(groupId)) return { error: "Grupo no válido." };

  const { db } = await requireUser();

  const { error } = await db.rpc("archive_group", { p_group: groupId });
  if (error) {
    logError("archiveGroupAction: rpc failed", error);
    return {
      error: friendlyGroupError(error, "No se pudo archivar el grupo. Inténtalo de nuevo."),
    };
  }

  revalidateGroupViews(groupId);
  return { ok: true };
}

// 2. Restore an archived group. Only its leader. Idempotent.
export async function restoreGroupAction(groupId: string): Promise<ActionState> {
  if (!isUuid(groupId)) return { error: "Grupo no válido." };

  const { db } = await requireUser();

  const { error } = await db.rpc("restore_group", { p_group: groupId });
  if (error) {
    logError("restoreGroupAction: rpc failed", error);
    return {
      error: friendlyGroupError(error, "No se pudo restaurar el grupo. Inténtalo de nuevo."),
    };
  }

  revalidateGroupViews(groupId);
  return { ok: true };
}

// 3. Delete a group for good. Only its OWNER (groups.owner_id), who must type the group name.
// The database cascades to members, services, credentials, subscriptions and payment records.
// The R2 objects are not part of that: their keys are read first (through the owner's RLS) and
// the objects are deleted after the row is gone.
export async function deleteGroupPermanentlyAction(
  groupId: string,
  confirmName: string,
): Promise<ActionState> {
  if (!isUuid(groupId)) return { error: "Grupo no válido." };
  if (typeof confirmName !== "string") return { error: "Escribe el nombre del grupo." };

  const { db, user } = await requireUser();

  const { data: group, error: lookupError } = await db
    .from("groups")
    .select("id, name, owner_id")
    .eq("id", groupId)
    .maybeSingle<{ id: string; name: string; owner_id: string }>();
  if (lookupError) {
    logError("deleteGroupPermanentlyAction: group lookup failed", lookupError);
    return { error: "No se pudo cargar el grupo. Inténtalo de nuevo." };
  }
  // RLS hides groups of which the user is neither owner nor member.
  if (!group) return { error: "Grupo no encontrado." };
  if (group.owner_id !== user.id) {
    return { error: "Solo quien creó el grupo puede eliminarlo definitivamente." };
  }
  if (confirmName.trim() !== group.name.trim()) {
    return { error: "El nombre escrito no coincide con el del grupo." };
  }

  const keys = await collectObjectKeys(db, { groupId: group.id });
  if (!keys) return { error: "No se pudo preparar la eliminación. Inténtalo de nuevo." };

  // The owner filter repeats the RLS policy ("groups delete owner") on purpose.
  const { data: deleted, error: deleteError } = await db
    .from("groups")
    .delete()
    .eq("id", group.id)
    .eq("owner_id", user.id)
    .select("id");
  if (deleteError || deleted?.length !== 1) {
    logError("deleteGroupPermanentlyAction: delete failed", deleteError);
    return {
      error: friendlyGroupError(
        deleteError,
        "No se pudo eliminar el grupo. Inténtalo de nuevo.",
      ),
    };
  }

  // Best effort: an object that cannot be deleted stays in the bucket and is logged.
  after(() => deleteGroupObjects(group.id, keys));

  revalidateGroupViews(group.id);
  await setFlashSuccess("group.deleted");
  redirect("/dashboard/groups");
}

// 4. Delete a service for good (the soft delete is the is_active switch of updateServiceAction).
// Only a leader of its group. The database cascades to credentials, subscriptions and payment
// records of the service; its QR and receipts are removed from R2 afterwards.
export async function deleteServicePermanentlyAction(
  serviceId: string,
): Promise<ActionState> {
  if (!isUuid(serviceId)) return { error: "Servicio no válido." };

  const { db, user } = await requireUser();

  const { data: service, error: lookupError } = await db
    .from("group_services")
    .select("id, group_id")
    .eq("id", serviceId)
    .maybeSingle<{ id: string; group_id: string }>();
  if (lookupError) {
    logError("deleteServicePermanentlyAction: service lookup failed", lookupError);
    return { error: "No se pudo cargar el servicio. Inténtalo de nuevo." };
  }
  // RLS hides services of groups the user does not belong to.
  if (!service) return { error: "Servicio no encontrado." };

  const role = await roleInGroup(db, service.group_id, user.id);
  if ("error" in role) return { error: role.error };
  if (role.role !== "LEADER") {
    return { error: "Solo el líder del grupo puede eliminar servicios." };
  }

  const keys = await collectObjectKeys(db, {
    groupId: service.group_id,
    serviceId: service.id,
  });
  if (!keys) return { error: "No se pudo preparar la eliminación. Inténtalo de nuevo." };

  const { data: deleted, error: deleteError } = await db
    .from("group_services")
    .delete()
    .eq("id", service.id)
    .select("id");
  if (deleteError || deleted?.length !== 1) {
    logError("deleteServicePermanentlyAction: delete failed", deleteError);
    return {
      error: friendlyGroupError(
        deleteError,
        "No se pudo eliminar el servicio. Inténtalo de nuevo.",
      ),
    };
  }

  after(() => deleteGroupObjects(service.group_id, keys));

  revalidateGroupViews(service.group_id);
  return { ok: true };
}

async function roleInGroup(
  db: Db,
  groupId: string,
  userId: string,
): Promise<{ error: string } | { role: string | null }> {
  const { data, error } = await db
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle<{ role: string }>();
  if (error) {
    logError("group-lifecycle: membership lookup failed", error);
    return { error: "No se pudo verificar tu rol. Inténtalo de nuevo." };
  }
  return { role: data?.role ?? null };
}

// A member leaves by deleting their own MEMBER row (policy "members leave self"); the trigger
// handle_member_removed cancels their subscriptions in the group. Their payment history stays.
async function leaveGroup(groupId: string): Promise<ActionState> {
  if (!isUuid(groupId)) return { error: "Grupo no válido." };

  const { db, user } = await requireUser();

  const { data: left, error } = await db
    .from("group_members")
    .delete()
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .eq("role", "MEMBER")
    .select("group_id");
  if (error) {
    logError("leaveGroupAction: delete failed", error);
    return {
      error: friendlyGroupError(error, "No se pudo salir del grupo. Inténtalo de nuevo."),
    };
  }
  if (left?.length !== 1) {
    // Nothing was deleted: say why, so a leader gets a useful message.
    const role = await roleInGroup(db, groupId, user.id);
    if ("role" in role && role.role === "LEADER") {
      return {
        error:
          "El líder no puede salir del grupo. Archívalo o elimínalo si ya no lo necesitas.",
      };
    }
    if ("role" in role && role.role === null) {
      return { error: "Ya no perteneces a este grupo." };
    }
    return { error: "No se pudo salir del grupo. Inténtalo de nuevo." };
  }

  revalidateGroupViews(groupId);
  return { ok: true };
}

// 5. Leave a group. Returns the state; the caller decides what to do next.
export async function leaveGroupAction(groupId: string): Promise<ActionState> {
  return leaveGroup(groupId);
}

// 5b. Leave a group from its detail page: on success show the toast and go to "Mis grupos".
export async function leaveGroupAndRedirectAction(
  groupId: string,
): Promise<ActionState> {
  const result = await leaveGroup(groupId);
  if (result?.error) return result;

  await setFlashSuccess("group.left");
  redirect("/dashboard/groups");
}
