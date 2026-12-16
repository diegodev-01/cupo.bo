"use client";

import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { restoreGroupAction } from "@/app/actions/group-lifecycle";
import { ConfirmActionDialog } from "@/components/ConfirmActionDialog";
import { DeleteGroupDialog } from "@/components/DeleteGroupDialog";

/**
 * Top of an archived group's page, for its leaders: says what archived means and offers to
 * restore it (any leader) or delete it for good (owner only).
 */
export function ArchivedGroupBanner({
  groupId,
  groupName,
  isOwner,
}: {
  groupId: string;
  groupName: string;
  isOwner: boolean;
}) {
  return (
    <section
      aria-labelledby="archived-banner-title"
      className="flex flex-col gap-4 rounded-lg border border-amber-500/60 bg-amber-500/10 p-4 text-foreground"
    >
      <div className="flex items-start gap-3">
        <Archive
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-300"
        />
        <div className="min-w-0">
          <h2 id="archived-banner-title" className="font-semibold">
            Este grupo está archivado
          </h2>
          <p className="text-sm text-muted-foreground">
            Los miembros no lo ven en sus listas, no se crean cobros ni recordatorios
            y el enlace de invitación no funciona. El historial se conserva. Restáuralo
            para volver a usarlo.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <ConfirmActionDialog
          triggerLabel={
            <>
              <ArchiveRestore aria-hidden="true" />
              Restaurar grupo
            </>
          }
          triggerVariant="default"
          title={`¿Restaurar «${groupName}»?`}
          description="El grupo vuelve a aparecer en las listas de los miembros, se reanudan los cobros y el enlace de invitación vuelve a funcionar."
          confirmLabel="Restaurar grupo"
          toastKey="group.restored"
          onConfirm={() => restoreGroupAction(groupId)}
        />
        {isOwner && (
          <DeleteGroupDialog
            groupId={groupId}
            groupName={groupName}
            triggerLabel={
              <>
                <Trash2 aria-hidden="true" />
                Eliminar permanentemente
              </>
            }
            triggerClassName="text-red-600 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
          />
        )}
      </div>
    </section>
  );
}
