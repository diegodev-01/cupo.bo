import Link from "next/link";
import { Suspense } from "react";
import { PaymentDetailProvider } from "@/components/PaymentDetailProvider";
import { PaymentHistoryTable } from "@/components/PaymentHistoryTable";
import { PaymentHistorySkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireUser } from "@/lib/auth";
import {
  DataLoadError,
  loadMyGroups,
  loadPaymentHistory,
  type MyGroup,
} from "@/lib/billing/queries";
import { cn } from "@/lib/utils";
import { isUuid } from "@/lib/validation";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

const PATH = "/dashboard/payments";

function GroupFilter({
  groups,
  selectedId,
}: {
  groups: MyGroup[];
  selectedId: string | null;
}) {
  const items = [
    { key: "all", href: PATH, label: "Todos los grupos", active: !selectedId },
    ...groups.map((g) => ({
      key: g.id,
      href: `${PATH}?group=${g.id}`,
      label: g.name,
      active: g.id === selectedId,
    })),
  ];
  return (
    <nav aria-label="Filtrar por grupo">
      <ul className="flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item.key}>
            <Link
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                buttonVariants({
                  variant: item.active ? "default" : "outline",
                  size: "sm",
                }),
                "max-w-60",
              )}
            >
              <span className="truncate">{item.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

async function PaymentHistoryContent({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const { group: rawGroup, pago: rawPago } = await searchParams;
  const requested = Array.isArray(rawGroup) ? rawGroup[0] : rawGroup;
  const pago = Array.isArray(rawPago) ? rawPago[0] : rawPago;

  // Keeps the deep link (?pago=) through the login redirect.
  const next = new URLSearchParams();
  if (requested) next.set("group", requested);
  if (pago) next.set("pago", pago);
  const { db, user } = await requireUser(
    next.size ? `${PATH}?${next.toString()}` : PATH,
  );

  // Only a well-formed id is sent to the database; the user's own group list decides
  // whether it is accepted (RLS stays the authority on what is readable).
  const candidate = isUuid(requested) ? requested : undefined;

  let groups: MyGroup[];
  let sections: Awaited<ReturnType<typeof loadPaymentHistory>>;
  let notFound = false;
  try {
    [groups, sections] = await Promise.all([
      loadMyGroups(db, user.id),
      loadPaymentHistory(db, user.id, { groupId: candidate }),
    ]);
    if (requested && !groups.some((g) => g.id === requested)) {
      notFound = true;
      sections = await loadPaymentHistory(db, user.id);
    }
  } catch (error) {
    if (!(error instanceof DataLoadError)) throw error;
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        No se pudo cargar el historial de pagos. Inténtalo de nuevo.
      </p>
    );
  }

  if (groups.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Aún no perteneces a ningún grupo.{" "}
        <Link href="/dashboard/groups" className="underline underline-offset-4">
          Ir a Mis grupos
        </Link>
      </p>
    );
  }

  const selectedId = notFound ? null : (candidate ?? null);

  return (
    <PaymentDetailProvider>
      <div className="flex flex-col gap-8">
        {notFound && (
          <p role="status" className="text-sm text-muted-foreground">
            Grupo no encontrado. Se muestran todos tus grupos.
          </p>
        )}

        {groups.length > 1 && (
          <GroupFilter groups={groups} selectedId={selectedId} />
        )}

        {sections.map(({ group, role, rows }) => (
          <section
            key={group.id}
            className="flex flex-col gap-4"
            aria-labelledby={`payments-${group.id}`}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2
                id={`payments-${group.id}`}
                className="min-w-0 max-w-full break-words text-lg font-semibold sm:text-xl"
              >
                <Link
                  href={`/dashboard/groups/${group.id}`}
                  className="hover:underline underline-offset-4"
                >
                  {group.name}
                </Link>
              </h2>
              <Badge variant={role === "LEADER" ? "default" : "secondary"}>
                {role === "LEADER" ? "Administrador" : "Miembro"}
              </Badge>
            </div>
            <PaymentHistoryTable
              rows={rows}
              showMember={role === "LEADER"}
              idPrefix={`history-${group.id}`}
              viewerId={user.id}
            />
          </section>
        ))}
      </div>
    </PaymentDetailProvider>
  );
}

export default function PaymentsPage(props: { searchParams: SearchParams }) {
  return (
    <div className="flex flex-col gap-8 md:gap-10">
      <h1 className="text-2xl font-bold">Historial de pagos</h1>
      <Suspense fallback={<PaymentHistorySkeleton />}>
        <PaymentHistoryContent searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
