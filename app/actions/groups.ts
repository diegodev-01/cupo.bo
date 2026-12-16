"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { logError, text } from "@/lib/action-utils";
import { requireUser } from "@/lib/auth";
import { friendlyGroupError } from "@/lib/db-errors";
import { setFlashSuccess } from "@/lib/flash";
import {
  ARCHIVED_INVITE_MESSAGE,
  isValidInviteCode,
  type ActionState,
} from "@/lib/groups";
import {
  authorizeQrUpload,
  discardQr,
  storageErrorMessage,
  uploadQr,
  type QrUploadGrant,
} from "@/lib/storage/access";
import {
  checkQrFile,
  isUuid,
  parseCredentialInput,
  parsePhoneInput,
  parseServiceInput,
  validateGroupName,
} from "@/lib/validation";

// 1. Crear un nuevo grupo (el trigger en BD asigna al creador como LEADER)
export async function createGroupAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { db, user } = await requireUser();

  const name = text(formData, "name").trim();
  const nameError = validateGroupName(name);
  if (nameError) return { error: nameError };

  const { data: group, error } = await db
    .from("groups")
    .insert({ name, owner_id: user.id })
    .select("id")
    .single();

  if (error || !group) {
    logError("createGroupAction: insert failed", error);
    return { error: "No se pudo crear el grupo. Inténtalo de nuevo." };
  }

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/groups");
  await setFlashSuccess("group.created");
  redirect(`/dashboard/groups/${group.id}`);
}

// 2. Unirse a un grupo mediante su código de invitación. En caso de error devuelve el estado
// (no redirige a la misma URL) para que el cliente muestre el aviso cada vez que falle.
// Se usa con useActionState: React también le pasa (estado previo, FormData), que no necesita.
export async function joinGroupAction(inviteCode: string): Promise<ActionState> {
  const code = typeof inviteCode === "string" ? inviteCode.trim() : "";
  if (!isValidInviteCode(code)) notFound();

  const { db } = await requireUser(`/join/${code}`);

  const { data: groupId, error } = await db.rpc("join_group_by_invite", {
    p_invite_code: code,
  });
  if (error?.message === "GROUP_ARCHIVED") {
    return { error: ARCHIVED_INVITE_MESSAGE };
  }
  if (error || !isUuid(groupId)) {
    logError("joinGroupAction: rpc failed", error);
    return {
      error: friendlyGroupError(
        error,
        "No se pudo completar la unión. Inténtalo de nuevo.",
      ),
    };
  }

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/groups");
  await setFlashSuccess("group.joined");
  redirect(`/dashboard/groups/${groupId}`);
}

// 3. Crear servicio dentro del grupo + subir QR + guardar credenciales (RPC transaccional)
export async function createServiceAction(
  groupId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isUuid(groupId)) return { error: "Grupo no válido." };

  const { db, user } = await requireUser();

  // Chequeo temprano en la app; la RLS es la barrera real.
  const { data: membership, error: membershipError } = await db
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

  // The id is generated here so that the QR can go to its final key before the RPC.
  const serviceId = crypto.randomUUID();

  // QR opcional: un input file vacío llega como File de tamaño 0
  let qrUpload: { grant: QrUploadGrant; key: string } | null = null;
  const qrFile = formData.get("qr_file");
  if (qrFile instanceof File && qrFile.size > 0) {
    const checked = await checkQrFile(qrFile);
    if ("error" in checked) return { error: checked.error };

    const access = await authorizeQrUpload(db, user.id, {
      groupId,
      serviceId,
      existing: false,
    });
    if (!access.ok) return { error: storageErrorMessage(access.error) };

    const uploaded = await uploadQr(access.grant, qrFile, checked.type);
    if (!uploaded.ok) {
      return { error: "No se pudo subir el QR. Inténtalo de nuevo." };
    }
    qrUpload = { grant: access.grant, key: uploaded.key };
  }

  const { error: rpcError } = await db.rpc("create_group_service", {
    p_group_id: groupId,
    p_service_id: serviceId,
    p_name: values.name,
    p_price_per_seat_usd: values.priceUsd,
    p_max_seats: values.maxSeats,
    p_billing_day: values.billingDay,
    p_qr_image_path: qrUpload?.key ?? null,
    p_account_email: values.accountEmail,
    p_account_password: values.accountPassword,
    p_invite_link: values.inviteLink,
    p_extra_instructions: values.extraInstructions,
  });

  if (rpcError) {
    logError("createServiceAction: create_group_service failed", rpcError);
    if (qrUpload) await discardQr(db, qrUpload.grant, qrUpload.key);
    return {
      error: friendlyGroupError(
        rpcError,
        "No se pudo crear el servicio. Inténtalo de nuevo.",
      ),
    };
  }

  revalidatePath(`/dashboard/groups/${groupId}`);
  return { ok: true };
}

type Db = Awaited<ReturnType<typeof requireUser>>["db"];

// Loads a service (RLS: only visible to members of its group) and checks that the user
// leads its group. The RLS policies remain the real barrier.
async function loadServiceAsLeader(
  db: Db,
  userId: string,
  serviceId: string,
): Promise<
  | { error: string }
  | { service: { id: string; group_id: string; qr_image_path: string | null } }
> {
  const { data: service, error } = await db
    .from("group_services")
    .select("id, group_id, qr_image_path")
    .eq("id", serviceId)
    .maybeSingle<{ id: string; group_id: string; qr_image_path: string | null }>();
  if (error) {
    logError("loadServiceAsLeader: service lookup failed", error);
    return { error: "No se pudo cargar el servicio. Inténtalo de nuevo." };
  }
  if (!service) return { error: "Servicio no encontrado." };

  const { data: membership, error: membershipError } = await db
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

  const { db, user } = await requireUser();

  const loaded = await loadServiceAsLeader(db, user.id, serviceId);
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
  const { count: activeSeats, error: countError } = await db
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
  let qrUpload: { grant: QrUploadGrant; key: string } | null = null;
  const qrFile = formData.get("qr_file");
  if (qrFile instanceof File && qrFile.size > 0) {
    const checked = await checkQrFile(qrFile);
    if ("error" in checked) return { error: checked.error };

    const access = await authorizeQrUpload(db, user.id, {
      groupId: service.group_id,
      serviceId,
      existing: true,
    });
    if (!access.ok) return { error: storageErrorMessage(access.error) };

    const uploaded = await uploadQr(access.grant, qrFile, checked.type);
    if (!uploaded.ok) {
      return { error: "No se pudo subir el QR. Inténtalo de nuevo." };
    }
    qrUpload = { grant: access.grant, key: uploaded.key };
  }

  const changes: Record<string, string | number | boolean> = {
    name: values.name,
    price_per_seat_usd: values.priceUsd,
    max_seats: values.maxSeats,
    billing_day: values.billingDay,
  };
  if (isActive.value !== undefined) changes.is_active = isActive.value;
  if (qrUpload) changes.qr_image_path = qrUpload.key;

  const { data: updated, error: updateError } = await db
    .from("group_services")
    .update(changes)
    .eq("id", serviceId)
    .select("id");

  if (updateError || !updated?.length) {
    logError("updateServiceAction: update failed", updateError);
    if (qrUpload) await discardQr(db, qrUpload.grant, qrUpload.key);
    return { error: "No se pudo actualizar el servicio. Inténtalo de nuevo." };
  }

  // The replaced QR is deleted only once the row points at the new one.
  if (qrUpload && service.qr_image_path && service.qr_image_path !== qrUpload.key) {
    await discardQr(db, qrUpload.grant, service.qr_image_path);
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

  const { db, user } = await requireUser();

  const loaded = await loadServiceAsLeader(db, user.id, serviceId);
  if ("error" in loaded) return { error: loaded.error };

  const parsed = parseCredentialInput({
    accountEmail: text(formData, "account_email"),
    accountPassword: text(formData, "account_password"),
    inviteLink: text(formData, "invite_link"),
    extraInstructions: text(formData, "extra_instructions"),
  });
  if ("error" in parsed) return { error: parsed.error };
  const values = parsed.values;

  const { error } = await db.from("service_credentials").upsert(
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

// 6. El líder registra (o borra) el teléfono de contacto de un miembro dentro del grupo. Es solo
// un respaldo: el teléfono del perfil del miembro tiene prioridad. La función de BD verifica que
// quien llama sea líder del grupo y que el destino sea miembro; no se toca el perfil ajeno.
export async function setMemberContactPhoneAction(
  groupId: string,
  userId: string,
  phone: string,
): Promise<ActionState> {
  if (!isUuid(groupId)) return { error: "Grupo no válido." };
  if (typeof userId !== "string" || userId.length < 1 || userId.length > 128) {
    return { error: "Miembro no válido." };
  }
  if (typeof phone !== "string") return { error: "Teléfono no válido." };

  const parsed = parsePhoneInput(phone);
  if ("error" in parsed) return { error: parsed.error };

  const { db } = await requireUser();

  const { error } = await db.rpc("set_member_contact_phone", {
    p_group: groupId,
    p_user: userId,
    p_phone: parsed.phone,
  });
  if (error) {
    logError("setMemberContactPhoneAction: rpc failed", error);
    if (error.message === "NOT_GROUP_LEADER" || error.code === "42501") {
      return { error: "Solo el líder del grupo puede editar este teléfono." };
    }
    if (error.message === "MEMBER_NOT_FOUND") {
      return { error: "Este miembro ya no pertenece al grupo." };
    }
    if (error.message === "INVALID_PHONE") {
      return { error: "El teléfono no tiene un formato válido." };
    }
    return { error: "No se pudo guardar el teléfono. Inténtalo de nuevo." };
  }

  revalidatePath(`/dashboard/groups/${groupId}`);
  return { ok: true };
}
