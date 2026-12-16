"use client";

import { useMemo, useState } from "react";
import { useOpenPayment } from "@/components/PaymentDetailProvider";
import { PaymentStatusBadge, paymentStatusLabel } from "@/components/PaymentStatusBadge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatDay, formatPeriodLabel } from "@/lib/billing/format";
import {
  PAYMENT_STATUSES,
  type HistoryRow,
  type PaymentStatus,
} from "@/lib/billing/types";
import { formatBob, formatUsd } from "@/lib/fx/format";
import { cn } from "@/lib/utils";

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

type Option = { value: string; label: string };

function uniqueOptions(
  rows: HistoryRow[],
  id: (r: HistoryRow) => string,
  label: (r: HistoryRow) => string,
): Option[] {
  const map = new Map<string, string>();
  for (const r of rows) map.set(id(r), label(r));
  return [...map]
    .map(([value, text]) => ({ value, label: text }))
    .sort((a, b) => a.label.localeCompare(b.label, "es"));
}

function Filter({
  id,
  label,
  value,
  onChange,
  allLabel,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  allLabel: string;
  options: Option[];
}) {
  return (
    <div className="grid min-w-0 gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={SELECT_CLASS}
      >
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function Dates({ row }: { row: HistoryRow }) {
  return (
    <>
      <span>Vence {formatDay(row.dueDate)}</span>
      {row.submittedAt && <span>Enviado {formatDay(row.submittedAt)}</span>}
      {row.reviewedAt && <span>Revisado {formatDay(row.reviewedAt)}</span>}
    </>
  );
}

const ROW_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** "Pagar" chip on the caller's own unpaid rows. Decorative: the button name says "Ver detalle". */
function PayHint() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-md bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
      Pagar
    </span>
  );
}

/**
 * Payment history with status, service and (optionally) member filters. Shows the first
 * `collapsedCount` rows until expanded. A table from md up, stacked cards on mobile. Each row
 * opens the payment detail dialog (see PaymentDetailProvider). `viewerId` is the signed-in user,
 * used to mark their own unpaid payments with "Pagar" (leaders approve theirs from the group
 * panel, so `showMember` rows get no hint).
 */
export function PaymentHistoryTable({
  rows,
  showMember = false,
  collapsedCount = 8,
  idPrefix = "history",
  viewerId,
}: {
  rows: HistoryRow[];
  showMember?: boolean;
  collapsedCount?: number;
  idPrefix?: string;
  viewerId?: string;
}) {
  const openPayment = useOpenPayment();
  const [status, setStatus] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [expanded, setExpanded] = useState(false);

  const services = useMemo(
    () => uniqueOptions(rows, (r) => r.serviceId, (r) => r.serviceName),
    [rows],
  );
  const members = useMemo(
    () => uniqueOptions(rows, (r) => r.memberId, (r) => r.memberName),
    [rows],
  );
  const statuses: Option[] = PAYMENT_STATUSES.map((s) => ({
    value: s,
    label: paymentStatusLabel(s),
  }));

  const filtered = rows.filter(
    (r) =>
      (!status || r.status === (status as PaymentStatus)) &&
      (!serviceId || r.serviceId === serviceId) &&
      (!showMember || !memberId || r.memberId === memberId),
  );
  const visible = expanded ? filtered : filtered.slice(0, collapsedCount);
  const hidden = filtered.length - visible.length;

  const needsPayment = (r: HistoryRow) =>
    !showMember &&
    r.memberId === viewerId &&
    (r.status === "PENDING" || r.status === "REJECTED");
  const openLabel = (r: HistoryRow) =>
    `Ver detalle del pago de ${r.serviceName} · ${formatPeriodLabel(r.periodStart)}${
      showMember ? ` · ${r.memberName}` : ""
    }`;

  if (rows.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Aún no hay pagos registrados.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${showMember ? "lg:grid-cols-3" : ""}`}
      >
        <Filter
          id={`${idPrefix}-status`}
          label="Estado"
          value={status}
          onChange={setStatus}
          allLabel="Todos los estados"
          options={statuses}
        />
        <Filter
          id={`${idPrefix}-service`}
          label="Servicio"
          value={serviceId}
          onChange={setServiceId}
          allLabel="Todos los servicios"
          options={services}
        />
        {showMember && (
          <Filter
            id={`${idPrefix}-member`}
            label="Miembro"
            value={memberId}
            onChange={setMemberId}
            allLabel="Todos los miembros"
            options={members}
          />
        )}
      </div>

      <p role="status" className="text-sm text-muted-foreground">
        {filtered.length === 1
          ? "1 pago"
          : `${filtered.length} pagos`}
        {filtered.length !== rows.length && ` de ${rows.length}`}
      </p>

      {filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Ningún pago coincide con los filtros.
        </p>
      ) : (
        <>
          {/* Mobile: stacked cards */}
          <ul className="flex flex-col gap-3 md:hidden">
            {visible.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  aria-label={openLabel(r)}
                  onClick={() => openPayment(r.id)}
                  className={cn(
                    "block w-full rounded-lg border p-3 text-left text-sm transition-colors hover:bg-muted/50",
                    ROW_FOCUS,
                  )}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="block min-w-0">
                      <span className="block break-words font-medium">
                        {r.serviceName}
                      </span>
                      <span className="block break-words text-muted-foreground">
                        {formatPeriodLabel(r.periodStart)}
                        {showMember && ` · ${r.memberName}`}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <PaymentStatusBadge status={r.status} />
                      {needsPayment(r) && <PayHint />}
                    </span>
                  </span>
                  <span className="mt-2 block">
                    {formatUsd(r.amountUsd)} · {formatBob(r.amountBob)}
                    <span className="text-muted-foreground">
                      {" "}
                      (TC {r.rate.toFixed(2)})
                    </span>
                  </span>
                  <span className="mt-1 flex flex-col text-xs text-muted-foreground">
                    <Dates row={r} />
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {/* md and up: table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Historial de pagos</caption>
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Periodo</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Servicio</th>
                  {showMember && (
                    <th scope="col" className="py-2 pr-3 font-medium">Miembro</th>
                  )}
                  <th scope="col" className="py-2 pr-3 text-right font-medium">USD</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Bs.</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">TC aplicado</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Estado</th>
                  <th scope="col" className="py-2 font-medium">Fechas</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => {
                      // Do not open the dialog when the click ends a text selection.
                      if (window.getSelection()?.toString()) return;
                      openPayment(r.id);
                    }}
                    className="cursor-pointer border-b align-top transition-colors last:border-0 hover:bg-muted/50"
                  >
                    <td className="py-2 pr-3">
                      <button
                        type="button"
                        aria-label={openLabel(r)}
                        onClick={(e) => {
                          e.stopPropagation();
                          openPayment(r.id);
                        }}
                        className={cn(
                          "flex items-center gap-2 rounded-sm text-left capitalize underline-offset-4 hover:underline",
                          ROW_FOCUS,
                        )}
                      >
                        {formatPeriodLabel(r.periodStart)}
                        {needsPayment(r) && <PayHint />}
                      </button>
                    </td>
                    <td className="py-2 pr-3">{r.serviceName}</td>
                    {showMember && <td className="py-2 pr-3">{r.memberName}</td>}
                    <td className="py-2 pr-3 text-right tabular-nums">{formatUsd(r.amountUsd)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatBob(r.amountBob)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.rate.toFixed(2)}</td>
                    <td className="py-2 pr-3">
                      <PaymentStatusBadge status={r.status} />
                    </td>
                    <td className="py-2 text-xs text-muted-foreground">
                      <span className="flex flex-col">
                        <Dates row={r} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {(hidden > 0 || expanded) && filtered.length > collapsedCount && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Ver menos" : `Ver ${hidden} más`}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
