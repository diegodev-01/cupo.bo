import { formatDay } from "@/lib/billing/format";
import { formatBob, formatUsd } from "@/lib/fx/format";
import { toWaMeDigits } from "@/lib/phone";

/**
 * Id of the "Mis suscripciones" section in MemberGroupDashboard, where a member sees the payment
 * details and uploads the receipt. Keep in sync with that component.
 */
export const MEMBER_PAYMENT_SECTION_ID = "subscriptions";

/** Direct link to the member's payment area inside a group. */
export function buildMemberPaymentUrl(origin: string, groupId: string): string {
  return `${origin}/dashboard/groups/${groupId}#${MEMBER_PAYMENT_SECTION_ID}`;
}

export type WhatsAppReminderInput = {
  /** E.164 number such as "+59171234567". */
  phone?: string | null;
  memberName: string;
  serviceName: string;
  groupName: string;
  amountBob: number;
  amountUsd: number;
  /** Human label of the billing period, e.g. "diciembre 2026". */
  periodLabel: string;
  /** Due date (YYYY-MM-DD). */
  dueDate: string;
  /** Today in La Paz (YYYY-MM-DD). Decides between "vence" and "venció". */
  today: string;
  /** Link to the member's payment area, see buildMemberPaymentUrl. */
  paymentUrl: string;
};

function clip(value: string, max: number): string {
  const text = value.trim().replace(/\s+/g, " ");
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function firstName(fullName: string): string {
  return clip(fullName.trim().split(/\s+/)[0] ?? "", 30);
}

/**
 * Builds the Spanish reminder text. Free-text fields are clipped so the whole message stays
 * around 500 characters even with long names.
 */
export function buildWhatsAppReminderMessage(input: WhatsAppReminderInput): string {
  const name = firstName(input.memberName);
  const due = formatDay(input.dueDate);
  const dueText = due
    ? ` ${input.dueDate < input.today ? "Venció" : "Vence"} el ${due}.`
    : "";

  return (
    `Hola${name ? ` ${name}` : ""}, te recuerdo que está pendiente tu pago de ` +
    `${clip(input.serviceName, 40)} del grupo "${clip(input.groupName, 40)}" ` +
    `(${input.periodLabel}): ${formatBob(input.amountBob)} (${formatUsd(input.amountUsd)}).` +
    `${dueText}\n\n` +
    `Mira los datos de pago y sube tu comprobante aquí: ${input.paymentUrl}\n\n` +
    `¡Gracias!`
  );
}

/**
 * Builds a wa.me link with a prefilled reminder, or null when there is no valid phone number.
 * Pure: it sends nothing, the leader opens the link and presses send in WhatsApp.
 */
export function buildWhatsAppReminderUrl(input: WhatsAppReminderInput): string | null {
  const digits = toWaMeDigits(input.phone);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(buildWhatsAppReminderMessage(input))}`;
}
