import Link from "next/link";
import { ArchivedGroupBanner } from "@/components/ArchivedGroupBanner";
import { CollectionSummary } from "@/components/CollectionSummary";
import { CopyInviteLink } from "@/components/CopyInviteLink";
import { FocusRefresh } from "@/components/FocusRefresh";
import { GroupHeader } from "@/components/GroupHeader";
import { GroupOptionsMenu } from "@/components/GroupOptionsMenu";
import { ReceiptReviewQueue } from "@/components/ReceiptReviewQueue";
import { ServiceManager } from "@/components/ServiceManager";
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
import { buildMemberPaymentUrl } from "@/lib/whatsapp";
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
        <h2 id={id} className="text-lg font-semibold sm:text-xl">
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
  isOwner,
  archived,
}: {
  groupId: string;
  groupName: string;
  inviteCode: string;
  /** The viewer created the group (groups.owner_id): only they can delete it for good. */
  isOwner: boolean;
  /** The group is archived: read-only apart from reviewing the payments already in flight. */
  archived: boolean;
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
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        No se pudo cargar el grupo. Inténtalo de nuevo.
      </p>
    );
  }
  const paymentUrl = buildMemberPaymentUrl(origin, groupId);

  return (
    <div className="flex flex-col gap-8 md:gap-10">
      <FocusRefresh />

      <GroupHeader
        groupName={groupName}
        role="LEADER"
        archived={archived}
        actions={
          archived ? undefined : (
            <GroupOptionsMenu
              groupId={groupId}
              groupName={groupName}
              isOwner={isOwner}
            />
          )
        }
      >
        {archived ? (
          <ArchivedGroupBanner
            groupId={groupId}
            groupName={groupName}
            isOwner={isOwner}
          />
        ) : (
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
        )}
      </GroupHeader>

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
        <ReceiptReviewQueue
          items={data.queue}
          groupId={groupId}
          groupName={groupName}
          paymentUrl={paymentUrl}
          today={today}
        />
      </Section>

      <Section id="history" title="Historial de pagos">
        <Link
          href={`/dashboard/payments?group=${groupId}`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Ver historial de pagos
        </Link>
      </Section>

      <Section
        id="services"
        title="Servicios"
        description={
          archived
            ? "El grupo está archivado: los servicios solo se pueden consultar."
            : undefined
        }
      >
        <ServiceManager
          groupId={groupId}
          groupName={groupName}
          paymentUrl={paymentUrl}
          today={today}
          services={data.services}
          rosters={data.rosters}
          archived={archived}
        />
      </Section>
    </div>
  );
}
