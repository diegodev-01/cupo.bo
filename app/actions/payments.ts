"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { logError } from "@/lib/action-utils";
import type { ActionState } from "@/lib/groups";
import { ensureProfile, requireUser } from "@/lib/auth";
import type { createClient } from "@/lib/backend/server";
import { getLaPazDate } from "@/lib/fx/exchange-rate";
import {
  buildPaymentApprovedPayload,
  buildPaymentRejectedPayload,
  buildPaymentReminderPayload,
  type PaymentPushInfo,
} from "@/lib/push/payloads";
import { sendPushToUser } from "@/lib/push/send";
import {
  authorizeReceiptUpload,
  discardFailedReceipt,
  discardSupersededReceipt,
  storageErrorMessage,
  uploadReceipt,
} from "@/lib/storage/access";
import { checkImageFile, isUuid, parseRejectionReason } from "@/lib/validation";

type Db = Awaited<ReturnType<typeof createClient>>;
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
  revalidatePath("/dashboard/groups");
  if (groupId) revalidatePath(`/dashboard/groups/${groupId}`);
}

async function getServiceGroupId(
  db: Db,
  serviceId: string,
): Promise<{ error: string } | { groupId: string }> {
  const { data, error } = await db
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
  db: Db,
  groupId: string,
  userId: string,
): Promise<{ error: string } | { leader: boolean }> {
  const { data, error } = await db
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
  groupId: string;
  /** The subscriber, who owns the payment (the target of push notifications). */
  subscriberId: string;
  dueDate: string;
  push: PaymentPushInfo;
};

type RecordRow = {
  id: string;
  period_start: string;
  due_date: string;
  amount_bob: number | string;
  service_subscriptions: SubscriptionEmbed | SubscriptionEmbed[] | null;
};
type ServiceEmbed = { group_id: string; name: string };
type SubscriptionEmbed = {
  user_id: string;
  group_services: ServiceEmbed | ServiceEmbed[] | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

// Loads a payment record with its group. RLS limits it to the record's owner and to the leader
// of the service's group.
async function loadRecordContext(
  db: Db,
  recordId: string,
): Promise<{ error: string } | { ctx: RecordContext }> {
  const { data, error } = await db
    .from("payment_records")
    .select(
      "id, period_start, due_date, amount_bob, " +
        "service_subscriptions!inner(user_id, group_services!inner(group_id, name))",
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
      groupId: service.group_id,
      subscriberId: sub.user_id,
      dueDate: data.due_date,
      push: {
        recordId: data.id,
        groupId: service.group_id,
        serviceName: service.name,
        periodStart: data.period_start,
        amountBob: Number(data.amount_bob),
      },
    },
  };
}

// 1. Subscribe to a service. The database trigger creates the PENDING payment record.
export async function subscribeToServiceAction(
  serviceId: string,
): Promise<ActionState> {
  if (!isUuid(serviceId)) return { error: "Servicio no válido." };

  const { db, user } = await requireUser();

  const service = await getServiceGroupId(db, serviceId);
  if ("error" in service) return { error: service.error };

  // service_subscriptions.user_id references profiles: make sure the row exists.
  if (!(await ensureProfile(db))) {
    return {
      error: "No se pudo completar la suscripción. Inténtalo de nuevo.",
    };
  }

  const { error } = await db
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

  const { db } = await requireUser();

  const { data: sub, error: lookupError } = await db
    .from("service_subscriptions")
    .select("service_id")
    .eq("id", subscriptionId)
    .maybeSingle<{ service_id: string }>();
  if (lookupError) {
    logError("unsubscribeFromServiceAction: lookup failed", lookupError);
    return { error: "No se pudo cancelar la suscripción. Inténtalo de nuevo." };
  }
  const group = sub ? await getServiceGroupId(db, sub.service_id) : null;

  const { error } = await db.rpc("cancel_service_subscription", {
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

  const { db, user } = await requireUser();

  // Authorization comes from the payment record read through RLS: the caller must own it, it
  // must be PENDING or REJECTED and the caller must not lead the group.
  const access = await authorizeReceiptUpload(db, user.id, paymentRecordId);
  if (!access.ok) return { error: storageErrorMessage(access.error) };
  const { grant } = access;

  const file = formData.get("receipt_file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Selecciona la imagen de tu comprobante." };
  }
  const checked = await checkImageFile(file, "El comprobante");
  if ("error" in checked) return { error: checked.error };

  const uploaded = await uploadReceipt(grant, file, checked.type);
  if (!uploaded.ok) {
    return { error: "No se pudo subir el comprobante. Inténtalo de nuevo." };
  }

  const { data: updated, error: updateError } = await db
    .from("payment_records")
    .update({ status: "UNDER_REVIEW", receipt_path: uploaded.key })
    .eq("id", grant.recordId)
    .in("status", ["PENDING", "REJECTED"])
    .select("id");

  if (updateError || !updated?.length) {
    logError("submitPaymentReceiptAction: update failed", updateError);
    await discardFailedReceipt(db, grant, uploaded.key);
    return {
      error: friendlyDbError(
        updateError,
        "No se pudo registrar el comprobante. Inténtalo de nuevo.",
      ),
    };
  }

  // A rejected payment had a previous receipt that is now obsolete.
  await discardSupersededReceipt(db, grant, uploaded.key);

  revalidateGroup(grant.groupId);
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

  const { db, user } = await requireUser();

  const loaded = await loadRecordContext(db, paymentRecordId);
  if ("error" in loaded) return { error: loaded.error };
  const { ctx } = loaded;

  const role = await isLeaderOf(db, ctx.groupId, user.id);
  if ("error" in role) return { error: role.error };
  if (!role.leader) {
    return { error: "Solo el líder del grupo puede revisar pagos." };
  }

  const { data: updated, error } = await db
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

  // Tell the member. A leader who approves their own payment needs no notification.
  if (ctx.subscriberId !== user.id) {
    const payload =
      decision === "APPROVED"
        ? buildPaymentApprovedPayload(ctx.push)
        : buildPaymentRejectedPayload(ctx.push, rejectionReason);
    after(() => sendPushToUser(ctx.subscriberId, payload));
  }

  revalidateGroup(ctx.groupId);
  return { ok: true };
}

// 5. The leader sent a WhatsApp reminder. `needs_reminder` is recomputed daily by the cron.
export async function markReminderSentAction(
  paymentRecordId: string,
): Promise<ActionState> {
  if (!isUuid(paymentRecordId)) return { error: "Pago no válido." };

  const { db, user } = await requireUser();

  const loaded = await loadRecordContext(db, paymentRecordId);
  if ("error" in loaded) return { error: loaded.error };
  const { ctx } = loaded;

  const role = await isLeaderOf(db, ctx.groupId, user.id);
  if ("error" in role) return { error: role.error };
  if (!role.leader) {
    return { error: "Solo el líder del grupo puede enviar recordatorios." };
  }

  const { data: updated, error } = await db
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

  // Push a reminder to the member too (they may not have WhatsApp set up).
  if (ctx.subscriberId !== user.id) {
    const payload = buildPaymentReminderPayload(
      ctx.push,
      ctx.dueDate,
      getLaPazDate(),
    );
    after(() => sendPushToUser(ctx.subscriberId, payload));
  }

  revalidateGroup(ctx.groupId);
  return { ok: true };
}
