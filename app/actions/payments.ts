"use server";

import { revalidatePath } from "next/cache";
import { logError } from "@/lib/action-utils";
import type { ActionState } from "@/lib/groups";
import { ensureProfile, requireUser } from "@/lib/auth";
import type { createClient } from "@/lib/backend/server";
import {
  putObject,
  receiptFolder,
  receiptObjectKey,
  removeObjects,
} from "@/lib/storage";
import { checkImageFile, isUuid, parseRejectionReason } from "@/lib/validation";

type Supabase = Awaited<ReturnType<typeof createClient>>;
type DbError = { code?: string; message?: string } | null | undefined;

// Database exceptions the user can act on. Everything else gets a generic message.
function friendlyDbError(error: DbError, fallback: string): string {
  if (error?.message === "SEATS_FULL") {
    return "No quedan cupos disponibles en este servicio.";
  }
  if (error?.message === "INVALID_TRANSITION") {
    return "Esta acción no es válida para el estado actual del pago.";
  }
  if (error?.message === "SUBSCRIPTION_NOT_FOUND") {
    return "No se encontró la suscripción.";
  }
  if (error?.code === "23505") {
    return "Ya estás suscrito a este servicio.";
  }
  if (error?.code === "42501") {
    return "No tienes permiso para realizar esta acción.";
  }
  return fallback;
}

function revalidateGroup(groupId: string | null) {
  revalidatePath("/dashboard");
  if (groupId) revalidatePath(`/dashboard/groups/${groupId}`);
}

async function getServiceGroupId(
  supabase: Supabase,
  serviceId: string,
): Promise<{ error: string } | { groupId: string }> {
  const { data, error } = await supabase
    .from("group_services")
    .select("group_id")
    .eq("id", serviceId)
    .maybeSingle<{ group_id: string }>();
  if (error) {
    logError("payments: service lookup failed", error);
    return { error: "No se pudo cargar el servicio. Inténtalo de nuevo." };
  }
  // RLS hides services of groups the user does not belong to.
  if (!data) return { error: "Servicio no encontrado." };
  return { groupId: data.group_id };
}

async function isLeaderOf(
  supabase: Supabase,
  groupId: string,
  userId: string,
): Promise<{ error: string } | { leader: boolean }> {
  const { data, error } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle<{ role: string }>();
  if (error) {
    logError("payments: membership lookup failed", error);
    return { error: "No se pudo verificar tu rol. Inténtalo de nuevo." };
  }
  return { leader: data?.role === "LEADER" };
}

type RecordContext = {
  id: string;
  status: string;
  receiptPath: string | null;
  ownerId: string;
  subscriptionStatus: string;
  serviceId: string;
  groupId: string;
};

type RecordRow = {
  id: string;
  status: string;
  receipt_path: string | null;
  service_subscriptions: SubscriptionEmbed | SubscriptionEmbed[] | null;
};
type SubscriptionEmbed = {
  user_id: string;
  status: string;
  service_id: string;
  group_services: { group_id: string } | { group_id: string }[] | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

// Loads a payment record with its subscription and service. RLS limits it to the record's
// owner and to the leader of the service's group.
async function loadRecordContext(
  supabase: Supabase,
  recordId: string,
): Promise<{ error: string } | { ctx: RecordContext }> {
  const { data, error } = await supabase
    .from("payment_records")
    .select(
      "id, status, receipt_path, service_subscriptions!inner(user_id, status, service_id, group_services!inner(group_id))",
    )
    .eq("id", recordId)
    .maybeSingle<RecordRow>();
  if (error) {
    logError("payments: record lookup failed", error);
    return { error: "No se pudo cargar el pago. Inténtalo de nuevo." };
  }
  const sub = one(data?.service_subscriptions);
  const service = one(sub?.group_services);
  if (!data || !sub || !service) return { error: "Pago no encontrado." };

  return {
    ctx: {
      id: data.id,
      status: data.status,
      receiptPath: data.receipt_path,
      ownerId: sub.user_id,
      subscriptionStatus: sub.status,
      serviceId: sub.service_id,
      groupId: service.group_id,
    },
  };
}

// Members cannot delete receipts (a receipt is evidence of payment), so obsolete uploads are
// removed here with the app's own storage credentials, which are not subject to RLS. Hence the
// key is checked against the caller's own folder first:
// payment-receipts/{group_id}/{service_id}/{user_id}/{file}, with the ids taken from the
// verified record.
function isOwnReceiptPath(
  path: string,
  ctx: RecordContext,
  userId: string,
): boolean {
  if (ctx.ownerId !== userId) return false;
  const prefix = receiptFolder({
    groupId: ctx.groupId,
    serviceId: ctx.serviceId,
    userId,
  });
  if (!path.startsWith(prefix)) return false;
  const file = path.slice(prefix.length);
  return file.length > 0 && !file.includes("/") && !file.includes("..");
}

async function removeOwnReceipt(
  path: string,
  ctx: RecordContext,
  userId: string,
  scope: string,
) {
  if (!isOwnReceiptPath(path, ctx, userId)) {
    console.error(scope, { message: "receipt path outside the owner folder" });
    return;
  }
  try {
    const { removed, error } = await removeObjects([path]);
    if (error || !removed) logError(scope, error);
  } catch (err) {
    // Missing server configuration: the orphan stays in the bucket, the action still ends.
    console.error(scope, {
      message: err instanceof Error ? err.message : "unknown error",
    });
  }
}

// 1. Subscribe to a service. The database trigger creates the PENDING payment record.
export async function subscribeToServiceAction(
  serviceId: string,
): Promise<ActionState> {
  if (!isUuid(serviceId)) return { error: "Servicio no válido." };

  const { supabase, user } = await requireUser();

  const service = await getServiceGroupId(supabase, serviceId);
  if ("error" in service) return { error: service.error };

  // service_subscriptions.user_id references profiles: make sure the row exists.
  if (!(await ensureProfile(supabase))) {
    return {
      error: "No se pudo completar la suscripción. Inténtalo de nuevo.",
    };
  }

  const { error } = await supabase
    .from("service_subscriptions")
    .insert({ service_id: serviceId, user_id: user.id });
  if (error) {
    logError("subscribeToServiceAction: insert failed", error);
    return {
      error: friendlyDbError(
        error,
        "No se pudo completar la suscripción. Inténtalo de nuevo.",
      ),
    };
  }

  revalidateGroup(service.groupId);
  return { ok: true };
}

// 2. Cancel one's own subscription (keeps the payment history).
export async function unsubscribeFromServiceAction(
  subscriptionId: string,
): Promise<ActionState> {
  if (!isUuid(subscriptionId)) return { error: "Suscripción no válida." };

  const { supabase } = await requireUser();

  const { data: sub, error: lookupError } = await supabase
    .from("service_subscriptions")
    .select("service_id")
    .eq("id", subscriptionId)
    .maybeSingle<{ service_id: string }>();
  if (lookupError) {
    logError("unsubscribeFromServiceAction: lookup failed", lookupError);
    return { error: "No se pudo cancelar la suscripción. Inténtalo de nuevo." };
  }
  const group = sub ? await getServiceGroupId(supabase, sub.service_id) : null;

  const { error } = await supabase.rpc("cancel_service_subscription", {
    p_subscription_id: subscriptionId,
  });
  if (error) {
    logError("unsubscribeFromServiceAction: rpc failed", error);
    return {
      error: friendlyDbError(
        error,
        "No se pudo cancelar la suscripción. Inténtalo de nuevo.",
      ),
    };
  }

  revalidateGroup(group && "groupId" in group ? group.groupId : null);
  return { ok: true };
}

// 3. Upload a receipt (form field `receipt_file`) and move the payment to UNDER_REVIEW.
export async function submitPaymentReceiptAction(
  paymentRecordId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!isUuid(paymentRecordId)) return { error: "Pago no válido." };

  const { supabase, user } = await requireUser();

  const loaded = await loadRecordContext(supabase, paymentRecordId);
  if ("error" in loaded) return { error: loaded.error };
  const { ctx } = loaded;

  if (ctx.ownerId !== user.id) {
    return { error: "Solo puedes subir comprobantes de tus propios pagos." };
  }
  if (ctx.subscriptionStatus !== "ACTIVE") {
    return { error: "Tu suscripción a este servicio está cancelada." };
  }
  if (ctx.status !== "PENDING" && ctx.status !== "REJECTED") {
    return { error: "Este pago ya está en revisión o fue aprobado." };
  }

  // The leader of a group cannot go through the receipt flow (the database treats them as
  // the reviewer), so stop before uploading anything.
  const role = await isLeaderOf(supabase, ctx.groupId, user.id);
  if ("error" in role) return { error: role.error };
  if (role.leader) {
    return {
      error:
        "Como líder del grupo no necesitas subir comprobante: aprueba tu propio pago desde el panel.",
    };
  }

  const file = formData.get("receipt_file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Selecciona la imagen de tu comprobante." };
  }
  const checked = await checkImageFile(file, "El comprobante");
  if ("error" in checked) return { error: checked.error };

  const receiptPath = receiptObjectKey(
    {
      groupId: ctx.groupId,
      serviceId: ctx.serviceId,
      userId: user.id,
      recordId: ctx.id,
    },
    crypto.randomUUID(),
    checked.type.ext,
  );
  const { error: uploadError } = await putObject(
    receiptPath,
    file,
    checked.type.mime,
  );
  if (uploadError) {
    logError("submitPaymentReceiptAction: upload failed", uploadError);
    return { error: "No se pudo subir el comprobante. Inténtalo de nuevo." };
  }

  const { data: updated, error: updateError } = await supabase
    .from("payment_records")
    .update({ status: "UNDER_REVIEW", receipt_path: receiptPath })
    .eq("id", ctx.id)
    .in("status", ["PENDING", "REJECTED"])
    .select("id");

  if (updateError || !updated?.length) {
    logError("submitPaymentReceiptAction: update failed", updateError);
    await removeOwnReceipt(
      receiptPath,
      ctx,
      user.id,
      "submitPaymentReceiptAction: upload cleanup failed",
    );
    return {
      error: friendlyDbError(
        updateError,
        "No se pudo registrar el comprobante. Inténtalo de nuevo.",
      ),
    };
  }

  // A rejected payment had a previous receipt that is now obsolete.
  if (ctx.receiptPath && ctx.receiptPath !== receiptPath) {
    await removeOwnReceipt(
      ctx.receiptPath,
      ctx,
      user.id,
      "submitPaymentReceiptAction: previous receipt cleanup failed",
    );
  }

  revalidateGroup(ctx.groupId);
  return { ok: true };
}

// 4. Leader decision on a receipt. The database trigger enforces the allowed transitions.
export async function validatePaymentAction(
  paymentRecordId: string,
  decision: "APPROVED" | "REJECTED",
  reason?: string,
): Promise<ActionState> {
  if (!isUuid(paymentRecordId)) return { error: "Pago no válido." };
  if (decision !== "APPROVED" && decision !== "REJECTED") {
    return { error: "Decisión no válida." };
  }

  let rejectionReason: string | null = null;
  if (decision === "REJECTED") {
    const parsed = parseRejectionReason(reason);
    if ("error" in parsed) return { error: parsed.error };
    rejectionReason = parsed.reason;
  }

  const { supabase, user } = await requireUser();

  const loaded = await loadRecordContext(supabase, paymentRecordId);
  if ("error" in loaded) return { error: loaded.error };
  const { ctx } = loaded;

  const role = await isLeaderOf(supabase, ctx.groupId, user.id);
  if ("error" in role) return { error: role.error };
  if (!role.leader) {
    return { error: "Solo el líder del grupo puede revisar pagos." };
  }

  const { data: updated, error } = await supabase
    .from("payment_records")
    .update({
      status: decision,
      reviewed_by: user.id,
      rejection_reason: rejectionReason,
    })
    .eq("id", ctx.id)
    .select("id");
  if (error || !updated?.length) {
    logError("validatePaymentAction: update failed", error);
    return {
      error: friendlyDbError(
        error,
        "No se pudo registrar la decisión. Inténtalo de nuevo.",
      ),
    };
  }

  revalidateGroup(ctx.groupId);
  return { ok: true };
}

// 5. The leader sent a WhatsApp reminder. `needs_reminder` is recomputed daily by the cron.
export async function markReminderSentAction(
  paymentRecordId: string,
): Promise<ActionState> {
  if (!isUuid(paymentRecordId)) return { error: "Pago no válido." };

  const { supabase, user } = await requireUser();

  const loaded = await loadRecordContext(supabase, paymentRecordId);
  if ("error" in loaded) return { error: loaded.error };
  const { ctx } = loaded;

  const role = await isLeaderOf(supabase, ctx.groupId, user.id);
  if ("error" in role) return { error: role.error };
  if (!role.leader) {
    return { error: "Solo el líder del grupo puede enviar recordatorios." };
  }

  const { data: updated, error } = await supabase
    .from("payment_records")
    .update({ last_reminded_at: new Date().toISOString() })
    .eq("id", ctx.id)
    .select("id");
  if (error || !updated?.length) {
    logError("markReminderSentAction: update failed", error);
    return {
      error: friendlyDbError(
        error,
        "No se pudo registrar el recordatorio. Inténtalo de nuevo.",
      ),
    };
  }

  revalidateGroup(ctx.groupId);
  return { ok: true };
}
