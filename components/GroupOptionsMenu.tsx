"use client";

import { useRef, useState } from "react";
import { Archive, EllipsisVertical, Trash2 } from "lucide-react";
import { archiveGroupAction } from "@/app/actions/group-lifecycle";
import { ConfirmActionDialog } from "@/components/ConfirmActionDialog";
import { DeleteGroupDialog } from "@/components/DeleteGroupDialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * "Opciones del grupo" menu of an active group, for its leaders. Archiving is open to every
 * leader; permanent deletion only to the owner.
 *
 * The dialogs are controlled from here and rendered outside the menu: a dialog inside a menu
 * item would unmount with the menu. The menu is non-modal so that it leaves no
 * `pointer-events: none` on the page when it hands over to the dialog, and its focus return is
 * skipped while a dialog is open. When a dialog closes, the focus goes back to the menu button.
 */
export function GroupOptionsMenu({
  groupId,
  groupName,
  isOwner,
}: {
  groupId: string;
  groupName: string;
  isOwner: boolean;
}) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant="outline"
            size="icon"
            aria-label="Opciones del grupo"
          >
            <EllipsisVertical aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (archiveOpen || deleteOpen) event.preventDefault();
          }}
        >
          <DropdownMenuItem onSelect={() => setArchiveOpen(true)}>
            <Archive aria-hidden="true" />
            Archivar grupo
          </DropdownMenuItem>
          {isOwner && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => setDeleteOpen(true)}
                className="text-red-600 focus:text-red-600 dark:text-red-400 dark:focus:text-red-400"
              >
                <Trash2 aria-hidden="true" />
                Eliminar permanentemente
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmActionDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        returnFocusRef={triggerRef}
        title={`¿Archivar «${groupName}»?`}
        description={
          <>
            Los miembros dejarán de ver el grupo en sus listas, no se crearán
            cobros ni recordatorios nuevos y el enlace de invitación dejará de
            funcionar. El historial de pagos se conserva y puedes restaurarlo
            cuando quieras.
          </>
        }
        confirmLabel="Archivar grupo"
        toastKey="group.archived"
        onConfirm={() => archiveGroupAction(groupId)}
      />

      {isOwner && (
        <DeleteGroupDialog
          groupId={groupId}
          groupName={groupName}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          returnFocusRef={triggerRef}
        />
      )}
    </>
  );
}
