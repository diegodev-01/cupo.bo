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
  if (!user) redirect("/auth/login?next=/dashboard");

  const { data, error } = await supabase
    .from("group_members")
    .select("role, groups(id, name)")
    .eq("user_id", user.id)
    .returns<Row[]>();

  if (error) {
    console.error("dashboard: group_members query failed", {
      code: error.code,
      message: error.message,
    });
    return (
      <p role="alert" className="text-sm text-red-500">
        No se pudieron cargar tus grupos. Inténtalo de nuevo.
      </p>
    );
  }

  const rows = (data ?? [])
    .filter((r) => r.groups)
    .sort((a, b) => a.groups!.name.localeCompare(b.groups!.name, "es"));
  if (rows.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Aún no perteneces a ningún grupo. Crea uno o únete con un enlace de
        invitación.
      </p>
    );
  }

  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {rows.map(({ role, groups }) => (
        <li key={groups!.id}>
          <Link
            href={`/dashboard/groups/${groups!.id}`}
            className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Card className="transition-colors hover:bg-accent">
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle className="text-lg">{groups!.name}</CardTitle>
                <Badge variant={role === "LEADER" ? "default" : "secondary"}>
                  {role === "LEADER" ? "Líder" : "Miembro"}
                </Badge>
              </CardHeader>
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold">Mis grupos</h1>
        <Suspense
          fallback={
            <p role="status" className="text-sm text-muted-foreground">
              Cargando...
            </p>
          }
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
