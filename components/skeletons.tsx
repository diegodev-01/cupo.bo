import { Skeleton } from "@/components/ui/skeleton";

const GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";

function CardSkeleton({ className = "h-32" }: { className?: string }) {
  return <Skeleton className={`${className} w-full rounded-xl`} />;
}

export function FxRateBannerSkeleton() {
  return (
    <div role="status" aria-label="Cargando tipo de cambio">
      <Skeleton className="h-24 w-full rounded-xl" />
    </div>
  );
}

export function DashboardSummarySkeleton() {
  return (
    <div role="status" aria-label="Cargando tus grupos" className="flex flex-col gap-10">
      {[0, 1].map((i) => (
        <div key={i} className="flex flex-col gap-4">
          <Skeleton className="h-7 w-56" />
          <div className={GRID}>
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton className="hidden h-32 lg:block" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function RecentPaymentsSkeleton() {
  return (
    <div role="status" aria-label="Cargando pagos recientes" className="flex flex-col gap-4">
      <Skeleton className="h-7 w-44" />
      <CardSkeleton className="h-64" />
    </div>
  );
}

export function DashboardOverviewSkeleton() {
  return (
    <div role="status" aria-label="Cargando tu resumen" className="flex flex-col gap-10">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <CardSkeleton key={i} className="h-24" />
        ))}
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-7 w-44" />
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-9 w-48 rounded-md" />
          <Skeleton className="h-9 w-32 rounded-md" />
          <Skeleton className="h-9 w-40 rounded-md" />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-7 w-44" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
      <RecentPaymentsSkeleton />
    </div>
  );
}

export function PaymentHistorySkeleton() {
  return (
    <div role="status" aria-label="Cargando el historial de pagos" className="flex flex-col gap-8">
      {[0, 1].map((i) => (
        <div key={i} className="flex flex-col gap-4">
          <Skeleton className="h-7 w-56" />
          <CardSkeleton className="h-64" />
        </div>
      ))}
    </div>
  );
}
