import { notFound, redirect } from "next/navigation";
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
import { CopyInviteLink } from "@/components/CopyInviteLink";
import { CreateServiceForm } from "@/components/CreateServiceForm";
import {
  formatBob,
  formatUsd,
  getLatestUsdBobRate,
} from "@/lib/exchange-rate";

type Service = {
  id: string;
  name: string;
  price_per_seat_usd: number | string;
  max_seats: number;
  billing_day: number;
  qr_image_path: string | null;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function GroupDetail({ params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  if (!UUID_RE.test(groupId)) notFound();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const { data: membership } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership) notFound();
  const isLeader = membership.role === "LEADER";

  const [{ data: group }, { data: services }, rate] = await Promise.all([
    supabase
      .from("groups")
      .select("id, name, invite_code")
      .eq("id", groupId)
      .single(),
    supabase
      .from("group_services")
      .select("id, name, price_per_seat_usd, max_seats, billing_day, qr_image_path")
      .eq("group_id", groupId)
      .order("created_at", { ascending: true })
      .returns<Service[]>(),
    getLatestUsdBobRate(),
  ]);
  if (!group) notFound();

  // QRs en bucket privado: URLs firmadas (1 hora)
  const paths = (services ?? [])
    .map((s) => s.qr_image_path)
    .filter((p): p is string => !!p);
  const signed = new Map<string, string>();
  if (paths.length > 0) {
    const { data } = await supabase.storage
      .from("service-qrs")
      .createSignedUrls(paths, 3600);
    data?.forEach((d) => {
      if (d.path && d.signedUrl) signed.set(d.path, d.signedUrl);
    });
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold">{group.name}</h1>
        <Badge variant={isLeader ? "default" : "secondary"}>
          {isLeader ? "Líder" : "Miembro"}
        </Badge>
      </div>

      {isLeader && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Enlace de invitación</CardTitle>
            <CardDescription>
              Comparte este enlace para que otros se unan como miembros.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CopyInviteLink inviteCode={group.invite_code} />
          </CardContent>
        </Card>
      )}

      <p className="text-sm text-muted-foreground">
        {rate
          ? `Tipo de cambio: 1 USD = Bs. ${rate.toFixed(2)}`
          : "Tipo de cambio no disponible por el momento."}
      </p>

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">Servicios</h2>
        {(services ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no hay servicios en este grupo.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {services!.map((s) => {
              const usd = Number(s.price_per_seat_usd);
              const qrUrl = s.qr_image_path
                ? signed.get(s.qr_image_path)
                : undefined;
              return (
                <Card key={s.id}>
                  <CardHeader>
                    <CardTitle className="text-lg">{s.name}</CardTitle>
                    <CardDescription>
                      {s.max_seats} cupos · cobro el día {s.billing_day}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <p className="text-lg font-semibold">
                      {formatUsd(usd)}
                      {rate && (
                        <span className="ml-2 text-sm font-normal text-muted-foreground">
                          ≈ {formatBob(usd * rate)}
                        </span>
                      )}
                    </p>
                    {qrUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={qrUrl}
                        alt={`QR de pago de ${s.name}`}
                        className="size-48 rounded-md border object-contain"
                      />
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {isLeader && (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle>Agregar servicio</CardTitle>
          </CardHeader>
          <CardContent>
            <CreateServiceForm groupId={groupId} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function GroupPage(props: {
  params: Promise<{ groupId: string }>;
}) {
  return (
    <Suspense
      fallback={<p className="text-sm text-muted-foreground">Cargando...</p>}
    >
      <GroupDetail params={props.params} />
    </Suspense>
  );
}
