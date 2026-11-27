"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createServiceAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/lib/groups";

export function CreateServiceForm({ groupId }: { groupId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    createServiceAction.bind(null, groupId),
    undefined,
  );
  const [preview, setPreview] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  useEffect(() => {
    if (state?.ok) {
      formRef.current?.reset();
      setPreview(null);
    }
  }, [state]);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setPreview(file ? URL.createObjectURL(file) : null);
  };

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-4">
      <div className="grid gap-2">
        <Label htmlFor="svc-name">Servicio</Label>
        <Input
          id="svc-name"
          name="name"
          required
          maxLength={80}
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
            step="0.01"
            min="0.01"
            required
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="svc-seats">Cupos máximos</Label>
          <Input
            id="svc-seats"
            name="max_seats"
            type="number"
            step="1"
            min="1"
            required
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="svc-day">Día de cobro (1–31)</Label>
          <Input
            id="svc-day"
            name="billing_day"
            type="number"
            step="1"
            min="1"
            max="31"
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
          accept="image/png,image/jpeg,image/webp"
          onChange={onFile}
        />
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview}
            alt="Vista previa del QR"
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
            <Input id="svc-email" name="account_email" autoComplete="off" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="svc-pass">Contraseña</Label>
            <Input
              id="svc-pass"
              name="account_password"
              type="password"
              autoComplete="new-password"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="svc-link">Enlace de invitación familiar</Label>
            <Input id="svc-link" name="invite_link" type="url" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="svc-notes">Instrucciones adicionales</Label>
            <textarea
              id="svc-notes"
              name="extra_instructions"
              rows={3}
              className="rounded-md border border-input bg-transparent px-3 py-2 text-sm"
            />
          </div>
        </div>
      </details>

      {state?.error && <p className="text-sm text-red-500">{state.error}</p>}
      {state?.ok && (
        <p className="text-sm text-green-600">Servicio creado.</p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Guardando..." : "Crear servicio"}
      </Button>
    </form>
  );
}
