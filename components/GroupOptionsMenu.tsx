"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, EllipsisVertical, LogOut, Trash2 } from "lucide-react";
import { archiveGroupAction } from "@/app/actions/group-lifecycle";
import { ConfirmActionDialog } from "@/components/ConfirmActionDialog";
import { DeleteGroupDialog } from "@/components/DeleteGroupDialog";
import { LeaveGroupDialog } from "@/components/LeaveGroupDialog";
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

/**
 * "Opciones del grupo" menu of a group the viewer belongs to as a member: it only offers to leave.
 * Leaders never get it (they archive or delete instead).
 *
 * On the group page it redirects to "Mis grupos" after leaving. In a list, pass `onLeft` to stay
 * on the page: it runs once the member is out and may return the element that should receive
 * the focus when the dialog closes, because the menu button goes away with its card.
 */
export function MemberGroupOptionsMenu({
  groupId,
  groupName,
  underReviewCount = 0,
  onLeft,
  label = "Opciones del grupo",
  buttonVariant = "outline",
  buttonClassName,
}: {
  groupId: string;
  groupName: string;
  underReviewCount?: number;
  onLeft?: () => HTMLElement | null;
  label?: string;
  buttonVariant?: "outline" | "ghost";
  buttonClassName?: string;
}) {
  const [leaveOpen, setLeaveOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Where the focus goes when the dialog closes: the menu button, unless the group is gone.
  const focusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    focusRef.current = triggerRef.current;
  }, []);

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant={buttonVariant}
            size="icon"
            aria-label={label}
            className={buttonClassName}
          >
            <EllipsisVertical aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (leaveOpen) event.preventDefault();
          }}
        >
          <DropdownMenuItem
            onSelect={() => setLeaveOpen(true)}
            className="text-red-600 focus:text-red-600 dark:text-red-400 dark:focus:text-red-400"
          >
            <LogOut aria-hidden="true" />
            Salir del grupo
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <LeaveGroupDialog
        groupId={groupId}
        groupName={groupName}
        underReviewCount={underReviewCount}
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        returnFocusRef={focusRef}
        onLeft={
          onLeft
            ? () => {
                const next = onLeft();
                if (next) focusRef.current = next;
              }
            : undefined
        }
      />
    </>
  );
}
