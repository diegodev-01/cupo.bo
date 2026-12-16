import "server-only";
import { requireUser } from "@/lib/auth";
import { logError } from "@/lib/action-utils";
import type { ServerClient } from "@/lib/backend/server";
import { getLaPazDate } from "@/lib/fx/exchange-rate";
import type { PaymentDetail, PaymentStatus } from "@/lib/billing/types";
import { signQrUrls, signReceiptUrls } from "@/lib/storage/access";
import { isUuid } from "@/lib/validation";

type Embed<T> = T | T[] | null | undefined;
function one<T>(value: Embed<T>): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

/** A database read failed (as opposed to "no such payment"). */
export class PaymentDetailError extends Error {}

// No credentials columns on purpose: the detail dialog never shows them.
const DETAIL_COLUMNS =
  "id, period_start, due_date, amount_usd, exchange_rate_applied, amount_bob, status, receipt_path, submitted_at, reviewed_at, rejection_reason, " +
  "service_subscriptions!inner(user_id, status, profiles(full_name), " +
  "group_services!inner(name, qr_image_path, group_id, groups!inner(id, name, archived_at)))";

type DetailRow = {
  id: string;
  period_start: string;
  due_date: string;
  amount_usd: number | string;
  exchange_rate_applied: number | string;
  amount_bob: number | string;
  status: PaymentStatus;
  receipt_path: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  service_subscriptions: Embed<{
    user_id: string;
    status: "ACTIVE" | "CANCELLED";
    profiles: Embed<{ full_name: string | null }>;
    group_services: Embed<{
      name: string;
      qr_image_path: string | null;
      group_id: string;
      groups: Embed<{ id: string; name: string; archived_at: string | null }>;
    }>;
  }>;
};

/**
 * Detail of one payment record for the signed-in user, or `null` when the id is malformed, the
 * record does not exist or the caller may not see it.
 *
 * Everything is read through the caller's RLS client (no admin client). RLS decides whether the
 * row is visible; on top of that the caller must be the payer or the leader of the group, as
 * on the history page (RLS alone also lets other members read each other's records).
 *
 * - Leader: sees any record of the group, with the member's name and receipt, and no QR.
 * - Member: sees only their own records.
 * - Anyone else: `null`.
 *
 * `canPay` is true only for the payer (not the leader, who approves their own payment from the
 * group panel, see authorizeReceiptUpload) with an ACTIVE subscription, a PENDING or REJECTED
 * record and a group that is not archived. The QR is signed only in that case. Throws
 * PaymentDetailError when a read fails.
 */
export async function getPaymentDetail(
  recordId: string,
  ctx?: { db: ServerClient; user: { id: string } },
): Promise<PaymentDetail | null> {
  if (!isUuid(recordId)) return null;

  const { db, user } = ctx ?? (await requireUser());

  const { data, error } = await db
    .from("payment_records")
    .select(DETAIL_COLUMNS)
    .eq("id", recordId)
    .maybeSingle<DetailRow>();
  if (error) {
    logError("getPaymentDetail: record lookup failed", error);
    throw new PaymentDetailError("payment detail");
  }

  const sub = one(data?.service_subscriptions);
  const service = one(sub?.group_services);
  const group = one(service?.groups);
  if (!data || !sub || !service || !group) return null;

  const isMine = sub.user_id === user.id;

  const { data: membership, error: membershipError } = await db
    .from("group_members")
    .select("role")
    .eq("group_id", group.id)
    .eq("user_id", user.id)
    .maybeSingle<{ role: string }>();
  if (membershipError) {
    logError("getPaymentDetail: membership lookup failed", membershipError);
    throw new PaymentDetailError("payment detail membership");
  }
  const isLeader = membership?.role === "LEADER";

  if (!isMine && !isLeader) return null;

  const groupArchived = group.archived_at !== null;
  const unpaid = data.status === "PENDING" || data.status === "REJECTED";
  const canPay =
    isMine && !isLeader && unpaid && sub.status === "ACTIVE" && !groupArchived;

  const [receiptUrls, qrUrls] = await Promise.all([
    signReceiptUrls(db, [data.receipt_path]),
    canPay ? signQrUrls(db, [service.qr_image_path]) : Promise.resolve(null),
  ]);

  const qrPath = service.qr_image_path;
  return {
    id: data.id,
    groupId: group.id,
    groupName: group.name,
    groupArchived,
    serviceName: service.name,
    periodStart: data.period_start,
    dueDate: data.due_date,
    overdue: unpaid && data.due_date < getLaPazDate(),
    amountBob: Number(data.amount_bob),
    amountUsd: Number(data.amount_usd),
    rate: Number(data.exchange_rate_applied),
    status: data.status,
    submittedAt: data.submitted_at,
    reviewedAt: data.reviewed_at,
    rejectionReason: data.rejection_reason,
    memberName: one(sub.profiles)?.full_name?.trim() || "Miembro sin nombre",
    isMine,
    isLeader,
    canPay,
    receiptUrl: data.receipt_path
      ? (receiptUrls.get(data.receipt_path) ?? null)
      : null,
    qr: qrPath && qrUrls ? (qrUrls.get(qrPath) ?? null) : null,
  };
}
