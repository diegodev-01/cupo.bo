"use client";

import type { ComponentProps } from "react";
import {
  leaveGroupAction,
  leaveGroupAndRedirectAction,
} from "@/app/actions/group-lifecycle";
import { ConfirmActionDialog } from "@/components/ConfirmActionDialog";

/**
 * Confirmation to leave a group, for its members (leaders cannot leave: they archive or delete).
 *
 * Without `onLeft` the Server Action redirects to "Mis grupos" with the "group.left" toast (use
 * it on the group page, which no longer exists for the member afterwards). With `onLeft` it
 * stays on the page, shows the same toast and calls `onLeft` once the member is out, so a list
 * can drop the group.
 *
 * Controlled (`open`, `onOpenChange`) when the trigger is a menu item, uncontrolled with
 * `triggerLabel`.
 */
export function LeaveGroupDialog({
  groupId,
  groupName,
  underReviewCount = 0,
  onLeft,
  ...dialogProps
}: {
  groupId: string;
  groupName: string;
  /** Receipts of the member that are waiting for the leader's review. */
  underReviewCount?: number;
  onLeft?: () => void;
} & Pick<
  ComponentProps<typeof ConfirmActionDialog>,
  | "triggerLabel"
  | "triggerVariant"
  | "triggerSize"
  | "triggerClassName"
  | "open"
  | "onOpenChange"
  | "returnFocusRef"
>) {
  return (
    <ConfirmActionDialog
      {...dialogProps}
      title={`¿Salir de «${groupName}»?`}
      description={
        <>
          <span className="block">
            Se cancelarán tus suscripciones activas en este grupo y se eliminarán los
            cobros pendientes que no tengan comprobante. Los pagos que ya hiciste
            quedan en el historial del líder. El líder dejará de verte como miembro y
            solo podrás volver con un nuevo enlace de invitación.
          </span>
          {underReviewCount > 0 && (
            <span className="mt-2 block">
              {underReviewCount === 1
                ? "Tienes 1 comprobante en revisión: seguirá con el líder para que lo revise."
                : `Tienes ${underReviewCount} comprobantes en revisión: seguirán con el líder para que los revise.`}
            </span>
          )}
        </>
      }
      confirmLabel="Salir del grupo"
      destructive
      toastKey="group.left"
      onConfirm={
        onLeft
          ? async () => {
              const result = await leaveGroupAction(groupId);
              if (result?.ok) onLeft();
              return result;
            }
          : () => leaveGroupAndRedirectAction(groupId)
      }
    />
  );
}
