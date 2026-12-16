"use client";

import { Archive, ArchiveRestore, LogOut, Trash2 } from "lucide-react";
import { restoreGroupAction } from "@/app/actions/group-lifecycle";
import { ConfirmActionDialog } from "@/components/ConfirmActionDialog";
import { DeleteGroupDialog } from "@/components/DeleteGroupDialog";
import { LeaveGroupDialog } from "@/components/LeaveGroupDialog";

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

/**
 * Top of an archived group's page, for its members: says what archived means and offers to
 * leave. The catalog already disables subscribing, and the history stays available.
 */
export function MemberArchivedGroupBanner({
  groupId,
  groupName,
  underReviewCount,
}: {
  groupId: string;
  groupName: string;
  underReviewCount: number;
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
            El líder archivó este grupo
          </h2>
          <p className="text-sm text-muted-foreground">
            No se crean cobros nuevos y no puedes suscribirte a servicios. Tu historial
            de pagos se conserva. Si el líder lo restaura, volverá a funcionar con
            normalidad; mientras tanto puedes salir del grupo.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <LeaveGroupDialog
          groupId={groupId}
          groupName={groupName}
          underReviewCount={underReviewCount}
          triggerLabel={
            <>
              <LogOut aria-hidden="true" />
              Salir del grupo
            </>
          }
          triggerClassName="text-red-600 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
        />
      </div>
    </section>
  );
}
