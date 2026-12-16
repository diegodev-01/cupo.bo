"use client";

import { useActionState } from "react";
import { updateProfileAction } from "@/app/actions/profile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ProfileActionState } from "@/lib/groups";
import { useActionToast } from "@/lib/notify";
import { formatPhoneDisplay } from "@/lib/phone";
import {
  FULL_NAME_MAX,
  FULL_NAME_MIN,
  PHONE_INPUT_MAX,
} from "@/lib/validation";

const ERROR_CLASS = "text-sm text-red-600 dark:text-red-400";

export type ProfileFormProps = {
  email: string;
  fullName: string | null;
  /** E.164 or null. */
  whatsappPhone: string | null;
};

export function ProfileForm({ email, fullName, whatsappPhone }: ProfileFormProps) {
  const [state, action, pending] = useActionState<ProfileActionState, FormData>(
    updateProfileAction,
    undefined,
  );
  useActionToast(state, "profile.updated");

  // React resets the inputs after every action. After a failure, show what the user typed;
  // after a success, show the saved values (the page re-renders with the new props).
  const submitted = state?.error !== undefined ? state.values : undefined;
  const nameError = state?.field === "full_name" ? state.error : undefined;
  const phoneError =
    state?.field === "whatsapp_phone" ? state.error : undefined;
  const formError = state?.error && !state.field ? state.error : undefined;

  return (
    <form action={action} className="flex max-w-md flex-col gap-5" aria-busy={pending}>
      <div className="grid gap-2">
        <Label htmlFor="profile-email">Correo</Label>
        <Input
          id="profile-email"
          type="email"
          value={email}
          readOnly
          aria-readonly="true"
          className="text-muted-foreground"
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="profile-name">Nombre completo</Label>
        <Input
          id="profile-name"
          name="full_name"
          required
          minLength={FULL_NAME_MIN}
          maxLength={FULL_NAME_MAX}
          autoComplete="name"
          defaultValue={submitted?.fullName ?? fullName ?? ""}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? "profile-name-error" : undefined}
        />
        {nameError && (
          <p id="profile-name-error" role="alert" className={ERROR_CLASS}>
            {nameError}
          </p>
        )}
      </div>

      <div className="grid gap-2">
        <Label htmlFor="profile-phone">Número de WhatsApp</Label>
        <Input
          id="profile-phone"
          name="whatsapp_phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          maxLength={PHONE_INPUT_MAX}
          placeholder="7xxxxxxx o +591 7xxxxxxx"
          defaultValue={
            submitted?.whatsappPhone ??
            (whatsappPhone ? formatPhoneDisplay(whatsappPhone) : "")
          }
          aria-invalid={phoneError ? true : undefined}
          aria-describedby={
            phoneError ? "profile-phone-hint profile-phone-error" : "profile-phone-hint"
          }
        />
        <p id="profile-phone-hint" className="text-xs text-muted-foreground">
          Se usa para los recordatorios de pago por WhatsApp. Déjalo vacío si no
          quieres recibirlos.
        </p>
        {phoneError && (
          <p id="profile-phone-error" role="alert" className={ERROR_CLASS}>
            {phoneError}
          </p>
        )}
      </div>

      {formError && (
        <p role="alert" className={ERROR_CLASS}>
          {formError}
        </p>
      )}

      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Guardando..." : "Guardar cambios"}
      </Button>
    </form>
  );
}
