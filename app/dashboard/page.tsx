import { Suspense } from "react";
import { DashboardOverview } from "@/components/DashboardOverview";
import { DashboardOverviewSkeleton } from "@/components/skeletons";

export default function DashboardHomePage() {
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Inicio</h1>
        <p className="text-sm text-muted-foreground">
          Un vistazo a tus grupos, cobros y pagos.
        </p>
      </div>

      <Suspense fallback={<DashboardOverviewSkeleton />}>
        <DashboardOverview />
      </Suspense>
    </div>
  );
}
