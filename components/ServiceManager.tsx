"use client";

import { useCallback, useState, useTransition } from "react";
import { ChevronDown, KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { deleteServicePermanentlyAction } from "@/app/actions/group-lifecycle";
import { updateServiceAction } from "@/app/actions/groups";
import { CreateServiceForm } from "@/components/CreateServiceForm";
import { CredentialsForm } from "@/components/CredentialsForm";
import { EditServiceForm } from "@/components/EditServiceForm";
import { ServiceRoster, summarizeRoster } from "@/components/ServiceRoster";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { ManagedService, RosterEntry } from "@/lib/billing/types";
import { formatUsd } from "@/lib/fx/format";
import { notifyResult } from "@/lib/notify";

const DIALOG_SCROLL = "max-h-[90vh] overflow-y-auto";

function FormDialog({
  trigger,
  title,
  description,
  children,
}: {
  trigger: React.ReactNode;
  title: string;
  description: string;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className={DIALOG_SCROLL}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children(close)}
      </DialogContent>
    </Dialog>
  );
}

type RosterContext = {
  groupId: string;
  groupName: string;
  paymentUrl: string;
  /** Today in La Paz (YYYY-MM-DD). */
  today: string;
};

function ServiceCard({
  service,
  roster,
  rosterContext,
  archived,
}: {
  service: ManagedService;
  roster: RosterEntry[];
  rosterContext: RosterContext;
  archived: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // updateServiceAction needs the full set of fields; is_active is sent explicitly.
  const toggleActive = (next: boolean) => {
    setError(null);
    const data = new FormData();
    data.set("name", service.name);
    data.set("price_per_seat_usd", service.priceUsd.toFixed(2));
    data.set("max_seats", String(service.maxSeats));
    data.set("billing_day", String(service.billingDay));
    data.set("is_active", next ? "true" : "false");
    startTransition(async () => {
      const result = await updateServiceAction(service.id, undefined, data);
      notifyResult(result, "service.updated");
      if (result?.error) setError(result.error);
    });
  };

  const bodyId = `service-body-${service.id}`;
  const full = service.seatsUsed >= service.maxSeats;

  return (
    <Card aria-busy={pending}>
      <CardHeader className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="break-words text-base">{service.name}</CardTitle>
          <Badge variant={service.isActive ? "secondary" : "outline"}>
            {service.isActive ? "Activo" : "Inactivo"}
          </Badge>
        </div>
        <p className="text-sm tabular-nums">
          {formatUsd(service.priceUsd)}
          <span className="text-muted-foreground">
            {" "}
            · {service.seatsUsed}/{service.maxSeats} cupos{full ? " (lleno)" : ""}
          </span>
        </p>
        <p className="text-xs text-muted-foreground">{summarizeRoster(roster)}</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2 w-fit"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((v) => !v)}
        >
          <ChevronDown
            aria-hidden="true"
            className={expanded ? "rotate-180 transition-transform" : "transition-transform"}
          />
          {expanded ? "Ocultar detalles" : "Ver detalles"}
        </Button>
      </CardHeader>
      {expanded && (
        <CardContent id={bodyId} className="flex flex-col gap-4 p-4 pt-0">
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Día de cobro</dt>
              <dd>{service.billingDay}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Precio</dt>
              <dd className="tabular-nums">{formatUsd(service.priceUsd)}</dd>
            </div>
          </dl>

          <ServiceRoster
            roster={roster}
            serviceId={service.id}
            serviceName={service.name}
            maxSeats={service.maxSeats}
            archived={archived}
            {...rosterContext}
          />

          {!archived && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Checkbox
                  id={`active-${service.id}`}
                  checked={service.isActive}
                  disabled={pending}
                  aria-describedby={`active-hint-${service.id}`}
                  onCheckedChange={(v) => toggleActive(v === true)}
                />
                <Label htmlFor={`active-${service.id}`}>
                  Servicio activo (acepta suscriptores y genera cobros)
                </Label>
              </div>
              <p
                id={`active-hint-${service.id}`}
                className="text-xs text-muted-foreground"
              >
                Para dejar de cobrar sin perder el historial de pagos, desactívalo
                en lugar de eliminarlo.
              </p>
            </div>
          )}

          {service.qrUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={service.qrUrl}
              alt={`QR de pago de ${service.name}`}
              width={128}
              height={128}
              loading="lazy"
              className="size-32 rounded-md border object-contain"
            />
          ) : (
            <div className="flex size-32 items-center justify-center rounded-md border border-dashed p-2 text-center text-xs text-muted-foreground">
              {service.hasQr ? "QR no disponible por el momento" : "Sin QR de pago"}
            </div>
          )}

          {!archived && (
            <div className="flex flex-wrap gap-2">
              <FormDialog
                trigger={
                  <Button type="button" variant="outline" size="sm">
                    <Pencil aria-hidden="true" />
                    Editar
                  </Button>
                }
                title={`Editar ${service.name}`}
                description="Los cambios de precio aplican solo a los cobros futuros."
              >
                {(close) => <EditServiceForm service={service} onDone={close} />}
              </FormDialog>
              <FormDialog
                trigger={
                  <Button type="button" variant="outline" size="sm">
                    <KeyRound aria-hidden="true" />
                    Credenciales
                  </Button>
                }
                title={`Credenciales de ${service.name}`}
                description="Se guardan sin cifrar y solo las ven los miembros con el pago del periodo aprobado."
              >
                {(close) => (
                  <CredentialsForm
                    serviceId={service.id}
                    initial={service.credentials}
                    onDone={close}
                  />
                )}
              </FormDialog>
              <TypedConfirmDialog
                triggerLabel={
                  <>
                    <Trash2 aria-hidden="true" />
                    Eliminar servicio
                  </>
                }
                triggerVariant="outline"
                triggerClassName="text-red-600 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
                title="Eliminar servicio permanentemente"
                description={
                  <>
                    Vas a eliminar <strong className="break-words">{service.name}</strong>{" "}
                    para siempre. Si solo quieres dejar de cobrarlo, desactívalo: se
                    conserva el historial de pagos.
                  </>
                }
                consequences={
                  <ul>
                    <li>El servicio y sus credenciales.</li>
                    <li>La suscripción de cada miembro a este servicio.</li>
                    <li>Todos los registros de pago de este servicio.</li>
                    <li>Los comprobantes y el código QR subidos.</li>
                  </ul>
                }
                confirmText={service.name}
                confirmLabel="Eliminar para siempre"
                toastKey="service.deleted"
                onConfirm={() => deleteServicePermanentlyAction(service.id)}
              />
            </div>
          )}
          <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        </CardContent>
      )}
    </Card>
  );
}

/** Services of the group: one collapsible card each, plus the "Agregar servicio" dialog. */
export function ServiceManager({
  groupId,
  groupName,
  paymentUrl,
  today,
  services,
  rosters,
  archived,
}: {
  groupId: string;
  groupName: string;
  /** Link to the member's payment area, used in WhatsApp reminders. */
  paymentUrl: string;
  /** Today in La Paz (YYYY-MM-DD). */
  today: string;
  services: ManagedService[];
  /** Members of each service, by service id. */
  rosters: Record<string, RosterEntry[]>;
  /** The group is archived: services can be read, not changed, added or deleted. */
  archived: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {services.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {archived
            ? "Este grupo no tiene servicios."
            : "Aún no hay servicios en este grupo. Agrega el primero para empezar a cobrar."}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((s) => (
            <li key={s.id}>
              <ServiceCard
                service={s}
                roster={rosters[s.id] ?? []}
                rosterContext={{ groupId, groupName, paymentUrl, today }}
                archived={archived}
              />
            </li>
          ))}
        </ul>
      )}
      {!archived && (
        <FormDialog
          trigger={
            <Button type="button" className="w-fit">
              <Plus aria-hidden="true" />
              Agregar servicio
            </Button>
          }
          title="Agregar servicio"
          description="Define el precio por cupo, los cupos y el día de cobro."
        >
          {() => <CreateServiceForm groupId={groupId} />}
        </FormDialog>
      )}
    </div>
  );
}
