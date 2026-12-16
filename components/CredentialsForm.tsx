"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useState,
} from "react";
import { Eye, EyeOff } from "lucide-react";
import { upsertCredentialsAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CredentialsData } from "@/lib/billing/types";
import type { ActionState } from "@/lib/groups";
import { useActionToast } from "@/lib/notify";
import { FIELD_MAX, parseCredentialInput } from "@/lib/validation";

/** Credentials vault form of a service. Empty fields clear the stored value. */
export function CredentialsForm({
  serviceId,
  initial,
  onDone,
}: {
  serviceId: string;
  initial: CredentialsData;
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    upsertCredentialsAction.bind(null, serviceId),
    undefined,
  );
  const [showPassword, setShowPassword] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  useActionToast(state, "credentials.saved");

  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const data = new FormData(e.currentTarget);
    const str = (key: string) => {
      const v = data.get(key);
      return typeof v === "string" ? v : "";
    };
    const parsed = parseCredentialInput({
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

  const id = `cred-${serviceId}`;
  const error = clientError ?? state?.error;

  return (
    <form onSubmit={onSubmit} className="grid gap-4" aria-busy={pending}>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-email`}>Correo de la cuenta</Label>
        <Input
          id={`${id}-email`}
          name="account_email"
          autoComplete="off"
          maxLength={FIELD_MAX.accountEmail}
          defaultValue={initial.accountEmail ?? ""}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-pass`}>Contraseña</Label>
        <div className="flex gap-2">
          <Input
            id={`${id}-pass`}
            name="account_password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            maxLength={FIELD_MAX.accountPassword}
            defaultValue={initial.accountPassword ?? ""}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setShowPassword((v) => !v)}
            aria-pressed={showPassword}
            aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
          >
            {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </Button>
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-link`}>Enlace de invitación familiar</Label>
        <Input
          id={`${id}-link`}
          name="invite_link"
          type="text"
          inputMode="url"
          autoComplete="off"
          placeholder="https://"
          maxLength={FIELD_MAX.inviteLink}
          defaultValue={initial.inviteLink ?? ""}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-notes`}>Instrucciones adicionales</Label>
        <Textarea
          id={`${id}-notes`}
          name="extra_instructions"
          rows={3}
          maxLength={FIELD_MAX.extraInstructions}
          defaultValue={initial.extraInstructions ?? ""}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Los miembros solo la verán cuando su pago del periodo esté aprobado. Un
        campo vacío borra su valor.
      </p>
      <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
        {error}
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? "Guardando..." : "Guardar credenciales"}
      </Button>
    </form>
  );
}
