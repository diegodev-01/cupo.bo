"use client";

import { useState, useTransition } from "react";
import { subscribeToServiceAction } from "@/app/actions/payments";
import { Button } from "@/components/ui/button";
import type { CatalogService } from "@/lib/billing/queries";
import { formatBob, formatUsd } from "@/lib/fx/format";
import { notifyResult } from "@/lib/notify";

function seatsLabel(left: number) {
  if (left <= 0) return "Sin cupos";
  return left === 1 ? "1 cupo libre" : `${left} cupos libres`;
}

function CatalogRow({ service }: { service: CatalogService }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const seatsLeft = service.maxSeats - service.seatsUsed;
  const full = seatsLeft <= 0;

  const join = () => {
    setError(null);
    startTransition(async () => {
      const result = await subscribeToServiceAction(service.id);
      if (result?.error) setError(result.error);
      notifyResult(result, "subscription.created");
    });
  };

  return (
    <div
      aria-busy={pending}
      className="flex h-full flex-col gap-2 rounded-xl border bg-card p-4 text-card-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="break-words text-base font-semibold">{service.name}</p>
          <p className="text-sm tabular-nums">
            {formatUsd(service.priceUsd)}
            <span className="ml-2 text-muted-foreground">
              ≈ {formatBob(service.approxBob)}
            </span>
          </p>
          <p className="text-xs text-muted-foreground">
            {seatsLabel(seatsLeft)} · {service.seatsUsed} de {service.maxSeats} · cobro el
            día {service.billingDay}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={join}
          disabled={full || pending || !service.subscribable}
          aria-label={full || pending ? undefined : `Unirme a ${service.name}`}
        >
          {full ? "Sin cupos" : pending ? "Uniéndome..." : "Unirme"}
        </Button>
      </div>
      <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
        {error}
      </p>
    </div>
  );
}

/**
 * Services of the group the member has not joined yet, with seats left and the join action.
 * Pass only unsubscribed services: the subscribed ones live in "Mis suscripciones".
 */
export function ServiceCatalog({ services }: { services: CatalogService[] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {services.map((s) => (
        <li key={s.id}>
          <CatalogRow service={s} />
        </li>
      ))}
    </ul>
  );
}
