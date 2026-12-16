import { formatDay, formatPeriodLabel } from "@/lib/billing/format";
import { formatBob } from "@/lib/fx/format";
import { MEMBER_PAYMENT_SECTION_ID } from "@/lib/whatsapp";

/** JSON the service worker (public/sw.js) reads. Keep both in sync. */
export type PushPayload = {
  title: string;
  body: string;
  /** Path inside the app, never an absolute URL (the service worker only opens our origin). */
  url: string;
  /** Notifications with the same tag replace each other. */
  tag: string;
};

export type PaymentPushInfo = {
  recordId: string;
  groupId: string;
  serviceName: string;
  /** Billing period start (YYYY-MM-DD). */
  periodStart: string;
  amountBob: number;
};

// The push service limits the encrypted payload to about 4 KB. These caps keep it far below that.
function clip(value: string, max: number): string {
  const text = value.trim().replace(/\s+/g, " ");
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function paymentUrl(groupId: string): string {
  return `/dashboard/groups/${groupId}#${MEMBER_PAYMENT_SECTION_ID}`;
}

function summary(info: PaymentPushInfo): string {
  return `${clip(info.serviceName, 40)} (${formatPeriodLabel(info.periodStart)})`;
}

// Every payment notification of a record shares one tag, so a newer state replaces the older one.
function paymentTag(info: PaymentPushInfo): string {
  return `payment-${info.recordId}`;
}

export function buildPaymentApprovedPayload(info: PaymentPushInfo): PushPayload {
  return {
    title: "Pago aprobado",
    body: `${summary(info)}: ${formatBob(info.amountBob)}. ¡Gracias!`,
    url: paymentUrl(info.groupId),
    tag: paymentTag(info),
  };
}

export function buildPaymentRejectedPayload(
  info: PaymentPushInfo,
  reason?: string | null,
): PushPayload {
  const why = reason ? clip(reason, 140) : "";
  return {
    title: "Pago rechazado",
    body: why
      ? `${summary(info)}. Motivo: ${why}`
      : `${summary(info)}. Revisa el detalle y vuelve a subir tu comprobante.`,
    url: paymentUrl(info.groupId),
    tag: paymentTag(info),
  };
}

/** `dueDate` and `today` are YYYY-MM-DD (La Paz). Decides between "Vence" and "Venció". */
export function buildPaymentReminderPayload(
  info: PaymentPushInfo,
  dueDate: string,
  today: string,
): PushPayload {
  const due = formatDay(dueDate);
  const dueText = due ? ` ${dueDate < today ? "Venció" : "Vence"} el ${due}.` : "";
  return {
    title: "Recordatorio de pago",
    body: `${clip(info.serviceName, 40)}: ${formatBob(info.amountBob)}.${dueText}`,
    url: paymentUrl(info.groupId),
    tag: paymentTag(info),
  };
}
