import { ChevronDown } from "lucide-react";
import { redirect } from "next/navigation";
import { createClient, getUser } from "@/lib/backend/server";
import {
  ArchivedGroupCard,
  LeaderGroupCard,
} from "@/components/GroupSummaryCards";
import { MemberGroupListItem } from "@/components/MemberGroupListItem";
import { DataLoadError, loadDashboardGroups } from "@/lib/billing/queries";
import type { DashboardGroup } from "@/lib/billing/types";

const GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";

/** Both group sections of the dashboard, from a single get_my_dashboard_summary() call. */
export async function DashboardSummary() {
  const user = await getUser();
  if (!user) redirect("/auth/login?next=/dashboard/groups");

  const db = await createClient();

  let groups: DashboardGroup[];
  let archived: DashboardGroup[];
  try {
    ({ active: groups, archived } = await loadDashboardGroups(db));
  } catch (error) {
    if (!(error instanceof DataLoadError)) throw error;
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        No se pudieron cargar tus grupos. Inténtalo de nuevo.
      </p>
    );
  }

  const led = groups.filter((g) => g.role === "LEADER");
  const joined = groups.filter((g) => g.role === "MEMBER");

  return (
    <>
      <section className="flex flex-col gap-4" aria-labelledby="led-groups">
        <h2 id="led-groups" className="text-xl font-semibold">
          Grupos que administro
        </h2>
        {led.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no administras ningún grupo. Crea uno abajo para empezar a
            cobrar tus servicios compartidos.
          </p>
        ) : (
          <ul className={GRID}>
            {led.map((g) => (
              <li key={g.groupId}>
                <LeaderGroupCard group={g} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="joined-groups">
        <h2 id="joined-groups" className="text-xl font-semibold">
          Grupos a los que pertenezco
        </h2>
        {joined.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no perteneces a ningún grupo como miembro. Pide al líder su
            enlace de invitación para unirte.
          </p>
        ) : (
          <ul className={GRID}>
            {joined.map((g) => (
              <MemberGroupListItem key={g.groupId} group={g} />
            ))}
          </ul>
        )}
      </section>

      {archived.length > 0 && (
        <details className="group">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-md text-lg font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <ChevronDown
              aria-hidden="true"
              className="size-5 shrink-0 transition-transform group-open:rotate-180"
            />
            Archivados ({archived.length})
          </summary>
          <p className="mt-4 text-sm text-muted-foreground">
            Los miembros no ven estos grupos. Ábrelos para restaurarlos o eliminarlos.
          </p>
          <ul className={`${GRID} mt-4`}>
            {archived.map((g) => (
              <li key={g.groupId}>
                <ArchivedGroupCard group={g} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
