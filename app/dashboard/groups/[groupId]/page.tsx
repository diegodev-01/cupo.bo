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
  formatRateDate,
  formatUsd,
  getLatestUsdBobRate,
} from "@/lib/exchange-rate";
import { isUuid } from "@/lib/validation";

type Service = {
  id: string;
  name: string;
  price_per_seat_usd: number | string;
  max_seats: number;
  billing_day: number;
  qr_image_path: string | null;
};

type Group = { id: string; name: string; invite_code: string };

const QR_URL_TTL_SECONDS = 3600;

async function GroupDetail({ params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  if (!isUuid(groupId)) notFound();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/login?next=/dashboard/groups/${groupId}`);

  const [
    { data: group, error: groupError },
    { data: membership, error: membershipError },
    { data: services, error: servicesError },
    rate,
  ] = await Promise.all([
    supabase
      .from("groups")
      .select("id, name, invite_code")
      .eq("id", groupId)
      .maybeSingle<Group>(),
    supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("group_services")
      .select("id, name, price_per_seat_usd, max_seats, billing_day, qr_image_path")
      .eq("group_id", groupId)
      .order("created_at", { ascending: true })
      .returns<Service[]>(),
    getLatestUsdBobRate(),
  ]);

  const failure = groupError ?? membershipError ?? servicesError;
  if (failure) {
    console.error("group page: query failed", {
      code: failure.code,
      message: failure.message,
    });
    return (
      <p role="alert" className="text-sm text-red-500">
        No se pudo cargar el grupo. Inténtalo de nuevo.
      </p>
    );
  }

  // Members only: RLS hides the group from everyone else.
  if (!membership || !group) notFound();
  const isLeader = membership.role === "LEADER";
  const serviceList = services ?? [];

  // QRs live in a private bucket: one batched call for all signed URLs (1 hour).
  const paths = serviceList
    .map((s) => s.qr_image_path)
    .filter((p): p is string => !!p);
  const signed = new Map<string, string>();
  if (paths.length > 0) {
    const { data, error } = await supabase.storage
      .from("service-qrs")
      .createSignedUrls(paths, QR_URL_TTL_SECONDS);
    if (error) {
      console.error("group page: createSignedUrls failed", {
        message: error.message,
      });
    }
    data?.forEach((d) => {
      if (d.path && d.signedUrl) signed.set(d.path, d.signedUrl);
    });
  }

  const rateDate = rate ? formatRateDate(rate.fetchedAt) : "";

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
          ? `Tipo de cambio: 1 USD = Bs. ${rate.rate.toFixed(2)}${
              rateDate ? ` (actualizado el ${rateDate})` : ""
            }`
          : "Tipo de cambio no disponible por el momento."}
      </p>

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">Servicios</h2>
        {serviceList.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no hay servicios en este grupo.
          </p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {serviceList.map((s) => {
              const usd = Number(s.price_per_seat_usd);
              const qrUrl = s.qr_image_path
                ? signed.get(s.qr_image_path)
                : undefined;
              return (
                <li key={s.id}>
                  <Card className="h-full">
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
                            ≈ {formatBob(usd * rate.rate)}
                          </span>
                        )}
                      </p>
                      {qrUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={qrUrl}
                          alt={`Código QR para pagar el servicio ${s.name} del grupo ${group.name}`}
                          width={192}
                          height={192}
                          loading="lazy"
                          className="size-48 rounded-md border object-contain"
                        />
                      ) : (
                        <div className="flex size-48 items-center justify-center rounded-md border border-dashed p-3 text-center text-sm text-muted-foreground">
                          {s.qr_image_path
                            ? "QR no disponible por el momento"
                            : "Sin QR de pago"}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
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
      fallback={
        <p role="status" className="text-sm text-muted-foreground">
          Cargando...
        </p>
      }
    >
      <GroupDetail params={props.params} />
    </Suspense>
  );
}
