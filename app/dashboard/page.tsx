import { Suspense } from "react";
import { DashboardOverview } from "@/components/DashboardOverview";
import {
  DashboardOverviewSkeleton,
  SECTION_STACK,
} from "@/components/skeletons";

export default function DashboardHomePage() {
  return (
    <div className={SECTION_STACK}>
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
