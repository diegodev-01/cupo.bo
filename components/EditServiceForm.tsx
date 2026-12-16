"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useState,
} from "react";
import { updateServiceAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ManagedService } from "@/lib/billing/types";
import type { ActionState } from "@/lib/groups";
import { useActionToast } from "@/lib/notify";
import {
  BILLING_DAY_MAX,
  MAX_PRICE_USD,
  MAX_SEATS,
  QR_ACCEPT,
  SERVICE_NAME_MAX,
  SERVICE_NAME_MIN,
  checkQrFile,
  parseServiceInput,
} from "@/lib/validation";

/** Edit form of a service (name, price, seats, billing day, QR). Calls onDone when saved. */
export function EditServiceForm({
  service,
  onDone,
}: {
  service: ManagedService;
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    updateServiceAction.bind(null, service.id),
    undefined,
  );
  const [preview, setPreview] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  useActionToast(state, "service.updated");

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setFileError(null);
    setPreview(null);
    if (!file) return;
    const checked = await checkQrFile(file);
    if (input.files?.[0] !== file) return;
    if ("error" in checked) {
      setFileError(checked.error);
      input.value = "";
      return;
    }
    setPreview(URL.createObjectURL(file));
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending || fileError) return;
    const data = new FormData(e.currentTarget);
    const str = (key: string) => {
      const v = data.get(key);
      return typeof v === "string" ? v : "";
    };
    const parsed = parseServiceInput({
      name: str("name"),
      price: str("price_per_seat_usd"),
      maxSeats: str("max_seats"),
      billingDay: str("billing_day"),
      accountEmail: "",
      accountPassword: "",
      inviteLink: "",
      extraInstructions: "",
    });
    if ("error" in parsed) {
      setClientError(parsed.error);
      return;
    }
    setClientError(null);
    startTransition(() => action(data));
  };

  const id = `edit-${service.id}`;
  const error = clientError ?? state?.error;
  const currentQr = service.qrUrl;

  return (
    <form onSubmit={onSubmit} className="grid gap-4" aria-busy={pending}>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-name`}>Servicio</Label>
        <Input
          id={`${id}-name`}
          name="name"
          required
          minLength={SERVICE_NAME_MIN}
          maxLength={SERVICE_NAME_MAX}
          defaultValue={service.name}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-price`}>Precio por cupo (USD)</Label>
          <Input
            id={`${id}-price`}
            name="price_per_seat_usd"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            max={MAX_PRICE_USD}
            required
            defaultValue={service.priceUsd.toFixed(2)}
            aria-describedby={`${id}-price-hint`}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-seats`}>Cupos máximos</Label>
          <Input
            id={`${id}-seats`}
            name="max_seats"
            type="number"
            inputMode="numeric"
            step="1"
            min={Math.max(1, service.seatsUsed)}
            max={MAX_SEATS}
            required
            defaultValue={service.maxSeats}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-day`}>Día de cobro (1–{BILLING_DAY_MAX})</Label>
          <Input
            id={`${id}-day`}
            name="billing_day"
            type="number"
            inputMode="numeric"
            step="1"
            min="1"
            max={BILLING_DAY_MAX}
            required
            defaultValue={service.billingDay}
          />
        </div>
      </div>
      <p id={`${id}-price-hint`} className="text-xs text-muted-foreground">
        El precio nuevo aplica solo a los cobros futuros. Cambiar el día de cobro
        mueve el inicio del periodo actual.
      </p>

      <div className="grid gap-2">
        <Label htmlFor={`${id}-qr`}>Reemplazar QR de pago (opcional)</Label>
        <Input
          id={`${id}-qr`}
          name="qr_file"
          type="file"
          accept={QR_ACCEPT}
          onChange={onFile}
          aria-invalid={fileError ? true : undefined}
          aria-describedby={`${id}-qr-hint`}
        />
        <p id={`${id}-qr-hint`} className="text-xs text-muted-foreground">
          PNG, JPG o WebP, hasta 5 MB. Si no eliges un archivo se mantiene el QR actual.
        </p>
        {fileError && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {fileError}
          </p>
        )}
        {(preview || currentQr) && (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={preview ?? currentQr ?? ""}
              alt={preview ? "Vista previa del QR nuevo" : "QR actual"}
              width={96}
              height={96}
              className="size-24 rounded-md border object-contain"
            />
            <span className="text-xs text-muted-foreground">
              {preview ? "QR nuevo" : "QR actual"}
            </span>
          </div>
        )}
      </div>

      <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
        {error}
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? "Guardando..." : "Guardar cambios"}
      </Button>
    </form>
  );
}
