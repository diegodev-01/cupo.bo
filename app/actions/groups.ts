"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { logError, text } from "@/lib/action-utils";
import { requireUser } from "@/lib/auth";
import { isValidInviteCode, type ActionState } from "@/lib/groups";
import {
  checkQrFile,
  isUuid,
  parseCredentialInput,
  parseServiceInput,
  validateGroupName,
} from "@/lib/validation";

const QR_BUCKET = "service-qrs";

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

type Supabase = Awaited<ReturnType<typeof requireUser>>["supabase"];

// Loads a service (RLS: only visible to members of its group) and checks that the user
// leads its group. The RLS policies remain the real barrier.
async function loadServiceAsLeader(
  supabase: Supabase,
  userId: string,
  serviceId: string,
): Promise<
  | { error: string }
  | { service: { id: string; group_id: string; qr_image_path: string | null } }
> {
  const { data: service, error } = await supabase
    .from("group_services")
    .select("id, group_id, qr_image_path")
    .eq("id", serviceId)
    .maybeSingle<{ id: string; group_id: string; qr_image_path: string | null }>();
  if (error) {
    logError("loadServiceAsLeader: service lookup failed", error);
    return { error: "No se pudo cargar el servicio. Inténtalo de nuevo." };
  }
  if (!service) return { error: "Servicio no encontrado." };

  const { data: membership, error: membershipError } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", service.group_id)
    .eq("user_id", userId)
    .maybeSingle<{ role: string }>();
  if (membershipError) {
    logError("loadServiceAsLeader: membership lookup failed", membershipError);
    return { error: "No se pudo verificar tu rol. Inténtalo de nuevo." };
  }
  if (membership?.role !== "LEADER") {
    return { error: "Solo el líder del grupo puede modificar servicios." };
  }
  return { service };
}

// `is_active` must be sent explicitly ("true" or "false"): an unchecked HTML checkbox sends
// nothing, so a missing field leaves the current value untouched.
function parseIsActive(raw: FormDataEntryValue | null) {
  if (raw === null) return { value: undefined };
  if (raw === "true" || raw === "on" || raw === "1") return { value: true };
  if (raw === "false" || raw === "0") return { value: false };
  return { error: "Estado del servicio no válido." };
}

// 4. Editar un servicio (solo el líder). El precio nuevo solo aplica a cobros futuros porque
// cada cobro guarda su propio monto.
export async function updateServiceAction(
  serviceId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isUuid(serviceId)) return { error: "Servicio no válido." };

  const { supabase, user } = await requireUser();

  const loaded = await loadServiceAsLeader(supabase, user.id, serviceId);
  if ("error" in loaded) return { error: loaded.error };
  const { service } = loaded;

  const parsed = parseServiceInput({
    name: text(formData, "name"),
    price: text(formData, "price_per_seat_usd"),
    maxSeats: text(formData, "max_seats"),
    billingDay: text(formData, "billing_day"),
    accountEmail: "",
    accountPassword: "",
    inviteLink: "",
    extraInstructions: "",
  });
  if ("error" in parsed) return { error: parsed.error };
  const values = parsed.values;

  const isActive = parseIsActive(formData.get("is_active"));
  if ("error" in isActive) return { error: isActive.error };

  // Never allow fewer seats than people already subscribed.
  const { count: activeSeats, error: countError } = await supabase
    .from("service_subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("service_id", serviceId)
    .eq("status", "ACTIVE");
  if (countError) {
    logError("updateServiceAction: seat count failed", countError);
    return { error: "No se pudo actualizar el servicio. Inténtalo de nuevo." };
  }
  if ((activeSeats ?? 0) > values.maxSeats) {
    return {
      error: `No puedes dejar menos cupos que suscriptores activos (${activeSeats}).`,
    };
  }

  // QR opcional: si llega uno nuevo se sube primero y el anterior se borra al final.
  let newQrPath: string | null = null;
  const qrFile = formData.get("qr_file");
  if (qrFile instanceof File && qrFile.size > 0) {
    const checked = await checkQrFile(qrFile);
    if ("error" in checked) return { error: checked.error };

    newQrPath = `${service.group_id}/${crypto.randomUUID()}.${checked.type.ext}`;
    const { error: uploadError } = await supabase.storage
      .from(QR_BUCKET)
      .upload(newQrPath, qrFile, {
        contentType: checked.type.mime,
        upsert: false,
      });
    if (uploadError) {
      logError("updateServiceAction: qr upload failed", uploadError);
      return { error: "No se pudo subir el QR. Inténtalo de nuevo." };
    }
  }

  const changes: Record<string, string | number | boolean> = {
    name: values.name,
    price_per_seat_usd: values.priceUsd,
    max_seats: values.maxSeats,
    billing_day: values.billingDay,
  };
  if (isActive.value !== undefined) changes.is_active = isActive.value;
  if (newQrPath) changes.qr_image_path = newQrPath;

  const { data: updated, error: updateError } = await supabase
    .from("group_services")
    .update(changes)
    .eq("id", serviceId)
    .select("id");

  if (updateError || !updated?.length) {
    logError("updateServiceAction: update failed", updateError);
    if (newQrPath) {
      const { data: removed, error: removeError } = await supabase.storage
        .from(QR_BUCKET)
        .remove([newQrPath]);
      if (removeError || !removed?.length) {
        logError("updateServiceAction: new qr cleanup failed", removeError);
      }
    }
    return { error: "No se pudo actualizar el servicio. Inténtalo de nuevo." };
  }

  if (newQrPath && service.qr_image_path && service.qr_image_path !== newQrPath) {
    const { data: removed, error: removeError } = await supabase.storage
      .from(QR_BUCKET)
      .remove([service.qr_image_path]);
    if (removeError || !removed?.length) {
      logError("updateServiceAction: old qr cleanup failed", removeError);
    }
  }

  revalidatePath(`/dashboard/groups/${service.group_id}`);
  return { ok: true };
}

// 5. Guardar las credenciales del servicio (solo el líder). Un campo vacío borra su valor.
export async function upsertCredentialsAction(
  serviceId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isUuid(serviceId)) return { error: "Servicio no válido." };

  const { supabase, user } = await requireUser();

  const loaded = await loadServiceAsLeader(supabase, user.id, serviceId);
  if ("error" in loaded) return { error: loaded.error };

  const parsed = parseCredentialInput({
    accountEmail: text(formData, "account_email"),
    accountPassword: text(formData, "account_password"),
    inviteLink: text(formData, "invite_link"),
    extraInstructions: text(formData, "extra_instructions"),
  });
  if ("error" in parsed) return { error: parsed.error };
  const values = parsed.values;

  const { error } = await supabase.from("service_credentials").upsert(
    {
      service_id: serviceId,
      account_email: values.accountEmail,
      account_password: values.accountPassword,
      invite_link: values.inviteLink,
      extra_instructions: values.extraInstructions,
    },
    { onConflict: "service_id" },
  );
  if (error) {
    logError("upsertCredentialsAction: upsert failed", error);
    return { error: "No se pudieron guardar las credenciales. Inténtalo de nuevo." };
  }

  revalidatePath(`/dashboard/groups/${loaded.service.group_id}`);
  return { ok: true };
}
