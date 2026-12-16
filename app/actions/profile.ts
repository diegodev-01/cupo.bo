"use server";

import { revalidatePath } from "next/cache";
import { logError, text } from "@/lib/action-utils";
import { requireUser } from "@/lib/auth";
import type { ProfileActionState } from "@/lib/groups";
import { parsePhoneInput, validateFullName } from "@/lib/validation";

const SAVE_ERROR = "No se pudo guardar tu perfil. Inténtalo de nuevo.";

// 1. Update the caller's own profile (name and WhatsApp number). The user client runs under RLS
// ("profiles update own") and the column grants, so nobody else's row can be touched.
export async function updateProfileAction(
  _prev: ProfileActionState,
  formData: FormData,
): Promise<ProfileActionState> {
  const { db, user } = await requireUser("/dashboard/profile");

  const fullName = text(formData, "full_name").trim();
  const whatsappRaw = text(formData, "whatsapp_phone");
  const values = { fullName, whatsappPhone: whatsappRaw };

  const nameError = validateFullName(fullName);
  if (nameError) return { error: nameError, field: "full_name", values };

  const phone = parsePhoneInput(whatsappRaw);
  if ("error" in phone) {
    return { error: phone.error, field: "whatsapp_phone", values };
  }

  const { data: updated, error } = await db
    .from("profiles")
    .update({ full_name: fullName, whatsapp_phone: phone.phone })
    .eq("id", user.id)
    .select("id");

  if (error || !updated?.length) {
    logError("updateProfileAction: update failed", error);
    if (error?.code === "23514") {
      return {
        error: "El teléfono no tiene un formato válido.",
        field: "whatsapp_phone",
        values,
      };
    }
    return {
      error:
        error?.code === "42501"
          ? "No tienes permiso para realizar esta acción."
          : SAVE_ERROR,
      values,
    };
  }

  revalidatePath("/dashboard/profile");
  revalidatePath("/dashboard/groups/[groupId]", "page");
  return { ok: true };
}
