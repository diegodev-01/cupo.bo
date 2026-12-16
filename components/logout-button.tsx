"use client";

import { useRef, useState } from "react";
import { deletePushSubscriptionAction } from "@/app/actions/push";
import { createClient } from "@/lib/backend/client";
import { isPushSupported } from "@/lib/push/client";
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
import { useRouter } from "next/navigation";

const LOGOUT_ERROR = "No se pudo cerrar la sesión. Inténtalo de nuevo.";

// Upper bound for the push cleanup before signing out: logout must never wait on it for long.
const PUSH_CLEANUP_TIMEOUT_MS = 3000;

/**
 * Privacy on shared devices: the next person to use this browser must not get the previous
 * account's notifications. Removes this browser's push subscription from the server and from
 * the browser. Best effort: it never throws and never takes longer than the timeout.
 */
async function removePushSubscription(): Promise<void> {
  const cleanup = async () => {
    if (!isPushSupported()) return;
    // getRegistration() resolves right away (unlike `ready`, which waits for a worker).
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    // Server first: it needs the endpoint and still has the session.
    await deletePushSubscriptionAction(subscription.endpoint).catch(() => {});
    await subscription.unsubscribe().catch(() => {});
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PUSH_CLEANUP_TIMEOUT_MS);
  });
  try {
    await Promise.race([cleanup(), timeout]);
  } catch {
    // Ignored on purpose.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Header button that asks for confirmation in a Dialog before signing out. A custom
 * dialog is used instead of ConfirmActionDialog because that one wraps a Server Action
 * returning ActionState, uses a generic "Procesando..." label and does not expose aria-busy.
 */
export function LogoutButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const logout = async () => {
    setError(null);
    setPending(true);
    try {
      await removePushSubscription();
      const backend = createClient();
      const result = await backend.auth.signOut();
      if (result?.error) {
        setError(LOGOUT_ERROR);
        setPending(false);
        return;
      }
      // Stay pending: the navigation unmounts the header and this dialog.
      router.push("/auth/login");
      router.refresh();
    } catch {
      setError(LOGOUT_ERROR);
      setPending(false);
    }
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
      <DialogTrigger asChild>
        <Button type="button">Cerrar sesión</Button>
      </DialogTrigger>
      <DialogContent
        aria-busy={pending}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelRef.current?.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>¿Cerrar sesión?</DialogTitle>
          <DialogDescription>
            Tendrás que volver a iniciar sesión para acceder a tus grupos.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
            disabled={pending}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={logout}
            disabled={pending}
          >
            {pending ? "Cerrando sesión..." : "Cerrar sesión"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
