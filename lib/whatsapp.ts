import { formatBob, formatUsd } from "@/lib/fx/format";
import { toWaMeDigits } from "@/lib/phone";

export type WhatsAppReminderInput = {
  /** E.164 number such as "+59171234567". Without a valid one the link opens a contact picker. */
  phone?: string | null;
  memberName: string;
  serviceName: string;
  amountBob: number;
  amountUsd: number;
  /** Human label of the billing period, e.g. "diciembre 2026". */
  periodLabel: string;
  groupUrl: string;
};

/**
 * Builds a wa.me link with a prefilled Spanish payment reminder. Pure: it sends nothing,
 * the leader opens the link and presses send in WhatsApp.
 */
export function buildWhatsAppReminderUrl(input: WhatsAppReminderInput): string {
  const message =
    `Hola ${input.memberName}, te recuerdo que está pendiente tu pago de ` +
    `${input.serviceName} (${input.periodLabel}): ` +
    `${formatBob(input.amountBob)} (${formatUsd(input.amountUsd)}). ` +
    `Puedes ver los datos de pago y subir tu comprobante aquí: ${input.groupUrl}`;

  const digits = toWaMeDigits(input.phone) ?? "";

  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
