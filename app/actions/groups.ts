"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isValidInviteCode, type ActionState } from "@/lib/groups";
import {
  checkQrFile,
  isUuid,
  parseServiceInput,
  validateGroupName,
} from "@/lib/validation";

const QR_BUCKET = "service-qrs";

async function requireUser(nextPath?: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(
      `/auth/login${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ""}`,
    );
  }
  return { supabase, user };
}

function text(formData: FormData, key: string) {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
}

// Logs only code and message. `details` is skipped on purpose: for constraint errors it
// contains the failing row, which can include credentials.
function logError(
  scope: string,
  error: { code?: string; message?: string } | null | undefined,
) {
  console.error(scope, { code: error?.code, message: error?.message });
}

// 1. Crear un nuevo grupo (el trigger en BD asigna al creador como LEADER)
export async function createGroupAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();

  const name = text(formData, "name").trim();
  const nameError = validateGroupName(name);
  if (nameError) return { error: nameError };

  const { data: group, error } = await supabase
    .from("groups")
    .insert({ name, owner_id: user.id })
    .select("id")
    .single();

  if (error || !group) {
    logError("createGroupAction: insert failed", error);
    return { error: "No se pudo crear el grupo. Inténtalo de nuevo." };
  }

  revalidatePath("/dashboard");
  redirect(`/dashboard/groups/${group.id}`);
}

// 2. Unirse a un grupo mediante su código de invitación
export async function joinGroupAction(inviteCode: string) {
  const code = typeof inviteCode === "string" ? inviteCode.trim() : "";
  if (!isValidInviteCode(code)) notFound();

  const { supabase } = await requireUser(`/join/${code}`);

  const { data: groupId, error } = await supabase.rpc("join_group_by_invite", {
    p_invite_code: code,
  });
  if (error || !isUuid(groupId)) {
    logError("joinGroupAction: rpc failed", error);
    redirect(`/join/${code}?error=join_failed`);
  }

  revalidatePath("/dashboard");
  redirect(`/dashboard/groups/${groupId}`);
}

// 3. Crear servicio dentro del grupo + subir QR + guardar credenciales (RPC transaccional)
export async function createServiceAction(
  groupId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isUuid(groupId)) return { error: "Grupo no válido." };

  const { supabase, user } = await requireUser();

  // Chequeo temprano en la app; la RLS es la barrera real.
  const { data: membership, error: membershipError } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError) {
    logError("createServiceAction: membership lookup failed", membershipError);
    return { error: "No se pudo crear el servicio. Inténtalo de nuevo." };
  }
  if (membership?.role !== "LEADER") {
    return { error: "Solo el líder del grupo puede crear servicios." };
  }

  const parsed = parseServiceInput({
    name: text(formData, "name"),
    price: text(formData, "price_per_seat_usd"),
    maxSeats: text(formData, "max_seats"),
    billingDay: text(formData, "billing_day"),
    accountEmail: text(formData, "account_email"),
    accountPassword: text(formData, "account_password"),
    inviteLink: text(formData, "invite_link"),
    extraInstructions: text(formData, "extra_instructions"),
  });
  if ("error" in parsed) return { error: parsed.error };
  const values = parsed.values;

  // QR opcional: un input file vacío llega como File de tamaño 0
  let qrPath: string | null = null;
  const qrFile = formData.get("qr_file");
  if (qrFile instanceof File && qrFile.size > 0) {
    const checked = await checkQrFile(qrFile);
    if ("error" in checked) return { error: checked.error };

    qrPath = `${groupId}/${crypto.randomUUID()}.${checked.type.ext}`;
    const { error: uploadError } = await supabase.storage
      .from(QR_BUCKET)
      .upload(qrPath, qrFile, {
        contentType: checked.type.mime,
        upsert: false,
      });
    if (uploadError) {
      logError("createServiceAction: qr upload failed", uploadError);
      return { error: "No se pudo subir el QR. Inténtalo de nuevo." };
    }
  }

  const { error: rpcError } = await supabase.rpc("create_group_service", {
    p_group_id: groupId,
    p_name: values.name,
    p_price_per_seat_usd: values.priceUsd,
    p_max_seats: values.maxSeats,
    p_billing_day: values.billingDay,
    p_qr_image_path: qrPath,
    p_account_email: values.accountEmail,
    p_account_password: values.accountPassword,
    p_invite_link: values.inviteLink,
    p_extra_instructions: values.extraInstructions,
  });

  if (rpcError) {
    logError("createServiceAction: create_group_service failed", rpcError);
    if (qrPath) {
      // remove() reports RLS-filtered deletes as an empty result, not as an error.
      const { data: removed, error: removeError } = await supabase.storage
        .from(QR_BUCKET)
        .remove([qrPath]);
      if (removeError || !removed?.length) {
        logError("createServiceAction: qr cleanup failed", removeError);
      }
    }
    return { error: "No se pudo crear el servicio. Inténtalo de nuevo." };
  }

  revalidatePath(`/dashboard/groups/${groupId}`);
  return { ok: true };
}
