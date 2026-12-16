import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { DashboardGroup } from "@/lib/billing/types";
import { formatBob } from "@/lib/fx/format";
import { cn } from "@/lib/utils";

const CARD_LINK =
  "block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function servicesLabel(count: number) {
  return count === 1 ? "1 servicio" : `${count} servicios`;
}

export function LeaderGroupCard({ group }: { group: DashboardGroup }) {
  const percent =
    group.expectedBob > 0
      ? Math.min(100, Math.round((group.collectedBob / group.expectedBob) * 100))
      : 0;
  const hasReviews = group.pendingReviews > 0;

  return (
    <Link href={`/dashboard/groups/${group.groupId}`} className={CARD_LINK}>
      <Card className="h-full transition-colors hover:bg-accent">
        <CardHeader className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="min-w-0 break-words text-lg">{group.groupName}</CardTitle>
            <Badge
              variant={hasReviews ? "default" : "secondary"}
              className="shrink-0"
            >
              {hasReviews
                ? `${group.pendingReviews} por revisar`
                : "Sin revisiones"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {servicesLabel(group.servicesCount)}
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div>
            <div className="mb-1 flex justify-between gap-2 text-sm">
              <span>
                Cobrado {formatBob(group.collectedBob)} de{" "}
                {formatBob(group.expectedBob)}
              </span>
              <span className="text-muted-foreground">{percent}%</span>
            </div>
            <div
              role="progressbar"
              aria-label={`Cobrado del periodo en ${group.groupName}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2 w-full overflow-hidden rounded-full bg-secondary"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
          <p
            className={cn(
              "text-sm",
              group.unpaidCount > 0 ? "font-medium" : "text-muted-foreground",
            )}
          >
            {group.unpaidCount === 0
              ? "Sin pagos pendientes"
              : group.unpaidCount === 1
                ? "1 pago sin pagar"
                : `${group.unpaidCount} pagos sin pagar`}
          </p>
        </CardContent>
      </Card>
    </Link>
  );
}

export function MemberGroupCard({ group }: { group: DashboardGroup }) {
  const upToDate = group.myPendingCount === 0;
  return (
    <Link href={`/dashboard/groups/${group.groupId}`} className={CARD_LINK}>
      <Card className="h-full transition-colors hover:bg-accent">
        <CardHeader className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="min-w-0 break-words text-lg">{group.groupName}</CardTitle>
            <Badge
              variant={upToDate ? "secondary" : "default"}
              className="shrink-0"
            >
              {upToDate
                ? "Al día"
                : group.myPendingCount === 1
                  ? "1 pago pendiente"
                  : `${group.myPendingCount} pagos pendientes`}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {servicesLabel(group.servicesCount)}
          </p>
        </CardHeader>
      </Card>
    </Link>
  );
}

/** Compact card of an archived group the caller leads: restore and delete live on its page. */
export function ArchivedGroupCard({ group }: { group: DashboardGroup }) {
  return (
    <Link href={`/dashboard/groups/${group.groupId}`} className={CARD_LINK}>
      <Card className="h-full transition-colors hover:bg-accent">
        <CardHeader className="space-y-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="min-w-0 break-words text-base">{group.groupName}</CardTitle>
            <Badge variant="outline" className="shrink-0">
              Archivado
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {servicesLabel(group.servicesCount)}
          </p>
        </CardHeader>
      </Card>
    </Link>
  );
}
