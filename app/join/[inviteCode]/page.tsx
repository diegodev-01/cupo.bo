import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { JoinGroupForm } from "@/components/JoinGroupForm";
import {
  ARCHIVED_INVITE_MESSAGE,
  getGroupByInvite,
  isValidInviteCode,
} from "@/lib/groups";
import { createClient, getUser } from "@/lib/backend/server";

async function JoinCard({
  params,
}: {
  params: Promise<{ inviteCode: string }>;
}) {
  const { inviteCode } = await params;

  // Valid codes only contain [A-Za-z0-9_-], so there is nothing to decode.
  if (!isValidInviteCode(inviteCode)) notFound();
  const group = await getGroupByInvite(inviteCode);
  if (!group) notFound();

  const user = await getUser();
  const db = await createClient();

  let isMember = false;
  if (user) {
    const { data: membership, error: membershipError } = await db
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
        <CardDescription>
          {group.archived
            ? "Este grupo está archivado."
            : "Te invitaron a unirte a este grupo."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt className="text-muted-foreground">Líder</dt>
          <dd>{group.owner_name ?? "—"}</dd>
          <dt className="text-muted-foreground">Miembros</dt>
          <dd>{group.member_count}</dd>
        </dl>

        {group.archived ? (
          <div className="flex flex-col gap-2">
            <p role="status" className="text-sm text-muted-foreground">
              {ARCHIVED_INVITE_MESSAGE}
            </p>
            {isMember && (
              <Button asChild className="w-full">
                <Link href={`/dashboard/groups/${group.id}`}>Ir al grupo</Link>
              </Button>
            )}
          </div>
        ) : !user ? (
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
          <JoinGroupForm inviteCode={inviteCode} />
        )}
      </CardContent>
    </Card>
  );
}

function JoinLoading() {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-3 text-sm text-muted-foreground"
    >
      <Logo
        variant="icon-only"
        size="md"
        decorative
        className="motion-safe:animate-pulse"
      />
      <span>Cargando…</span>
    </div>
  );
}

export default function JoinPage(props: {
  params: Promise<{ inviteCode: string }>;
}) {
  return (
    <AuthShell>
      <Suspense fallback={<JoinLoading />}>
        <JoinCard {...props} />
      </Suspense>
    </AuthShell>
  );
}
