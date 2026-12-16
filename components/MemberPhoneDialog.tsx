"use client";

import { useState, useTransition } from "react";
import { setMemberContactPhoneAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { notifyResult } from "@/lib/notify";
import { formatPhoneDisplay } from "@/lib/phone";
import { PHONE_INPUT_MAX, parsePhoneInput } from "@/lib/validation";

type Props = {
  groupId: string;
  memberId: string;
  memberName: string;
  /** Number the leader registered for this member in this group (E.164), if any. */
  groupPhone: string | null;
  /** The member's own number (E.164), if any. It takes priority over the group number. */
  profilePhone: string | null;
  disabled?: boolean;
};

/** Lets the leader set or clear the group-scoped fallback phone of a member. */
export function MemberPhoneDialog({
  groupId,
  memberId,
  memberName,
  groupPhone,
  profilePhone,
  disabled,
}: Props) {
  const initial = groupPhone ? formatPhoneDisplay(groupPhone) : "";
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const fieldId = `member-phone-${groupId}-${memberId}`;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parsePhoneInput(value);
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await setMemberContactPhoneAction(
        groupId,
        memberId,
        parsed.phone ?? "",
      );
      notifyResult(result, "member.phone_updated");
      if (result?.error) {
        setError(result.error);
      } else {
        setOpen(false);
      }
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (next) {
          // Start from the value saved now, not from what was typed in an earlier session.
          setValue(initial);
          setError(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={`Editar teléfono de ${memberName}`}
        >
          Editar teléfono
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Teléfono de {memberName}</DialogTitle>
            <DialogDescription>
              Se usa para el recordatorio de WhatsApp solo si {memberName} no
              registró su propio número en su perfil. Si lo hizo, el del perfil
              tiene prioridad.
            </DialogDescription>
          </DialogHeader>
          {profilePhone && (
            <p role="status" className="rounded-md border p-3 text-sm">
              {memberName} ya tiene un número en su perfil (
              <span className="tabular-nums">{formatPhoneDisplay(profilePhone)}</span>
              ). Es el que se usa ahora; el que guardes aquí quedará de respaldo.
            </p>
          )}
          <div className="grid gap-2">
            <Label htmlFor={fieldId}>Número de WhatsApp</Label>
            <Input
              id={fieldId}
              type="tel"
              inputMode="tel"
              autoComplete="off"
              maxLength={PHONE_INPUT_MAX}
              placeholder="7xxxxxxx o +591 7xxxxxxx"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${fieldId}-hint${error ? ` ${fieldId}-error` : ""}`}
            />
            <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">
              Déjalo vacío para quitar el número registrado.
            </p>
            <p
              id={`${fieldId}-error`}
              role="alert"
              aria-live="assertive"
              className="text-sm text-red-600 dark:text-red-400"
            >
              {error}
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Guardando..." : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
