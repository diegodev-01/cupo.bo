import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CreateGroupForm } from "@/components/CreateGroupForm";

type Row = {
  role: "LEADER" | "MEMBER";
  groups: { id: string; name: string } | null;
};

async function GroupList() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const { data, error } = await supabase
    .from("group_members")
    .select("role, groups(id, name)")
    .eq("user_id", user.id)
    .returns<Row[]>();

  if (error) {
    return <p className="text-sm text-red-500">{error.message}</p>;
  }

  const rows = (data ?? []).filter((r) => r.groups);
  if (rows.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Aún no perteneces a ningún grupo. Crea uno o únete con un enlace de
        invitación.
      </p>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {rows.map(({ role, groups }) => (
        <Link key={groups!.id} href={`/dashboard/groups/${groups!.id}`}>
          <Card className="transition-colors hover:bg-accent">
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle className="text-lg">{groups!.name}</CardTitle>
              <Badge variant={role === "LEADER" ? "default" : "secondary"}>
                {role === "LEADER" ? "Líder" : "Miembro"}
              </Badge>
            </CardHeader>
          </Card>
        </Link>
      ))}
    </div>
  );
}

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold">Mis grupos</h1>
        <Suspense
          fallback={<p className="text-sm text-muted-foreground">Cargando...</p>}
        >
          <GroupList />
        </Suspense>
      </section>

      <Card className="max-w-md">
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
