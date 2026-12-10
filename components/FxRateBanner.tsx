import { connection } from "next/server";
import { AlertTriangle } from "lucide-react";
import { getTodayExchangeRate } from "@/lib/fx/exchange-rate";
import { formatRateDate } from "@/lib/fx/format";

/** Official USD->BOB rate of the day. Informational only: records keep their own snapshot. */
export async function FxRateBanner() {
  // The rate depends on the current day, so render it at request time.
  await connection();
  const fx = await getTodayExchangeRate();

  const effective = formatRateDate(fx.effectiveDate ?? fx.rateDate);
  const updated = formatRateDate(fx.fetchedAt);
  const hardCoded = fx.source === "fallback";

  return (
    <section
      aria-label="Tipo de cambio"
      className="flex flex-col gap-1 rounded-xl border bg-card p-4 text-card-foreground"
    >
      <p className="text-base font-semibold">
        Tipo de cambio oficial BCB: 1 USD = Bs. {fx.rate.toFixed(2)}
      </p>
      {!hardCoded && (effective || updated) && (
        <p className="text-sm text-muted-foreground">
          {effective && `Vigente desde ${effective}`}
          {effective && updated && " · "}
          {updated && `actualizado ${updated}`}
        </p>
      )}
      {fx.isFallback && (
        <p
          role="status"
          className="flex items-start gap-2 text-sm text-muted-foreground"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {hardCoded
            ? "No se pudo obtener el tipo de cambio oficial; se muestra un valor referencial."
            : "No se pudo actualizar hoy; se muestra el último valor disponible."}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Fuente: Banco Central de Bolivia vía cucu.bo · dato informativo
      </p>
    </section>
  );
}
