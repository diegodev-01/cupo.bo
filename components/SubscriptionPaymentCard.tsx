"use client";

import { useState } from "react";
import { ChevronDown, FileText } from "lucide-react";
import { unsubscribeFromServiceAction } from "@/app/actions/payments";
import { ConfirmActionDialog } from "@/components/ConfirmActionDialog";
import { LeaveGroupDialog } from "@/components/LeaveGroupDialog";
import { useOpenPayment } from "@/components/PaymentDetailProvider";
import { PaymentStatusBadge } from "@/components/PaymentStatusBadge";
import {
  SubscriptionPaymentBody,
  needsPaymentAction,
} from "@/components/SubscriptionPaymentBody";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDay } from "@/lib/billing/format";
import type { MemberSubscription } from "@/lib/billing/queries";
import { formatBob } from "@/lib/fx/format";
import { cn } from "@/lib/utils";

const DANGER_TRIGGER =
  "text-red-600 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400";

/** Group data for "Salir del grupo". Omitted when the group is archived (its banner offers it). */
export type LeaveGroupContext = {
  groupId: string;
  groupName: string;
  underReviewCount: number;
};

/**
 * One ACTIVE subscription as an expandable card.
 *
 * The header is a single button (`aria-expanded` / `aria-controls`) with only text inside, so
 * its accessible name reads service, status, amount and due date. Every action lives in the
 * body, never in the header. The card starts open when the payment needs action (PENDING or
 * REJECTED), so paying is one step. The body is hidden, not unmounted, so a receipt the member
 * already picked survives a collapse.
 */
export function SubscriptionPaymentCard({
  sub,
  leaveGroup,
}: {
  sub: MemberSubscription;
  leaveGroup?: LeaveGroupContext;
}) {
  const record = sub.record;
  const [expanded, setExpanded] = useState(() => needsPaymentAction(record));
  const openPayment = useOpenPayment();
  const bodyId = `subscription-body-${sub.subscriptionId}`;

  return (
    <Card>
      <h3>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-start gap-3 rounded-xl p-4 text-left hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="break-words text-lg font-semibold leading-tight">
              {sub.serviceName}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {record ? (
                <>
                  <PaymentStatusBadge status={record.status} />
                  {record.overdue && <Badge variant="destructive">Vencido</Badge>}
                </>
              ) : (
                <span className="text-sm text-muted-foreground">
                  Sin cobro este periodo
                </span>
              )}
            </span>
            {record && (
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                <span className="text-base font-semibold tabular-nums">
                  {formatBob(record.amountBob)}
                </span>
                <span
                  className={cn(
                    record.overdue
                      ? "font-medium text-red-600 dark:text-red-400"
                      : "text-muted-foreground",
                  )}
                >
                  Vence {formatDay(record.dueDate)}
                </span>
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "mt-1 size-5 shrink-0 text-muted-foreground motion-safe:transition-transform",
              expanded && "rotate-180",
            )}
          />
        </button>
      </h3>

      <div id={bodyId} hidden={!expanded}>
        <div className="flex flex-col gap-5 border-t p-4">
          <SubscriptionPaymentBody sub={sub} />

          <div className="flex flex-wrap gap-2 border-t pt-4">
            {record && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openPayment(record.id)}
              >
                <FileText aria-hidden="true" />
                Ver detalle
                <span className="sr-only"> del pago de {sub.serviceName}</span>
              </Button>
            )}
            <ConfirmActionDialog
              triggerLabel="Salir del servicio"
              triggerAriaLabel={`Salir del servicio ${sub.serviceName}`}
              triggerClassName={DANGER_TRIGGER}
              title={`Salir de ${sub.serviceName}`}
              description="Si sales perderás el acceso a las credenciales de este servicio y se cancelará tu cobro pendiente sin comprobante. Tu historial de pagos se conserva. Podrás volver a unirte si hay cupos."
              confirmLabel="Sí, salir"
              destructive
              toastKey="subscription.cancelled"
              onConfirm={() => unsubscribeFromServiceAction(sub.subscriptionId)}
            />
            {leaveGroup && (
              <LeaveGroupDialog
                groupId={leaveGroup.groupId}
                groupName={leaveGroup.groupName}
                underReviewCount={leaveGroup.underReviewCount}
                triggerLabel="Salir del grupo"
                triggerClassName={DANGER_TRIGGER}
              />
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
