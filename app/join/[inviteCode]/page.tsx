import Link from "next/link";
import { Suspense } from "react";
import { joinGroupAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getGroupByInvite } from "@/lib/groups";

async function JoinCard({
  params,
  searchParams,
}: {
  params: Promise<{ inviteCode: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { inviteCode: raw } = await params;
  const { error } = await searchParams;
  const inviteCode = decodeURIComponent(raw);
  const group = await getGroupByInvite(inviteCode);

  if (!group) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Invitación no válida</CardTitle>
          <CardDescription>
            El enlace de invitación no existe o ha expirado.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link href="/dashboard">Ir a mis grupos</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">{group.name}</CardTitle>
        <CardDescription>Te invitaron a unirte a este grupo.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt className="text-muted-foreground">Líder</dt>
          <dd>{group.owner_name ?? "—"}</dd>
          <dt className="text-muted-foreground">Miembros</dt>
          <dd>{group.member_count}</dd>
        </dl>
        {error && (
          <p className="text-sm text-red-500">
            No se pudo completar la unión. Inténtalo de nuevo.
          </p>
        )}
        <form action={joinGroupAction.bind(null, inviteCode)}>
          <Button type="submit" className="w-full">
            Unirme al grupo
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default function JoinPage(props: {
  params: Promise<{ inviteCode: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        <Suspense
          fallback={<p className="text-sm text-muted-foreground">Cargando...</p>}
        >
          <JoinCard {...props} />
        </Suspense>
      </div>
    </div>
  );
}
