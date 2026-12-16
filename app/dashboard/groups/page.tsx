import { Suspense } from "react";
import { CreateGroupForm } from "@/components/CreateGroupForm";
import { DashboardSummary } from "@/components/DashboardSummary";
import { FxRateBanner } from "@/components/FxRateBanner";
import {
  DashboardSummarySkeleton,
  FxRateBannerSkeleton,
} from "@/components/skeletons";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function GroupsPage() {
  return (
    <div className="flex flex-col gap-8 md:gap-10">
      <h1 className="text-2xl font-bold">Mis grupos</h1>

      <Suspense fallback={<FxRateBannerSkeleton />}>
        <FxRateBanner />
      </Suspense>

      <Suspense fallback={<DashboardSummarySkeleton />}>
        <DashboardSummary />
      </Suspense>

      <Card id="crear-grupo" className="w-full max-w-md scroll-mt-6">
        <CardHeader>
          <CardTitle>Crear un nuevo grupo</CardTitle>
          <CardDescription>
            Serás el líder y podrás invitar a otros con un enlace.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CreateGroupForm />
        </CardContent>
      </Card>
    </div>
  );
}
