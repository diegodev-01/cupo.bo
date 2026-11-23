"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// 1. Crear un nuevo grupo (el trigger en BD te asigna automáticamente como LEADER)
export async function createGroupAction(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado");

  const name = (formData.get("name") as string)?.trim();
  if (!name) throw new Error("El nombre del grupo es obligatorio");

  const { data: group, error } = await supabase
    .from("groups")
    .insert({
      name,
      owner_id: user.id,
    })
    .select("id")
    .single();

  if (error) throw new Error(error.message);

  revalidatePath("/dashboard");
  redirect(`/dashboard/groups/${group.id}`);
}

// 2. Unirse a un grupo mediante su código de invitación
export async function joinGroupAction(inviteCode: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/login?next=/join/${inviteCode}`);

  // Obtenemos el ID del grupo usando la función RPC segura
  const { data: groupData, error: rpcError } = await supabase
    .rpc("get_group_by_invite", { p_invite_code: inviteCode })
    .single();

  if (rpcError || !groupData) {
    throw new Error("El enlace de invitación no es válido o ha expirado.");
  }

  // Insertamos al usuario como MEMBER (si ya estaba, ignoramos duplicado)
  const { error: joinError } = await supabase.from("group_members").upsert(
    {
      group_id: groupData.id,
      user_id: user.id,
      role: "MEMBER",
    },
    { onConflict: "group_id,user_id" },
  );

  if (joinError) throw new Error(joinError.message);

  revalidatePath("/dashboard");
  redirect(`/dashboard/groups/${groupData.id}`);
}

// 3. Crear servicio dentro del grupo + Subir imagen QR + Guardar credenciales
export async function createServiceAction(groupId: string, formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado");

  const name = formData.get("name") as string;
  const priceUsd = parseFloat(formData.get("price_per_seat_usd") as string);
  const maxSeats = parseInt(formData.get("max_seats") as string, 10);
  const billingDay = parseInt(formData.get("billing_day") as string, 10);
  const qrFile = formData.get("qr_file") as File | null;

  // Credenciales opcionales para la bóveda
  const accountEmail = (formData.get("account_email") as string) || null;
  const accountPassword = (formData.get("account_password") as string) || null;
  const inviteLink = (formData.get("invite_link") as string) || null;
  const extraInstructions =
    (formData.get("extra_instructions") as string) || null;

  let qrImageUrl: string | null = null;

  // Subir imagen QR a Supabase Storage dentro de la carpeta del líder
  if (qrFile && qrFile.size > 0) {
    const fileExt = qrFile.name.split(".").pop();
    const filePath = `${user.id}/${groupId}-${Date.now()}.${fileExt}`;

    const { error: uploadError } = await supabase.storage
      .from("service-qrs")
      .upload(filePath, qrFile, { upsert: true });

    if (uploadError)
      throw new Error(`Error subiendo QR: ${uploadError.message}`);

    const { data: publicUrlData } = supabase.storage
      .from("service-qrs")
      .getPublicUrl(filePath);

    qrImageUrl = publicUrlData.publicUrl;
  }

  // Insertar el servicio
  const { data: service, error: serviceError } = await supabase
    .from("group_services")
    .insert({
      group_id: groupId,
      name,
      price_per_seat_usd: priceUsd,
      max_seats: maxSeats,
      billing_day: billingDay,
      qr_image_url: qrImageUrl,
    })
    .select("id")
    .single();

  if (serviceError) throw new Error(serviceError.message);

  // Guardar las credenciales en la bóveda protegida
  if (accountEmail || accountPassword || inviteLink || extraInstructions) {
    await supabase.from("service_credentials").insert({
      service_id: service.id,
      account_email: accountEmail,
      account_password: accountPassword,
      invite_link: inviteLink,
      extra_instructions: extraInstructions,
    });
  }

  revalidatePath(`/dashboard/groups/${groupId}`);
}
