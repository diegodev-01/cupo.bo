import { BackLink } from "@/components/nav/back-link";
import { GROUPS_HREF } from "@/lib/navigation";

export default function GroupNotFound() {
  return (
    <div className="flex flex-col gap-2">
      <BackLink href={GROUPS_HREF} label="Mis grupos" />
      <div role="alert" className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Grupo no encontrado</h1>
        <p className="text-sm text-muted-foreground">
          El grupo no existe o no tienes acceso a él.
        </p>
      </div>
    </div>
  );
}
