"use client";

import { unstable_rethrow } from "next/navigation";
import {
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { TriangleAlert } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FALLBACK_ERROR_MESSAGE, type ToastKey } from "@/lib/toast-messages";
import type { ActionState } from "@/lib/groups";
import { notifyResult } from "@/lib/notify";

/**
 * Like ConfirmActionDialog, for actions that cannot be undone: the user must type `confirmText`
 * (for example the name of the group) before the destructive button is enabled. The typed value
 * is passed to `onConfirm`, which a Server Action should check again.
 *
 * `onConfirm` may return an ActionState, or belong to a Server Action that calls redirect(). In
 * the second case Next.js performs the navigation itself and the call resolves with `undefined`:
 * the dialog is left as it is (it stays locked while the navigation is in progress, until the new
 * page replaces it) and shows no toast: the target page shows the flash toast the action queued.
 *
 * It is uncontrolled when it has a `triggerLabel`. For a trigger that lives elsewhere (a menu
 * item), omit `triggerLabel` and control it with `open` and `onOpenChange`; `returnFocusRef`
 * then says where the focus goes when the dialog closes.
 */
export function TypedConfirmDialog({
  triggerLabel,
  triggerVariant = "outline",
  triggerSize = "sm",
  triggerClassName,
  disabled,
  open: controlledOpen,
  onOpenChange,
  returnFocusRef,
  title,
  description,
  consequences,
  confirmText,
  confirmLabel,
  toastKey,
  onConfirm,
}: {
  triggerLabel?: ReactNode;
  triggerVariant?: ButtonProps["variant"];
  triggerSize?: ButtonProps["size"];
  triggerClassName?: string;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  title: string;
  description: ReactNode;
  /** What will be erased: the items of the list in the warning block. */
  consequences: ReactNode;
  confirmText: string;
  confirmLabel: string;
  toastKey: ToastKey;
  onConfirm: (typed: string) => Promise<ActionState>;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const baseId = useId();
  const warningId = `${baseId}-warning`;
  const inputId = `${baseId}-input`;
  const errorId = `${baseId}-error`;

  // Whatever closes the dialog (Cancel, Esc, success, the parent), the next one opens clean.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setTyped("");
      setError(null);
    }
  }

  const changeOpen = (next: boolean) => {
    if (pending) return;
    setInternalOpen(next);
    onOpenChange?.(next);
  };

  const matches = typed.trim() === confirmText.trim();

  const confirm = () => {
    if (!matches || pending) return;
    setError(null);
    startTransition(async () => {
      let result: ActionState;
      try {
        result = await onConfirm(typed);
      } catch (thrown) {
        // A redirect or notFound thrown by the action is Next.js control flow, not a failure.
        unstable_rethrow(thrown);
        setError(FALLBACK_ERROR_MESSAGE);
        return;
      }
      notifyResult(result, toastKey);
      if (result?.error !== undefined) setError(result.error || FALLBACK_ERROR_MESSAGE);
      // `undefined` means the action redirected: leave the dialog as it is until the navigation
      // replaces the page. Only an explicit success closes it.
      else if (result?.ok) {
        setInternalOpen(false);
        onOpenChange?.(false);
      }
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    confirm();
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {triggerLabel !== undefined && (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant={triggerVariant}
            size={triggerSize}
            className={triggerClassName}
            disabled={disabled}
          >
            {triggerLabel}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        aria-busy={pending}
        className="max-h-[90vh] overflow-y-auto"
        onOpenAutoFocus={(event) => {
          // The safe choice gets the focus, not the input or the destructive button.
          event.preventDefault();
          cancelRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef?.current) return;
          event.preventDefault();
          returnFocusRef.current.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <div
            id={warningId}
            className="grid gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm dark:border-red-400/50"
          >
            <p className="flex items-center gap-2 font-semibold text-red-700 dark:text-red-300">
              <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
              Esta acción no se puede deshacer
            </p>
            <div className="[&_li]:break-words [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
              {consequences}
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={inputId} className="break-words leading-normal">
              Escribe <strong className="break-all">{confirmText}</strong> para confirmar
            </Label>
            <Input
              id={inputId}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              readOnly={pending}
              aria-describedby={error ? `${warningId} ${errorId}` : warningId}
            />
          </div>
          {error && (
            <p
              id={errorId}
              role="alert"
              className="text-sm text-red-600 dark:text-red-400"
            >
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              ref={cancelRef}
              type="button"
              variant="outline"
              onClick={() => changeOpen(false)}
              disabled={pending}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={!matches || pending}
            >
              {pending ? "Procesando..." : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
