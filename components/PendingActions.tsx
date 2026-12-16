import { BellRing } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { formatDay } from "@/lib/billing/format";
import type { MyPendingPayment } from "@/lib/billing/queries";
import type { DashboardGroup } from "@/lib/billing/types";
import { formatBob } from "@/lib/fx/format";
import { cn } from "@/lib/utils";

const GROUPS_PATH = "/dashboard/groups";
const PAYMENTS_PATH = "/dashboard/payments";
/** Items shown before the "Ver todos" link takes over. */
const MAX_ITEMS = 5;

const ROW =
  "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border bg-card p-3 text-card-foreground";
const ROW_TEXT = "min-w-0 flex-1 basis-48";

type Item =
  | { kind: "pay"; payment: MyPendingPayment }
  | { kind: "review"; group: DashboardGroup };

function PayItem({ payment: p }: { payment: MyPendingPayment }) {
  const rejected = p.status === "REJECTED";
  return (
    <li className={ROW}>
      <div className={ROW_TEXT}>
        <p className="break-words font-medium">{p.serviceName}</p>
        <p className="break-words text-sm text-muted-foreground">
          {p.groupName} · {formatBob(p.amountBob)} ·{" "}
          {p.overdue ? (
            <span className="font-medium text-red-700 dark:text-red-300">
              Venció el {formatDay(p.dueDate)}
            </span>
          ) : (
            `Vence ${formatDay(p.dueDate)}`
          )}
        </p>
        {rejected && (
          <p className="text-sm font-medium text-red-700 dark:text-red-300">
            Rechazado · vuelve a subir tu comprobante
          </p>
        )}
      </div>
      <Link
        href={`${GROUPS_PATH}/${p.groupId}#subscriptions`}
        aria-label={`Pagar ${p.serviceName} de ${p.groupName}`}
        className={buttonVariants({ size: "sm" })}
      >
        Pagar
      </Link>
    </li>
  );
}

function ReviewItem({ group: g }: { group: DashboardGroup }) {
  const label =
    g.pendingReviews === 1
      ? "1 comprobante por revisar"
      : `${g.pendingReviews} comprobantes por revisar`;
  return (
    <li className={ROW}>
      <p className={cn(ROW_TEXT, "break-words font-medium")}>
        {label} en {g.groupName}
      </p>
      <Link
        href={`${GROUPS_PATH}/${g.groupId}`}
        aria-label={`Revisar comprobantes de ${g.groupName}`}
        className={buttonVariants({ size: "sm", variant: "outline" })}
      >
        Revisar
      </Link>
    </li>
  );
}

/**
 * What the user has to do now: their own payments to make (or redo) and, for leaders, receipts
 * waiting for review. Renders nothing when there is nothing to do. `loadFailed` means the own
 * payments could not be read, so the section says so instead of looking empty.
 */
export function PendingActions({
  payments,
  reviewGroups,
  loadFailed = false,
}: {
  payments: MyPendingPayment[];
  reviewGroups: DashboardGroup[];
  loadFailed?: boolean;
}) {
  const items: Item[] = [
    ...payments.map((payment): Item => ({ kind: "pay", payment })),
    ...reviewGroups
      .filter((g) => g.pendingReviews > 0)
      .sort((a, b) => b.pendingReviews - a.pendingReviews)
      .map((group): Item => ({ kind: "review", group })),
  ];
  if (items.length === 0 && !loadFailed) return null;

  return (
    <section
      aria-labelledby="pending-title"
      className="flex flex-col gap-3 rounded-xl border border-brand-teal/50 bg-brand-teal/10 p-4 text-foreground"
    >
      <div className="flex items-center justify-between gap-4">
        <h2
          id="pending-title"
          className="flex items-center gap-2 text-lg font-semibold sm:text-xl"
        >
          <BellRing
            aria-hidden
            className="size-5 shrink-0 text-brand-accent-text"
          />
          Pendientes
        </h2>
        {items.length > MAX_ITEMS && (
          <Link
            href={PAYMENTS_PATH}
            className="shrink-0 rounded-sm text-sm font-medium text-brand-accent-text underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Ver todos
          </Link>
        )}
      </div>
      {loadFailed && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          No se pudieron cargar tus pagos pendientes. Inténtalo de nuevo.
        </p>
      )}
      {items.length > 0 && (
        <ul className="flex flex-col gap-2">
          {items.slice(0, MAX_ITEMS).map((item) =>
            item.kind === "pay" ? (
              <PayItem key={`pay-${item.payment.id}`} payment={item.payment} />
            ) : (
              <ReviewItem
                key={`review-${item.group.groupId}`}
                group={item.group}
              />
            ),
          )}
        </ul>
      )}
    </section>
  );
}
