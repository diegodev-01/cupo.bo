"use client";

import { validatePaymentAction } from "@/app/actions/payments";
import { ConfirmActionDialog } from "@/components/ConfirmActionDialog";
import { formatBob } from "@/lib/fx/format";

/** Leader marks a PENDING record as paid in cash, after confirming in a dialog. */
export function MarkPaidButton({
  recordId,
  memberName,
  serviceName,
  amountBob,
  label = "Marcar pagado (efectivo)",
  ariaLabel,
  disabled,
}: {
  recordId: string;
  memberName: string;
  serviceName: string;
  amountBob: number;
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  return (
    <ConfirmActionDialog
      triggerLabel={label}
      triggerAriaLabel={ariaLabel}
      triggerVariant="default"
      disabled={disabled}
      title="Marcar como pagado en efectivo"
      description={`Confirmas que ${memberName} te pagó ${formatBob(amountBob)} por ${serviceName} sin comprobante. El miembro obtendrá acceso a las credenciales de este periodo.`}
      confirmLabel="Sí, marcar pagado"
      toastKey="payment.cash_paid"
      onConfirm={() => validatePaymentAction(recordId, "APPROVED")}
    />
  );
}
