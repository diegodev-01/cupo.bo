"use client";

import type { ComponentProps } from "react";
import { deleteGroupPermanentlyAction } from "@/app/actions/group-lifecycle";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";

/**
 * Permanent deletion of a group, confirmed by typing its name. The Server Action redirects to
 * "Mis grupos" with the "group.deleted" toast. Only the owner may call it: the callers hide it
 * from other leaders, and the action checks it again.
 */
export function DeleteGroupDialog({
  groupId,
  groupName,
  ...dialogProps
}: {
  groupId: string;
  groupName: string;
} & Pick<
  ComponentProps<typeof TypedConfirmDialog>,
  | "triggerLabel"
  | "triggerVariant"
  | "triggerSize"
  | "triggerClassName"
  | "open"
  | "onOpenChange"
  | "returnFocusRef"
>) {
  return (
    <TypedConfirmDialog
      {...dialogProps}
      title="Eliminar grupo permanentemente"
      description={
        <>
          Vas a eliminar <strong className="break-words">{groupName}</strong> para
          siempre. Si solo quieres dejar de cobrar, archívalo: podrás restaurarlo
          cuando quieras.
        </>
      }
      consequences={
        <ul>
          <li>Todos los servicios del grupo y sus credenciales.</li>
          <li>Todos los miembros y sus suscripciones.</li>
          <li>Todo el historial de pagos.</li>
          <li>Los comprobantes y los códigos QR subidos.</li>
          <li>Los miembros pierden el acceso al grupo.</li>
        </ul>
      }
      confirmText={groupName}
      confirmLabel="Eliminar para siempre"
      toastKey="group.deleted"
      onConfirm={(typed) => deleteGroupPermanentlyAction(groupId, typed)}
    />
  );
}
