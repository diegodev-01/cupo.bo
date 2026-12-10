import Link from "next/link";
import { notFound } from "next/navigation";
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
import { getGroupByInvite, isValidInviteCode } from "@/lib/groups";
import { createClient } from "@/lib/supabase/server";

async function JoinCard({
  params,
  searchParams,
}: {
  params: Promise<{ inviteCode: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { inviteCode } = await params;
  const { error } = await searchParams;

  // Valid codes only contain [A-Za-z0-9_-], so there is nothing to decode.
  if (!isValidInviteCode(inviteCode)) notFound();
  const group = await getGroupByInvite(inviteCode);
  if (!group) notFound();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let isMember = false;
  if (user) {
    const { data: membership, error: membershipError } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", group.id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (membershipError) {
      console.error("join page: membership lookup failed", {
        code: membershipError.code,
        message: membershipError.message,
      });
    }
    isMember = !!membership;
  }

  const next = encodeURIComponent(`/join/${inviteCode}`);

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

        {error === "join_failed" && (
          <p role="alert" className="text-sm text-red-500">
            No se pudo completar la unión. Inténtalo de nuevo.
          </p>
        )}

        {!user ? (
          <div className="flex flex-col gap-2">
            <Button asChild className="w-full">
              <Link href={`/auth/login?next=${next}`}>
                Inicia sesión para unirte
              </Link>
            </Button>
            <Button asChild variant="outline" className="w-full">
              <Link href={`/auth/sign-up?next=${next}`}>Crear cuenta</Link>
            </Button>
          </div>
        ) : isMember ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">
              Ya eres parte de este grupo.
            </p>
            <Button asChild className="w-full">
              <Link href={`/dashboard/groups/${group.id}`}>Ir al grupo</Link>
            </Button>
          </div>
        ) : (
          <form action={joinGroupAction.bind(null, inviteCode)}>
            <Button type="submit" className="w-full">
              Unirme al grupo
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export default function JoinPage(props: {
  params: Promise<{ inviteCode: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        <Suspense
          fallback={
            <p role="status" className="text-sm text-muted-foreground">
              Cargando...
            </p>
          }
        >
          <JoinCard {...props} />
        </Suspense>
      </div>
    </div>
  );
}
