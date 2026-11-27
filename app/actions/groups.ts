"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isValidInviteCode, type ActionState } from "@/lib/groups";

const MAX_QR_BYTES = 5 * 1024 * 1024;
const QR_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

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
  return typeof v === "string" ? v.trim() : "";
}

// 1. Crear un nuevo grupo (el trigger en BD asigna al creador como LEADER)
export async function createGroupAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();

  const name = text(formData, "name");
  if (!name) return { error: "El nombre del grupo es obligatorio." };
  if (name.length > 80)
    return { error: "El nombre no puede superar 80 caracteres." };

  const { data: group, error } = await supabase
    .from("groups")
    .insert({ name, owner_id: user.id })
    .select("id")
    .single();

  if (error || !group)
    return { error: error?.message ?? "No se pudo crear el grupo." };

  revalidatePath("/dashboard");
  redirect(`/dashboard/groups/${group.id}`);
}

// 2. Unirse a un grupo mediante su código de invitación
export async function joinGroupAction(inviteCode: string) {
  const code = (inviteCode ?? "").trim();
  if (!isValidInviteCode(code)) redirect(`/join/${encodeURIComponent(code)}`);

  const { supabase, user } = await requireUser(`/join/${code}`);

  const { data, error: rpcError } = await supabase.rpc("get_group_by_invite", {
    p_invite_code: code,
  });
  const group = Array.isArray(data) ? data[0] : null;
  if (rpcError || !group) redirect(`/join/${encodeURIComponent(code)}`);

  // ignoreDuplicates: si ya es miembro (p.ej. LEADER) no se modifica su rol
  const { error: joinError } = await supabase.from("group_members").upsert(
    { group_id: group.id, user_id: user.id, role: "MEMBER" },
    { onConflict: "group_id,user_id", ignoreDuplicates: true },
  );
  if (joinError)
    redirect(`/join/${encodeURIComponent(code)}?error=join_failed`);

  revalidatePath("/dashboard");
  redirect(`/dashboard/groups/${group.id}`);
}

// 3. Crear servicio dentro del grupo + subir QR + guardar credenciales
export async function createServiceAction(
  groupId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();

  const { data: membership } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membership?.role !== "LEADER") {
    return { error: "Solo el líder del grupo puede crear servicios." };
  }

  const name = text(formData, "name");
  const priceUsd = Number(text(formData, "price_per_seat_usd"));
  const maxSeats = Number(text(formData, "max_seats"));
  const billingDay = Number(text(formData, "billing_day"));

  if (!name || name.length > 80)
    return { error: "Nombre del servicio inválido (1–80 caracteres)." };
  if (!Number.isFinite(priceUsd) || priceUsd <= 0 || priceUsd > 100000)
    return { error: "El precio en USD debe ser un número positivo." };
  if (!Number.isInteger(maxSeats) || maxSeats < 1 || maxSeats > 1000)
    return { error: "La cantidad de cupos debe ser un entero mayor a 0." };
  if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31)
    return { error: "El día de cobro debe estar entre 1 y 31." };

  const accountEmail = text(formData, "account_email") || null;
  const accountPassword = text(formData, "account_password") || null;
  const inviteLink = text(formData, "invite_link") || null;
  const extraInstructions = text(formData, "extra_instructions") || null;

  // QR opcional: un input file vacío llega como File de tamaño 0
  let qrPath: string | null = null;
  const qrFile = formData.get("qr_file");
  if (qrFile instanceof File && qrFile.size > 0) {
    const ext = QR_EXT[qrFile.type];
    if (!ext) return { error: "El QR debe ser una imagen PNG, JPG o WebP." };
    if (qrFile.size > MAX_QR_BYTES)
      return { error: "El QR no puede superar 5 MB." };

    qrPath = `${user.id}/${groupId}-${randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from("service-qrs")
      .upload(qrPath, qrFile, { contentType: qrFile.type });
    if (uploadError)
      return { error: `Error subiendo QR: ${uploadError.message}` };
  }

  const cleanup = async (serviceId?: string) => {
    if (serviceId)
      await supabase.from("group_services").delete().eq("id", serviceId);
    if (qrPath) await supabase.storage.from("service-qrs").remove([qrPath]);
  };

  const { data: service, error: serviceError } = await supabase
    .from("group_services")
    .insert({
      group_id: groupId,
      name,
      price_per_seat_usd: priceUsd,
      max_seats: maxSeats,
      billing_day: billingDay,
      qr_image_path: qrPath,
    })
    .select("id")
    .single();

  if (serviceError || !service) {
    await cleanup();
    return { error: serviceError?.message ?? "No se pudo crear el servicio." };
  }

  if (accountEmail || accountPassword || inviteLink || extraInstructions) {
    const { error: credError } = await supabase
      .from("service_credentials")
      .insert({
        service_id: service.id,
        account_email: accountEmail,
        account_password: accountPassword,
        invite_link: inviteLink,
        extra_instructions: extraInstructions,
      });
    if (credError) {
      await cleanup(service.id);
      return { error: `Error guardando credenciales: ${credError.message}` };
    }
  }

  revalidatePath(`/dashboard/groups/${groupId}`);
  return { ok: true };
}
