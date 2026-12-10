import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  LeaderGroupCard,
  MemberGroupCard,
  type DashboardGroup,
} from "@/components/GroupSummaryCards";

type SummaryRow = {
  group_id: string;
  group_name: string;
  role: string;
  services_count: number | string;
  pending_reviews: number | string;
  expected_usd: number | string;
  expected_bob: number | string;
  collected_bob: number | string;
  unpaid_count: number | string;
  my_pending_count: number | string;
};

const GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";

function toGroup(row: SummaryRow): DashboardGroup {
  return {
    groupId: row.group_id,
    groupName: row.group_name,
    role: row.role === "LEADER" ? "LEADER" : "MEMBER",
    servicesCount: Number(row.services_count),
    pendingReviews: Number(row.pending_reviews),
    expectedBob: Number(row.expected_bob),
    collectedBob: Number(row.collected_bob),
    unpaidCount: Number(row.unpaid_count),
    myPendingCount: Number(row.my_pending_count),
  };
}

/** Both group sections of the dashboard, from a single get_my_dashboard_summary() call. */
export async function DashboardSummary() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login?next=/dashboard");

  const { data, error } = await supabase.rpc("get_my_dashboard_summary");

  if (error) {
    console.error("dashboard: get_my_dashboard_summary failed", {
      code: error.code,
      message: error.message,
    });
    return (
      <p role="alert" className="text-sm text-red-500">
        No se pudieron cargar tus grupos. Inténtalo de nuevo.
      </p>
    );
  }

  const groups = ((data ?? []) as SummaryRow[]).map(toGroup);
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
              <li key={g.groupId}>
                <MemberGroupCard group={g} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
