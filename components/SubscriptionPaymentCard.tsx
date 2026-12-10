import { Download } from "lucide-react";
import { CredentialsVaultCard } from "@/components/CredentialsVaultCard";
import { PaymentStatusBadge } from "@/components/PaymentStatusBadge";
import { ReceiptUploadForm } from "@/components/ReceiptUploadForm";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDay, formatPeriodLabel } from "@/lib/billing/format";
import type { MemberSubscription } from "@/lib/billing/queries";
import { formatBob, formatUsd } from "@/lib/fx/format";
import { cn } from "@/lib/utils";

function QrBlock({ sub }: { sub: MemberSubscription }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">QR del líder para pagar</p>
      {sub.qrUrl ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="size-40 overflow-hidden rounded-md border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={sub.qrUrl}
              alt={`Código QR para pagar ${sub.serviceName}`}
              width={160}
              height={160}
              loading="lazy"
              className="size-full object-contain"
            />
          </div>
          {sub.qrDownloadUrl && (
            <a
              href={sub.qrDownloadUrl}
              download
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Download aria-hidden="true" />
              Descargar QR
            </a>
          )}
        </div>
      ) : (
        <div className="flex size-40 items-center justify-center rounded-md border border-dashed p-3 text-center text-sm text-muted-foreground">
          El líder aún no cargó un QR de pago
        </div>
      )}
    </div>
  );
}

/** One ACTIVE subscription: current payment, QR, receipt upload and the credentials vault. */
export function SubscriptionPaymentCard({ sub }: { sub: MemberSubscription }) {
  const record = sub.record;
  const canUpload =
    !!record && (record.status === "PENDING" || record.status === "REJECTED");

  return (
    <Card>
      <CardHeader className="space-y-1 p-4">
        <CardTitle className="break-words text-lg">{sub.serviceName}</CardTitle>
        <p className="text-sm text-muted-foreground">Cobro el día {sub.billingDay}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 p-4 pt-0">
        {record ? (
          <div className="flex flex-col gap-2 rounded-md border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <PaymentStatusBadge status={record.status} />
              {record.overdue && <Badge variant="destructive">Vencido</Badge>}
              <span className="text-sm capitalize text-muted-foreground">
                {formatPeriodLabel(record.periodStart)}
              </span>
            </div>
            <p className="text-lg font-semibold tabular-nums">
              {formatBob(record.amountBob)}
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {formatUsd(record.amountUsd)} · TC {record.rate.toFixed(2)}
              </span>
            </p>
            <p className="text-sm text-muted-foreground">
              Vence {formatDay(record.dueDate)}
            </p>
            {record.status === "REJECTED" && record.rejectionReason && (
              <p role="note" className="rounded-md bg-secondary p-2 text-sm">
                <span className="font-medium">Motivo del rechazo:</span>{" "}
                {record.rejectionReason}
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Aún no se generó tu cobro de este periodo.
          </p>
        )}

        {canUpload && (
          <>
            <QrBlock sub={sub} />
            <ReceiptUploadForm paymentRecordId={record!.id} />
          </>
        )}

        {record?.status === "UNDER_REVIEW" && (
          <div className="flex items-center gap-3 rounded-md border p-3">
            {record.receiptUrl && (
              <div className="size-16 shrink-0 overflow-hidden rounded-md border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={record.receiptUrl}
                  alt={`Comprobante enviado para ${sub.serviceName}`}
                  width={64}
                  height={64}
                  loading="lazy"
                  className="size-full object-cover"
                />
              </div>
            )}
            <p role="status" className="text-sm">
              Comprobante enviado, esperando revisión
            </p>
          </div>
        )}

        {!canUpload && <QrBlock sub={sub} />}

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Credenciales</p>
          <CredentialsVaultCard
            credentials={sub.credentials}
            paid={record?.status === "APPROVED" && record.isCurrentPeriod}
          />
        </div>
      </CardContent>
    </Card>
  );
}
