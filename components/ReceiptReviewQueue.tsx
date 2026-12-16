"use client";

import { useState, useTransition } from "react";
import { BellRing } from "lucide-react";
import { validatePaymentAction } from "@/app/actions/payments";
import { MarkPaidButton } from "@/components/MarkPaidButton";
import { MemberPhoneDialog } from "@/components/MemberPhoneDialog";
import { PaymentStatusBadge } from "@/components/PaymentStatusBadge";
import {
  RemindWhatsAppButton,
  usePaymentReminder,
} from "@/components/RemindWhatsAppButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime, formatDay, formatPeriodLabel } from "@/lib/billing/format";
import type { QueueItem } from "@/lib/billing/types";
import { formatBob, formatUsd } from "@/lib/fx/format";
import { notifyResult } from "@/lib/notify";
import { formatPhoneDisplay } from "@/lib/phone";
import { REJECTION_REASON_MAX } from "@/lib/validation";
import { buildWhatsAppReminderUrl } from "@/lib/whatsapp";

function ReceiptThumb({ url, label }: { url: string | null; label: string }) {
  if (!url) {
    return (
      <div className="flex size-16 shrink-0 items-center justify-center rounded-md border border-dashed p-1 text-center text-[10px] text-muted-foreground">
        Sin comprobante
      </div>
    );
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={`Ver comprobante de ${label}`}
          className="size-16 shrink-0 overflow-hidden rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={`Comprobante de ${label}`}
            width={64}
            height={64}
            loading="lazy"
            className="size-full object-cover"
          />
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Comprobante</DialogTitle>
          <DialogDescription>{label}</DialogDescription>
        </DialogHeader>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={`Comprobante de ${label}`}
          className="max-h-[70vh] w-full rounded-md border object-contain"
        />
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({
  item,
  disabled,
  onError,
}: {
  item: QueueItem;
  disabled: boolean;
  onError: (message: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const trimmed = reason.trim();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (trimmed.length < 1) {
      setError("Indica el motivo del rechazo.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await validatePaymentAction(item.id, "REJECTED", trimmed);
      notifyResult(result, "payment.rejected");
      if (result?.error) {
        setError(result.error);
      } else {
        onError(null);
        setOpen(false);
        setReason("");
      }
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}>
          Rechazar
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Rechazar comprobante</DialogTitle>
            <DialogDescription>
              {item.memberName} · {item.serviceName}. El miembro verá el motivo y
              podrá subir otro comprobante.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor={`reason-${item.id}`}>Motivo del rechazo</Label>
            <Textarea
              id={`reason-${item.id}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={REJECTION_REASON_MAX}
              required
              rows={4}
              aria-describedby={`reason-count-${item.id}`}
            />
            <p
              id={`reason-count-${item.id}`}
              className="text-right text-xs text-muted-foreground"
            >
              {reason.length}/{REJECTION_REASON_MAX}
            </p>
          </div>
          <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="destructive" disabled={pending}>
              {pending ? "Rechazando..." : "Rechazar pago"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const PHONE_SOURCE_LABEL = {
  profile: "del perfil",
  group: "registrado por el líder",
} as const;

function QueueRow({
  item,
  groupId,
  groupName,
  paymentUrl,
  today,
}: {
  item: QueueItem;
  groupId: string;
  groupName: string;
  paymentUrl: string;
  today: string;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [phoneDialogOpen, setPhoneDialogOpen] = useState(false);
  const reminder = usePaymentReminder({
    recordId: item.id,
    lastRemindedAt: item.lastRemindedAt,
    onError: setError,
  });
  const { lastRemindedAt } = reminder;
  const busy = pending || reminder.pending;

  const isReview = item.status === "UNDER_REVIEW";
  const isUnpaid = item.status === "PENDING" || item.status === "REJECTED";
  const label = `${item.memberName}, ${item.serviceName}`;

  const approve = () => {
    setError(null);
    startTransition(async () => {
      const result = await validatePaymentAction(item.id, "APPROVED");
      notifyResult(result, "payment.approved");
      if (result?.error) setError(result.error);
    });
  };

  const whatsappUrl = isUnpaid
    ? buildWhatsAppReminderUrl({
        phone: item.memberPhone,
        memberName: item.memberName,
        serviceName: item.serviceName,
        amountBob: item.amountBob,
        amountUsd: item.amountUsd,
        periodLabel: formatPeriodLabel(item.periodStart),
        groupName,
        dueDate: item.dueDate,
        today,
        paymentUrl,
      })
    : null;

  return (
    <li
      className="flex flex-col gap-3 rounded-lg border p-4"
      aria-busy={busy}
    >
      <div className="flex gap-3">
        <ReceiptThumb url={item.receiptUrl} label={label} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="break-words font-medium">{item.memberName}</p>
            <PaymentStatusBadge status={item.status} />
            {item.needsReminder && isUnpaid && (
              <Badge variant="secondary">Recordar</Badge>
            )}
          </div>
          <p className="text-sm">
            {item.serviceName} ·{" "}
            <span className="capitalize">{formatPeriodLabel(item.periodStart)}</span>
          </p>
          <p className="text-sm tabular-nums">
            {formatBob(item.amountBob)}{" "}
            <span className="text-muted-foreground">({formatUsd(item.amountUsd)})</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {item.submittedAt
              ? `Enviado ${formatDateTime(item.submittedAt)}`
              : `Vence ${formatDay(item.dueDate)}`}
          </p>
          {isUnpaid && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <BellRing className="size-3.5 shrink-0" aria-hidden="true" />
              {lastRemindedAt
                ? `Último recordatorio: ${formatDateTime(lastRemindedAt)}`
                : "Nunca recordado"}
            </p>
          )}
          {isUnpaid && (
            <p className="text-xs text-muted-foreground">
              {item.memberPhone && item.memberPhoneSource ? (
                <>
                  WhatsApp:{" "}
                  <span className="tabular-nums">
                    {formatPhoneDisplay(item.memberPhone)}
                  </span>{" "}
                  ({PHONE_SOURCE_LABEL[item.memberPhoneSource]})
                </>
              ) : (
                "Sin teléfono para recordatorios"
              )}
            </p>
          )}
          {item.status === "REJECTED" && item.rejectionReason && (
            <p className="text-xs text-muted-foreground">
              Motivo: {item.rejectionReason}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {isReview && (
          <Button type="button" size="sm" onClick={approve} disabled={pending}>
            {pending ? "Procesando..." : "Aprobar"}
          </Button>
        )}
        {item.status === "PENDING" && (
          <MarkPaidButton
            recordId={item.id}
            memberName={item.memberName}
            serviceName={item.serviceName}
            amountBob={item.amountBob}
            disabled={busy}
          />
        )}
        {isReview && (
          <RejectDialog item={item} disabled={pending} onError={setError} />
        )}
        {isUnpaid && (
          <MemberPhoneDialog
            groupId={groupId}
            memberId={item.memberId}
            memberName={item.memberName}
            groupPhone={item.memberGroupPhone}
            profilePhone={item.memberProfilePhone}
            disabled={busy}
            open={phoneDialogOpen}
            onOpenChange={setPhoneDialogOpen}
          />
        )}
        {isUnpaid && (
          <RemindWhatsAppButton
            reminder={reminder}
            whatsappUrl={whatsappUrl}
            memberName={item.memberName}
            onMissingPhone={() => setPhoneDialogOpen(true)}
          />
        )}
      </div>

      <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
        {error}
      </p>
    </li>
  );
}

/** Payments waiting for the leader: receipts to review first, then unpaid ones. */
export function ReceiptReviewQueue({
  items,
  groupId,
  groupName,
  paymentUrl,
  today,
}: {
  items: QueueItem[];
  groupId: string;
  groupName: string;
  paymentUrl: string;
  /** Today in La Paz (YYYY-MM-DD), to word the due date as "vence" or "venció". */
  today: string;
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No hay pagos por revisar ni pendientes.
      </p>
    );
  }
  return (
    <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {items.map((item) => (
        <QueueRow
          key={item.id}
          item={item}
          groupId={groupId}
          groupName={groupName}
          paymentUrl={paymentUrl}
          today={today}
        />
      ))}
    </ul>
  );
}
