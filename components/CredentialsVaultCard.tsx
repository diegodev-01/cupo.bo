"use client";

import { useState } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import { CopyButton } from "@/components/CopyButton";
import { Button } from "@/components/ui/button";
import type { CredentialsData } from "@/lib/billing/types";

function Row({
  label,
  children,
  copyValue,
}: {
  label: string;
  children: React.ReactNode;
  copyValue: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 break-all text-sm">{children}</span>
        <CopyButton value={copyValue} label={`Copiar ${label.toLowerCase()}`} />
      </dd>
    </div>
  );
}

/**
 * The service credentials. The database only returns them while the current period is
 * approved, so `credentials === null` means locked (or not loaded by the leader yet).
 */
export function CredentialsVaultCard({
  credentials,
  paid,
}: {
  credentials: CredentialsData | null;
  /** The current period is APPROVED but the leader has not stored credentials. */
  paid: boolean;
}) {
  const [showPassword, setShowPassword] = useState(false);

  const hasAny =
    !!credentials &&
    (credentials.accountEmail ||
      credentials.accountPassword ||
      credentials.inviteLink ||
      credentials.extraInstructions);

  if (!hasAny) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
        <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          {paid
            ? "El líder aún no cargó las credenciales de este servicio."
            : "Se desbloquea cuando el líder apruebe tu pago de este periodo"}
        </p>
      </div>
    );
  }

  const c = credentials!;
  return (
    <dl className="flex flex-col gap-3 rounded-md border p-3">
      {c.accountEmail && (
        <Row label="Correo" copyValue={c.accountEmail}>
          {c.accountEmail}
        </Row>
      )}
      {c.accountPassword && (
        <Row label="Contraseña" copyValue={c.accountPassword}>
          <span className="inline-flex items-center gap-2">
            <span>{showPassword ? c.accountPassword : "••••••••••"}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={() => setShowPassword((v) => !v)}
              aria-pressed={showPassword}
              aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
          </span>
        </Row>
      )}
      {c.inviteLink && (
        <Row label="Enlace de invitación" copyValue={c.inviteLink}>
          <a
            href={c.inviteLink}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-4"
          >
            {c.inviteLink}
          </a>
        </Row>
      )}
      {c.extraInstructions && (
        <Row label="Instrucciones" copyValue={c.extraInstructions}>
          <span className="whitespace-pre-wrap">{c.extraInstructions}</span>
        </Row>
      )}
    </dl>
  );
}
