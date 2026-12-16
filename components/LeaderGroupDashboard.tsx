import Link from "next/link";
import { CollectionSummary } from "@/components/CollectionSummary";
import { CopyInviteLink } from "@/components/CopyInviteLink";
import { FocusRefresh } from "@/components/FocusRefresh";
import { ReceiptReviewQueue } from "@/components/ReceiptReviewQueue";
import { ServiceManager } from "@/components/ServiceManager";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DataLoadError, loadLeaderData } from "@/lib/billing/queries";
import { getLaPazDate } from "@/lib/fx/exchange-rate";
import { getSiteOrigin } from "@/lib/site";
import { createClient } from "@/lib/backend/server";

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby={id}>
      <div>
        <h2 id={id} className="text-xl font-semibold">
          {title}
        </h2>
        {description && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

export async function LeaderGroupDashboard({
  groupId,
  groupName,
  inviteCode,
}: {
  groupId: string;
  groupName: string;
  inviteCode: string;
}) {
  const db = await createClient();
  // Request-time work starts after the cookies are read, so "today" is safe to compute.
  const today = getLaPazDate();
  let data: Awaited<ReturnType<typeof loadLeaderData>>;
  let origin: string;
  try {
    [data, origin] = await Promise.all([
      loadLeaderData(db, groupId, today),
      getSiteOrigin(),
    ]);
  } catch (error) {
    if (!(error instanceof DataLoadError)) throw error;
    return (
      <p role="alert" className="text-sm text-red-500">
        No se pudo cargar el grupo. Inténtalo de nuevo.
      </p>
    );
  }
  const groupUrl = `${origin}/dashboard/groups/${groupId}`;

  return (
    <div className="flex flex-col gap-10">
      <FocusRefresh />

      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="break-words text-2xl font-bold">{groupName}</h1>
          <Badge>Líder</Badge>
        </div>
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle className="text-base">Enlace de invitación</CardTitle>
            <CardDescription>
              Comparte este enlace para que otros se unan como miembros.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CopyInviteLink inviteCode={inviteCode} />
          </CardContent>
        </Card>
      </header>

      <Section
        id="collection"
        title="Cobros del periodo"
        description="Montos fijados al crear cada cobro, con el tipo de cambio de ese día."
      >
        <CollectionSummary collections={data.collections} />
      </Section>

      <Section
        id="queue"
        title="Por revisar y pendientes"
        description="Comprobantes en revisión primero, luego pagos sin pagar."
      >
        <ReceiptReviewQueue items={data.queue} groupUrl={groupUrl} />
      </Section>

      <Section id="history" title="Historial de pagos">
        <Link
          href={`/dashboard/payments?group=${groupId}`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Ver historial de pagos
        </Link>
      </Section>

      <Section id="services" title="Servicios">
        <ServiceManager groupId={groupId} services={data.services} />
      </Section>
    </div>
  );
}
