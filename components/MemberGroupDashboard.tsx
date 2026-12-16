import Link from "next/link";
import { MemberArchivedGroupBanner } from "@/components/ArchivedGroupBanner";
import { FocusRefresh } from "@/components/FocusRefresh";
import { GroupHeader } from "@/components/GroupHeader";
import { MemberGroupOptionsMenu } from "@/components/GroupOptionsMenu";
import { PaymentDetailProvider } from "@/components/PaymentDetailProvider";
import { ServiceCatalog } from "@/components/ServiceCatalog";
import { SubscriptionPaymentCard } from "@/components/SubscriptionPaymentCard";
import { buttonVariants } from "@/components/ui/button";
import { DataLoadError, loadMemberData } from "@/lib/billing/queries";
import { formatRateDate } from "@/lib/fx/format";
import { getLaPazDate } from "@/lib/fx/exchange-rate";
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

export async function MemberGroupDashboard({
  groupId,
  groupName,
  userId,
}: {
  groupId: string;
  groupName: string;
  userId: string;
}) {
  const db = await createClient();
  // Request-time work starts after the cookies are read, so "today" is safe to compute.
  const today = getLaPazDate();

  let data: Awaited<ReturnType<typeof loadMemberData>>;
  try {
    data = await loadMemberData(db, userId, groupId, today);
  } catch (error) {
    if (!(error instanceof DataLoadError)) throw error;
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        No se pudo cargar el grupo. Inténtalo de nuevo.
      </p>
    );
  }

  const rateDate = formatRateDate(data.rate.effectiveDate ?? data.rate.rateDate);
  const otherServices = data.catalog.filter((s) => s.subscriptionId === null);
  const leaveGroup = data.archived
    ? undefined // The banner of an archived group already offers to leave.
    : { groupId, groupName, underReviewCount: data.underReviewCount };

  return (
    <PaymentDetailProvider>
      <div className="flex flex-col gap-8 md:gap-10">
        <FocusRefresh />

        <GroupHeader
          groupName={groupName}
          role="MEMBER"
          archived={data.archived}
          actions={
            data.archived ? undefined : (
              <MemberGroupOptionsMenu
                groupId={groupId}
                groupName={groupName}
                underReviewCount={data.underReviewCount}
              />
            )
          }
        />

        {data.archived && (
          <MemberArchivedGroupBanner
            groupId={groupId}
            groupName={groupName}
            underReviewCount={data.underReviewCount}
          />
        )}

        <Section id="subscriptions" title="Mis suscripciones">
          {data.subscriptions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aún no estás suscrito a ningún servicio.{" "}
              {data.archived
                ? "Este grupo está archivado y no admite nuevas suscripciones."
                : "Elige uno en «Otros servicios del grupo», más abajo, para ver tu cobro y las credenciales."}
            </p>
          ) : (
            <ul className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
              {data.subscriptions.map((sub) => (
                <li key={sub.subscriptionId}>
                  <SubscriptionPaymentCard sub={sub} leaveGroup={leaveGroup} />
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section id="history" title="Mi historial de pagos">
          <Link
            href={`/dashboard/payments?group=${groupId}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Ver historial de pagos
          </Link>
        </Section>

        <Section
          id="catalog"
          title="Otros servicios del grupo"
          description={
            data.archived
              ? undefined
              : `Los montos en Bs. son aproximados (1 USD = Bs. ${data.rate.rate.toFixed(2)}${
                  rateDate
                    ? `, ${data.rate.isFallback ? "referencial, " : ""}${rateDate}`
                    : ""
                }). Tu cobro fija el tipo de cambio del día en que se genera.`
          }
        >
          {data.archived ? (
            <p className="text-sm text-muted-foreground">
              Este grupo está archivado: ya no admite nuevas suscripciones.
            </p>
          ) : data.catalog.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              El líder aún no ha publicado servicios disponibles en este grupo.
            </p>
          ) : otherServices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Ya estás suscrito a todos los servicios de este grupo.
            </p>
          ) : (
            <ServiceCatalog services={otherServices} />
          )}
        </Section>
      </div>
    </PaymentDetailProvider>
  );
}
