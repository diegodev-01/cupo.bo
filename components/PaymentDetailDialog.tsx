"use client";

import { Download, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PaymentStatusBadge } from "@/components/PaymentStatusBadge";
import { ReceiptUploadForm } from "@/components/ReceiptUploadForm";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatDay, formatPeriodLabel } from "@/lib/billing/format";
import type { PaymentDetail } from "@/lib/billing/types";
import { formatBob, formatUsd } from "@/lib/fx/format";
import { cn } from "@/lib/utils";

type LoadError = "expired" | "not_found" | "failed";
type Outcome = { detail: PaymentDetail } | { error: LoadError };

const ERROR_MESSAGES: Record<LoadError, string> = {
  expired: "Tu sesión expiró. Vuelve a iniciar sesión para ver este pago.",
  not_found: "No se encontró este pago o no tienes acceso a él.",
  failed: "No se pudo cargar el detalle del pago. Inténtalo de nuevo.",
};

async function fetchDetail(recordId: string, signal: AbortSignal): Promise<Outcome> {
  try {
    const res = await fetch(`/api/payments/${recordId}`, {
      signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    // The proxy answers a request without a session with a redirect to the login page.
    if (res.redirected || res.status === 401) return { error: "expired" };
    if (res.status === 404) return { error: "not_found" };
    if (!res.ok) return { error: "failed" };
    return { detail: (await res.json()) as PaymentDetail };
  } catch {
    return { error: "failed" };
  }
}

function DetailSkeleton() {
  return (
    <div
      role="status"
      aria-label="Cargando detalle del pago"
      className="flex flex-col gap-4"
    >
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-8 w-32" />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm">{children}</dd>
    </div>
  );
}

function QrBlock({ detail }: { detail: PaymentDetail }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">QR del líder para pagar</p>
      {detail.qr ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="size-40 overflow-hidden rounded-md border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={detail.qr.viewUrl}
              alt={`Código QR para pagar ${detail.serviceName}`}
              width={160}
              height={160}
              className="size-full object-contain"
            />
          </div>
          <a
            href={detail.qr.downloadUrl}
            download
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            <Download aria-hidden="true" />
            Descargar QR
          </a>
        </div>
      ) : (
        <div className="flex min-h-20 items-center justify-center rounded-md border border-dashed p-3 text-center text-sm text-muted-foreground">
          El líder aún no cargó un QR de pago, o no está disponible por ahora.
        </div>
      )}
    </div>
  );
}

function Receipt({ detail }: { detail: PaymentDetail }) {
  if (!detail.receiptUrl) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">Comprobante</p>
      <a
        href={detail.receiptUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex w-fit items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="block size-16 shrink-0 overflow-hidden rounded-md border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={detail.receiptUrl}
            alt={`Comprobante de ${detail.serviceName}`}
            width={64}
            height={64}
            className="size-full object-cover"
          />
        </span>
        <span className="inline-flex items-center gap-1 text-sm underline underline-offset-4">
          Ver comprobante
          <ExternalLink className="size-3.5" aria-hidden="true" />
          <span className="sr-only">(se abre en una pestaña nueva)</span>
        </span>
      </a>
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="note" className="rounded-md bg-secondary p-3 text-sm">
      {children}
    </p>
  );
}

function DetailContent({
  detail,
  onSubmitted,
}: {
  detail: PaymentDetail;
  onSubmitted: () => void;
}) {
  const unpaid = detail.status === "PENDING" || detail.status === "REJECTED";
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <PaymentStatusBadge status={detail.status} />
        {detail.overdue && <Badge variant="destructive">Vencido</Badge>}
      </div>

      <p className="text-2xl font-semibold tabular-nums">
        {formatBob(detail.amountBob)}
        <span className="ml-2 text-sm font-normal text-muted-foreground">
          {formatUsd(detail.amountUsd)} · TC {detail.rate.toFixed(2)}
        </span>
      </p>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Grupo">
          <Link
            href={`/dashboard/groups/${detail.groupId}`}
            className="underline underline-offset-4"
          >
            {detail.groupName}
          </Link>
          {detail.groupArchived && (
            <Badge variant="secondary" className="ml-2">
              Archivado
            </Badge>
          )}
        </Field>
        {detail.isLeader && (
          <Field label="Miembro">
            {detail.memberName}
            {detail.isMine && " (tú)"}
          </Field>
        )}
        <Field label="Vence">
          <span
            className={cn(
              detail.overdue && "font-medium text-red-700 dark:text-red-300",
            )}
          >
            {formatDay(detail.dueDate)}
          </span>
        </Field>
        {detail.submittedAt && (
          <Field label="Enviado">{formatDateTime(detail.submittedAt)}</Field>
        )}
        {detail.reviewedAt && (
          <Field label="Revisado">{formatDateTime(detail.reviewedAt)}</Field>
        )}
      </dl>

      {detail.status === "REJECTED" && detail.rejectionReason && (
        <p role="note" className="rounded-md bg-secondary p-3 text-sm">
          <span className="font-medium">Motivo del rechazo:</span>{" "}
          {detail.rejectionReason}
        </p>
      )}

      <Receipt detail={detail} />

      {detail.canPay && (
        <>
          <QrBlock detail={detail} />
          <ReceiptUploadForm
            paymentRecordId={detail.id}
            onSuccess={onSubmitted}
          />
        </>
      )}

      {detail.isMine && unpaid && !detail.canPay && (
        <Notice>
          {detail.isLeader ? (
            <>
              Como administrador no subes comprobante: marca tu propio pago desde{" "}
              <Link
                href={`/dashboard/groups/${detail.groupId}`}
                className="underline underline-offset-4"
              >
                el panel del grupo
              </Link>
              .
            </>
          ) : detail.groupArchived ? (
            "Este grupo está archivado, ya no se pueden enviar comprobantes."
          ) : (
            "Tu suscripción a este servicio está cancelada."
          )}
        </Notice>
      )}
    </div>
  );
}

function PaymentDetailBody({ recordId }: { recordId: string }) {
  const router = useRouter();
  // `version` makes a new request for the same record (retry, or after the receipt upload).
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<(Outcome & { key: string }) | null>(null);
  const key = `${recordId}:${version}`;

  useEffect(() => {
    const controller = new AbortController();
    fetchDetail(recordId, controller.signal).then((outcome) => {
      if (!controller.signal.aborted) setResult({ ...outcome, key });
    });
    return () => controller.abort();
  }, [recordId, key]);

  // A result that belongs to another key is stale: show the skeleton until the new one arrives.
  const current = result?.key === key ? result : null;
  const detail = current && "detail" in current ? current.detail : null;
  const error = current && "error" in current ? current.error : null;

  const onSubmitted = () => {
    // The toast was shown by the form. Refresh the history behind the dialog and reload the
    // detail, which is now UNDER_REVIEW.
    router.refresh();
    setVersion((v) => v + 1);
  };

  return (
    <>
      <DialogHeader className="pr-6">
        <DialogTitle className="break-words leading-snug">
          {detail ? (
            <>
              {detail.serviceName} ·{" "}
              <span className="capitalize">{formatPeriodLabel(detail.periodStart)}</span>
            </>
          ) : (
            "Detalle del pago"
          )}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Estado, monto, fechas y comprobante de este pago.
        </DialogDescription>
      </DialogHeader>

      {!current && <DetailSkeleton />}
      {error && (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {ERROR_MESSAGES[error]}
          </p>
          {error === "failed" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setVersion((v) => v + 1)}
            >
              Reintentar
            </Button>
          )}
        </div>
      )}
      {detail && <DetailContent detail={detail} onSubmitted={onSubmitted} />}
    </>
  );
}

/**
 * Detail of one payment. Open while `recordId` is set; the detail is fetched from
 * GET /api/payments/[recordId] every time it opens. A member with a PENDING or REJECTED
 * payment also gets the leader's QR and the receipt upload form here.
 */
export function PaymentDetailDialog({
  recordId,
  onClose,
}: {
  recordId: string | null;
  onClose: () => void;
}) {
  // Keep the last id while the dialog fades out, so its content does not vanish mid-animation.
  const [lastId, setLastId] = useState(recordId);
  if (recordId && recordId !== lastId) setLastId(recordId);
  const id = recordId ?? lastId;

  return (
    <Dialog open={recordId !== null} onOpenChange={(open) => !open && onClose()}>
      {id && (
        <DialogContent className="max-h-[90dvh] max-w-[calc(100%-1rem)] overflow-y-auto p-4 sm:max-w-lg sm:p-6">
          <PaymentDetailBody key={id} recordId={id} />
        </DialogContent>
      )}
    </Dialog>
  );
}
