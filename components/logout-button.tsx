"use client";

import { useRef, useState } from "react";
import { createClient } from "@/lib/backend/client";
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
