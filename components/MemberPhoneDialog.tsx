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
  /** Controlled mode: lets the parent open the dialog (for example from a reminder button). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

/** Lets the leader set or clear the group-scoped fallback phone of a member. */
export function MemberPhoneDialog({
  groupId,
  memberId,
  memberName,
  groupPhone,
  profilePhone,
  disabled,
  open: openProp,
  onOpenChange,
}: Props) {
  const initial = groupPhone ? formatPhoneDisplay(groupPhone) : "";
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOpenState(next);
    onOpenChange?.(next);
  };
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Start from the value saved now, not from what was typed in an earlier session. Done while
  // rendering so it also applies when the parent opens the dialog.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValue(initial);
      setError(null);
    }
  }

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
