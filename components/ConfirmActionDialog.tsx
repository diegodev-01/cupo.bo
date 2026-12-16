"use client";

import { useState, useTransition, type ReactNode, type RefObject } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { ActionState } from "@/lib/groups";
import { notifyResult } from "@/lib/notify";
import type { ToastKey } from "@/lib/toast-messages";

/**
 * A button that asks for confirmation in a Dialog before running a Server Action. The
 * action result is announced in the dialog and as a toast; it closes on success.
 *
 * It is uncontrolled when it has a `triggerLabel`. For a trigger that lives elsewhere (a menu
 * item), omit `triggerLabel` and control it with `open` and `onOpenChange`; `returnFocusRef`
 * then says where the focus goes when the dialog closes.
 */
export function ConfirmActionDialog({
  triggerLabel,
  triggerAriaLabel,
  triggerVariant = "outline",
  triggerSize = "sm",
  triggerClassName,
  disabled,
  open: controlledOpen,
  onOpenChange,
  returnFocusRef,
  title,
  description,
  confirmLabel,
  destructive,
  toastKey,
  onConfirm,
}: {
  triggerLabel?: ReactNode;
  /** Accessible name of the trigger when the visible label is not enough (e.g. to name the member). */
  triggerAriaLabel?: string;
  triggerVariant?: ButtonProps["variant"];
  triggerSize?: ButtonProps["size"];
  triggerClassName?: string;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  toastKey: ToastKey;
  onConfirm: () => Promise<ActionState>;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const confirm = () => {
    setError(null);
    startTransition(async () => {
      const result = await onConfirm();
      notifyResult(result, toastKey);
      if (result?.error) setError(result.error);
      else setOpen(false);
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      {triggerLabel !== undefined && (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant={triggerVariant}
            size={triggerSize}
            className={triggerClassName}
            disabled={disabled}
            aria-label={triggerAriaLabel}
          >
            {triggerLabel}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef?.current) return;
          event.preventDefault();
          returnFocusRef.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
            disabled={pending}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant={destructive ? "destructive" : "default"}
            onClick={confirm}
            disabled={pending}
          >
            {pending ? "Procesando..." : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
