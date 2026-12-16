"use client";

import { useState, useTransition } from "react";
import {
  subscribeToServiceAction,
  unsubscribeFromServiceAction,
} from "@/app/actions/payments";
import { ConfirmActionDialog } from "@/components/ConfirmActionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CatalogService } from "@/lib/billing/queries";
import { formatBob, formatUsd } from "@/lib/fx/format";
import { notifyResult } from "@/lib/notify";

function CatalogCard({ service }: { service: CatalogService }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const subscribed = service.subscriptionId !== null;
  const full = service.seatsUsed >= service.maxSeats;

  const join = () => {
    setError(null);
    startTransition(async () => {
      const result = await subscribeToServiceAction(service.id);
      if (result?.error) setError(result.error);
      notifyResult(result, "subscription.created");
    });
  };

  return (
    <Card className="h-full" aria-busy={pending}>
      <CardHeader className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="break-words text-base">{service.name}</CardTitle>
          {subscribed && <Badge variant="secondary">Suscrito</Badge>}
        </div>
        <p className="text-lg font-semibold tabular-nums">
          {formatUsd(service.priceUsd)}
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            ≈ {formatBob(service.approxBob)}
          </span>
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-4 pt-0">
        <p className="text-sm text-muted-foreground">
          Cobro el día {service.billingDay} · {service.seatsUsed} de{" "}
          {service.maxSeats} cupos
        </p>
        {subscribed ? (
          <ConfirmActionDialog
            triggerLabel="Salir"
            title={`Salir de ${service.name}`}
            description="Si sales perderás el acceso a las credenciales de este servicio y se cancelará tu cobro pendiente sin comprobante. Tu historial de pagos se conserva. Podrás volver a unirte si hay cupos."
            confirmLabel="Sí, salir"
            destructive
            toastKey="subscription.cancelled"
            onConfirm={() => unsubscribeFromServiceAction(service.subscriptionId!)}
          />
        ) : (
          <Button
            type="button"
            size="sm"
            onClick={join}
            disabled={full || pending || !service.subscribable}
          >
            {!service.subscribable
              ? "Grupo archivado"
              : full
                ? "Sin cupos"
                : pending
                  ? "Uniéndome..."
                  : "Unirme"}
          </Button>
        )}
        <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      </CardContent>
    </Card>
  );
}

/** Active services of the group with seats left, and the join / leave actions. */
export function ServiceCatalog({ services }: { services: CatalogService[] }) {
  if (services.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        El líder aún no ha publicado servicios disponibles en este grupo.
      </p>
    );
  }
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {services.map((s) => (
        <li key={s.id}>
          <CatalogCard service={s} />
        </li>
      ))}
    </ul>
  );
}
