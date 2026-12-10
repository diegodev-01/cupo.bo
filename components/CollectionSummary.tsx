import { Card, CardContent } from "@/components/ui/card";
import { formatPeriodLabel } from "@/lib/billing/format";
import type { ServiceCollection } from "@/lib/billing/queries";
import { formatBob, formatUsd } from "@/lib/fx/format";

function Stat({
  label,
  bob,
  usd,
  count,
  hint,
}: {
  label: string;
  bob: number;
  usd: number;
  count: number;
  hint: string;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold tabular-nums">{formatBob(bob)}</p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatUsd(usd)} · {hint}: {count}
        </p>
      </CardContent>
    </Card>
  );
}

/** Current-period collection of each service as four stat cards. */
export function CollectionSummary({
  collections,
}: {
  collections: ServiceCollection[];
}) {
  if (collections.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Cuando crees un servicio y tengas suscriptores verás aquí el resumen
        de cobros del periodo.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {collections.map((c) => (
        <div key={c.serviceId} className="flex flex-col gap-3">
          <h3 className="text-base font-medium">
            {c.serviceName}
            <span className="ml-2 text-sm font-normal capitalize text-muted-foreground">
              {formatPeriodLabel(c.periodStart)}
            </span>
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Esperado" bob={c.expectedBob} usd={c.expectedUsd} count={c.expectedCount} hint="pagos" />
            <Stat label="Cobrado (aprobado)" bob={c.collectedBob} usd={c.collectedUsd} count={c.collectedCount} hint="pagos" />
            <Stat label="En revisión" bob={c.reviewBob} usd={c.reviewUsd} count={c.reviewCount} hint="pagos" />
            <Stat label="Sin pagar (pendiente o rechazado)" bob={c.unpaidBob} usd={c.unpaidUsd} count={c.unpaidCount} hint="pagos" />
          </div>
        </div>
      ))}
    </div>
  );
}
