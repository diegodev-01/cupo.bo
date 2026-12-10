import { Skeleton } from "@/components/ui/skeleton";

const GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";

function CardSkeleton({ className = "h-32" }: { className?: string }) {
  return <Skeleton className={`${className} w-full rounded-xl`} />;
}

export function LeaderDashboardSkeleton() {
  return (
    <div role="status" aria-label="Cargando el panel del grupo" className="flex flex-col gap-8">
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-6 w-16" />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <CardSkeleton key={i} className="h-24" />
        ))}
      </div>
      <CardSkeleton className="h-64" />
      <CardSkeleton className="h-64" />
    </div>
  );
}

export function MemberDashboardSkeleton() {
  return (
    <div role="status" aria-label="Cargando tu grupo" className="flex flex-col gap-8">
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-6 w-16" />
      </div>
      <div className={GRID}>
        <CardSkeleton className="h-36" />
        <CardSkeleton className="h-36" />
        <CardSkeleton className="hidden h-36 lg:block" />
      </div>
      <CardSkeleton className="h-72" />
      <CardSkeleton className="h-56" />
    </div>
  );
}

export function GroupPageSkeleton() {
  return (
    <div role="status" aria-label="Cargando grupo" className="flex flex-col gap-4">
      <Skeleton className="h-8 w-56" />
      <CardSkeleton className="h-40" />
    </div>
  );
}
