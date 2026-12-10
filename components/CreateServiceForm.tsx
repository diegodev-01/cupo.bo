"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";
import { createServiceAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/lib/groups";
import {
  BILLING_DAY_MAX,
  FIELD_MAX,
  MAX_PRICE_USD,
  MAX_SEATS,
  QR_ACCEPT,
  SERVICE_NAME_MAX,
  SERVICE_NAME_MIN,
  checkQrFile,
  parseServiceInput,
} from "@/lib/validation";

export function CreateServiceForm({ groupId }: { groupId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    createServiceAction.bind(null, groupId),
    undefined,
  );
  const [preview, setPreview] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Revoke the object URL when the preview changes or the form unmounts.
  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  // The form is submitted manually (not through <form action>) so React does not clear the
  // fields when the server answers with an error. Reset it only after a successful save.
  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  const onReset = () => {
    setPreview(null);
    setFileError(null);
    setClientError(null);
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setFileError(null);
    setPreview(null);
    if (!file) return;

    const checked = await checkQrFile(file);
    if (input.files?.[0] !== file) return; // another file was picked meanwhile
    if ("error" in checked) {
      setFileError(checked.error);
      input.value = "";
      return;
    }
    setPreview(URL.createObjectURL(file));
  };

  const onSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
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
      accountEmail: str("account_email"),
      accountPassword: str("account_password"),
      inviteLink: str("invite_link"),
      extraInstructions: str("extra_instructions"),
    });
    if ("error" in parsed) {
      setClientError(parsed.error);
      return;
    }

    setClientError(null);
    startTransition(() => action(data));
  };

  const error = clientError ?? state?.error;

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      onReset={onReset}
      className="flex flex-col gap-4"
      aria-busy={pending}
    >
      <div className="grid gap-2">
        <Label htmlFor="svc-name">Servicio</Label>
        <Input
          id="svc-name"
          name="name"
          required
          minLength={SERVICE_NAME_MIN}
          maxLength={SERVICE_NAME_MAX}
          placeholder="Netflix, Spotify, YouTube Premium..."
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="grid gap-2">
          <Label htmlFor="svc-price">Precio por cupo (USD)</Label>
          <Input
            id="svc-price"
            name="price_per_seat_usd"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            max={MAX_PRICE_USD}
            required
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="svc-seats">Cupos máximos</Label>
          <Input
            id="svc-seats"
            name="max_seats"
            type="number"
            inputMode="numeric"
            step="1"
            min="1"
            max={MAX_SEATS}
            required
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="svc-day">Día de cobro (1–{BILLING_DAY_MAX})</Label>
          <Input
            id="svc-day"
            name="billing_day"
            type="number"
            inputMode="numeric"
            step="1"
            min="1"
            max={BILLING_DAY_MAX}
            required
          />
        </div>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="svc-qr">QR de pago (opcional)</Label>
        <Input
          id="svc-qr"
          name="qr_file"
          type="file"
          accept={QR_ACCEPT}
          onChange={onFile}
          aria-describedby={
            fileError ? "svc-qr-hint svc-qr-error" : "svc-qr-hint"
          }
          aria-invalid={fileError ? true : undefined}
        />
        <p id="svc-qr-hint" className="text-xs text-muted-foreground">
          PNG, JPG o WebP, hasta 5 MB.
        </p>
        {fileError && (
          <p id="svc-qr-error" role="alert" className="text-sm text-red-500">
            {fileError}
          </p>
        )}
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview}
            alt="Vista previa del QR seleccionado"
            className="size-40 rounded-md border object-contain"
          />
        )}
      </div>

      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          Bóveda de credenciales (opcional)
        </summary>
        <p className="mt-2 text-xs text-muted-foreground">
          Los miembros solo la verán cuando su pago del mes esté aprobado.
        </p>
        <div className="mt-3 flex flex-col gap-3">
          <div className="grid gap-2">
            <Label htmlFor="svc-email">Correo de la cuenta</Label>
            <Input
              id="svc-email"
              name="account_email"
              autoComplete="off"
              maxLength={FIELD_MAX.accountEmail}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="svc-pass">Contraseña</Label>
            <Input
              id="svc-pass"
              name="account_password"
              type="password"
              autoComplete="new-password"
              maxLength={FIELD_MAX.accountPassword}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="svc-link">Enlace de invitación familiar</Label>
            {/* type="text": a native url check inside a closed <details> would block the submit silently */}
            <Input
              id="svc-link"
              name="invite_link"
              type="text"
              inputMode="url"
              autoComplete="off"
              placeholder="https://"
              maxLength={FIELD_MAX.inviteLink}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="svc-notes">Instrucciones adicionales</Label>
            <textarea
              id="svc-notes"
              name="extra_instructions"
              rows={3}
              maxLength={FIELD_MAX.extraInstructions}
              className="rounded-md border border-input bg-transparent px-3 py-2 text-sm"
            />
          </div>
        </div>
      </details>

      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      {state?.ok && !error && (
        <p role="status" className="text-sm text-green-600">
          Servicio creado.
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Guardando..." : "Crear servicio"}
      </Button>
    </form>
  );
}
