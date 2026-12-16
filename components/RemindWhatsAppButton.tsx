"use client";

import { useOptimistic, useRef, useTransition } from "react";
import toast from "react-hot-toast";
import { MessageCircle } from "lucide-react";
import { markReminderSentAction } from "@/app/actions/payments";
import { Button } from "@/components/ui/button";
import { notifyResult } from "@/lib/notify";

const NO_PHONE_TOAST_ID = "reminder.no_phone";

export type PaymentReminder = {
  /** Shows "now" while the reminder is recorded, then the saved value. */
  lastRemindedAt: string | null;
  pending: boolean;
  /** Click handler of the WhatsApp link: records the reminder. */
  remind: (event: React.MouseEvent<HTMLAnchorElement>) => void;
};

/**
 * Reminder state of one payment record. Used by the row that shows "last reminded" and by the
 * RemindWhatsAppButton in that same row, so both see the optimistic value.
 */
export function usePaymentReminder({
  recordId,
  lastRemindedAt: saved,
  onError,
}: {
  recordId: string;
  lastRemindedAt: string | null;
  onError: (message: string | null) => void;
}): PaymentReminder {
  const [pending, startTransition] = useTransition();
  // React drops the optimistic value when the transition ends: on success the refreshed server
  // data already carries the saved time, on error it falls back to the old one.
  const [lastRemindedAt, setOptimisticRemindedAt] = useOptimistic(saved);
  // Synchronous guard: `pending` only turns true after the next render, so a fast double click
  // could still start two reminders.
  const reminding = useRef(false);

  // The link itself opens WhatsApp (no preventDefault), so the browser treats it as a user
  // navigation and does not block the new tab. This only records the reminder.
  const remind = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (pending || reminding.current) {
      event.preventDefault();
      return;
    }
    reminding.current = true;
    onError(null);
    startTransition(async () => {
      setOptimisticRemindedAt(new Date().toISOString());
      try {
        const result = await markReminderSentAction(recordId);
        notifyResult(result, "reminder.marked");
        if (result?.error) onError(result.error);
      } finally {
        reminding.current = false;
      }
    });
  };

  return { lastRemindedAt, pending, remind };
}

/**
 * "Recordar por WhatsApp". With a link it opens WhatsApp and records the reminder; without one
 * (`whatsappUrl` null, the member has no phone) it explains why and calls `onMissingPhone`,
 * which should open the phone dialog.
 */
export function RemindWhatsAppButton({
  reminder,
  whatsappUrl,
  memberName,
  label = "Recordar por WhatsApp",
  ariaLabel = `Recordar por WhatsApp a ${memberName}`,
  disabled,
  onMissingPhone,
}: {
  reminder: PaymentReminder;
  whatsappUrl: string | null;
  memberName: string;
  label?: string;
  ariaLabel?: string;
  /** Extra reason to block the button, on top of the reminder being recorded. */
  disabled?: boolean;
  onMissingPhone: () => void;
}) {
  const blocked = reminder.pending || !!disabled;

  if (!whatsappUrl) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          toast.error(
            `${memberName} no tiene WhatsApp registrado. Agrega un número para enviarle recordatorios.`,
            { id: NO_PHONE_TOAST_ID },
          );
          onMissingPhone();
        }}
        disabled={blocked}
        aria-label={ariaLabel}
      >
        <MessageCircle aria-hidden="true" />
        {label}
      </Button>
    );
  }

  return (
    <Button
      asChild
      variant="outline"
      size="sm"
      className={blocked ? "pointer-events-none opacity-50" : undefined}
    >
      <a
        href={whatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={reminder.remind}
        aria-disabled={blocked || undefined}
        aria-label={ariaLabel}
      >
        <MessageCircle aria-hidden="true" />
        {label}
      </a>
    </Button>
  );
}
