"use client";

import { useState } from "react";
import { BellRing } from "lucide-react";
import { MarkPaidButton } from "@/components/MarkPaidButton";
import { MemberPhoneDialog } from "@/components/MemberPhoneDialog";
import { PaymentStatusBadge } from "@/components/PaymentStatusBadge";
import {
  RemindWhatsAppButton,
  usePaymentReminder,
} from "@/components/RemindWhatsAppButton";
import { buttonVariants } from "@/components/ui/button";
import { formatDateTime, formatDay, formatPeriodLabel } from "@/lib/billing/format";
import type { RosterEntry } from "@/lib/billing/types";
import { formatBob } from "@/lib/fx/format";
import { formatPhoneDisplay } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { buildWhatsAppReminderUrl } from "@/lib/whatsapp";

/** Id of the review queue section in LeaderGroupDashboard. Keep in sync with that component. */
const QUEUE_SECTION_ID = "queue";

export function isUnpaidEntry(entry: RosterEntry) {
  const status = entry.record?.status;
  return status === "PENDING" || status === "REJECTED";
}

/** "3 miembros · 1 pendiente · 1 en revisión" for the collapsed service card. */
export function summarizeRoster(roster: RosterEntry[]): string {
  const members = roster.length;
  const unpaid = roster.filter(isUnpaidEntry).length;
  const review = roster.filter((e) => e.record?.status === "UNDER_REVIEW").length;
  const parts = [`${members} ${members === 1 ? "miembro" : "miembros"}`];
  if (unpaid > 0) parts.push(`${unpaid} ${unpaid === 1 ? "pendiente" : "pendientes"}`);
  if (review > 0) parts.push(`${review} en revisión`);
  return parts.join(" · ");
}

function RosterRow({
  entry,
  serviceName,
  groupId,
  groupName,
  paymentUrl,
  today,
  archived,
}: {
  entry: RosterEntry;
  serviceName: string;
  groupId: string;
  groupName: string;
  paymentUrl: string;
  today: string;
  archived: boolean;
}) {
  const record = entry.record;
  const [error, setError] = useState<string | null>(null);
  const [phoneDialogOpen, setPhoneDialogOpen] = useState(false);
  const reminder = usePaymentReminder({
    recordId: record?.id ?? "",
    lastRemindedAt: record?.lastRemindedAt ?? null,
    onError: setError,
  });

  const unpaid = isUnpaidEntry(entry);
  const name = entry.memberName;
  const whatsappUrl =
    record && unpaid
      ? buildWhatsAppReminderUrl({
          phone: entry.memberPhone,
          memberName: name,
          serviceName,
          amountBob: record.amountBob,
          amountUsd: record.amountUsd,
          periodLabel: formatPeriodLabel(record.periodStart),
          groupName,
          dueDate: record.dueDate,
          today,
          paymentUrl,
        })
      : null;
  const dueLabel = record?.overdue ? "Venció" : unpaid ? "Vence" : "Vencimiento";

  return (
    <li
      className="flex flex-col gap-2 rounded-md border p-3"
      aria-busy={reminder.pending}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="min-w-0 break-words text-sm font-medium">{name}</p>
        {record ? (
          <PaymentStatusBadge status={record.status} />
        ) : (
          <span className="text-xs text-muted-foreground">
            Sin cobro este periodo
          </span>
        )}
      </div>

      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className="tabular-nums text-foreground">
          {formatBob(entry.seatAmountBob)}
          {entry.amountApproximate && " aprox."}
        </span>
        {record && (
          <span className={cn(record.overdue && "font-medium text-red-600 dark:text-red-400")}>
            {dueLabel} {formatDay(record.dueDate)}
          </span>
        )}
      </p>

      {record && unpaid && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <BellRing className="size-3.5 shrink-0" aria-hidden="true" />
          {reminder.lastRemindedAt
            ? `Último recordatorio: ${formatDateTime(reminder.lastRemindedAt)}`
            : "Nunca recordado"}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {entry.memberPhone ? (
          <span>
            WhatsApp:{" "}
            <span className="tabular-nums">{formatPhoneDisplay(entry.memberPhone)}</span>
          </span>
        ) : (
          <span>Sin teléfono</span>
        )}
      </div>

      {!archived && (
        <div className="flex flex-wrap gap-2">
          {record && unpaid && (
            <>
              <RemindWhatsAppButton
                reminder={reminder}
                whatsappUrl={whatsappUrl}
                memberName={name}
                label="Recordar"
                ariaLabel={`Recordar a ${name} por WhatsApp`}
                onMissingPhone={() => setPhoneDialogOpen(true)}
              />
              {record.status === "PENDING" && (
                <MarkPaidButton
                  recordId={record.id}
                  memberName={name}
                  serviceName={serviceName}
                  amountBob={record.amountBob}
                  label="Marcar como pagado"
                  ariaLabel={`Marcar como pagado a ${name}`}
                  disabled={reminder.pending}
                />
              )}
            </>
          )}
          {record?.status === "UNDER_REVIEW" && (
            <a
              href={`#${QUEUE_SECTION_ID}`}
              aria-label={`Revisar comprobante de ${name}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Revisar comprobante
            </a>
          )}
          {entry.memberPhoneSource !== "profile" && (
            <MemberPhoneDialog
              groupId={groupId}
              memberId={entry.memberId}
              memberName={name}
              groupPhone={entry.memberGroupPhone}
              profilePhone={entry.memberProfilePhone}
              disabled={reminder.pending}
              open={phoneDialogOpen}
              onOpenChange={setPhoneDialogOpen}
            />
          )}
        </div>
      )}

      <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
        {error}
      </p>
    </li>
  );
}

/** Members subscribed to one service, with their payment status for the current period. */
export function ServiceRoster({
  roster,
  serviceId,
  serviceName,
  maxSeats,
  groupId,
  groupName,
  paymentUrl,
  today,
  archived,
}: {
  roster: RosterEntry[];
  serviceId: string;
  serviceName: string;
  maxSeats: number;
  groupId: string;
  groupName: string;
  paymentUrl: string;
  today: string;
  archived: boolean;
}) {
  const headingId = `roster-${serviceId}`;
  return (
    <section className="flex flex-col gap-2" aria-labelledby={headingId}>
      <h3 id={headingId} className="text-sm font-semibold">
        Miembros ({roster.length} de {maxSeats})
      </h3>
      {roster.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no hay miembros suscritos.</p>
      ) : (
        <ul className="flex flex-col gap-2" aria-labelledby={headingId}>
          {roster.map((entry) => (
            <RosterRow
              key={entry.subscriptionId}
              entry={entry}
              serviceName={serviceName}
              groupId={groupId}
              groupName={groupName}
              paymentUrl={paymentUrl}
              today={today}
              archived={archived}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
