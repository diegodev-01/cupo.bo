import {
  ArrowRight,
  Banknote,
  CircleAlert,
  ClipboardCheck,
  Clock,
  Plus,
  Receipt,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { LeaderGroupCard } from "@/components/GroupSummaryCards";
import { MemberGroupListItem } from "@/components/MemberGroupListItem";
import { PaymentStatusBadge } from "@/components/PaymentStatusBadge";
import { RecentPaymentsSkeleton, STAT_GRID } from "@/components/skeletons";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireUser } from "@/lib/auth";
import { formatDay, formatPeriodLabel } from "@/lib/billing/format";
import {
  DataLoadError,
  loadDashboardGroups,
  loadRecentPayments,
} from "@/lib/billing/queries";
import type { DashboardGroup } from "@/lib/billing/types";
import { ceilBob, formatBob, formatUsd } from "@/lib/fx/format";
import { cn } from "@/lib/utils";

const PATH = "/dashboard";
const GROUPS_PATH = "/dashboard/groups";
const PAYMENTS_PATH = "/dashboard/payments";
const CREATE_GROUP_HREF = `${GROUPS_PATH}#crear-grupo`;

const SNAPSHOT_LIMIT = 4;
const RECENT_PAYMENTS_LIMIT = 5;
/** Quick actions of one kind (review / pay) per page, so the row stays short. */
const ACTIONS_PER_KIND = 3;

const SECTION_TITLE = "text-lg font-semibold sm:text-xl";
/** Title on the left, "see all" link on the right, sharing one text baseline. */
const SECTION_HEADER = "flex items-baseline justify-between gap-4";
const SECTION_LINK =
  "shrink-0 rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function sum(groups: DashboardGroup[], pick: (g: DashboardGroup) => number) {
  return groups.reduce((total, g) => total + pick(g), 0);
}

/** Groups that need the user's attention first, then groups they lead, then by name. */
function bySnapshotPriority(a: DashboardGroup, b: DashboardGroup) {
  const attention = (g: DashboardGroup) =>
    Number(g.role === "LEADER" ? g.pendingReviews > 0 : g.myPendingCount > 0);
  return (
    attention(b) - attention(a) ||
    Number(b.role === "LEADER") - Number(a.role === "LEADER") ||
    a.groupName.localeCompare(b.groupName, "es")
  );
}

// ---------------------------------------------------------------------------
// Stat cards
// ---------------------------------------------------------------------------

type Stat = {
  key: string;
  label: string;
  value: string;
  caption: string;
  Icon: LucideIcon;
};

function StatCards({
  led,
  joined,
}: {
  led: DashboardGroup[];
  joined: DashboardGroup[];
}) {
  const roles = [
    led.length > 0 && `${led.length} como administrador`,
    joined.length > 0 && `${joined.length} como miembro`,
  ].filter(Boolean);

  const stats: Stat[] = [
    {
      key: "groups",
      label: "Grupos",
      value: String(led.length + joined.length),
      caption: roles.join(" · "),
      Icon: Users,
    },
  ];

  if (led.length > 0) {
    stats.push(
      {
        key: "reviews",
        label: "Comprobantes por revisar",
        value: String(sum(led, (g) => g.pendingReviews)),
        caption: "Esperan tu decisión",
        Icon: ClipboardCheck,
      },
      {
        key: "collected",
        label: "Cobrado este periodo",
        // Sum of the per-group amounts as the group cards show them (each rounded up).
        value: formatBob(sum(led, (g) => ceilBob(g.collectedBob))),
        caption: `de ${formatBob(sum(led, (g) => ceilBob(g.expectedBob)))}`,
        Icon: Banknote,
      },
      {
        key: "unpaid",
        label: "Pagos sin pagar",
        value: String(sum(led, (g) => g.unpaidCount)),
        caption: "Pendientes o rechazados",
        Icon: CircleAlert,
      },
    );
  }

  // A leader can also subscribe to services in their own group, so count every group.
  const myPending = sum([...led, ...joined], (g) => g.myPendingCount);
  if (myPending > 0 || joined.length > 0) {
    stats.push({
      key: "my-pending",
      label: "Mis pagos pendientes",
      value: String(myPending),
      caption: "De este periodo",
      Icon: Clock,
    });
  }

  return (
    <section aria-label="Resumen">
      {/* Auto-fit from lg so 5 cards share one row. Below that, an odd last card spans the row
          on mobile (2 columns) instead of sitting alone. */}
      <dl className={STAT_GRID}>
        {stats.map(({ key, label, value, caption, Icon }) => (
          <Card
            key={key}
            className="flex min-w-0 flex-col gap-1 p-4 max-sm:last:odd:col-span-2"
          >
            <dt className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
              <span className="min-w-0">{label}</span>
              <Icon aria-hidden className="size-4 shrink-0" />
            </dt>
            <dd className="break-words text-2xl font-semibold tabular-nums">
              {value}
            </dd>
            <dd className="text-xs text-muted-foreground">{caption}</dd>
          </Card>
        ))}
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Quick actions
// ---------------------------------------------------------------------------

function QuickActions({
  led,
  joined,
}: {
  led: DashboardGroup[];
  joined: DashboardGroup[];
}) {
  const review = led
    .filter((g) => g.pendingReviews > 0)
    .sort((a, b) => b.pendingReviews - a.pendingReviews)
    .slice(0, ACTIONS_PER_KIND);
  const pay = [...led, ...joined]
    .filter((g) => g.myPendingCount > 0)
    .sort((a, b) => b.myPendingCount - a.myPendingCount)
    .slice(0, ACTIONS_PER_KIND);

  // The first action is the most urgent (reviews before own payments): only it is primary.
  const actions = [
    ...review.map((g) => ({
      key: `review-${g.groupId}`,
      href: `${GROUPS_PATH}/${g.groupId}`,
      Icon: ClipboardCheck,
      label: "Revisar comprobantes",
      groupName: g.groupName,
    })),
    ...pay.map((g) => ({
      key: `pay-${g.groupId}`,
      href: `${GROUPS_PATH}/${g.groupId}`,
      Icon: Wallet,
      label: "Pagar mis cuotas",
      groupName: g.groupName,
    })),
  ];

  const linkClass = (primary: boolean) =>
    cn(
      buttonVariants({ variant: primary ? "default" : "outline" }),
      "max-w-full",
    );

  return (
    <section
      aria-labelledby="quick-actions-title"
      className="flex flex-col gap-4"
    >
      <h2 id="quick-actions-title" className={SECTION_TITLE}>
        Acciones rápidas
      </h2>
      <ul className="flex flex-wrap gap-2">
        {actions.map(({ key, href, Icon, label, groupName }, index) => (
          <li key={key} className="max-w-full">
            <Link href={href} className={linkClass(index === 0)}>
              <Icon aria-hidden />
              <span className="truncate">
                {label}
                <span className="font-normal opacity-80"> · {groupName}</span>
              </span>
            </Link>
          </li>
        ))}
        <li>
          <Link href={CREATE_GROUP_HREF} className={linkClass(false)}>
            <Plus aria-hidden />
            Crear grupo
          </Link>
        </li>
        <li>
          <Link href={PAYMENTS_PATH} className={linkClass(false)}>
            <Receipt aria-hidden />
            Historial de pagos
          </Link>
        </li>
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Groups snapshot
// ---------------------------------------------------------------------------

function GroupsSnapshot({ groups }: { groups: DashboardGroup[] }) {
  const shown = [...groups].sort(bySnapshotPriority).slice(0, SNAPSHOT_LIMIT);

  return (
    <section
      aria-labelledby="active-groups-title"
      className="flex flex-col gap-4"
    >
      <div className={SECTION_HEADER}>
        <h2 id="active-groups-title" className={SECTION_TITLE}>
          Mis grupos activos
        </h2>
        <Link href={GROUPS_PATH} className={SECTION_LINK}>
          Ver todos
        </Link>
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {shown.map((g) =>
          g.role === "LEADER" ? (
            <li key={g.groupId}>
              <LeaderGroupCard group={g} />
            </li>
          ) : (
            <MemberGroupListItem key={g.groupId} group={g} />
          ),
        )}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Recent payments
// ---------------------------------------------------------------------------

async function RecentPayments() {
  const { db, user } = await requireUser(PATH);

  let payments: Awaited<ReturnType<typeof loadRecentPayments>>;
  try {
    payments = await loadRecentPayments(db, user.id, RECENT_PAYMENTS_LIMIT);
  } catch (error) {
    if (!(error instanceof DataLoadError)) throw error;
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        No se pudieron cargar los pagos recientes. Inténtalo de nuevo.
      </p>
    );
  }

  return (
    <section
      aria-labelledby="recent-payments-title"
      className="flex flex-col gap-4"
    >
      <div className={SECTION_HEADER}>
        <h2 id="recent-payments-title" className={SECTION_TITLE}>
          Pagos recientes
        </h2>
        <Link href={PAYMENTS_PATH} className={SECTION_LINK}>
          Ver historial
        </Link>
      </div>
      {payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Aún no hay pagos registrados en tus grupos.
        </p>
      ) : (
        <Card>
          <ul className="divide-y">
            {payments.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4"
              >
                <div className="min-w-0 flex-1 basis-48">
                  <p className="break-words font-medium">{p.serviceName}</p>
                  <p className="break-words text-sm text-muted-foreground">
                    {p.groupName}
                    {p.role === "LEADER" && ` · ${p.memberName}`}
                  </p>
                  <p className="text-xs capitalize text-muted-foreground">
                    {formatPeriodLabel(p.periodStart)}
                    <span className="normal-case">
                      {" · Vence "}
                      {formatDay(p.dueDate)}
                    </span>
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <PaymentStatusBadge status={p.status} />
                  <p className="text-sm tabular-nums">
                    {formatBob(p.amountBob)}
                    <span className="text-xs text-muted-foreground">
                      {" "}
                      ({formatUsd(p.amountUsd)})
                    </span>
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

function EmptyState() {
  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <CardTitle>Aún no tienes grupos</CardTitle>
        <CardDescription>
          Crea un grupo para cobrar los servicios que compartes, o únete a uno
          existente. Los líderes invitan con un enlace: pídele el enlace a quien
          administre el grupo y ábrelo para unirte.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Link
          href={CREATE_GROUP_HREF}
          className={buttonVariants({ variant: "default" })}
        >
          <Plus aria-hidden />
          Crear grupo
          <ArrowRight aria-hidden />
        </Link>
      </CardContent>
    </Card>
  );
}

/**
 * Body of the authenticated home page. Reads the session and the dashboard summary, so render
 * it inside <Suspense>. Recent payments load in their own boundary.
 */
export async function DashboardOverview() {
  const { db } = await requireUser(PATH);

  let groups: DashboardGroup[];
  try {
    groups = (await loadDashboardGroups(db)).active;
  } catch (error) {
    if (!(error instanceof DataLoadError)) throw error;
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        No se pudo cargar tu resumen. Inténtalo de nuevo.
      </p>
    );
  }

  if (groups.length === 0) return <EmptyState />;

  const led = groups.filter((g) => g.role === "LEADER");
  const joined = groups.filter((g) => g.role === "MEMBER");

  return (
    <>
      <StatCards led={led} joined={joined} />
      <QuickActions led={led} joined={joined} />
      <GroupsSnapshot groups={groups} />
      <Suspense fallback={<RecentPaymentsSkeleton />}>
        <RecentPayments />
      </Suspense>
    </>
  );
}
