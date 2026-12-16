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
