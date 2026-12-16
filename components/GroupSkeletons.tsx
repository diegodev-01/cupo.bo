import { Skeleton } from "@/components/ui/skeleton";

const GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";

/** Same vertical rhythm as the group dashboards (header, then sections). */
const STACK = "flex flex-col gap-8 md:gap-10";

function CardSkeleton({ className = "h-32" }: { className?: string }) {
  return <Skeleton className={`${className} w-full rounded-xl`} />;
}

/** Mirrors GroupHeader: title and role badge on one row, optional card below. */
function GroupHeaderSkeleton({ withInviteCard = false }: { withInviteCard?: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Skeleton className="h-8 w-56 max-w-full" />
        <Skeleton className="h-6 w-16" />
      </div>
      {withInviteCard && <CardSkeleton className="h-40 max-w-2xl" />}
    </div>
  );
}

/** Mirrors a Section: title row, then its content. */
function SectionSkeleton({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-7 w-48" />
      {children}
    </div>
  );
}

export function LeaderDashboardSkeleton() {
  return (
    <div role="status" aria-label="Cargando el panel del grupo" className={STACK}>
      <GroupHeaderSkeleton withInviteCard />
      <SectionSkeleton>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <CardSkeleton key={i} className="h-24" />
          ))}
        </div>
      </SectionSkeleton>
      <SectionSkeleton>
        <CardSkeleton className="h-64" />
      </SectionSkeleton>
      <SectionSkeleton>
        <Skeleton className="h-9 w-48 rounded-md" />
      </SectionSkeleton>
      <SectionSkeleton>
        <CardSkeleton className="h-64" />
      </SectionSkeleton>
    </div>
  );
}

/** Mirrors MemberGroupDashboard: subscription cards, history button, then other services. */
export function MemberDashboardSkeleton() {
  return (
    <div role="status" aria-label="Cargando tu grupo" className={STACK}>
      <GroupHeaderSkeleton />
      <SectionSkeleton>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <CardSkeleton className="h-28" />
          <CardSkeleton className="hidden h-28 lg:block" />
        </div>
      </SectionSkeleton>
      <SectionSkeleton>
        <Skeleton className="h-9 w-48 rounded-md" />
      </SectionSkeleton>
      <SectionSkeleton>
        <div className={GRID}>
          <CardSkeleton className="h-24" />
          <CardSkeleton className="h-24" />
          <CardSkeleton className="hidden h-24 lg:block" />
        </div>
      </SectionSkeleton>
    </div>
  );
}

/** Shown while the group and the viewer's role load, before the role-specific skeleton. */
export function GroupPageSkeleton() {
  return (
    <div role="status" aria-label="Cargando grupo" className={STACK}>
      <GroupHeaderSkeleton />
      <CardSkeleton className="h-40" />
    </div>
  );
}
